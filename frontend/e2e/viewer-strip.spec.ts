import type { Page } from '@playwright/test'
import { centerOf, drawn, go, isBare, play, press, seen, settled, spread, twoPresses, zoomBy } from './closeup'
import { add, change, comeBack, leaveFirst, leaveNone } from './change'
import { expect, leaveOut, test } from './fixture'
import { ready, region } from './library'
import { named } from './named'
import { agree, centers, edges, pitch, smalls, spotOf, strip } from './strip'
import { goesOn, openVideo, show, video } from './video'
import { drag, focused, inURL, isClosed, large, middle, openList, openPhoto, rest, shows, viewer } from './viewer'

// The strip of small photos below the one that is open.

test('the photo that is looked at is in the middle, and the strip goes along with it', async ({ page, isMobile, browserName }) => {
  const photos = await openList(page)
  await openPhoto(page, 4)
  await centers(page, photos[4])
  // Those beside it are those of the list, and their pictures are there
  const colors = (await smalls(page)).filter(({ x }) => Math.abs(x) < 70).map(({ color }) => color)
  expect(colors).toEqual([2, 3, 4, 5, 6].map((at) => photos[at]?.color))
  await expect.poll(async () => (await smalls(page)).filter(({ isDrawn }) => !isDrawn)).toEqual([])
  await page.keyboard.press('ArrowRight')
  await centers(page, photos[5])
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }
  await drag(page, [[width * 0.1, height / 2], [width * 0.9, height / 2]], { isMobile, name: browserName })
  await centers(page, photos[4])
  await page.keyboard.press('Escape')
  await isClosed(page)
  await openPhoto(page, 1)
  await centers(page, photos[1])
})

test('the one in the middle has a white edge, which goes along with the photos', async ({ page }) => {
  const photos = await openList(page)
  await openPhoto(page, 2)
  await centers(page, photos[2])
  await settled(page)
  const whole = [{ much: 1, free: [2, 2, 2, 2] }]
  expect(await edges(page)).toEqual(whole)
  const [x, y] = await spotOf(page, 0)
  await play(page, go([x, y], [x - 2.25 * pitch, y]))
  // Between two photos each has its part of it
  await expect.poll(() => edges(page)).toEqual([
    { much: 0.75, free: [2, 2, 2, 2] },
    { much: 0.25, free: [2, 2, 2, 2] },
  ])
  // Far past the end the last one still has it
  await play(page, [{ finger: 1, at: [x + 7 * pitch, y], does: 'move' }])
  await expect.poll(() => edges(page)).toEqual(whole)
  await play(page, [{ finger: 1, at: [x + 7 * pitch, y], does: 'up', after: 200 }])
  await centers(page, photos[0])
  expect(await edges(page)).toEqual(whole)
  // It is nothing that could be pressed
  expect(await strip(page).evaluate((e) => [...e.children].map((one) => getComputedStyle(one).pointerEvents).slice(0, -1))).toEqual(['none', 'none'])
})

test('a photo that is pressed is gone to, and one step back is still the list', async ({ page }) => {
  const photos = await openList(page)
  await openPhoto(page, 2)
  await centers(page, photos[2])
  await settled(page)
  const before = await inURL(page)
  await page.mouse.click(...(await spotOf(page, 3)))
  await shows(page, photos[5])
  await centers(page, photos[5])
  await expect.poll(() => inURL(page)).not.toBe(before)
  await page.mouse.click(...(await spotOf(page, -1)))
  await shows(page, photos[4])
  await centers(page, photos[4])
  // The one in the middle is there already
  await page.mouse.click(...(await spotOf(page, 0)))
  await shows(page, photos[4])
  expect(await isBare(page)).toBe(false)
  await page.goBack()
  await isClosed(page)
})

test('presses count also while the strip is on its way, however soon they follow', async ({ page }) => {
  const photos = await openList(page)
  await openPhoto(page, 0)
  await centers(page, photos[0])
  await settled(page)
  const [x, y] = await spotOf(page, 2)
  // In one go, so that the strip has not moved. The second is as near and as soon as that of two that belong together
  await play(page, [...press([x, y]), ...press([x + 28, y], 100)])
  await shows(page, photos[3])
  await centers(page, photos[3])
  expect(await isBare(page)).toBe(false)
})

test('at the first photo one side is free, and nothing can be pressed there', async ({ page }) => {
  const photos = await openList(page)
  await openPhoto(page, 0)
  await centers(page, photos[0])
  await settled(page)
  expect((await smalls(page)).filter(({ x }) => x < -1)).toEqual([])
  await page.mouse.click(...(await spotOf(page, -2)))
  await page.mouse.click(...(await spotOf(page, 1)))
  await shows(page, photos[1])
})

test('only what is seen of it is in the page, wherever it is', async ({ page }) => {
  const photos = await openList(page)
  await openPhoto(page, 0)
  await centers(page, photos[0])
  const { width = 0 } = (await strip(page).boundingBox()) ?? {}
  const most = width / 28 + 8
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('ArrowRight')
    expect((await smalls(page)).length).toBeLessThan(most)
  }
  await agree(page)
  expect((await smalls(page)).length).toBeGreaterThan(width / 28 - 2)
})

test('hidden with the buttons it takes no press, which brings all of them back', async ({ page }) => {
  const photos = await openList(page)
  await openPhoto(page, 2)
  await settled(page)
  const at = await spotOf(page, 2)
  await play(page, press(centerOf(page)))
  await expect(strip(page)).toBeHidden()
  // While it fades a finger still gets to it, which is told of here at any time
  await strip(page).evaluate((e, [x, y]) => {
    for (const name of ['pointerdown', 'pointerup']) e.dispatchEvent(new PointerEvent(name, { pointerId: 9, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y }))
  }, at)
  await shows(page, photos[2])
  expect(await isBare(page)).toBe(true)
  await page.mouse.click(...at)
  await expect.poll(() => isBare(page)).toBe(false)
  await expect(strip(page)).toBeVisible()
  await shows(page, photos[2])
})

test('beside a zoomed photo there is none, also when the buttons are back, and the next one that opens has it', async ({ page, words }) => {
  const photos = await openList(page)
  await openPhoto(page, 2)
  await drawn(page)
  await settled(page)
  await zoomBy(page, centerOf(page), 80, 200)
  await play(page, press(centerOf(page)))
  await expect(viewer(page).getByRole('button', { name: words.save })).toBeVisible()
  await expect(strip(page)).toBeHidden()
  await page.keyboard.press('Escape')
  await isClosed(page)
  await openPhoto(page, 3)
  await expect(strip(page)).toBeVisible()
  await centers(page, photos[3])
  await drawn(page)
  await settled(page)
  await zoomBy(page, centerOf(page), 80, 200)
  await play(page, twoPresses(centerOf(page)))
  await expect(strip(page)).toBeVisible()
})

test('what is done on the strip neither closes the photo nor zooms it, and changes nothing in the list', async ({ page }) => {
  const photos = await openList(page)
  const inRow = () => region(page).evaluate((e) => new Set([...e.querySelectorAll<HTMLElement>('button')].map((photo) => photo.style.left)).size)
  const columns = await inRow()
  await openPhoto(page, 3)
  await centers(page, photos[3])
  await settled(page)
  const [x, y] = await spotOf(page, 0)
  // A photo that is pulled so far is closed
  await play(page, [...go([x, y], [x, y + 250]), { finger: 1, at: [x, y + 250], does: 'up' }])
  await rest(page)
  await shows(page, photos[3])
  const scale = () => viewer(page).evaluate((e) => [...e.querySelectorAll<HTMLElement>('[style*="--n"] > div')].map((one) => one.style.transform).join(''))
  // Both fingers on it, and one on it with the other on the photo
  for (const [a, b] of [[[x - 40, y], [x + 40, y]], [[x, y], [x, y - 200]], [[x, y - 200], [x, y]]] as const) {
    const [from, to] = [[...a], [...b]] as [[number, number], [number, number]]
    await play(page, [
      { finger: 1, at: from, does: 'down', after: 600 },
      { finger: 2, at: to, does: 'down' },
      { finger: 1, at: [from[0] - 60, from[1]], does: 'move' },
      { finger: 2, at: [to[0] + 60, to[1]], does: 'move' },
      { finger: 2, at: [to[0] + 60, to[1]], does: 'up' },
      { finger: 1, at: [from[0] - 90, from[1]], does: 'move' },
      { finger: 1, at: [from[0] - 90, from[1]], does: 'up' },
    ])
    await rest(page)
    await shows(page, photos[3])
    expect(await scale()).toBe('')
    expect(await isBare(page)).toBe(false)
  }
  // The photo itself is zoomed as before
  await drawn(page)
  await play(page, spread(centerOf(page), 80, 200))
  expect(await scale()).not.toBe('')
  await play(page, [
    { finger: 1, at: centerOf(page), does: 'up' },
    { finger: 2, at: centerOf(page), does: 'up' },
  ])
  await page.keyboard.press('Escape')
  await isClosed(page)
  expect(await inRow()).toBe(columns)
})

test('on a screen that is too low there is none, and the button to save stays', async ({ page, words }) => {
  await openList(page)
  await openPhoto(page, 2)
  await expect(strip(page)).toBeVisible()
  await page.setViewportSize({ width: 844, height: 390 })
  await expect(strip(page)).toBeHidden()
  await expect(viewer(page).getByRole('button', { name: words.save })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(strip(page)).toBeVisible()
  await expect.poll(async () => (await smalls(page)).length).toBeGreaterThan(10)
})

test('the keys do not stop at it, and those who hear the page do not hear of it', async ({ page }) => {
  await openList(page)
  await openPhoto(page, 2)
  expect(await strip(page).evaluate((e) => e.querySelectorAll('button, a, input, [tabindex]').length)).toBe(0)
  await expect(strip(page)).toHaveAttribute('aria-hidden', 'true')
})

test('someone who wants less motion has the strip at its place at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const photos = await openList(page)
  await openPhoto(page, 1)
  await centers(page, photos[1])
  const isThere = await viewer(page).evaluate((e) => {
    e.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    // In the same moment, before any frame
    const { left, width } = e.querySelector('div[aria-hidden=true]')?.getBoundingClientRect() ?? new DOMRect()
    return [...e.querySelectorAll<HTMLElement>('div[aria-hidden=true] > div > div')].find((one) => {
      const box = one.getBoundingClientRect()
      return Math.abs(box.left + box.width / 2 - left - width / 2) < 0.1
    })?.style.backgroundColor
  })
  expect(isThere).toBe(photos[2]?.color)
})

test('with more photos before it, or some gone, the strip stays at its photo', async ({ page, words }) => {
  const photos = await openList(page)
  await openPhoto(page, 4)
  await centers(page, photos[4])
  await add(page, 2)
  await comeBack(page)
  await expect(page.locator('[role=region]')).toHaveAttribute('aria-label', words.photoCount(422))
  await centers(page, photos[4])
  await settled(page)
  await page.mouse.click(...(await spotOf(page, 1)))
  await shows(page, photos[5])
  // Those that came are in it as well
  await expect.poll(async () => (await smalls(page)).filter(({ x }) => x < -1).length).toBeGreaterThan(5)
})

test('when the photo is gone the strip has a place for none in the middle, and the next can be pressed', async ({ page, words, problems }) => {
  await change(page, 2)
  const picture = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
  await page.route(/\/ffffffff-/, (route) => route.fulfill({ contentType: 'image/gif', body: picture }))
  await page.goto('./')
  await ready(page)
  await named(region(page))
  await openPhoto(page, 1)
  await settled(page)
  await page.unroute('**/api/view/library')
  await comeBack(page)
  await expect(page.locator('[role=region]')).toHaveAttribute('aria-label', words.photoCount(420))
  // The first one is half a photo further on
  await expect.poll(async () => Math.round((await smalls(page))[0]?.x ?? 0)).toBe(19)
  expect(await edges(page)).toEqual([])
  const [x, y] = await spotOf(page, 0)
  await page.mouse.click(x + 19, y)
  await expect.poll(() => inURL(page)).not.toContain('ffffffff-')
  await expect.poll(async () => Math.round((await smalls(page))[0]?.x ?? 1)).toBe(0)
  await expect.poll(() => edges(page)).toEqual([{ much: 1, free: [2, 2, 2, 2] }])
  leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 404 (Not Found)')
})

test('a pinch of a trackpad does nothing while the pointer is on the strip', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has no trackpad')
  await openList(page)
  await openPhoto(page, 2)
  await settled(page)
  const pinch = ([x, y]: [number, number]) =>
    viewer(page).evaluate((e, [clientX, clientY]) => {
      for (let i = 0; i < 6; i++) e.dispatchEvent(Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), { ctrlKey: true, deltaY: -20, deltaMode: 0, clientX, clientY }))
    }, [x, y] as const)
  await pinch(await spotOf(page, 0))
  await rest(page)
  expect((await seen(page)).scale).toBeCloseTo(1)
  await expect(strip(page)).toBeVisible()
  await drawn(page)
  await settled(page)
  await pinch(centerOf(page))
  await expect.poll(async () => (await seen(page)).scale).toBeGreaterThan(1.5)
})

test('when all the others are gone the strip is as well', async ({ page, words }) => {
  await openList(page)
  await openPhoto(page, 0)
  await expect(strip(page)).toBeVisible()
  await leaveFirst(page, 1)
  await comeBack(page)
  await expect(page.locator('[role=region]')).toHaveAttribute('aria-label', words.photoCount(1))
  await expect(strip(page)).toBeHidden()
})

test('a photo by itself has no strip', async ({ page, words }) => {
  await leaveFirst(page, 1)
  await openList(page)
  await openPhoto(page, 0)
  await expect(viewer(page).getByRole('button', { name: words.save })).toBeVisible()
  await expect(strip(page)).toBeHidden()
})

test('one whose month is not there yet can be gone to, and has its color once it is', async ({ page }) => {
  let come = () => {}
  const held = new Promise<void>((done) => (come = done))
  let isFirst = true
  await page.route('**/api/view/library/*?v=*', async (route) => {
    const isTold = isFirst
    isFirst = false
    if (!isTold) await held
    await route.continue()
  })
  await page.goto('./')
  await ready(page)
  const known = await region(page).getByRole('button').count()
  await openPhoto(page, known - 1)
  await settled(page)
  await page.mouse.click(...(await spotOf(page, 1)))
  await expect.poll(async () => (await smalls(page)).find(({ x }) => Math.abs(x) < 0.1)?.color).toBe('')
  const before = await inURL(page)
  come()
  await expect.poll(() => inURL(page)).not.toBe(before)
  await expect.poll(async () => (await smalls(page)).find(({ x }) => Math.abs(x) < 0.1)?.color).not.toBe('')
  await expect.poll(async () => (await smalls(page)).filter(({ isDrawn }) => !isDrawn)).toEqual([])
})

test('what comes and goes is above the strip, which stays where it is', async ({ page, words, problems }) => {
  await openVideo(page, words)
  const top = async (at: ReturnType<typeof strip>) => (await at.boundingBox())?.y ?? NaN
  const before = await top(strip(page))
  const bar = viewer(page).getByRole('slider')
  await expect(bar).toBeVisible()
  expect(await top(bar)).toBeLessThan(before)
  await page.route(/\/download$/, (route) => route.fulfill({ status: 404, json: { code: 'no_picture' } }))
  await viewer(page).getByRole('button', { name: words.save }).click()
  await expect(viewer(page).getByRole('alert')).toBeVisible()
  expect(await top(viewer(page).getByRole('alert'))).toBeLessThan(before)
  expect(await top(strip(page))).toBe(before)
  leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 404 (Not Found)')
})

test('on a screen that is too low for the strip, what comes and goes moves nothing either', async ({ page, words, problems }) => {
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }
  await page.setViewportSize({ width: Math.max(width, height), height: 390 })
  await openVideo(page, words)
  await expect(strip(page)).toBeHidden()
  const save = viewer(page).getByRole('button', { name: words.save, exact: true })
  const [slider, failure] = [viewer(page).getByRole('slider'), viewer(page).getByRole('alert')]
  const place = async (at: typeof save) => (await at.boundingBox()) ?? { x: NaN, y: NaN, width: NaN, height: NaN }
  const before = await place(save)
  await page.route(/\/download$/, (route) => route.fulfill({ status: 404, json: { code: 'no_picture' } }))
  await save.click()
  for (const one of [slider, failure]) await expect(one).toBeInViewport({ ratio: 1 })
  expect(await place(save)).toEqual(before)
  const [bar, said] = [await place(slider), await place(failure)]
  expect(bar.y + bar.height).toBeLessThanOrEqual(said.y)
  expect(said.y + said.height).toBeLessThanOrEqual(before.y)
  leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 404 (Not Found)')
})

test('its pictures come after the large one of the photo', async ({ page }) => {
  await openList(page)
  await openPhoto(page, 4)
  const url = page.url()
  const own = url.split('/').at(-1)
  // What this page still reads is none of the next one
  await page.goto('about:blank')
  const asked: string[] = []
  await page.route(/\/(thumb|preview)\?/, async (route) => {
    const [, id, size = ''] = /\/photo\/([^/]+)\/(\w+)\?/.exec(route.request().url()) ?? []
    // Slow, so that those that do not wait for it come before it
    if (id === own && size === 'preview') await new Promise((done) => setTimeout(done, 600))
    asked.push(id === own && size === 'preview' ? 'its own' : size)
    await route.continue()
  })
  // By its URL, as the strip takes from the list what is there
  await page.goto(url)
  await expect.poll(async () => (await smalls(page)).filter((one) => one.isDrawn).length).toBeGreaterThan(7)
  // Before it only the small ones of the photo and of the two on each side
  const first = asked.slice(0, asked.indexOf('its own'))
  expect(asked).toContain('its own')
  expect(first.length).toBeLessThanOrEqual(5)
  expect(new Set(first)).toEqual(new Set(['thumb']))
})

test('while no photo is open no picture is read for one, also when the list changes', async ({ page }) => {
  await openList(page)
  await openPhoto(page, 4)
  await expect.poll(async () => (await middle(page)).long).toBe(large)
  await page.keyboard.press('Escape')
  await isClosed(page)
  // The list may still have been reading when the photo was opened. What it has not read by then it asks for twice
  await expect.poll(() => region(page).evaluate((e) => [...e.querySelectorAll('button')].filter((photo) => !photo.querySelector('img')).length)).toBe(0)
  await page.evaluate(() => fetch('api/status'))
  const asked: string[] = []
  page.on('request', (request) => {
    if (/\/(thumb|preview)\?/.test(request.url())) asked.push(request.url())
  })
  await add(page, 2)
  await comeBack(page)
  // The two that came
  await expect.poll(() => new Set(asked.filter((url) => url.includes('/ffffffff-'))).size).toBe(2)
  // Whatever is asked for is asked for by now
  await page.evaluate(() => fetch('api/status'))
  expect(asked.filter((url) => url.includes('/preview?'))).toEqual([])
  // The list reads each of its own once
  expect(new Set(asked).size).toBe(asked.length)
})

test('the wheel over the strip goes on by one photo, as it does over the photo', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has no wheel')
  const photos = await openList(page)
  await openPhoto(page, 2)
  await centers(page, photos[2])
  await page.mouse.move(...(await spotOf(page, 2)))
  await page.mouse.wheel(60, 0)
  await shows(page, photos[3])
  await centers(page, photos[3])
})

test('while no photo is open it writes nothing, measures nothing and has nothing in the page', async ({ page }) => {
  // Before anything of the page runs, so that the first list is in it as well
  await page.addInitScript(() => {
    const did: string[] = []
    Object.assign(window, { did })
    const isIn = (e: Node) => e instanceof Element && e.matches('dialog:not([open]) div[aria-hidden=true], dialog:not([open]) div[aria-hidden=true] *')
    for (const name of ['clientWidth', 'clientHeight'] as const) {
      const own = Object.getOwnPropertyDescriptor(Element.prototype, name)
      Object.defineProperty(Element.prototype, name, {
        configurable: true,
        get(this: Element) {
          if (isIn(this)) did.push(name)
          return own?.get?.call(this) as number
        },
      })
    }
    const box = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (isIn(this)) did.push('getBoundingClientRect')
      return box.call(this)
    }
    new MutationObserver((changes) => {
      for (const { target, attributeName } of changes) if (isIn(target)) did.push(attributeName ?? 'children')
    }).observe(document, { subtree: true, childList: true, attributes: true })
  })
  const did = () => page.evaluate(() => (window as unknown as { did: string[] }).did)
  const scroll = () =>
    region(page).evaluate(async (e) => {
      for (let i = 0; i < 30; i++) {
        e.scrollTop += 60
        await new Promise(requestAnimationFrame)
      }
    })
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }
  await openList(page)
  await scroll()
  await page.setViewportSize({ width: width - 40, height: height - 40 })
  await scroll()
  // Its sizes are written once, when it is made
  expect((await did()).filter((what) => what !== 'style' && what !== 'children')).toEqual([])
  await openPhoto(page, 3)
  await expect(strip(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await isClosed(page)
  await page.evaluate(() => void (window as unknown as { did: string[] }).did.splice(0))
  await scroll()
  await page.setViewportSize({ width, height })
  await scroll()
  expect(await did()).toEqual([])
  expect(await page.evaluate(() => document.querySelectorAll('dialog div[aria-hidden=true] > div > *').length)).toBe(0)
})

// Dragged

/** The ID is all that tells the requests of two photos apart. */
const previews = /\/api\/photo\/[^/]+\/preview/
const idOf = (url: string) => /photo\/([^/]+)\//.exec(url)?.[1] ?? ''
/** The IDs of the first photos of the list. */
const idsOf = (page: Page) =>
  page.evaluate(async () => {
    const { months } = (await (await fetch('api/view/library')).json()) as { months: { month: string; version: string }[] }
    const all = months.slice(0, 4).map(async ({ month, version }) => ((await (await fetch(`api/view/library/${month}?v=${version}`)).json()) as { ids: string[] }).ids)
    return (await Promise.all(all)).flat()
  })

test('dragged, the strip stays under the finger and the photos go by, and let go of it rests at one', async ({ page, isMobile, browserName }) => {
  const photos = await openList(page)
  await openPhoto(page, 2)
  await centers(page, photos[2])
  await settled(page)
  const before = await inURL(page)
  const [x, y] = await spotOf(page, 0)
  // Not quite six photos, with nothing thrown
  await drag(page, [[x + 80, y], [x + 80 - 6 * pitch + 5, y]], { isMobile, name: browserName }, async () => {
    await expect.poll(async () => (await middle(page)).color).toBe(photos[8]?.color)
    const [one] = (await smalls(page)).toSorted((a, b) => Math.abs(a.x) - Math.abs(b.x))
    expect(one?.x).toBeGreaterThan(4)
    // Where one is looking at is known once it is over
    expect(await inURL(page)).toBe(before)
  })
  await shows(page, photos[8])
  await centers(page, photos[8])
  await expect.poll(() => inURL(page)).not.toBe(before)
  expect(await isBare(page)).toBe(false)
  await page.keyboard.press('ArrowRight')
  await shows(page, photos[9])
  await page.goBack()
  await isClosed(page)
})

test('thrown, it goes on to a photo that is further than the finger went', async ({ page }) => {
  const photos = await openList(page)
  await openPhoto(page, 0)
  await centers(page, photos[0])
  await settled(page)
  const [x, y] = await spotOf(page, 0)
  // 56 pixels in 80 milliseconds: two photos by hand, and eight more
  await play(page, [
    { finger: 1, at: [x, y], does: 'down', after: 600 },
    ...[1, 2, 3, 4].map((i) => ({ finger: 1, at: [x - 14 * i, y] as [number, number], does: 'move' as const, after: 20 })),
    { finger: 1, at: [x - 56, y], does: 'up', after: 0 },
  ])
  await shows(page, photos[10])
  await centers(page, photos[10])
})

test('pressed while it still runs from a throw, it only stops', async ({ page }) => {
  const photos = await openList(page)
  await openPhoto(page, 0)
  await centers(page, photos[0])
  await settled(page)
  const [x, y] = await spotOf(page, 0)
  const thrown = [
    { finger: 1, at: [x, y] as [number, number], does: 'down' as const, after: 600 },
    ...[1, 2, 3, 4].map((i) => ({ finger: 1, at: [x - 14 * i, y] as [number, number], does: 'move' as const, after: 20 })),
    { finger: 1, at: [x - 56, y] as [number, number], does: 'up' as const, after: 0 },
  ]
  // In the same moment, so that it has gone no further than the finger
  await play(page, [...thrown, ...press([x + 66, y], 100)])
  await shows(page, photos[2])
  await centers(page, photos[2])
  // And the photo itself ends it as well, and is pressed as before. By then the strip would have gone on
  await play(page, [...thrown, ...press(centerOf(page), 100)])
  await expect.poll(() => isBare(page)).toBe(true)
  await shows(page, photos[4])
  await centers(page, photos[4])
})

test('a flick is stopped, and ended, also before it has brought another photo', async ({ page }) => {
  const photos = await openList(page)
  await openPhoto(page, 5)
  await centers(page, photos[5])
  await settled(page)
  const [x, y] = await spotOf(page, 0)
  // So short that the photo is still the same when it is let go of
  const flick = [
    { finger: 1, at: [x, y] as [number, number], does: 'down' as const, after: 600 },
    { finger: 1, at: [x - 10, y] as [number, number], does: 'move' as const, after: 20 },
    { finger: 1, at: [x - 10, y] as [number, number], does: 'up' as const, after: 0 },
  ]
  const status = viewer(page).getByRole('status')
  await play(page, [...flick, ...press([x + 66, y], 50)])
  await centers(page, photos[5])
  // By a key, which is told of in the same moment
  await play(page, flick)
  await viewer(page).evaluate((e) => e.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })))
  await expect.poll(async () => (await middle(page)).color).not.toBe(photos[5]?.color)
  await rest(page)
  await agree(page)
  await expect(status).not.toBeEmpty()
  // A press on the strip that comes while the finger is down when the photo changes
  await play(page, [...flick, { finger: 1, at: [x + 38, y], does: 'down', after: 50 }])
  await play(page, [{ finger: 1, at: [x + 38, y], does: 'up', after: 60 }])
  await rest(page)
  await agree(page)
  await expect(status).not.toBeEmpty()
})

test('dragged very far it is as exact, and it ends at the last photo', async ({ page }) => {
  await openList(page)
  await openPhoto(page, 0)
  await settled(page)
  const [x, y] = await spotOf(page, 0)
  // Fingers are told of here wherever they are
  const by = (count: number) => play(page, [...go([x, y], [x - count * pitch, y]), { finger: 1, at: [x - count * pitch, y], does: 'up' }])
  await by(300)
  await agree(page)
  const { width = 0 } = (await strip(page).boundingBox()) ?? {}
  expect((await smalls(page)).length).toBeLessThan(width / pitch + 8)
  await by(300)
  await agree(page)
  expect((await smalls(page)).filter((one) => one.x > 1)).toEqual([])
  await page.keyboard.press('ArrowRight')
  await agree(page)
  expect((await smalls(page)).filter((one) => one.x > 1)).toEqual([])
})

test('it ends at the first photo', async ({ page }) => {
  const photos = await openList(page)
  await openPhoto(page, 1)
  await centers(page, photos[1])
  await settled(page)
  const [x, y] = await spotOf(page, 0)
  await play(page, [...go([x - 100, y], [x + 80, y]), { finger: 1, at: [x + 80, y], does: 'up' }])
  await shows(page, photos[0])
  await centers(page, photos[0])
})

test('only the photo it stays at is read large, and those beside it once it is let go of', async ({ page }) => {
  const asked: string[] = []
  await page.route(previews, async (route) => {
    asked.push(idOf(route.request().url()))
    await route.continue()
  })
  const photos = await openList(page)
  const ids = await idsOf(page)
  await openPhoto(page, 0)
  await expect.poll(() => new Set(asked)).toEqual(new Set(ids.slice(0, 3)))
  await centers(page, photos[0])
  await settled(page)
  const [x, y] = await spotOf(page, 0)
  asked.length = 0
  // Nine photos in one go, and the finger stays down
  const to: [number, number] = [x + 100 - 9 * pitch, y]
  await play(page, go([x + 100, y], to))
  await expect.poll(() => asked).toEqual([ids[9]])
  await expect.poll(async () => (await middle(page)).long).toBe(large)
  // Whatever is asked for is asked for by now
  await page.evaluate(() => fetch('api/status'))
  expect(asked).toEqual([ids[9]])
  await play(page, [{ finger: 1, at: to, does: 'up', after: 200 }])
  await expect.poll(() => asked.toSorted()).toEqual(ids.slice(7, 12).toSorted())
  await shows(page, photos[9])
})

test('those beside the photo it stays at are not read, though they are there from before', async ({ page }) => {
  const asked: string[] = []
  let come = () => {}
  const held = new Promise<void>((done) => (come = done))
  await page.route(previews, async (route) => {
    asked.push(idOf(route.request().url()))
    await held
    await route.continue().catch(() => {})
  })
  const photos = await openList(page)
  const ids = await idsOf(page)
  await openPhoto(page, 3)
  await centers(page, photos[3])
  await settled(page)
  const [x, y] = await spotOf(page, 0)
  // On a slow machine those beside it may have been asked for as well, and are told of by now
  await page.evaluate(() => fetch('api/status'))
  asked.length = 0
  await play(page, go([x, y], [x - pitch, y]))
  await expect.poll(() => asked).toContain(ids[4])
  asked.length = 0
  come()
  await expect.poll(async () => (await middle(page)).long).toBe(large)
  await page.evaluate(() => fetch('api/status'))
  expect(asked).toEqual([])
  await play(page, [{ finger: 1, at: [x - pitch, y], does: 'up', after: 200 }])
  await expect.poll(() => asked.length).toBe(4)
})

test('a large picture that is on its way is given up when the strip is dragged on', async ({ page }) => {
  const ended: string[] = []
  await page.route(previews, () => {})
  page.on('requestfailed', (request) => previews.test(request.url()) && ended.push(idOf(request.url())))
  const photos = await openList(page)
  const ids = await idsOf(page)
  const asked = page.waitForRequest(previews)
  await openPhoto(page, 0)
  await asked
  await centers(page, photos[0])
  await settled(page)
  const [x, y] = await spotOf(page, 0)
  await play(page, go([x, y], [x - 4 * pitch, y]))
  await expect.poll(() => ended).toContain(ids[0])
})

test('while it is dragged another key, or the way back, has the photo that is there', async ({ page }) => {
  const photos = await openList(page)
  await openPhoto(page, 1)
  await centers(page, photos[1])
  await settled(page)
  const [x, y] = await spotOf(page, 0)
  await play(page, go([x, y], [x - 4 * pitch, y]))
  await page.keyboard.press('ArrowRight')
  await shows(page, photos[6])
  // It is over: the photo is told of, which one that only goes by is not
  await expect(viewer(page).getByRole('status')).toContainText(photos[6]?.name ?? 'no name')
  // The finger has nothing more to say
  await play(page, [{ finger: 1, at: [x - 8 * pitch, y], does: 'move' }, { finger: 1, at: [x - 8 * pitch, y], does: 'up' }])
  await shows(page, photos[6])
  await centers(page, photos[6])
  await play(page, go([x, y], [x + 3 * pitch, y]))
  await expect.poll(async () => (await middle(page)).color).toBe(photos[3]?.color)
  await page.keyboard.press('Escape')
  await isClosed(page)
  expect(await focused(page)).toBe(photos[3]?.name)
  await play(page, [{ finger: 1, at: [x + 3 * pitch, y], does: 'up' }])
  // It opens as if nothing had been
  await openPhoto(page, 5)
  await centers(page, photos[5])
  await play(page, go([x, y], [x - 2 * pitch, y]))
  await expect.poll(async () => (await middle(page)).color).toBe(photos[7]?.color)
  await page.goBack()
  await isClosed(page)
  expect(await focused(page)).toBe(photos[7]?.name)
})

test('a key right after the finger moved has the photo that is under it, though it was not drawn yet', async ({ page }) => {
  const photos = await openList(page)
  await openPhoto(page, 1)
  await centers(page, photos[1])
  await settled(page)
  const [x, y] = await spotOf(page, 0)
  await page.evaluate(() => void (window.requestAnimationFrame = () => 0))
  await play(page, go([x, y], [x - 4 * pitch, y]))
  await page.keyboard.press('ArrowRight')
  await shows(page, photos[6])
})

test('a page that nobody sees any more has come to its photo', async ({ page }) => {
  const photos = await openList(page)
  await openPhoto(page, 1)
  await centers(page, photos[1])
  await settled(page)
  const before = await inURL(page)
  const [x, y] = await spotOf(page, 0)
  await play(page, go([x, y], [x - 4 * pitch, y]))
  await show(page, false)
  await expect.poll(() => inURL(page)).not.toBe(before)
  await show(page, true)
  await shows(page, photos[5])
})

test('photos that come while it is dragged leave the finger at its own', async ({ page, words }) => {
  const photos = await openList(page)
  await openPhoto(page, 2)
  await centers(page, photos[2])
  await settled(page)
  await add(page, 2)
  let come = () => {}
  const held = new Promise<void>((done) => (come = done))
  await page.route('**/api/view/library', async (route) => {
    await held
    await route.fallback()
  })
  // A page that is hidden ends it, so the list is asked for before and comes later
  await comeBack(page)
  const [x, y] = await spotOf(page, 0)
  await play(page, go([x, y], [x - 3 * pitch, y]))
  await expect.poll(async () => (await middle(page)).color).toBe(photos[5]?.color)
  come()
  await expect(page.locator('[role=region]')).toHaveAttribute('aria-label', words.photoCount(422))
  const to: [number, number] = [x - 5 * pitch, y]
  await play(page, [
    { finger: 1, at: to, does: 'move' },
    { finger: 1, at: to, does: 'move', after: 200 },
    { finger: 1, at: to, does: 'up' },
  ])
  await shows(page, photos[7])
  await centers(page, photos[7])
})

for (const [what, leave] of [
  ['all photos go', leaveNone],
  ['it goes, and all others but one', (page: Page) => leaveFirst(page, 1)],
] as const) {
  test(`when ${what} while it is dragged, the one that was there stays as long as it is looked at`, async ({ page }) => {
    const photos = await openList(page)
    await openPhoto(page, 2)
    await centers(page, photos[2])
    await settled(page)
    await leave(page)
    let come = () => {}
    const held = new Promise<void>((done) => (come = done))
    await page.route('**/api/view/library', async (route) => {
      await held
      await route.fallback()
    })
    await comeBack(page)
    const [x, y] = await spotOf(page, 0)
    await play(page, go([x, y], [x - 3 * pitch, y]))
    await expect.poll(async () => (await middle(page)).color).toBe(photos[5]?.color)
    come()
    await expect(strip(page)).toBeHidden()
    await play(page, [{ finger: 1, at: [x - 5 * pitch, y], does: 'move' }, { finger: 1, at: [x - 5 * pitch, y], does: 'up' }])
    await shows(page, photos[5])
    await page.keyboard.press('Escape')
    await expect(viewer(page)).toHaveCount(0)
  })
}

test('when the photo goes from the list right after a throw, it stays, and can be saved', async ({ page, words }) => {
  // Once told to, the page takes in a month when the finger goes up, before the strip has moved
  await page.addInitScript(() => {
    const { json } = Response.prototype
    const isUp = new Promise((done) => window.addEventListener('touchend', done, { once: true }))
    Response.prototype.json = async function (this: Response) {
      const found: unknown = await json.call(this)
      const { dataset } = document.documentElement
      if (dataset['holds'] && /library\/[^/]+\?v=/.test(this.url)) {
        dataset['held'] = 'true'
        await isUp
      }
      return found
    }
  })
  await add(page, 2)
  const photos = await openList(page)
  await openPhoto(page, 1)
  await centers(page, photos[1])
  await settled(page)
  await page.unroute('**/api/view/library')
  await page.evaluate(() => void (document.documentElement.dataset['holds'] = 'true'))
  await comeBack(page)
  await expect(page.locator('html[data-held]')).toHaveCount(1)
  const [x, y] = await spotOf(page, 0)
  // So short that the photo is still the same when it is let go of
  await play(page, [
    { finger: 1, at: [x, y], does: 'down', after: 600 },
    { finger: 1, at: [x - 10, y], does: 'move', after: 20 },
    { finger: 1, at: [x - 12, y], does: 'move', after: 5 },
    { finger: 1, at: [x - 12, y], does: 'up', after: 0 },
  ])
  await expect(page.locator('[role=region]')).toHaveAttribute('aria-label', words.photoCount(420))
  // It comes to rest where it was, half a photo before the first one there is now
  await expect.poll(async () => Math.round((await smalls(page))[0]?.x ?? 0)).toBe(19)
  await shows(page, photos[1])
  const saved = page.waitForRequest(/\/ffffffff-[^/]+\/download/)
  await viewer(page).getByRole('button', { name: words.save, exact: true }).click()
  await saved
  // And the next one can be gone to
  await page.keyboard.press('ArrowRight')
  await shows(page, photos[2])
  await centers(page, photos[2])
})

test('thrown to a photo that goes meanwhile, it comes to the last there is, which can be saved', async ({ page, words }) => {
  const photos = await openList(page)
  await openPhoto(page, 0)
  await centers(page, photos[0])
  await settled(page)
  const before = await inURL(page)
  await leaveFirst(page, 6)
  let come = () => {}
  const comes = new Promise<void>((done) => (come = done))
  await page.route('**/api/view/library', async (route) => {
    await comes
    await route.fallback()
  })
  await comeBack(page)
  // The strip stands still on its way until the list is there
  await page.evaluate(() => {
    const own = window.requestAnimationFrame.bind(window)
    const waiting: FrameRequestCallback[] = []
    window.requestAnimationFrame = (run) => waiting.push(run)
    const goOn = () => {
      window.requestAnimationFrame = own
      for (const run of waiting) own(run)
    }
    Object.assign(window, { goOn })
  })
  const [x, y] = await spotOf(page, 0)
  // To about the tenth photo
  await play(page, [
    { finger: 1, at: [x, y], does: 'down', after: 600 },
    ...[14, 28, 42, 56].map((by) => ({ finger: 1, at: [x - by, y] as [number, number], does: 'move' as const, after: 20 })),
    { finger: 1, at: [x - 56, y], does: 'up', after: 0 },
  ])
  await expect.poll(async () => (await middle(page)).color).toBe(photos[2]?.color)
  come()
  await expect(page.locator('[role=region]')).toHaveAttribute('aria-label', words.photoCount(6))
  await page.evaluate(() => (window as unknown as { goOn(): void }).goOn())
  await centers(page, photos[5])
  // Until it has come to the photo nothing is said of it
  await expect.poll(() => inURL(page)).not.toBe(before)
  await shows(page, photos[5])
  const saved = page.waitForRequest(/\/download$/)
  await viewer(page).getByRole('button', { name: words.save, exact: true }).click()
  await saved
})

test('a video goes on when the strip is only touched, and begins once the strip has come to it', async ({ page, words }) => {
  const { photos, at } = await openVideo(page, words)
  await centers(page, photos[at])
  await goesOn(page)
  await settled(page)
  const isSame = await video(page).evaluateHandle((e) => e)
  const [x, y] = await spotOf(page, 0)
  await play(page, go([x, y], [x - 10, y]))
  await expect.poll(async () => (await smalls(page)).some((one) => one.width > 26 && one.width < 33)).toBe(true)
  await play(page, [{ finger: 1, at: [x - 10, y], does: 'up' }])
  await centers(page, photos[at])
  expect(await video(page).evaluate((e, before) => e === before, isSame)).toBe(true)
  await play(page, go([x, y], [x - pitch, y]))
  await expect(page.locator('video')).toHaveCount(0)
  await expect(viewer(page).getByRole('slider')).toHaveCount(0)
  await play(page, [{ finger: 1, at: [x, y], does: 'move' }, { finger: 1, at: [x, y], does: 'move', after: 200 }])
  await expect.poll(async () => (await middle(page)).color).toBe(photos[at]?.color)
  // The strip rests under the finger, so its picture is read, and no more than that
  await expect.poll(async () => (await middle(page)).long).toBe(large)
  await expect(viewer(page)).toHaveAttribute('aria-label', new RegExp(`^${photos[at]?.name}`))
  await expect(viewer(page).getByRole('slider')).toHaveCount(0)
  // Nothing tells that none is to come. One that is looked at would be there by now
  await page.waitForTimeout(600)
  await expect(page.locator('video')).toHaveCount(0)
  await play(page, [{ finger: 1, at: [x, y], does: 'up' }])
  await goesOn(page)
})

test('someone who wants less motion has it follow the finger, and stop where that lets go', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const photos = await openList(page)
  await openPhoto(page, 0)
  await centers(page, photos[0])
  await settled(page)
  const [x, y] = await spotOf(page, 0)
  await play(page, [
    { finger: 1, at: [x, y], does: 'down', after: 600 },
    ...[1, 2, 3, 4].map((i) => ({ finger: 1, at: [x - 14 * i, y] as [number, number], does: 'move' as const, after: 20 })),
    { finger: 1, at: [x - 56, y], does: 'up', after: 0 },
  ])
  await shows(page, photos[2])
  await centers(page, photos[2])
})
