import type { CDPSession, Page } from '@playwright/test'
import { centerOf, infoOf, isBare, lift, openOf, play, press, seen, spread, taken, twoPresses } from './closeup'
import { expect, leaveOut, test } from './fixture'
import { Fingers } from './pinch'
import { inURL, isClosed, large, rest, shows, viewer } from './viewer'

// The file of a photo itself, which is read when it is looked at closely.

const files = '**/api/photo/*/original'

/** The pictures of the photo that is looked at, from the lowest up, by how long they are. */
const pictures = (page: Page) =>
  viewer(page).evaluate((e) =>
    [...e.querySelectorAll('[style*="--n"]')]
      .filter((slide) => Math.abs(slide.getBoundingClientRect().left) < 1)
      .flatMap((slide) => [...slide.querySelectorAll('img')].filter((i) => i.style.visibility !== 'hidden').map((i) => Math.max(i.naturalWidth, i.naturalHeight))),
  )

const longest = async (page: Page) => Math.max(...(await pictures(page)))

async function zoom(page: Page) {
  await play(page, twoPresses(centerOf(page)))
  await rest(page)
  expect((await seen(page)).scale).toBeGreaterThan(2)
}

/** Opens a photo with its large picture, and tells of the files that are read from then on. */
async function openSharp(page: Page, type = 'image/jpeg') {
  const read: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/original')) read.push(request.url())
  })
  const { photos, at } = await openOf(page, type)
  await expect.poll(() => longest(page)).toBe(large)
  return { photo: photos[at], next: photos[at + 1], read }
}

/** Has the files not come, and tells of those that were given up. */
async function holdFiles(page: Page) {
  const given: string[] = []
  await page.route(files, () => {})
  page.on('requestfailed', (request) => {
    if (request.url().endsWith('/original')) given.push(request.url())
  })
  return given
}

/** Waits until a file has come, for which a slow server may take longer than for all that follows. */
const hasCome = (page: Page) => page.waitForEvent('requestfinished', (request) => request.url().endsWith('/original'))

/**
 * Has the page not get to the end of a file until what this gives is called,
 * which waits for the file. The answers are not held themselves: one that does
 * not begin is given up after ten seconds, and a slow machine may take as long
 * to get to the end of a test.
 */
async function holdEnds(page: Page) {
  await page.addInitScript(() => {
    let come = () => {}
    let go = () => {}
    const isThere = new Promise<void>((done) => (come = done))
    const isLetGo = new Promise<void>((done) => (go = done))
    Object.assign(window, { letGo: () => isThere.then(go) })
    const { blob } = Response.prototype
    Response.prototype.blob = async function (this: Response) {
      const file = await blob.call(this)
      if (this.url.endsWith('/original')) {
        come()
        await isLetGo
      }
      return file
    }
  })
  return () => page.evaluate(() => (window as unknown as { letGo: () => Promise<void> }).letGo())
}

test('zoomed, a photo gets all its pixels, in the same place and over what was there', async ({ page }) => {
  const go = await holdEnds(page)
  const { read } = await openSharp(page)
  expect(read).toEqual([])
  // Not while the fingers are still at it
  const [x, y] = centerOf(page)
  await play(page, spread([x, y], 60, 180))
  // Whatever is asked for is asked for by now
  await page.evaluate(() => fetch('api/status'))
  expect(read).toEqual([])
  await play(page, lift([x - 90, y], [x + 90, y]))
  await rest(page)
  await expect.poll(() => read.length).toBe(1)
  const before = await seen(page)
  expect(await longest(page)).toBe(large)
  await go()
  const { width, height } = await infoOf(page)
  await expect.poll(() => longest(page)).toBe(Math.max(width, height))
  expect(await seen(page)).toEqual(before)
  expect((await pictures(page)).slice(-2)).toEqual([large, Math.max(width, height)])

  // All of it seen, the preview does, and the file is not read again
  await play(page, twoPresses([x, y]))
  await rest(page)
  await expect.poll(() => longest(page)).toBe(large)
  await zoom(page)
  expect(await longest(page)).toBe(Math.max(width, height))
  expect(read).toHaveLength(1)
  // Gone on, it is let go of
  await page.keyboard.press('ArrowRight')
  await expect
    .poll(() => viewer(page).evaluate((e, long) => [...e.querySelectorAll('img')].filter((i) => Math.max(i.naturalWidth, i.naturalHeight) > long).length, large))
    .toBe(0)
})

test('a small zoom needs none of them', async ({ page }) => {
  const { read } = await openSharp(page)
  const [x, y] = centerOf(page)
  const need = await page.evaluate(() => devicePixelRatio)
  const { width, height } = await seen(page)
  const by = Math.min(1.2, large / (Math.max(width, height) * need) - 0.02)
  test.skip(by < 1.05, 'the screen has more pixels than the preview already')
  await play(page, [...spread([x, y], 100, 100 * by), ...lift([x - 50 * by, y], [x + 50 * by, y])])
  await rest(page)
  expect(await isBare(page)).toBe(true)
  // Whatever is asked for is asked for by now
  await page.evaluate(() => fetch('api/status'))
  expect(read).toEqual([])
})

test('what no browser shows is not read, and is zoomed all the same', async ({ page }) => {
  const { read } = await openSharp(page, 'image/dng')
  const url = await inURL(page)
  await zoom(page)
  await page.evaluate(() => fetch('api/status'))
  expect(read).toEqual([])
  expect(await longest(page)).toBe(large)
  expect(await inURL(page)).toBe(url)
})

test('what this browser cannot draw stays as it was, without a word', async ({ page }) => {
  const { photo, read } = await openSharp(page, 'image/heic')
  await zoom(page)
  await taken(page, 'not drawn')
  const text = await viewer(page).innerText()
  await play(page, twoPresses(centerOf(page)))
  await rest(page)
  await zoom(page)
  await page.evaluate(() => fetch('api/status'))
  expect(read).toHaveLength(1)
  expect(await longest(page)).toBe(large)
  expect(await viewer(page).innerText()).toBe(text)
  await shows(page, photo)
})

test('a file that is not there leaves it as it was, and is not asked for again', async ({ page, problems }) => {
  await page.route(files, (route) => route.fulfill({ status: 404, json: { code: 'no_picture' } }))
  const { read } = await openSharp(page)
  await zoom(page)
  await taken(page, 'original')
  await play(page, twoPresses(centerOf(page)))
  await rest(page)
  await zoom(page)
  await page.evaluate(() => fetch('api/status'))
  expect(read).toHaveLength(1)
  expect(await longest(page)).toBe(large)
  leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 404 (Not Found)')
})

for (const [what, away] of [
  ['another photo', (page: Page) => page.keyboard.press('ArrowRight')],
  ['the list', (page: Page) => page.keyboard.press('Escape')],
  ['all of the photo', (page: Page) => play(page, twoPresses(centerOf(page)))],
] as const) {
  test(`a file that is still on its way is given up for ${what}`, async ({ page }) => {
    const given = await holdFiles(page)
    const { read } = await openSharp(page)
    await zoom(page)
    await expect.poll(() => read.length).toBe(1)
    // One that is given up by itself is told of by now
    await page.evaluate(() => fetch('api/status'))
    expect(given).toEqual([])
    await away(page)
    await expect.poll(() => given).toEqual(read)
    if (what === 'the list') await isClosed(page)
    else {
      await rest(page)
      expect((await seen(page)).scale).toBeCloseTo(1)
    }
  })
}

/** Has a file take longer to come than a test may, or as long as it does again. Its answer begins as ever. */
const slowDown = (cdp: CDPSession, is: boolean) =>
  cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: is ? 5_000 : -1, uploadThroughput: -1 })

test('it is given up as well when its answer has begun', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium can have a slow connection')
  const ended: string[] = []
  await openSharp(page)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  let id = ''
  const hasBegun = new Promise<void>((done) => {
    cdp.on('Network.responseReceived', ({ requestId, response }) => {
      if (!response.url.endsWith('/original')) return
      id = requestId
      done()
    })
  })
  cdp.on('Network.loadingFailed', ({ requestId, canceled }) => {
    if (requestId === id && canceled) ended.push('given up')
  })
  cdp.on('Network.loadingFinished', ({ requestId }) => {
    if (requestId === id) ended.push('read')
  })
  await slowDown(cdp, true)
  await zoom(page)
  await hasBegun
  expect(ended).toEqual([])
  await play(page, twoPresses(centerOf(page)))
  await expect.poll(() => ended).toEqual(['given up'])
})

test('nobody looks at a page that is hidden, and it is read again after that', async ({ page }) => {
  const { read } = await openSharp(page)
  const first = hasCome(page)
  await zoom(page)
  await first
  await expect.poll(() => longest(page)).toBeGreaterThan(large)
  const turn = (state: string) =>
    page.evaluate((now) => {
      Object.defineProperty(document, 'visibilityState', { value: now, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    }, state)
  await turn('hidden')
  expect(await longest(page)).toBe(large)
  const second = hasCome(page)
  await turn('visible')
  await second
  await expect.poll(() => longest(page)).toBeGreaterThan(large)
  expect(read).toHaveLength(2)
  expect((await seen(page)).scale).toBeGreaterThan(2)
})

/** One press while a photo is zoomed, which shows the buttons, and then the one that saves. */
async function pressSave(page: Page, name: string) {
  const save = viewer(page).getByRole('button', { name, exact: true })
  await play(page, press(centerOf(page)))
  await expect(save).toBeVisible()
  await save.click()
}

test('a zoomed photo is saved while its file is still read to be shown, which goes on', async ({ page, context, words, browserName }) => {
  const go = await holdEnds(page)
  const { read } = await openSharp(page)
  // Only Chromium can have a slow connection as well, on which the file itself is still on its way
  const cdp = browserName === 'chromium' ? await context.newCDPSession(page) : undefined
  if (cdp) await slowDown(cdp, true)
  let isOnItsWay = true
  void hasCome(page).then(() => (isOnItsWay = false))
  const begun = page.waitForResponse(files)
  await zoom(page)
  await begun
  const { scale } = await seen(page)
  const saving = page.waitForEvent('download')
  await pressSave(page, words.save)
  const saved = await saving
  if (cdp) {
    expect(isOnItsWay).toBe(true)
    await slowDown(cdp, false)
  }
  expect(await saved.failure()).toBeNull()
  expect((await seen(page)).scale).toBeCloseTo(scale)
  expect(await longest(page)).toBe(large)
  await go()
  await expect.poll(() => longest(page)).toBeGreaterThan(large)
  expect(read).toHaveLength(1)
})

test('it is saved as well when the one to be shown is given up meanwhile', async ({ page, words }) => {
  const given = await holdFiles(page)
  let go = () => {}
  const isLetGo = new Promise<void>((done) => (go = done))
  await page.route('**/api/photo/*/download', async (route) => {
    // The page asks whether there is a file, and waits ten seconds for that. A slow server is not to take them
    await isLetGo
    await route.fulfill()
  })
  const { read } = await openSharp(page)
  await zoom(page)
  await expect.poll(() => read.length).toBe(1)
  const asked = page.waitForRequest((request) => request.url().endsWith('/download'))
  const saved = page.waitForEvent('download')
  await pressSave(page, words.save)
  await asked
  await play(page, twoPresses(centerOf(page)))
  await expect.poll(() => given).toEqual(read)
  go()
  expect(await (await saved).failure()).toBeNull()
  await expect(viewer(page).getByRole('alert')).toHaveCount(0)
})

test('a pinch with a finger on the button that saves does not save', async ({ page, words, browserName, isMobile }) => {
  test.skip(browserName !== 'chromium' || !isMobile, 'only Chromium can be given real fingers')
  await openSharp(page)
  const asked: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/download')) asked.push(request.method())
  })
  const box = await viewer(page).getByRole('button', { name: words.save, exact: true }).boundingBox()
  if (!box) throw new Error('no button')
  const button: [number, number] = [box.x + box.width / 2, box.y + box.height / 2]
  const [x, y] = centerOf(page)
  const fingers = await Fingers.of(page)
  await fingers.down(button)
  await fingers.down([x, y])
  await fingers.to([button, [x, y * 0.4]], 8)
  await expect.poll(async () => (await seen(page)).scale).toBeGreaterThan(1.3)
  await fingers.up()
  await rest(page)
  expect((await seen(page)).scale).toBeGreaterThan(1.3)
  // A press would be told of by now
  await page.evaluate(() => new Promise((done) => setTimeout(done, 400)))
  expect(asked).toEqual([])
  // And the button is still one
  const saved = page.waitForEvent('download')
  await pressSave(page, words.save)
  await saved
})

test('the photos beside it wait for it', async ({ page }) => {
  // Those of the first photo come, and no other large picture
  let own = ''
  const waiting = new Set<string>()
  await page.route('**/api/photo/*/preview**', (route) => {
    const url = route.request().url()
    own ||= url
    if (url === own) return route.continue()
    waiting.add(url)
  })
  page.on('requestfailed', (request) => waiting.delete(request.url()))
  const go = await holdEnds(page)
  const { read } = await openSharp(page)
  await expect.poll(() => waiting.size).toBeGreaterThan(0)
  await zoom(page)
  await expect.poll(() => read.length).toBe(1)
  // Well before they would be given up for taking too long, which is after four seconds
  await expect.poll(() => waiting.size, { timeout: 2000 }).toBe(0)
  await go()
  await expect.poll(() => longest(page)).toBeGreaterThan(large)
  await expect.poll(() => waiting.size).toBeGreaterThan(0)
})
