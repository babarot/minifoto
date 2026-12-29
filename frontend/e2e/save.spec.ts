import type { Page } from '@playwright/test'
import type { Messages } from '../src/messages/en'
import type { PhotoInfo } from '../src/api/gen/server'
import { centerOf, isBare, openOf, play, press, seen, settled, twoPresses } from './closeup'
import { expect, leaveOut, test } from './fixture'
import { inURL, large, middle, openList, openPhoto, rest, shows, viewer } from './viewer'
import { openVideo } from './video'

const files = /\/api\/photo\/[^/]+\/download$/

const save = (page: Page, words: Messages) => viewer(page).getByRole('button', { name: words.save, exact: true })

/** The name the file of the open photo has, as the server knows it. */
const nameOf = async (page: Page) => {
  const id = (await inURL(page))?.split('/')[1] ?? ''
  return page.evaluate(async (i) => ((await (await fetch(`api/photo/${i}/info`)).json()) as PhotoInfo).name, id)
}

/**
 * Has the links that are pressed noted, as the page would do to save, and
 * whether the page stays when what comes is no file. What the browser asks for
 * then is not told to a test, and may come much later.
 */
const noteLinks = (page: Page) =>
  page.evaluate(() => {
    const own = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      document.documentElement.dataset['pressed'] = this.hasAttribute('download') ? this.pathname : 'to leave the page'
      own.call(this)
    }
  })

/** What is saved from here on. */
function savedFrom(page: Page) {
  const names: string[] = []
  page.on('download', (download) => names.push(download.suggestedFilename()))
  return names
}

for (const what of ['photo', 'video'] as const) {
  test(`a ${what} is saved under its own name, and the page stays`, async ({ page, words }) => {
    if (what === 'video') await openVideo(page, words)
    else {
      await openList(page)
      await openPhoto(page, 4)
    }
    const [url, name] = [page.url(), await nameOf(page)]
    expect(name).toMatch(/^made-up-\d+\.\w+$/)
    await noteLinks(page)
    const saved = page.waitForEvent('download')
    await save(page, words).click()
    const download = await saved
    await expect(page.locator('html')).toHaveAttribute('data-pressed', files)
    expect(download.suggestedFilename()).toBe(name)
    expect(await download.failure()).toBeNull()
    expect(page.url()).toBe(url)
    await expect(viewer(page).getByRole('alert')).toHaveCount(0)
    await expect(viewer(page)).not.toHaveAttribute('data-bare')
  })
}

test('pressed twice, it is saved once', async ({ page, words }) => {
  await openList(page)
  await openPhoto(page, 4)
  const names = savedFrom(page)
  const asked: string[] = []
  page.on('request', (request) => {
    if (files.test(request.url())) asked.push(request.method())
  })
  await save(page, words).evaluate((e) => {
    ;(e as HTMLElement).click()
    ;(e as HTMLElement).click()
  })
  // The next one is only pressed once this one may be saved again, so the second press has had its time
  await expect(save(page, words)).toHaveAttribute('aria-disabled', 'false')
  await expect.poll(() => names.length).toBe(1)
  expect(asked.filter((method) => method === 'HEAD')).toHaveLength(1)
})

for (const [what, answer, said, logged] of [
  ['its file is gone', { status: 404, json: { code: 'no_picture' } }, 'noFileToSave', 'the server responded with a status of 404 (Not Found)'],
  ['Immich is down', { status: 502, json: { code: 'immich_failed' } }, 'cannotSave', 'the server responded with a status of 502 (Bad Gateway)'],
  ['the server is down', undefined, 'cannotSave', 'net::ERR_FAILED'],
] as const) {
  test(`when ${what} it says so, saves nothing, and the page stays`, async ({ page, words, problems }) => {
    const photos = await openList(page)
    await openPhoto(page, 4)
    await expect.poll(async () => (await middle(page)).long).toBe(large)
    await noteLinks(page)
    await page.route(files, (route) => (answer ? route.fulfill(answer) : route.abort()))
    const url = page.url()
    await save(page, words).click()
    await expect(viewer(page).getByRole('alert')).toHaveText(words[said])
    const pressed = page.locator('html[data-pressed]')
    await expect(pressed).toHaveCount(0)
    expect(page.url()).toBe(url)
    await shows(page, photos[4])
    // It can be tried again
    await page.unroute(files)
    await expect(save(page, words)).toHaveAttribute('aria-disabled', 'false')
    const saved = page.waitForEvent('download')
    await save(page, words).click()
    await saved
    await expect(pressed).toHaveCount(1)
    await expect(viewer(page).getByRole('alert')).toHaveCount(0)
    leaveOut(problems, `console: Failed to load resource: ${logged}`)
  })
}

test('what is said of one photo is not said of the next', async ({ page, words, problems }) => {
  const photos = await openList(page)
  await openPhoto(page, 4)
  await page.route(files, (route) => route.fulfill({ status: 404, json: {} }))
  await save(page, words).click()
  await expect(viewer(page).getByRole('alert')).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await shows(page, photos[5])
  await expect(viewer(page).getByRole('alert')).toHaveCount(0)
  await page.keyboard.press('ArrowLeft')
  await shows(page, photos[4])
  await rest(page)
  await expect(viewer(page).getByRole('alert')).toHaveCount(0)
  leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 404 (Not Found)')
})

for (const isZoomed of [false, true]) {
  test(`what is said while the photo is ${isZoomed ? 'zoomed' : 'by itself'} brings the buttons back, once`, async ({ page, words, problems }) => {
    await openOf(page, 'image/jpeg')
    await settled(page)
    let answer = () => {}
    const answers = new Promise<void>((done) => (answer = done))
    await page.route(files, async (route) => {
      await answers
      await route.fulfill({ status: 404, json: { code: 'no_picture' } })
    })
    const asked = page.waitForRequest(files)
    await save(page, words).click()
    await asked
    const at = centerOf(page)
    await play(page, isZoomed ? twoPresses(at) : press(at))
    await rest(page)
    await expect.poll(() => isBare(page)).toBe(true)
    // They take a while to go
    await expect(save(page, words)).toHaveCount(0)
    const before = await seen(page)
    answer()
    await expect.poll(() => isBare(page)).toBe(false)
    const alert = viewer(page).getByRole('alert')
    await expect(alert).toBeVisible()
    await expect(alert).toHaveText(words.noFileToSave)
    await expect(save(page, words)).toBeVisible()
    // Nothing else is done to the photo
    expect(await seen(page)).toEqual(before)
    if (isZoomed) expect(before.scale).toBeGreaterThan(1.4)
    // They go as ever, and the same failure does not bring them again
    await play(page, press(at))
    await expect.poll(() => isBare(page)).toBe(true)
    // Until it may be saved again, which is told of like a failure
    await expect(viewer(page).getByRole('button', { name: words.save, exact: true, includeHidden: true })).toHaveAttribute('aria-disabled', 'false')
    expect(await isBare(page)).toBe(true)
    leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 404 (Not Found)')
  })
}
