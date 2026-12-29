import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import {
  appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { createServer, request } from 'node:http'
import { connect, createServer as createSilentServer } from 'node:net'
import { networkInterfaces } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Writable } from 'node:stream'
import { afterAll, describe, expect, test } from 'vitest'
import { portsOf } from './registry.ts'

// These run the real commands, on copies of the UI and with a home directory
// of their own, so they neither see nor touch the environments of whoever
// runs them. Everything is in one directory, and an environment ends when its
// folder is gone.
//
// It is in /tmp because the path of a socket has to be short.

const frontend = dirname(import.meta.dirname)
const all = realpathSync(mkdtempSync('/tmp/mf-dev-'))

// Removes the directory however the tests end, also when they are killed: its
// standard input ends then. Once more later on, when the environments that a
// failed test left have ended too, and then it ends as well
const clean = `const clean = () => { try { require('fs').rmSync(process.argv[1], { recursive: true, force: true, maxRetries: 5 }) } catch {} }
  process.stdin.resume().on('end', () => { clean(); setTimeout(clean, 8000) })`
// Whoever kills the tests may kill their children too. This one starts it and
// ends at once, so that it is the child of none of them
const starter = spawn(
  process.execPath,
  ['-e', `require('child_process').spawn(process.execPath, ['-e', ...process.argv.slice(1)], { stdio: [3, 'ignore', 'ignore'], detached: true }).unref()`, clean, all],
  // Not its standard input, which Node closes when the starter ends
  { stdio: ['ignore', 'ignore', 'inherit', 'pipe'] },
)
const alive = starter.stdio[3] as Writable
await once(starter, 'exit')
afterAll(() => void alive.end())

const base = '/made-up-token/'

/** For a name with ports that no other run of these tests tries first. */
const ownWord = Buffer.from(all.slice(-6)).toString('hex')

let homes = 0

/** A home directory without anything in it. */
function newHome() {
  const home = join(all, `h${homes++}`)
  mkdirSync(home)
  return home
}

/** A folder like a worktree, with a copy of what is served. */
function newFolder(home: string, name: string) {
  const folder = join(home, name)
  mkdirSync(join(folder, 'bin'), { recursive: true })
  symlinkSync(join(frontend, '../bin/devserver'), join(folder, 'bin/devserver'))
  for (const f of ['dev', 'src', 'public', 'index.html', 'package.json', 'tsconfig.json', 'vite.config.ts']) {
    cpSync(join(frontend, f), join(folder, 'frontend', f), { recursive: true })
  }
  // The directory itself is no link: Vite keeps a cache in it, which the
  // copies would write over each other
  const modules = join(folder, 'frontend/node_modules')
  mkdirSync(modules)
  for (const f of readdirSync(join(frontend, 'node_modules'))) {
    if (!f.startsWith('.')) symlinkSync(join(frontend, 'node_modules', f), join(modules, f))
  }
  return folder
}

type Place = { home: string; folder: string; env?: Record<string, string> }

function command({ home, folder, env }: Place, args: string[]) {
  return spawn(process.execPath, [join(folder, 'frontend/dev/dev.ts'), ...args], {
    env: { PATH: process.env['PATH'], ...env, HOME: home },
    stdio: ['ignore', 'pipe', 'pipe'],
    // A group of its own, as in a terminal, where Ctrl-C reaches all of it
    detached: true,
  })
}

async function run(place: Place, ...args: string[]) {
  const child = command(place, args)
  let out = ''
  let err = ''
  child.stdout.on('data', (b) => (out += b))
  child.stderr.on('data', (b) => (err += b))
  const [code] = (await once(child, 'close')) as [number]
  return { code, out: out.trim(), err: err.trim() }
}

async function up(place: Place, ...args: string[]) {
  const { code, out, err } = await run(place, 'up', ...args)
  expect({ code, err }).toEqual({ code: 0, err: '' })
  return out
}

/** Starts one in the foreground, and gives its address. */
async function foreground(place: Place): Promise<[ChildProcess, string]> {
  const child = command(place, ['run'])
  const [url] = (await once(createInterface({ input: child.stdout }), 'line')) as [string]
  return [child, url]
}

/** Asks without looking the name up, which not every system can do for *.localhost. */
function get(url: string, headers: Record<string, string> = {}) {
  const { port, host, pathname, search } = new URL(url)
  return new Promise<{ status: number | undefined; location: string | undefined; body: string }>((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: pathname + search, headers: { host, ...headers }, agent: false }, (r) => {
      let body = ''
      r.setEncoding('utf8').on('data', (s) => (body += s))
      r.on('end', () => resolve({ status: r.statusCode, location: r.headers.location, body }))
    })
      .on('error', reject)
      .end()
  })
}

async function until(is: () => boolean | Promise<boolean>, what: string) {
  for (const end = Date.now() + 15_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 50))) if (await is()) return
  throw new Error(`not in time: ${what}`)
}

/** How many photos the API has, once the list is read. */
async function photos(url: string): Promise<number> {
  let count = -1
  await until(async () => {
    const list = JSON.parse((await get(`${url}made-up-token/api/view/library`)).body) as { ready: boolean; months: { days: [number, number][] }[] }
    if (list.ready) count = list.months.flatMap((m) => m.days).reduce((n, [, more]) => n + more, 0)
    return list.ready
  }, 'the list of photos is read')
  return count
}

/** The processes that run from a folder: by what they were started as, since they work in /. */
function processes(folder: string, which = '') {
  const { stdout } = spawnSync('ps', ['-axww', '-o', 'pid=,args='], { encoding: 'utf8' })
  return stdout.split('\n').flatMap((line) => (line.includes(`${folder}/`) && line.includes(which) ? [Number.parseInt(line, 10)] : []))
}

function connects(host: string, port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = connect({ host, port, timeout: 1000 })
    const end = (is: boolean) => () => {
      socket.destroy()
      resolve(is)
    }
    socket.on('connect', end(true)).on('error', end(false)).on('timeout', end(false))
  })
}

const state = (home: string) => join(home, '.local/state/minifoto-dev')

/** The one process of a folder that was started as this. */
function processOf(folder: string, which: string): number {
  const [pid] = processes(folder, which)
  if (!pid) throw new Error(`${which} does not run`)
  return pid
}

/**
 * Checks that nothing of an environment is left but, if told so, its files.
 * Its port is free when its processes are gone, and is not tried: these tests
 * may run in another worktree at the same time, and take it there.
 */
async function isGone({ home, folder }: Place, files = false) {
  await until(() => processes(folder).length === 0, 'its processes ended')
  expect(readdirSync(state(home)).length > 0).toBe(files)
}

describe.concurrent('dev', { timeout: 40_000 }, () => {
  test('refuses everything but the name of a set', async () => {
    const home = newHome()
    const place = { home, folder: newFolder(home, 'refuses') }
    const wrong = [['http://127.0.0.1:2283'], ['/made/up'], ['Ordinary'], [''], ['--photos=plain'], ['plain', 'http://127.0.0.1:2283']]
    await Promise.all(
      ['up', 'run'].flatMap((name) =>
        wrong.map(async (args) => {
          const { code, out, err } = await run(place, name, ...args)
          expect({ code, out, err }).toEqual({ code: 1, out: '', err: 'dev: want one of empty, ordinary, plain, large' })
        }),
      ),
    )
    for (const args of [['down', 'plain'], ['ls', '--all'], ['prune'], []]) expect((await run(place, ...args)).code).toBe(1)
    expect(processes(place.folder)).toEqual([])
    expect(existsSync(state(home))).toBe(false)
  })

  test('serves the UI under the token, with the API beside it', async () => {
    const home = newHome()
    const place = { home, folder: newFolder(home, 'serves') }
    const url = await up(place)
    expect(url).toMatch(/^http:\/\/serves\.minifoto\.localhost:24\d{3}\/$/)
    expect(await get(url)).toMatchObject({ status: 302, location: base })

    for (const path of ['', 'collection']) {
      const { body } = await get(url + base.slice(1) + path, { accept: 'text/html' })
      expect(body).toContain(`<base href="${base}">`)
      expect(body.search(/<base /)).toBeLessThan(body.search(/(?:src|href)="(?!\/made-up-token\/">)|from "/))
      expect(body).toContain('src="/made-up-token/src/main.tsx"')
      expect(body).not.toContain('minifoto-build')
    }
    expect(await photos(url)).toBe(420)
    // Where it is removed with the rest, should the server be killed
    expect(readdirSync(join(state(home), 'serves/tmp'))).toEqual([expect.stringMatching(/^minifoto-e2e-/)])
    // The slash in a name stays escaped on its way
    expect(await get(`${url}made-up-token/api/view/place%3AOst%2Fmere`)).toMatchObject({ status: 200 })
    expect(JSON.parse((await get(`${url}made-up-token/api/view/Ost%2Fmere`)).body)).toHaveProperty('code')

    // Only this machine is let in, by a name of this machine, and to these files
    const port = Number(new URL(url).port)
    const outside = Object.values(networkInterfaces()).flatMap((i) => (i ?? []).filter((a) => !a.internal && !a.address.startsWith('fe80')))
    for (const { address } of outside) expect(await connects(address, port), address).toBe(false)
    expect(await get(`${url}made-up-token/`, { host: 'photos.example' })).toMatchObject({ status: 403 })
    expect(await get(`${url}made-up-token/api/status`, { host: 'photos.example' })).toMatchObject({ status: 403 })
    writeFileSync(join(home, 'secret.txt'), 'made up')
    expect(await get(`${url}made-up-token/@fs${home}/secret.txt`)).toMatchObject({ status: 403 })

    expect(await run(place, 'down')).toEqual({ code: 0, out: `Stopped ${url}`, err: '' })
    await isGone(place)
    expect(await run(place, 'down')).toEqual({ code: 0, out: 'No environment of this folder is running.', err: '' })
  })

  test('shows a change', async () => {
    const home = newHome()
    const place = { home, folder: newFolder(home, 'changes') }
    const url = await up(place)
    const file = 'src/ui/tokens.css'
    const client = (await get(`${url}made-up-token/@vite/client`)).body
    const token = /wsToken = "([^"]+)"/.exec(client)?.[1]
    await get(`${url}made-up-token/src/main.tsx`)
    await get(`${url}made-up-token/${file}`)
    const socket = new WebSocket(`ws://127.0.0.1:${new URL(url).port}${base}?token=${token}`, 'vite-hmr')
    await once(socket, 'open')
    const told = new Promise((resolve) => {
      socket.addEventListener('message', (m) => {
        if (String(m.data).includes(file)) resolve(true)
      })
    })
    appendFileSync(join(place.folder, 'frontend', file), '\n.made-up { color: red }\n')
    expect(await told).toBe(true)
    expect((await get(`${url}made-up-token/${file}`)).body).toContain('made-up { color: red }')
    socket.close()
    await run(place, 'down')
    await isGone(place)
  })

  test('never reaches the real photos, whatever is around it', async () => {
    let asked = 0
    const decoy = createServer((_, r) => {
      asked++
      r.end('{}')
    }).listen(0, '127.0.0.1')
    await once(decoy, 'listening')
    const at = `http://127.0.0.1:${(decoy.address() as { port: number }).port}`
    await get(at)
    expect(asked, 'the decoy counts').toBe(1)

    const home = newHome()
    const real = {
      '.config/minifoto/config.json': JSON.stringify({ listen: '127.0.0.1:24000', immich_url: at }),
      '.config/minifoto/url-token': 'decoydecoydecoydecoydecoy',
      '.config/minifoto/immich-api-key': 'decoy',
      '.local/share/minifoto/folders.json': '{"decoy":true}',
      '.cache/minifoto/list.json': '{"decoy":true}',
    }
    for (const [path, text] of Object.entries(real)) {
      mkdirSync(dirname(join(home, path)), { recursive: true })
      writeFileSync(join(home, path), text, { mode: 0o600 })
    }
    const names = ['MINIFOTO_IMMICH_URL', 'IMMICH_URL', 'IMMICH_API_KEY', 'VITE_DECOY', 'HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'ALL_PROXY']
    const place = {
      home,
      folder: newFolder(home, 'decoy'),
      env: {
        ...Object.fromEntries(names.map((n) => [n, at])),
        NODE_USE_ENV_PROXY: '1',
        MINIFOTO_CONFIG_DIR: join(home, '.config/minifoto'),
        XDG_CONFIG_HOME: join(home, '.config'),
        XDG_STATE_HOME: join(home, '.config/minifoto'),
      },
    }
    writeFileSync(join(place.folder, 'frontend/.env'), 'VITE_FROM_FILE=decoy\n')
    writeFileSync(join(place.folder, 'frontend/src/env.ts'), 'export const env = import.meta.env\n')

    const url = await up(place)
    expect(await photos(url)).toBe(420)
    const env = (await get(`${url}made-up-token/src/env.ts`)).body
    expect(env).toContain('"BASE_URL"')
    expect(env).not.toMatch(/decoy|FROM_FILE|127\.0\.0\.1/i)
    await run(place, 'down')
    await isGone(place)
    decoy.close()

    expect(asked, 'requests to the decoy').toBe(1)
    for (const [path, text] of Object.entries(real)) expect(readFileSync(join(home, path), 'utf8')).toBe(text)
    expect(readdirSync(home, { recursive: true, encoding: 'utf8' }).filter((f) => !f.startsWith('decoy') && lstatSync(join(home, f)).isFile()).toSorted())
      .toEqual(Object.keys(real).toSorted())
  })

  test('runs several at once, of the same name as well', async () => {
    const home = newHome()
    const one = { home, folder: newFolder(home, 'a/photos') }
    const two = { home, folder: newFolder(home, 'b/photos') }
    const urls = await Promise.all([up(one), up(two, 'plain')])
    expect(new Set(urls.map((u) => new URL(u).hostname)).size).toBe(2)
    expect(new Set(urls.map((u) => new URL(u).port)).size).toBe(2)
    const { out } = await run(one, 'ls')
    expect(out.split('\n').map((l) => l.split(/ {2,}/)).toSorted()).toEqual(
      [[urls[0], 'ordinary', one.folder], [urls[1], 'plain', two.folder]].toSorted(),
    )
    await run(one, 'down')
    expect(processes(one.folder)).toEqual([])
    expect(await photos(urls[1] ?? '')).toBe(420)
    await run(two, 'down')
    await isGone(two)
    expect((await run(one, 'ls')).out).toBe('No environment is running.')
  })

  test('leaves a port alone that something else has, by whichever address', async () => {
    const home = newHome()
    const place = { home, folder: newFolder(home, `taken-${ownWord}`) }
    const [first = 0] = portsOf(`taken-${ownWord}`)
    const other = createServer().listen(first, '::1')
    await once(other, 'listening')
    const url = await up(place)
    expect(new URL(url).port).not.toBe(String(first))
    await run(place, 'down')
    await isGone(place)
    other.close()
  })

  test('says why it did not start, and leaves nothing', async () => {
    const home = newHome()
    const place = { home, folder: newFolder(home, 'broken') }
    writeFileSync(join(place.folder, 'frontend/vite.config.ts'), 'throw new Error("made-up mistake")\n')
    const { code, out, err } = await run(place, 'up')
    expect({ code, out }).toEqual({ code: 1, out: '' })
    expect(err).toContain('made-up mistake')
    await until(() => processes(place.folder).length === 0, 'its processes ended')
    expect(readdirSync(state(home))).toEqual([])
  })

  test.each(['SIGINT', 'SIGTERM', 'SIGHUP'] as const)('ends in full with %s', async (signal) => {
    const home = newHome()
    const place = { home, folder: newFolder(home, signal.toLowerCase()) }
    const [child] = await foreground(place)
    // The server is in no group that Ctrl-C reaches, or it would end before it
    // has cleaned up
    const server = processOf(place.folder, 'bin/devserver')
    expect(() => process.kill(-server, 0)).not.toThrow()
    const ended = once(child, 'exit')
    // mise passes on the signal that the terminal has sent already
    process.kill(-processOf(place.folder, 'dev.ts'), signal)
    child.kill(signal)
    expect(await ended).toEqual([0, null])
    await isGone(place)
  })

  test('ends when its folder is gone', async () => {
    const home = newHome()
    const place = { home, folder: newFolder(home, 'gone') }
    await up(place)
    rmSync(place.folder, { recursive: true, force: true, maxRetries: 5 })
    // As Vite does when it writes its cache
    mkdirSync(join(place.folder, 'frontend/node_modules/.vite/deps'), { recursive: true })
    await isGone(place)
    expect(existsSync(place.folder)).toBe(false)
  })

  test('leaves alone what may be of another', async () => {
    const home = newHome()
    const place = { home, folder: newFolder(home, 'mine') }
    await up(place)
    // Its name is given to another while it runs
    renameSync(join(state(home), 'mine'), join(state(home), 'moved'))
    mkdirSync(join(state(home), 'mine'))
    writeFileSync(join(state(home), 'mine/keep'), 'made up')
    // One that does not answer, and one that is no socket
    mkdirSync(join(state(home), 'silent'))
    const silent = createSilentServer().listen(join(state(home), 'silent/sock'))
    mkdirSync(join(state(home), 'file'))
    writeFileSync(join(state(home), 'file/sock'), 'made up')
    await isGone(place, true)
    const { code, out, err } = await run(place, 'ls')
    expect({ code, out }).toEqual({ code: 0, out: 'No environment is running.' })
    expect(err).toContain('silent does not answer')
    expect(readdirSync(state(home)).toSorted()).toEqual(['file', 'mine', 'silent'])
    expect(readdirSync(join(state(home), 'mine'))).toEqual(['keep'])
    silent.close()
  })

  test.each(['dev.ts', 'bin/devserver'])('leaves no process when %s is killed, and cleans up later', async (which) => {
    const home = newHome()
    const place = { home, folder: newFolder(home, `killed-${which.replace(/\W/g, '')}`) }
    const other = { home, folder: newFolder(home, 'other') }
    const [, stays] = await Promise.all([up(place), up(other)])
    const mine = join(state(home), 'not-an-environment')
    mkdirSync(mine)
    writeFileSync(join(mine, 'keep'), 'made up')
    process.kill(processOf(place.folder, which), 'SIGKILL')
    await isGone(place, true)
    expect((await run(other, 'ls')).out).toContain(stays)
    expect(readdirSync(state(home)).toSorted()).toEqual(['not-an-environment', 'other'])
    expect(readdirSync(mine)).toEqual(['keep'])
    expect(await photos(stays)).toBe(420)
    await run(other, 'down')
  })
})

// By itself, after the others: one of them could have its port for a while
describe('dev, alone', { timeout: 40_000 }, () => {
  test('starts anew at the same address, and only once for a folder', async () => {
    const home = newHome()
    const place = { home, folder: newFolder(home, `again-${ownWord}`) }
    const url = await up(place)
    expect(await up(place, 'empty')).toBe(url)
    expect(await photos(url)).toBe(0)
    const { code, err } = await run(place, 'run')
    expect(code).toBe(1)
    expect(err).toContain(url)
    expect(await photos(url)).toBe(0)
    await run(place, 'down')
    await isGone(place)
  })
})
