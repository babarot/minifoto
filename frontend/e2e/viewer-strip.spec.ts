import { centerOf, isBare, play, press, settled, spread, twoPresses, zoomBy } from './closeup'
import { add, change, comeBack, leaveOne } from './change'
import { expect, leaveOut, test } from './fixture'
import { ready, region } from './library'
import { named } from './named'
import { centers, smalls, spotOf, strip } from './strip'
import { openVideo } from './video'
import { drag, inURL, isClosed, openList, openPhoto, rest, shows, viewer } from './viewer'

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
  // In one go, so that the strip has not moved: it is the same photo of the strip every time
  await play(page, [...press([x, y]), ...press([x + 28, y], 100), ...press([x + 56, y], 100)])
  await shows(page, photos[4])
  await centers(page, photos[4])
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
  await expect.poll(async () => (await smalls(page)).find(({ x }) => Math.abs(x) < 0.1)?.color).toBe(
    await viewer(page).evaluate((e) => {
      const slide = [...e.querySelectorAll<HTMLElement>('[style*="--n"]')].find((one) => Math.abs(one.getBoundingClientRect().left) < 1)
      return (slide?.firstElementChild as HTMLElement | undefined)?.style.backgroundColor
    }),
  )
  expect((await smalls(page)).length).toBeGreaterThan(width / 28 - 2)
})

test('hidden with the buttons it takes no press, which brings all of them back', async ({ page }) => {
  const photos = await openList(page)
  await openPhoto(page, 2)
  await settled(page)
  const at = await spotOf(page, 2)
  await play(page, press(centerOf(page)))
  await expect(strip(page)).toBeHidden()
  await page.mouse.click(...at)
  await expect.poll(() => isBare(page)).toBe(false)
  await expect(strip(page)).toBeVisible()
  await shows(page, photos[2])
})

test('beside a zoomed photo there is none, also when the buttons are back, and the next one that opens has it', async ({ page, words }) => {
  const photos = await openList(page)
  await openPhoto(page, 2)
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
  await settled(page)
  await zoomBy(page, centerOf(page), 80, 200)
  await play(page, twoPresses(centerOf(page)))
  await expect(strip(page)).toBeVisible()
})

test('what is done on the strip neither closes the photo nor zooms it, and changes nothing in the list', async ({ page, isMobile, browserName }) => {
  const photos = await openList(page)
  const inRow = () => region(page).evaluate((e) => new Set([...e.querySelectorAll<HTMLElement>('button')].map((photo) => photo.style.left)).size)
  const columns = await inRow()
  await openPhoto(page, 3)
  await centers(page, photos[3])
  await settled(page)
  const [x, y] = await spotOf(page, 0)
  await drag(page, [[x, y], [x, y + 60]], { isMobile, name: browserName })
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
  const [x, y] = await spotOf(page, 0)
  await page.mouse.click(x + 19, y)
  await expect.poll(() => inURL(page)).not.toContain('ffffffff-')
  await expect.poll(async () => Math.round((await smalls(page))[0]?.x ?? 1)).toBe(0)
  leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 404 (Not Found)')
})

test('a photo by itself has no strip', async ({ page, words }) => {
  await leaveOne(page)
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
    const goesOn = isFirst
    isFirst = false
    if (!goesOn) await held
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
