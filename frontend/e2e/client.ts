import type { Page } from '@playwright/test'
import type { Skeleton } from '../src/api/gen/server'
import { expect, test as base } from './fixture'
import { openWith, scriptOf } from './script'

type Client = typeof import('../src/api/client')

/** No page shows photos so far, so the tests load client.ts into one by itself. */
export const test = base.extend<{ client: Page }, { script: string }>({
  // oxlint-disable-next-line no-empty-pattern -- Playwright wants the pattern
  script: [async ({}, provide) => provide(await scriptOf('api/client.ts')), { scope: 'worker' }],
  /** A page with client.ts in it, as window.client. */
  client: async ({ page, script, server }, provide) => {
    await openWith(page, server, 'client', script)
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
