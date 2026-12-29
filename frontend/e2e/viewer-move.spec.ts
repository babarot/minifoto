import { centerOf, lift, play, settled } from './closeup'
import { expect, leaveOut, test } from './fixture'
import { region, scrollTo } from './library'
import { named } from './named'
import { send, wheel } from './pinch'
import { spotOf } from './strip'
import { allLarge, drag, inList, inURL, isClosed, isOpen, large, middle, openList, openPhoto, rest, rowAt, shows, slowRow, stopRow, viewer } from './viewer'

// From one photo to the next.

test('a finger or the mouse goes on and back, and stops at the first one', async ({ page, isMobile, browserName }) => {
  const photos = await openList(page)
  await openPhoto(page, 1)
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }
  const [left, right, y] = [width * 0.1, width * 0.9, height / 2]
  const how = { isMobile, name: browserName }
  await drag(page, [[right, y], [left, y]], how)
  await rest(page)
  await shows(page, photos[2])
  for (const at of [1, 0, 0]) {
    await drag(page, [[left, y], [right, y]], how)
    await rest(page)
    await shows(page, photos[at])
  }
  // Less than half of the way it goes back to where it was
  await drag(page, [[right, y], [right - width * 0.3, y]], how)
  await rest(page)
  await shows(page, photos[0])
})

test('the arrow keys go on, the URL with them, and a reload shows the same photo', async ({ page }) => {
  const photos = await openList(page)
  await openPhoto(page, 4)
  const url = await inURL(page)
  await page.keyboard.press('Escape')
  await isClosed(page)
  await openPhoto(page, 0)
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowLeft')
  await shows(page, photos[4])
  // The last one is written a little later
  await expect.poll(() => inURL(page)).toBe(url)
  await page.reload()
  await shows(page, photos[4])
  // One step back is the list, however many photos there were
  await page.goBack()
  await isClosed(page)
})

test('touched on its way it stays under the finger, on a screen that is no whole number of pixels wide', async ({ page }) => {
  await openList(page)
  await openPhoto(page, 0)
  await settled(page)
  await viewer(page).evaluate((e) => {
    e.style.width = `${innerWidth - 0.4}px`
  })
  await slowRow(page, true)
  // What is left out of the width adds up with every photo
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowRight')
  await stopRow(page)
  const before = await rowAt(page)
  await play(page, [{ finger: 1, at: centerOf(page), does: 'down' }])
  expect(Math.abs((await rowAt(page)) - before)).toBeLessThan(0.5)
})

test('it goes on into the next month', async ({ page }) => {
  await openList(page)
  await openPhoto(page, 0)
  const month = async () => (await inURL(page))?.split('/')[0]
  const from = await month()
  for (let i = 0; i < 60 && (await month()) === from; i++) {
    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(20)
  }
  await expect.poll(month).not.toBe(from)
  await expect.poll(async () => (await middle(page)).long).toBe(large)
})

test('gone on into a month that cannot be read, it says so until it can', async ({ page, words, problems }) => {
  // With every failure it waits longer before it asks again, up to 30 seconds
  test.setTimeout(90_000)
  await openList(page)
  await openPhoto(page, 0)
  const [own = '', first = ''] = (await inURL(page))?.split('/') ?? []
  const last = await page.evaluate(async (name) => {
    const { months } = (await (await fetch('api/view/library')).json()) as { months: { month: string; version: string }[] }
    const version = months.find(({ month }) => month === name)?.version
    return ((await (await fetch(`api/view/library/${name}?v=${version}`)).json()) as { ids: string[] }).ids.at(-1) ?? ''
  }, own)
  let state: 'held' | 'broken' | 'back' = 'held'
  let failed = 0
  const waiting: (() => void)[] = []
  await page.route('**/api/view/library/*', async (route) => {
    if (route.request().url().includes(`/${own}?`)) return route.continue()
    if (state === 'held') await new Promise<void>((done) => waiting.push(done))
    if (state === 'back') return route.continue()
    failed++
    return route.abort()
  })
  await page.goto(page.url().replace(first, last))
  await isOpen(page)
  await expect.poll(async () => (await middle(page)).long).toBe(large)
  const label = () => viewer(page).getAttribute('aria-label')
  await page.keyboard.press('ArrowRight')
  await rest(page)
  expect(await label()).toBe(words.photo)
  const status = viewer(page).getByRole('status')
  // It is only on its way so far
  await expect.poll(() => waiting.length).toBeGreaterThan(0)
  await expect(status).toBeEmpty()
  state = 'broken'
  for (const goOn of waiting) goOn()
  await expect(status).toHaveText(words.cannotLoadPhotos, { timeout: 20_000 })
  await expect(status).toBeInViewport({ ratio: 1 })
  // One failure may be nothing
  expect(failed).toBeGreaterThanOrEqual(3)
  // Not over the photos of the list
  const [x, y] = centerOf(page)
  await play(page, [
    { finger: 1, at: [x, y], does: 'down', after: 600 },
    ...[20, 40, 60].map((by) => ({ finger: 1, at: [x, y + by] as [number, number], does: 'move' as const })),
  ])
  await expect(status).toBeHidden()
  await play(page, [{ finger: 1, at: [x, y], does: 'move', after: 300 }, ...lift([x, y])])
  await expect(status).toBeVisible()
  // Nor while the strip runs through others that are as unknown
  const [left, top] = await spotOf(page, 0)
  await play(page, [
    { finger: 1, at: [left, top], does: 'down', after: 600 },
    ...[20, 40, 60].map((by) => ({ finger: 1, at: [left - by, top] as [number, number], does: 'move' as const })),
  ])
  await expect(status).toBeEmpty()
  await play(page, [{ finger: 1, at: [left - 60, top], does: 'up', after: 300 }])
  await expect(status).toHaveText(words.cannotLoadPhotos)
  // It asks again by itself
  state = 'back'
  await expect.poll(label, { timeout: 35_000 }).not.toBe(words.photo)
  await expect(status).not.toHaveText(words.cannotLoadPhotos)
  await expect.poll(async () => (await middle(page)).long).toBe(large)
  leaveOut(problems, 'console: Failed to load resource: net::ERR_FAILED')
})

test('the photos beside it are sharp as soon as they are gone to', async ({ page }) => {
  const photos = await openList(page)
  await openPhoto(page, 4)
  await allLarge(page, 5)
  await page.route('**/photo/**/preview*', () => {})
  const found = await viewer(page).evaluate((e) => {
    e.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    // In the same moment, before anything can be read
    const row = [...e.querySelectorAll<HTMLElement>('[style*="--n"]')]
    const next = row.find((slide) => slide.style.getPropertyValue('--n') === '1')
    const image = next?.querySelector('img')
    return { color: (next?.firstElementChild as HTMLElement | undefined)?.style.backgroundColor, long: Math.max(image?.naturalWidth ?? 0, image?.naturalHeight ?? 0) }
  })
  expect(found.color).toBe(photos[5]?.color)
  const long = await viewer(page).evaluate((e) => Math.max(...[...e.querySelectorAll('[style*="--n: 1"] img, [style*="--n:1"] img')].map((i) => Math.max((i as HTMLImageElement).naturalWidth, (i as HTMLImageElement).naturalHeight))))
  expect(long).toBe(large)
  await shows(page, photos[5])
})

test('what is still on its way for a photo that is far by now is given up', async ({ page }) => {
  await openList(page)
  const asked: string[] = []
  const given: string[] = []
  await page.route('**/photo/**/preview*', () => {})
  page.on('request', (r) => r.url().includes('/preview') && asked.push(r.url()))
  page.on('requestfailed', (r) => r.url().includes('/preview') && given.push(r.url()))
  await openPhoto(page, 0)
  await expect.poll(() => asked.length).toBe(1)
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
  await expect.poll(() => given).toContain(asked[0])
})

test('nothing behind it can be reached: no photo by the focus, no other columns by a pinch', async ({ page, words }) => {
  await openList(page)
  const inRow = () => region(page).evaluate((e) => new Set([...e.querySelectorAll<HTMLElement>('button')].map((photo) => photo.style.left)).size)
  const before = await inRow()
  await openPhoto(page, 4)
  const isInside = await page.evaluate(() => {
    document.querySelector<HTMLElement>('[role=region] button')?.focus()
    return document.activeElement?.closest('dialog') !== null
  })
  expect(isInside).toBe(true)
  const close = `dialog button[aria-label="${words.close}"]`
  for (const on of ['dialog > div', close]) {
    await wheel(page, 60, on)
    await send(page, on, 'touchstart', { touches: [{ x: 50, y: 50 }, { x: 250, y: 250 }] })
    await send(page, on, 'touchmove', { touches: [{ x: 130, y: 130 }, { x: 170, y: 170 }] })
    await send(page, on, 'touchend', { touches: [] })
    await send(page, on, 'gesturestart', { scale: 1, clientX: 150, clientY: 150 })
    await send(page, on, 'gesturechange', { scale: 0.3, clientX: 150, clientY: 150 })
    await send(page, on, 'gestureend', { scale: 0.3, clientX: 150, clientY: 150 })
  }
  await page.keyboard.press('Escape')
  await isClosed(page)
  expect(await inRow()).toBe(before)
})

test('without a photo that was gone to far away, the list comes along', async ({ page, words }) => {
  await openList(page)
  await scrollTo(page, 3000)
  await named(region(page))
  const photos = await inList(page)
  const at = Math.floor(photos.length / 2)
  await openPhoto(page, at)
  for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight')
  // It has no name before its month is there
  const label = () => viewer(page).getAttribute('aria-label')
  await expect.poll(label).not.toBe(words.photo)
  const name = (await label()) ?? ''
  await page.keyboard.press('Escape')
  await isClosed(page)
  const found = await page.evaluate(() => {
    const photo = document.activeElement as HTMLElement
    const { top, bottom } = photo.getBoundingClientRect()
    return { name: photo.ariaLabel ?? '', isSeen: top >= 0 && bottom <= innerHeight }
  })
  expect(found.isSeen).toBe(true)
  expect(name.startsWith(found.name)).toBe(true)
  expect(photos.map((photo) => photo.name).indexOf(found.name)).not.toBe(at)
})

test('gone on faster than the months come, the buttons stay and keep the focus', async ({ page, words }) => {
  const asked = new Set<string>()
  let isHeld = false
  await page.route('**/api/view/library/*', async (route) => {
    // Only the first months are answered
    if (asked.size < 6) asked.add(route.request().url())
    if (asked.has(route.request().url())) await route.fallback()
    else isHeld = true
  })
  await openList(page)
  // One that is far away is asked for once all before it are there, so that no
  // name comes after the photo without one was gone to
  await expect.poll(() => isHeld).toBe(true)
  await openPhoto(page, 0)
  const next = viewer(page).getByRole('button', { name: words.next })
  await next.focus()
  const label = () => viewer(page).getAttribute('aria-label')
  await next.evaluate(async (e, unknown) => {
    for (let i = 0; i < 400 && e.closest('dialog')?.ariaLabel !== unknown; i++) {
      ;(e as HTMLElement).click()
      // Each is drawn by React, but only some by the browser: WebKit on Linux
      // has about ten frames in a second
      await (i % 4 === 3 ? new Promise(requestAnimationFrame) : Promise.resolve())
    }
  }, words.photo)
  expect(await label()).toBe(words.photo)
  await expect(next).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect.poll(label).not.toBe(words.photo)
  // Closed there, the list goes to that place, and has the focus there
  await page.keyboard.press('ArrowRight')
  await expect.poll(label).toBe(words.photo)
  await page.keyboard.press('Escape')
  await isClosed(page)
  expect(await region(page).evaluate((e) => e.scrollTop)).toBeGreaterThan(0)
  const { isPhoto, top, bottom, height } = await page.evaluate(() => {
    const it = document.activeElement
    const box = it?.getBoundingClientRect() ?? new DOMRect()
    return { isPhoto: it?.matches('[role=region] button') ?? false, top: box.top, bottom: box.bottom, height: innerHeight }
  })
  expect(isPhoto).toBe(true)
  expect(top).toBeGreaterThanOrEqual(0)
  expect(bottom).toBeLessThanOrEqual(height)
})
