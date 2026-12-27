import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, rmdirSync, rmSync, statSync } from 'node:fs'
import { createServer as createHTTPServer, type ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import type { ViteDevServer } from 'vite'
import type { PhotoSet } from './photos.ts'
import { claim, inUse, portsOf, remove, state, type Environment } from './registry.ts'

/**
 * What stands for the token of the URL. It stays the same, so that an open
 * page finds its way back after a restart, and it keeps nothing secret: the
 * photos are made up, and only this machine can connect.
 */
const base = '/made-up-token/'

/** How long the server may take to end before it is killed. It gives requests 5 seconds. */
const patience = 10_000

/**
 * Runs the environment of a folder in this process until it is told to stop,
 * and gives its address. It is Vite, which serves the UI from its sources,
 * and as a child the server of the browser tests, which Vite passes the API
 * on to. That server has photos of its own making and can be told nothing but
 * which, so there is no way from here to a real Immich.
 */
export async function start(folder: string, photos: PhotoSet): Promise<string> {
  let vite: ViteDevServer | undefined
  let server: ChildProcess | undefined
  let name: string | undefined
  let stopping = false
  const waiting: ServerResponse[] = []

  /** Every way to end comes through here, but for being killed. */
  const stop = async (code: number, isOurs = true) => {
    if (stopping) return
    stopping = true
    // First, and at once: Vite also ends the process on SIGTERM, in the middle
    // of what follows, unless it is closing already
    await Promise.race([vite?.close(), new Promise((resolve) => setTimeout(resolve, patience))])
    if (server) await endServer(server)
    // What is under the name may be another's by now
    if (name && isOurs) remove(name)
    if (!existsSync(import.meta.filename)) removeCache(join(folder, 'frontend/node_modules/.vite'))
    await Promise.all(waiting.map((answer) => new Promise<void>((resolve) => answer.end(resolve).on('close', resolve))))
    process.exit(code)
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void stop(0))

  try {
    const about: Environment = { folder, photos }
    const control = createHTTPServer((asked, answer) => {
      if (asked.method === 'GET') {
        answer.end(JSON.stringify(about))
        return
      }
      if (asked.method !== 'DELETE') {
        answer.writeHead(405).end()
        return
      }
      waiting.push(answer)
      void stop(0)
    })
    // Before anything else is started, so that whatever happens then is
    // cleaned up by the next command
    name = await claim(folder, control)
    watch(join(state, name, 'sock'), stop)

    const temporary = join(state, name, 'tmp')
    mkdirSync(temporary, { recursive: true })
    server = spawn(join(folder, 'bin/devserver'), {
      cwd: '/',
      env: { TMPDIR: temporary },
      stdio: ['pipe', 'pipe', 'inherit'],
      // Ctrl-C would reach it too, and end it before it has cleaned up. It
      // ends when its standard input does, however this process ends
      detached: true,
    })
    const api = await addressOf(server, photos)
    server.on('exit', () => {
      if (!stopping) console.error('dev: the server ended')
      void stop(1)
    })
    const port = await serve(join(folder, 'frontend'), name, api, (made) => (vite = made))
    about.url = `http://${name}.minifoto.localhost:${port}/`
    return about.url
  } catch (error) {
    if (!stopping) console.error(`dev: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
    await stop(1)
    // Something else is stopping it already, and ends the process
    return new Promise(() => {})
  }
}

/**
 * Ends the environment when its folder is gone, or its socket is no longer
 * there or its own. This file tells whether the folder is there: Vite makes
 * the folder itself again when it writes its cache. It has to be missing
 * twice, because Git takes a file away for a moment to put another there.
 */
function watch(socket: string, stop: (code: number, isOurs?: boolean) => Promise<void>) {
  const inode = () => statSync(socket, { throwIfNoEntry: false })?.ino
  const was = inode()
  let missing = 0
  setInterval(() => {
    missing = existsSync(import.meta.filename) ? 0 : missing + 1
    if (was === undefined || inode() !== was) void stop(1, false)
    else if (missing > 1) void stop(0)
  }, 2000).unref()
}

/** Removes the cache that Vite wrote after the folder was gone, and the directories it made for it. */
function removeCache(cache: string) {
  rmSync(cache, { recursive: true, force: true, maxRetries: 5 })
  try {
    // node_modules, frontend and the folder. One that has anything else in it
    // stays, and those above it
    for (let i = 0, at = dirname(cache); i < 3; i++, at = dirname(at)) rmdirSync(at)
  } catch {}
}

/** Tells the server which photos to have, and gives the address it answers with. */
async function addressOf(server: ChildProcess, photos: PhotoSet): Promise<URL> {
  const { stdin, stdout } = server
  if (!stdin || !stdout) throw new Error('the server has no pipes')
  // It ended before it read the name, which is noticed below
  stdin.on('error', () => {})
  stdin.write(`${photos}\n`)
  const [line] = (await Promise.race([
    once(createInterface({ input: stdout }), 'line'),
    once(server, 'exit').then(() => {
      throw new Error('the server ended before it was ready')
    }),
  ])) as [string]
  const url = new URL((JSON.parse(line) as { url: string }).url)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new Error('the server is not on this machine')
  return url
}

async function endServer(server: ChildProcess) {
  if (server.pid === undefined || server.exitCode !== null || server.signalCode !== null) return
  const ended = once(server, 'exit')
  const late = setTimeout(() => server.kill('SIGKILL'), patience)
  server.stdin?.end()
  await ended
  clearTimeout(late)
}

/** Serves the UI on the first port that is free, and gives the port. It tells of each server before that one listens. */
async function serve(root: string, name: string, api: URL, made: (vite: ViteDevServer) => void): Promise<number> {
  const { createServer } = await import('vite')
  for (const port of portsOf(name)) {
    if (await inUse(port)) continue
    const vite = await createServer({
      root,
      configFile: join(root, 'vite.config.ts'),
      base,
      // No .env is read, wherever it is
      envDir: false,
      clearScreen: false,
      server: {
        // This machine only. Vite refuses other names than localhost by itself
        host: '127.0.0.1',
        port,
        strictPort: true,
        fs: { allow: [root] },
        headers: { 'Referrer-Policy': 'no-referrer' },
        proxy: {
          [`${base}api/`]: { target: api.origin, rewrite: (path) => api.pathname + path.slice(base.length) },
        },
      },
      // The real server puts it into the page, and the UI finds the API and
      // its own pages by it
      plugins: [{ name: 'base', transformIndexHtml: () => [{ tag: 'base', attrs: { href: base }, injectTo: 'head-prepend' }] }],
    })
    made(vite)
    try {
      await vite.listen()
      return port
    } catch (error) {
      await vite.close()
      // Another one was faster
      if (!String(error).includes('already in use')) throw error
    }
  }
  throw new Error('no port from 24000 to 24999 is free')
}
