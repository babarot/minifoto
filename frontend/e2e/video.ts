import type { Page } from '@playwright/test'
import type { Messages } from '../src/messages/en'
import { expect } from './fixture'
import { isOpen, openList, openPhoto, viewer, type Known } from './viewer'

// What the tests of a video share. The video itself is 6 seconds long, whatever
// the list says of it.

/** Where a video is asked for. */
export const videos = /\/api\/photo\/[^/]+\/video$/

export const video = (page: Page) => viewer(page).locator('video')

/** Opens the list, and gives its first photos and where among them the first video with a photo after it is. */
export async function findVideo(page: Page, words: Messages): Promise<{ photos: Known[]; at: number }> {
  const photos = await openList(page)
  const isVideo = (one: Known | undefined) => one?.name.startsWith(words.video) ?? false
  const at = photos.findIndex((one, i) => i > 0 && isVideo(one) && i + 1 < photos.length && !isVideo(photos[i + 1]) && !isVideo(photos[i - 1]))
  if (at < 0) throw new Error('no video between two photos')
  return { photos, at }
}

export async function openVideo(page: Page, words: Messages) {
  const found = await findVideo(page, words)
  await openPhoto(page, found.at)
  return found
}

/** Goes from the photo that is open to the next video by its keys. */
export async function toNextVideo(page: Page, words: Messages) {
  const name = () => viewer(page).getAttribute('aria-label')
  for (let i = 0; i < 60; i++) {
    const old = await name()
    await page.keyboard.press('ArrowRight')
    await expect.poll(name).not.toBe(old)
    if ((await name())?.startsWith(words.video)) return isOpen(page)
  }
  throw new Error('no other video')
}

/** What the video is doing. */
export const about = (page: Page) =>
  video(page).evaluate((e) => {
    const { currentTime, paused, muted, playsInline, loop, duration } = e as HTMLVideoElement
    return { currentTime, paused, muted, playsInline, loop, duration, isSeen: getComputedStyle(e).opacity === '1' }
  })

/** Waits until it is seen and goes on. It begins anew at its end, so another time is all there is to see. */
export async function goesOn(page: Page) {
  await expect.poll(() => video(page).evaluate((e) => (e as HTMLVideoElement).currentTime > 0 && getComputedStyle(e).opacity === '1').catch(() => false)).toBe(true)
  const { currentTime } = await about(page)
  await expect.poll(async () => (await about(page)).currentTime).not.toBe(currentTime)
}

/** Has the page told that nobody sees it, or that someone does again. */
export const show = (page: Page, isShown: boolean) =>
  page.evaluate((is) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: is ? 'visible' : 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  }, isShown)

/** Has every video asked for never come, and gives those that are asked for and those that are given up. */
export async function hold(page: Page) {
  const asked: string[] = []
  const ended: string[] = []
  await page.route(videos, (route) => {
    if (route.request().method() === 'HEAD') return route.fulfill({ status: 200 })
    asked.push(route.request().url())
    return undefined
  })
  page.on('requestfailed', (request) => {
    if (videos.test(request.url())) ended.push(request.url())
  })
  return { asked, ended }
}
