import type { Page } from '@playwright/test'
import { build } from 'vite'
import { fileURLToPath } from 'node:url'
import type { Skeleton } from '../src/api/gen/server'
import { expect, test as base } from './fixture'

type Client = typeof import('../src/api/client')

/**
 * No page shows photos so far, so the tests load client.ts into one by
 * itself. It is the same code, in a real browser and with a real server.
 */
export const test = base.extend<{ client: Page }, { script: string }>({
  script: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright wants the pattern
    async ({}, provide) => {
      const src = fileURLToPath(new URL('../src', import.meta.url))
      const made = await build({
        configFile: false,
        logLevel: 'error',
        resolve: { alias: { '@': src } },
        build: { write: false, lib: { entry: `${src}/api/client.ts`, formats: ['es'] } },
      })
      const [first] = Array.isArray(made) ? made : []
      const [file] = first?.output ?? []
      if (!file) throw new Error('client.ts was not built')
      await provide(file.code)
    },
    { scope: 'worker' },
  ],
  /** A page with client.ts in it, as window.client. */
  client: async ({ page, script, server }, provide) => {
    await page.route(`${server}assets/client.js`, (route) => route.fulfill({ contentType: 'text/javascript', body: script }))
    await page.goto('./')
    await page.evaluate(async (url) => {
      Object.assign(window, { client: await import(url) })
    }, `${server}assets/client.js`)
    await provide(page)
  },
})

declare global {
  interface Window {
    client: Client
    /** The builds onAnotherBuild told of. */
    told: string[]
  }
}

/** Waits until the server has read the list. */
export async function skeletonOf(page: Page, key: string): Promise<Skeleton> {
  let found: Skeleton | undefined
  await expect(async () => {
    found = await page.evaluate((k) => window.client.skeleton(k as 'library'), key)
    expect(found).toBeDefined()
  }).toPass()
  if (!found) throw new Error('no skeleton')
  return found
}
