import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { test as base, expect } from '@playwright/test'
import type { PhotoSet } from '../dev/photos'
import type { Skeleton } from '../src/api/gen/server'
import type { Messages } from '../src/messages/en'
import { pickLanguage, wordsOf } from '../src/messages/pick'

const program = fileURLToPath(new URL('../../bin/e2eserver', import.meta.url))

/** A map with one layer of its own data, which only MapLibre's worker can cut into tiles. */
const mapStyle = {
  version: 8,
  sources: {
    land: {
      type: 'geojson',
      data: {
        type: 'Feature',
        properties: {},
        geometry: { type: 'Polygon', coordinates: [[[-179, -80], [179, -80], [179, 80], [-179, 80], [-179, -80]]] },
      },
    },
  },
  layers: [{ id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': '#ff0000' } }],
}

/**
 * Tests get a server of their own for each worker, with made-up photos in a
 * temporary directory, and never one from outside: a test must not be able to
 * reach the real photos. Nothing goes out to the internet either.
 */
export const test = base.extend<{ problems: string[]; words: Messages }, { photos: PhotoSet; server: string }>({
  /** The photos of the server. Choose others with test.use. */
  photos: ['ordinary', { scope: 'worker', option: true }],
  server: [
    async ({ photos }, provide) => {
      const child = spawn(program, { stdio: ['pipe', 'pipe', 'inherit'], env: {} })
      child.stdin.write(`${photos}\n`)
      const [line] = (await Promise.race([
        once(createInterface({ input: child.stdout }), 'line'),
        once(child, 'exit').then(() => {
          throw new Error('e2eserver ended before it was ready')
        }),
      ])) as [string]
      const { url } = JSON.parse(line) as { url: string }
      // A page that asks before the server has read its photos asks again only seconds later
      const isReady = async () => ((await (await fetch(`${url}api/view/library`)).json()) as Skeleton).ready
      for (const end = Date.now() + 20_000; !(await isReady()); await new Promise((done) => setTimeout(done, 50))) {
        if (Date.now() > end) throw new Error('e2eserver did not read its photos')
      }
      await provide(url)
      const exited = once(child, 'exit')
      child.stdin.end()
      await exited
    },
    { scope: 'worker' },
  ],
  /** The words on the screen, in the language the test runs in. */
  words: async ({ locale }, provide) => provide(wordsOf(pickLanguage([locale ?? 'en']))),
  baseURL: async ({ server }, provide) => provide(server),
  /** What went wrong in the page. Every test ends by finding none. */
  problems: [
    async ({ context, page, server }, provide) => {
      const problems: string[] = []
      const origin = new URL(server).origin
      await context.route(
        (url) => url.origin !== origin && url.protocol.startsWith('http'),
        async (route) => {
          // The address of the page holds the token, so nobody outside may be
          // told where a request comes from
          if ((await route.request().allHeaders())['referer']) problems.push(`a referer goes to ${route.request().url()}`)
          if (route.request().url() === 'https://tiles.openfreemap.org/styles/positron') {
            return route.fulfill({ json: mapStyle, headers: { 'access-control-allow-origin': '*' } })
          }
          problems.push(`request to ${route.request().url()}`)
          return route.abort()
        },
      )
      page.on('pageerror', (e) => problems.push(`error: ${e.message}`))
      page.on('console', (m) => {
        if (m.type() === 'error') problems.push(`console: ${m.text()}`)
      })
      await provide(problems)
      expect(problems).toEqual([])
    },
    { auto: true },
  ],
})

/** Takes the problems a test brings about on purpose out of those that fail it. */
export function leaveOut(problems: string[], expected: string) {
  problems.splice(0, problems.length, ...problems.filter((p) => p !== expected))
}

export { expect }
