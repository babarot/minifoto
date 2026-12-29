import type { Page } from '@playwright/test'
import { centerOf, isBare, play, press, settled } from './closeup'
import { expect, leaveOut, test } from './fixture'
import { large, middle, shows, viewer } from './viewer'
import { about, goesOn, hold, openVideo, videos } from './video'

// When a video does not play.

const button = (page: Page, name: string) => viewer(page).getByRole('button', { name, exact: true })

for (const [what, answer, said, logged] of [
  ['is not made yet', { status: 404, json: { code: 'no_picture' } }, 'videoNotReady', 'the server responded with a status of 404 (Not Found)'],
  ['is of a kind this browser cannot play', { status: 200, contentType: 'video/quicktime', body: 'made up' }, 'cannotPlay', ''],
  ['cannot be had from Immich', { status: 502, json: { code: 'immich_failed' } }, 'cannotLoadVideo', 'the server responded with a status of 502 (Bad Gateway)'],
] as const) {
  test(`one that ${what} says so, keeps its picture, and can be tried again`, async ({ page, words, problems }) => {
    const heads: string[] = []
    await page.route(videos, (route) => {
      if (route.request().method() === 'HEAD') heads.push(route.request().url())
      return route.fulfill(answer)
    })
    const { photos, at } = await openVideo(page, words)
    await expect(viewer(page).getByRole('alert')).toHaveText(words[said])
    // Asked once why, and not again and again
    expect(heads).toHaveLength(1)
    await expect(page.locator('video')).toHaveCount(0)
    await expect.poll(async () => (await middle(page)).long).toBe(large)
    await page.unroute(videos)
    await button(page, words.play).click()
    await goesOn(page)
    await expect(viewer(page).getByRole('alert')).toHaveCount(0)
    await page.keyboard.press('ArrowRight')
    await shows(page, photos[at + 1])
    expect(heads).toHaveLength(1)
    if (logged) leaveOut(problems, `console: Failed to load resource: ${logged}`)
  })
}

test('without a connection it says so, and the keys still go on', async ({ page, words, problems }) => {
  const held = await hold(page)
  const { photos, at } = await openVideo(page, words)
  await expect.poll(() => held.asked.length).toBeGreaterThan(0)
  // The slider has the focus, and goes when the words come
  await viewer(page).getByRole('slider').focus()
  await page.unroute(videos)
  await page.route(videos, (route) => route.abort())
  await button(page, words.pause).click()
  await page.keyboard.press('ArrowRight')
  await shows(page, photos[at + 1])
  await page.keyboard.press('ArrowLeft')
  await expect(viewer(page).getByRole('alert')).toHaveText(words.cannotLoadVideo)
  await page.keyboard.press('ArrowRight')
  await shows(page, photos[at + 1])
  leaveOut(problems, 'console: Failed to load resource: net::ERR_FAILED')
})

test('when the words take the place of the slider, the keys still go on', async ({ page, words, problems }) => {
  let fail = () => {}
  await page.route(videos, async (route) => {
    if (route.request().method() !== 'HEAD') await new Promise<void>((done) => (fail = done))
    await route.fulfill({ status: 404, json: { code: 'no_picture' } })
  })
  const { photos, at } = await openVideo(page, words)
  await viewer(page).getByRole('slider').focus()
  await expect(async () => {
    fail()
    await expect(viewer(page).getByRole('alert')).toHaveText(words.videoNotReady, { timeout: 500 })
  }).toPass()
  await page.keyboard.press('ArrowRight')
  await shows(page, photos[at + 1])
  leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 404 (Not Found)')
})

test('while its buttons are hidden, a failure brings them back', async ({ page, words, problems }) => {
  let answer = () => {}
  const answers = new Promise<void>((done) => (answer = done))
  await page.route(videos, async (route) => {
    await answers
    await route.fulfill({ status: 404, json: { code: 'no_picture' } })
  })
  await openVideo(page, words)
  await settled(page)
  await play(page, press(centerOf(page)))
  // They take a while to go
  await expect(button(page, words.pause)).toHaveCount(0)
  answer()
  await expect.poll(() => isBare(page)).toBe(false)
  await expect(viewer(page).getByRole('alert')).toBeVisible()
  await expect(viewer(page).getByRole('alert')).toHaveText(words.videoNotReady)
  await expect(button(page, words.play)).toBeVisible()
  await play(page, press(centerOf(page)))
  await expect.poll(() => isBare(page)).toBe(true)
  leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 404 (Not Found)')
})

test('one that does not come for long says that it is loading', async ({ page, words }) => {
  await hold(page)
  await openVideo(page, words)
  await expect(viewer(page).getByText(words.loading, { exact: true })).toBeVisible()
  await expect.poll(async () => (await middle(page)).long).toBe(large)
  await expect(button(page, words.pause)).toBeVisible()
})

/** Has the browser refuse to play what would sound, or anything, until it is let. */
const refuse = (page: Page, what: 'sound' | 'all') =>
  page.addInitScript((which) => {
    const own = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      const mayPlay = document.documentElement.dataset['may'] === 'yes' || (which === 'sound' && this.muted)
      return mayPlay ? own.call(this) : Promise.reject(new DOMException('made up', 'NotAllowedError'))
    }
  }, what)

test('refused by the browser, it can be played by its button', async ({ page, words }) => {
  await refuse(page, 'all')
  await openVideo(page, words)
  const start = button(page, words.play)
  await expect(start).toBeVisible()
  await expect(viewer(page).getByRole('alert')).toHaveCount(0)
  await page.evaluate(() => void (document.documentElement.dataset['may'] = 'yes'))
  await start.click()
  await goesOn(page)
})

test('refused with sound, it plays without', async ({ page, words }) => {
  await refuse(page, 'sound')
  await openVideo(page, words)
  await goesOn(page)
  await button(page, words.sound).click()
  await expect(button(page, words.sound)).toHaveAttribute('aria-pressed', 'true')
  await button(page, words.pause).click()
  await button(page, words.play).click()
  await goesOn(page)
  expect((await about(page)).muted).toBe(true)
  await expect(button(page, words.sound)).toHaveAttribute('aria-pressed', 'false')
})
