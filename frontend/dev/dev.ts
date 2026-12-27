// Environments for development: the UI of this worktree, served from its
// sources, with made-up photos. mise.toml has the commands.
//
//	node dev/dev.ts run|up [empty|ordinary|plain|large]
//	node dev/dev.ts down
//	node dev/dev.ts ls
//
// The name of a set of photos is all that can be given. There is no way to
// name an Immich, a key or a directory, and none may be added: what is served
// here must never be the real photos.

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { photoSets, type PhotoSet } from './photos.ts'
import { end, running, state } from './registry.ts'

// Whatever else is set stays out, also of Vite and of what is started from here
for (const name of Object.keys(process.env)) if (!['HOME', 'PATH', 'TERM'].includes(name)) delete process.env[name]

const folder = realpathSync(dirname(dirname(import.meta.dirname)))

const say = (line: string) => void process.stdout.write(`${line}\n`)

/** The environment of this folder, if it runs. */
async function own() {
  return [...(await running())].find(([, e]) => e.folder === folder)
}

function setOf(args: string[]): PhotoSet {
  const [name = 'ordinary', ...more] = args
  const set = photoSets.find((s) => s === name)
  // What was given is not repeated: it may be something that was not meant to
  // be shown
  if (!set || more.length > 0) throw new Error(`want one of ${photoSets.join(', ')}`)
  return set
}

/** Runs the environment here, until it is stopped. */
async function run(photos: PhotoSet) {
  const already = await own()
  if (already) throw new Error(`it is running at ${already[1].url ?? already[0]}. Stop it with mise run dev:down`)
  // A worktree that a process works in is not removed by the tools that do that
  process.chdir('/')
  // Whoever started this in the background has given up on it
  let isReady = false
  process.on('disconnect', () => {
    if (!isReady) process.kill(process.pid, 'SIGTERM')
  })
  const { start } = await import('./environment.ts')
  const url = await start(folder, photos)
  isReady = true
  if (process.send) process.send(url)
  else say(url)
}

/** Runs the environment in the background, in place of the one there is. */
async function up(photos: PhotoSet) {
  const already = await own()
  if (already) await end(already[0])
  mkdirSync(state, { recursive: true, mode: 0o700 })
  const log = join(state, `starting-${process.pid}.log`)
  const out = openSync(log, 'w', 0o600)
  const child = spawn(process.execPath, [import.meta.filename, 'run', photos], {
    cwd: '/',
    detached: true,
    stdio: ['ignore', out, out, 'ipc'],
  })
  const url = await Promise.race([once(child, 'message').then(([m]) => String(m)), once(child, 'exit').then(() => undefined)])
  if (url === undefined) {
    const said = readFileSync(log, 'utf8').trim()
    rmSync(log)
    throw new Error(`it did not start\n${said || 'it was stopped'}`)
  }
  renameSync(log, join(state, new URL(url).hostname.replace(/\..*/, ''), 'log'))
  child.disconnect()
  child.unref()
  say(url)
}

async function down() {
  const found = await own()
  if (!found) return say('No environment of this folder is running.')
  await end(found[0])
  say(`Stopped ${found[1].url ?? found[0]}`)
}

async function ls() {
  const rows = [...(await running())].map(([name, e]) => [e.url ?? `${name} (starting)`, e.photos, e.folder])
  if (rows.length === 0) return say('No environment is running.')
  const wide = [0, 1].map((i) => Math.max(...rows.map((r) => r[i]?.length ?? 0)))
  for (const row of rows) say(row.map((cell, i) => cell.padEnd(wide[i] ?? 0)).join('  '))
}

try {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'run') await run(setOf(args))
  else if (command === 'up') await up(setOf(args))
  else if (command === 'down' && args.length === 0) await down()
  else if (command === 'ls' && args.length === 0) await ls()
  else throw new Error('want run, up, down or ls. Only run and up take the name of a set of photos')
} catch (error) {
  console.error(`dev: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
