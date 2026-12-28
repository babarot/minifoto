import type { Page } from '@playwright/test'
import { expect, leaveOut, test as base } from './fixture'
import { openQuiet, putInto, scriptOf, type Script } from './script'

type Store = typeof import('../src/photos')

declare global {
  interface Window {
    store: Store
    /** How often the list was another. */
    lists: number
  }
}

/** The store is tried by itself, in a page that does not use it. */
const test = base.extend<{ store: Page; asked: string[] }, { script: Script }>({
  // oxlint-disable-next-line no-empty-pattern -- Playwright wants the pattern
  script: [async ({}, provide) => provide(await scriptOf('photos/index.ts')), { scope: 'worker' }],
  /** What the page asked the API for, from after /view/library. */
  asked: async ({ page }, provide) => {
    const asked: string[] = []
    page.on('request', (r) => {
      const [, rest] = r.url().split('/api/view/library')
      if (rest !== undefined) asked.push(rest)
    })
    await provide(asked)
  },
  /** A page with the store in it, as window.store. */
  store: async ({ page, script, server }, provide) => {
    await openQuiet(page)
    await putInto(page, server, 'store', script)
    await provide(page)
  },
})

/** Watches the library. */
const open = (page: Page) =>
  page.evaluate(() => {
    window.lists = 0
    window.store.photos.view('library').watch((change) => {
      if (change) window.lists++
    })
  })

/** How many photos the list has, and how many of them are there, each with an ID of its own. */
const counts = (page: Page) =>
  page.evaluate(() => {
    const view = window.store.photos.view('library')
    const { list } = view.state()
    const ids = new Set<string>()
    list?.bones.forEach((_, i) => {
      const photos = view.photos(i)
      for (let k = 0; k < (photos?.count ?? 0); k++) ids.add(photos?.id(k) ?? '')
    })
    return [list?.count, ids.size]
  })

/** Waits until every photo is there. The months are read one after the other, which can take long. */
const everyPhoto = (page: Page) => expect.poll(() => counts(page), { timeout: 20_000 }).toEqual([420, 420])

test('every photo is read from the server, and its picture is there', async ({ store }) => {
  await open(store)
  await everyPhoto(store)
  const width = await store.evaluate(async () => {
    const image = new Image()
    image.src = window.store.photos.view('library').picture('thumb', 419) ?? ''
    await image.decode()
    return image.naturalWidth
  })
  expect(width).toBeGreaterThan(0)
})

test('a month in an old version has the skeleton read again', async ({ store, asked, problems }) => {
  let first = true
  await store.route('**/api/view/library', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    // Until the server has read the list there are no months
    if (first && body.ready) {
      first = false
      body.months[0].version = '0'.repeat(32)
    }
    await route.fulfill({ response, json: body })
  })
  await open(store)
  await everyPhoto(store)
  expect(first).toBe(false)
  expect(asked.filter((a) => a.endsWith(`?v=${'0'.repeat(32)}`))).toHaveLength(1)
  expect(await store.evaluate(() => window.lists)).toBe(1)
  leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 409 (Conflict)')
})

test('a page that is shown again reads the skeleton, and no month that is the same', async ({ store, asked }) => {
  await open(store)
  await everyPhoto(store)
  asked.length = 0
  // Playwright cannot hide a page, so the page is told that it is
  const show = (state: string) =>
    store.evaluate((s) => {
      Object.defineProperty(document, 'visibilityState', { value: s, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    }, state)
  await show('hidden')
  const answered = store.waitForResponse('**/api/view/library')
  await show('visible')
  await (await answered).finished()
  await store.evaluate(() => new Promise((done) => setTimeout(done, 200)))
  expect(asked).toEqual([''])
  expect(await store.evaluate(() => window.lists)).toBe(0)
})
