import type { Page } from '@playwright/test'
import type { Month, Skeleton } from '../src/api/gen/server'

// What the tests of the grid need for a list that changes under it.

/** Has the server answer with a list in which the latest month has changed: its first photos are gone, or there twice. */
export async function change(page: Page, by: number) {
  const version = '0'.repeat(32)
  let old: string | undefined
  await page.route('**/api/view/library', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as Skeleton
    const [month] = body.months
    if (month) {
      old = month.version
      const bytes = Buffer.from(month.ratios, 'base64')
      const first = month.days[0]
      if (first) first[1] += by
      if (first && first[1] <= 0) throw new Error('the first day has too few photos for this test')
      month.version = version
      month.ratios = Buffer.concat([Buffer.alloc(Math.max(by, 0), 128), bytes.subarray(Math.max(-by, 0))]).toString('base64')
    }
    await route.fulfill({ response, json: body })
  })
  await page.route(`**/api/view/library/*?v=${version}`, async (route) => {
    const response = await route.fetch({ url: route.request().url().replace(version, old ?? '') })
    const body = (await response.json()) as Month
    const lists = Object.entries(body).map(([name, list]) => {
      const added = Array.from({ length: Math.max(by, 0) }, (_, i) => (name === 'ids' ? `ffffffff-0000-4000-8000-00000000000${i}` : list[0]))
      return [name, [...added, ...list.slice(Math.max(-by, 0))]]
    })
    await route.fulfill({ response, json: Object.fromEntries(lists) })
  })
}

/** The same with more photos, which have pictures. */
export async function add(page: Page, count: number) {
  const picture = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
  await page.route(/\/ffffffff-/, (route) => route.fulfill({ contentType: 'image/gif', body: picture }))
  await change(page, count)
}

/** Has the server answer with a list that has no photos any more. */
export const leaveNone = (page: Page) =>
  page.route('**/api/view/library', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as Skeleton
    await route.fulfill({ response, json: { ...body, months: [] } })
  })

/** Has the server answer with a list of so many photos, the latest there are. */
export async function leaveFirst(page: Page, count: number) {
  const version = '1'.repeat(32)
  let old = ''
  await page.route('**/api/view/library', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as Skeleton
    const [month] = body.months
    if (!month) throw new Error('there are no photos')
    old = month.version
    let left = count
    const days = month.days.flatMap((day) => {
      const some = Math.min(left, day[1])
      left -= some
      return some > 0 ? [day.with(1, some)] : []
    })
    if (left > 0) throw new Error('the latest month has too few photos for this test')
    const first = { ...month, version, ratios: Buffer.from(month.ratios, 'base64').subarray(0, count).toString('base64'), days }
    await route.fulfill({ response, json: { ...body, months: [first] } })
  })
  await page.route(`**/api/view/library/*?v=${version}`, async (route) => {
    const response = await route.fetch({ url: route.request().url().replace(version, old) })
    const body = (await response.json()) as Month
    await route.fulfill({ response, json: Object.fromEntries(Object.entries(body).map(([name, list]) => [name, list.slice(0, count)])) })
  })
}

/** Has the page told that it was hidden and shown again, which reads the list anew. */
export const comeBack = (page: Page) =>
  page.evaluate(() => {
    for (const state of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    }
  })
