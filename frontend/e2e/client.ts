import type { Page } from '@playwright/test'
import type { Skeleton } from '../src/api/gen/server'
import { expect, test as base } from './fixture'
import { openQuiet, putInto, scriptOf, type Script } from './script'

type Client = typeof import('../src/api/client')

/** What client.ts does is tried by itself, in a page that does not use it. */
export const test = base.extend<{ client: Page }, { script: Script }>({
  // oxlint-disable-next-line no-empty-pattern -- Playwright wants the pattern
  script: [async ({}, provide) => provide(await scriptOf('api/client.ts')), { scope: 'worker' }],
  /** A page with client.ts in it, as window.client. */
  client: async ({ page, script, server }, provide) => {
    await openQuiet(page)
    await putInto(page, server, 'client', script)
    await provide(page)
  },
})

declare global {
  interface Window {
    client: Client
    /** The builds onAnotherBuild told of. */
    told: string[]
    /** The answers of the server to what its build is. */
    asking: Promise<Response>[]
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
