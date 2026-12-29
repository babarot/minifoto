import type { Page } from '@playwright/test'
import { expect, leaveOut, test } from './fixture'

/**
 * Lets the time of the page go by until something holds, instead of waiting
 * for what is tried again. In between, a slow server has to have the time to
 * answer: each time brings the end of what is asked nearer.
 */
const inTime = (page: Page, holds: () => Promise<void>) =>
  expect(async () => {
    await page.clock.fastForward(5000)
    await holds()
  }).toPass()

const region = (page: Page, name: string) => page.getByRole('region', { name, exact: true })

test('the photos are there by date, each with a name, to the last one', async ({ page, words }) => {
  await page.goto('./')
  const list = region(page, words.photoCount(420))
  const photos = list.getByRole('button', { name: new RegExp(`^(${words.photo}|${words.video}).*20\\d\\d`) })
  await expect(photos.first()).toBeInViewport()
  await expect(photos.first().locator('img')).toHaveJSProperty('complete', true)
  await expect(list.getByRole('button', { name: new RegExp(`^${words.photo}.*2021`) }).first()).toBeVisible()
  // Only those near the screen are in the page
  expect(await list.getByRole('button').count()).toBeLessThan(200)

  await list.focus()
  await page.keyboard.press('End')
  await expect(list.getByRole('button', { name: /2020/ }).last()).toBeInViewport({ ratio: 0.9 })
  await expect.poll(() => list.evaluate((e) => Math.ceil(e.scrollTop + e.clientHeight) >= e.scrollHeight)).toBe(true)
  await page.keyboard.press('Home')
  await expect.poll(() => list.evaluate((e) => e.scrollTop)).toBe(0)
  await expect(page.getByRole('status')).toBeEmpty()
})

test('a favorite and the length of a video are named and shown', async ({ page, words }) => {
  await page.goto('./')
  const list = region(page, words.photoCount(420))
  const video = list.getByRole('button', { name: new RegExp(`^${words.video}`) }).first()
  await expect(async () => {
    if ((await video.count()) === 0) await list.evaluate((e) => e.scrollBy(0, e.clientHeight))
    await expect(video).toBeAttached({ timeout: 200 })
  }).toPass()
  // Another one is the first when a month above it comes
  await expect(async () => {
    const length = /\d+:\d\d/.exec((await video.getAttribute('aria-label', { timeout: 1000 })) ?? '')?.[0] ?? 'none'
    await expect(video.getByText(length, { exact: true })).toBeVisible({ timeout: 1000 })
  }).toPass()
  const favorite = list.getByRole('button', { name: new RegExp(`${words.favorite}$`) }).first()
  await expect(async () => {
    if ((await favorite.count()) === 0) await list.evaluate((e) => e.scrollBy(0, e.clientHeight))
    await expect(favorite).toBeAttached({ timeout: 200 })
  }).toPass()
  await expect(favorite.locator('svg')).toBeVisible()
})

test('a list that is still to be read says so, and then has its photos', async ({ page, words }) => {
  await page.clock.install()
  let ready = false
  await page.route('**/api/view/library', (route) =>
    ready ? route.continue() : route.fulfill({ json: { ready: false, pictures: '0', months: [] } }),
  )
  await page.goto('./')
  // Not at once: usually the photos are there sooner
  await expect(page.getByRole('status')).toHaveText(words.loadingPhotos)
  await expect(page.getByRole('status')).toBeVisible()
  ready = true
  await inTime(page, () => expect(region(page, words.photoCount(420))).toBeVisible({ timeout: 1000 }))
  await expect(page.getByRole('status')).toBeEmpty()
})

test('a list that cannot be read says so, without photos and over them', async ({ page, words, problems }) => {
  await page.clock.install()
  let broken: 'skeleton' | 'months' | undefined = 'skeleton'
  await page.route('**/api/view/library', (route) => (broken === 'skeleton' ? route.abort() : route.continue()))
  await page.route('**/api/view/library/*', (route) => (broken ? route.abort() : route.continue()))
  await page.goto('./')
  const status = page.getByRole('status')
  await inTime(page, () => expect(status).toHaveText(words.cannotLoadPhotos, { timeout: 1000 }))
  await expect(status).toBeInViewport({ ratio: 1 })
  broken = 'months'
  await inTime(page, () => expect(region(page, words.photoCount(420))).toBeVisible({ timeout: 1000 }))
  await inTime(page, () => expect(status).toHaveText(words.cannotLoadPhotos, { timeout: 1000 }))
  await expect(status).toBeInViewport({ ratio: 1 })
  // Nor do the tabs lie over it
  const tabs = await page.getByRole('navigation').boundingBox()
  const said = await status.boundingBox()
  if (!tabs || !said) throw new Error('no tabs or no status')
  expect(said.y + said.height <= tabs.y || said.y >= tabs.y + tabs.height).toBe(true)
  broken = undefined
  await inTime(page, () => expect(status).toBeEmpty({ timeout: 1000 }))
  leaveOut(problems, 'console: Failed to load resource: net::ERR_FAILED')
})
