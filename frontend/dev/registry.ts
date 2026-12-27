import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { request, type Server } from 'node:http'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import type { PhotoSet } from './photos.ts'

// Which environments there are. Each has a directory here with a socket in it
// that it answers on, and it is running if it does. No process is known by
// its number: a number is used again, and stopping one could hit a stranger.

/** What an environment says of itself. */
export type Environment = {
  folder: string
  photos: PhotoSet
  /** Where it is opened, once it can be. */
  url?: string
}

/** The one place outside the worktree that is written to. The real server has nothing in it. */
export const state = join(homedir(), '.local/state/minifoto-dev')

const socketOf = (name: string) => join(state, name, 'sock')

/** macOS takes no longer path for a socket. Node.js would only say that it is invalid. */
const longestSocket = 103

/** What the environment of a folder is named, and what if another folder has that name. */
export function namesOf(folder: string): [string, string] {
  const name =
    basename(folder)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-/, '')
      .slice(0, 40)
      .replace(/-$/, '') || 'minifoto'
  return [name, `${name}-${createHash('sha256').update(folder).digest('hex').slice(0, 4)}`]
}

/** The ports a name tries, in order: always the same, so that an address stays what it was. */
export function portsOf(name: string): number[] {
  const first = createHash('sha256').update(name).digest().readUInt32BE() % 1000
  return Array.from({ length: 1000 }, (_, i) => 24000 + ((first + i) % 1000))
}

/**
 * Whether something answers on a port, by either address of this machine.
 * Listening alone would not tell: macOS lets a program have 127.0.0.1 while
 * another has every address.
 */
export async function inUse(port: number): Promise<boolean> {
  const answers = (host: string) =>
    new Promise<boolean>((resolve) => {
      const socket = connect({ host, port, timeout: 1000 })
      const say = (is: boolean) => {
        socket.destroy()
        resolve(is)
      }
      socket
        .on('connect', () => say(true))
        .on('timeout', () => say(true))
        .on('error', () => say(false))
    })
  return (await Promise.all([answers('127.0.0.1'), answers('::1')])).includes(true)
}

function send(name: string, method: 'GET' | 'DELETE', timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const asking = request({ socketPath: socketOf(name), method, timeout }, (answer) => {
      let body = ''
      answer.setEncoding('utf8').on('data', (s: string) => (body += s))
      answer.on('end', () => resolve(body)).on('error', reject)
    })
    asking.on('timeout', () => asking.destroy(new Error(`the environment ${name} does not answer`)))
    asking.on('error', reject).end()
  })
}

/** Ends an environment, and comes back when all of it has ended. */
export async function end(name: string) {
  await send(name, 'DELETE', 30_000)
}

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** What an environment says of itself, or nothing if it has ended without cleaning up. */
async function ask(name: string): Promise<Environment | undefined> {
  // Twice, because one that is just starting has its socket for a moment
  // before it listens on it
  for (const pause of [0, 300]) {
    await wait(pause)
    try {
      return JSON.parse(await send(name, 'GET', 5000)) as Environment
    } catch (error) {
      if (codeOf(error) !== 'ECONNREFUSED') throw error
    }
  }
  return undefined
}

/**
 * The environments that run, by name. What is left of one that could not
 * clean up, because it was killed or the machine went down, is removed: only
 * a socket that nobody listens on any more refuses. Any other failure leaves
 * everything where it is.
 */
export async function running(): Promise<Map<string, Environment>> {
  const found = new Map<string, Environment>()
  if (!existsSync(state)) return found
  const entries = readdirSync(state)
  for (const log of entries.filter((entry) => /^starting-\d+\.log$/.test(entry))) {
    // Of a start that was broken off. None takes this long
    const written = statSync(join(state, log), { throwIfNoEntry: false })?.mtimeMs ?? Date.now()
    if (Date.now() - written > 600_000) rmSync(join(state, log), { force: true })
  }
  // Linux says of anything else in that place that it refuses
  const names = entries.filter((name) => statSync(socketOf(name), { throwIfNoEntry: false })?.isSocket())
  await Promise.all(
    names.map(async (name) => {
      try {
        const environment = await ask(name)
        if (environment) found.set(name, environment)
        else remove(name)
      } catch (error) {
        // Unless it ended just now
        if (existsSync(socketOf(name))) console.error(`dev: ${(error as Error).message}`)
      }
    }),
  )
  return new Map([...found].toSorted(([a], [b]) => a.localeCompare(b)))
}

/** Removes the directory of an environment. The server may still be taking its own files out of it. */
export function remove(name: string) {
  rmSync(join(state, name), { recursive: true, force: true, maxRetries: 5 })
}

/** Has the server listen on the socket of the first name that is free, and gives the name. */
export async function claim(folder: string, server: Server): Promise<string> {
  for (const name of namesOf(folder)) {
    const socket = socketOf(name)
    if (Buffer.byteLength(socket) > longestSocket) throw new Error(`the path is too long for a socket: ${socket}`)
    mkdirSync(join(state, name), { recursive: true, mode: 0o700 })
    try {
      await listen(server, socket)
      return name
    } catch (error) {
      // macOS says EEXIST when two ask for it at the same time
      if (!['EADDRINUSE', 'EEXIST'].includes(codeOf(error) ?? '')) throw error
    }
    const other = (await running()).get(name)
    if (other?.folder === folder) throw new Error('an environment of this folder is being started already')
  }
  throw new Error(`the names ${namesOf(folder).join(' and ')} are taken`)
}

function listen(server: Server, socket: string) {
  return new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(socket, () => {
      server.off('error', reject)
      resolve()
    })
  })
}
