import type { Page } from '@playwright/test'
import { expect, test } from './fixture'
import { isClosed, isOpen, openPhoto, shows, viewer } from './viewer'
import { about, findVideo, goesOn, hold, openVideo, show, toNextVideo, video } from './video'

// When a video is read, and when that ends.

test('the videos beside a photo are not read', async ({ page, words }) => {
  const { asked } = await hold(page)
  const { photos, at } = await findVideo(page, words)
  await openPhoto(page, at - 1)
  // The large pictures of those beside it come last of all
  await expect.poll(() => viewer(page).evaluate((e) => [...e.querySelectorAll('img')].filter((i) => Math.max(i.naturalWidth, i.naturalHeight) === 1440).length), { timeout: 15_000 }).toBeGreaterThan(2)
  expect(asked).toEqual([])
  await expect(page.locator('video')).toHaveCount(0)
  await page.keyboard.press('ArrowRight')
  await shows(page, photos[at])
  await expect.poll(() => asked.length).toBeGreaterThan(0)
})

test('passed quickly, a video is not read', async ({ page, words }) => {
  const { asked } = await hold(page)
  const { photos, at } = await findVideo(page, words)
  await openPhoto(page, at - 1)
  const passed = await viewer(page).evaluate((e) =>
    [0, 1].map(() => {
      e.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
      return e.querySelectorAll('video').length
    }),
  )
  // The first of them is the video, and it is not begun yet
  expect(passed).toEqual([0, 0])
  await shows(page, photos[at + 1])
  await isOpen(page)
  expect(asked).toEqual([])
})

for (const motion of ['no-preference', 'reduce'] as const) {
  test.describe(`with motion: ${motion}`, () => {
    test.use({ contextOptions: { reducedMotion: motion } })
    for (const [what, leave] of [
      ['gone on from', (page) => page.keyboard.press('ArrowRight')],
      ['closed', (page) => page.keyboard.press('Escape')],
      ['left by the back of the browser', (page) => page.goBack()],
      ['out of sight', (page) => show(page, false)],
    ] as [string, (page: Page) => Promise<unknown>][]) {
      test(`${what}, a video is no longer read`, async ({ page, words }) => {
        const { asked, ended } = await hold(page)
        await openVideo(page, words)
        if (motion === 'reduce') await viewer(page).getByRole('button', { name: words.play, exact: true }).click()
        await expect.poll(() => asked.length).toBeGreaterThan(0)
        expect(ended).toEqual([])
        await leave(page)
        await expect.poll(() => ended.length).toBeGreaterThan(0)
        await expect(page.locator('video')).toHaveCount(0)
      })
    }

    test('one that plays ends as well', async ({ page, words }) => {
      const { photos, at } = await openVideo(page, words)
      if (motion === 'reduce') await viewer(page).getByRole('button', { name: words.play, exact: true }).click()
      await goesOn(page)
      const kept = await video(page).elementHandle()
      await page.keyboard.press('ArrowRight')
      await shows(page, photos[at + 1])
      await expect(page.locator('video')).toHaveCount(0)
      expect(await kept?.evaluate((e) => [(e as HTMLVideoElement).paused, e.hasAttribute('src')])).toEqual([true, false])
      // The browser looks for another source first, and a little later has none
      await expect.poll(() => kept?.evaluate((e) => (e as HTMLVideoElement).networkState)).toBe(0)
    })
  })
}

test('gone on and back at once, it plays', async ({ page, words }) => {
  const { photos, at } = await openVideo(page, words)
  await goesOn(page)
  const old = await video(page).elementHandle()
  await viewer(page).evaluate((e) => {
    for (const key of ['ArrowRight', 'ArrowLeft']) e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  })
  await shows(page, photos[at])
  // The one from before goes, and the new one stays
  await expect.poll(() => old?.evaluate((e) => e.isConnected)).toBe(false)
  await expect(video(page)).toHaveCount(1)
  await goesOn(page)
})

test('seen again, it goes on from where it was, without sound', async ({ page, words }) => {
  await openVideo(page, words)
  await goesOn(page)
  await viewer(page).getByRole('button', { name: words.sound, exact: true }).click()
  await viewer(page).getByRole('slider').fill('2')
  await expect.poll(async () => (await about(page)).currentTime).toBeGreaterThanOrEqual(2)
  await viewer(page).getByRole('button', { name: words.pause, exact: true }).click()
  const { currentTime } = await about(page)
  await viewer(page).getByRole('button', { name: words.play, exact: true }).click()
  await show(page, false)
  await expect(page.locator('video')).toHaveCount(0)
  // Not from its beginning, however soon it is looked at
  await page.evaluate(() => {
    document.addEventListener('playing', (event) => (document.documentElement.dataset['from'] ??= String((event.target as HTMLVideoElement).currentTime)), true)
  })
  await show(page, true)
  await expect(page.locator('html[data-from]')).toHaveCount(1)
  expect(Number(await page.locator('html').getAttribute('data-from'))).toBeGreaterThanOrEqual(Math.floor(currentTime))
  await goesOn(page)
  expect((await about(page)).muted).toBe(true)
  await expect(viewer(page).getByRole('button', { name: words.sound, exact: true })).toHaveAttribute('aria-pressed', 'false')
})

test('paused as soon as it is seen again, it keeps where it was', async ({ page, words }) => {
  await openVideo(page, words)
  await goesOn(page)
  await viewer(page).getByRole('slider').fill('2')
  await expect.poll(async () => (await about(page)).currentTime).toBeGreaterThanOrEqual(2)
  await show(page, false)
  await expect(page.locator('video')).toHaveCount(0)
  // The first that is told of a video. It has not been taken to its place yet
  await page.evaluate(() => {
    const press = () => document.querySelector('dialog')?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
    window.addEventListener('durationchange', press, { capture: true, once: true })
  })
  await show(page, true)
  await expect(viewer(page).getByRole('button', { name: words.play, exact: true })).toBeVisible()
  // A browser may round the place it is taken to
  await expect.poll(async () => (await about(page)).currentTime).toBeGreaterThan(1.9)
  expect(Number(await viewer(page).getByRole('slider').inputValue())).toBeGreaterThan(1.9)
  expect((await about(page)).paused).toBe(true)
})

test('paused and out of sight, it stays paused', async ({ page, words }) => {
  await openVideo(page, words)
  await goesOn(page)
  await page.keyboard.press(' ')
  await expect(viewer(page).getByRole('button', { name: words.play, exact: true })).toBeVisible()
  await show(page, false)
  await expect(page.locator('video')).toHaveCount(0)
  await show(page, true)
  await expect(viewer(page).getByRole('button', { name: words.play, exact: true })).toBeVisible()
  await expect(page.locator('video')).toHaveCount(0)
  await page.keyboard.press(' ')
  await goesOn(page)
})

test('told of while nobody sees it, a video waits until someone does', async ({ page, words }) => {
  const { photos, at } = await findVideo(page, words)
  await openPhoto(page, at - 1)
  await show(page, false)
  await page.keyboard.press('ArrowRight')
  await shows(page, photos[at])
  await isOpen(page)
  await expect(viewer(page).getByRole('slider')).toHaveCount(1)
  // Longer than one that is only passed would wait
  await page.waitForTimeout(300)
  await expect(page.locator('video')).toHaveCount(0)
  await show(page, true)
  await goesOn(page)
})

test('the sound is kept for the next video, and not once it is closed', async ({ page, words }) => {
  await openVideo(page, words)
  await goesOn(page)
  const sound = viewer(page).getByRole('button', { name: words.sound, exact: true })
  await sound.click()
  await expect(sound).toHaveAttribute('aria-pressed', 'true')
  expect((await about(page)).muted).toBe(false)
  await toNextVideo(page, words)
  await goesOn(page)
  expect((await about(page)).muted).toBe(false)
  await page.keyboard.press('Escape')
  await isClosed(page)
  // The photo that was closed has the focus
  await page.keyboard.press('Enter')
  await isOpen(page)
  await goesOn(page)
  expect((await about(page)).muted).toBe(true)
})
