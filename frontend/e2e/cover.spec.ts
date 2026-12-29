import type { Page } from '@playwright/test'
import { add, comeBack } from './change'
import { expect } from './fixture'
import { open, photoAt, scrollTo, told, topOf, wheel, test } from './pinch'

// What the grid does for something that lies over it, such as one photo that
// is shown large.

/** The photos in the page, from the top of the list if that is in it. */
const names = (page: Page) => page.evaluate(() => [...window.place.querySelectorAll('button')].map((e) => e.ariaLabel ?? ''))

const spotOf = (page: Page, index: number) => page.evaluate((i) => window.grid.spotOf(i), index)

/** Waits until the photos on the screen have their pictures. */
const pictures = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(() =>
        [...window.place.querySelectorAll('button')]
          .filter((e) => e.getBoundingClientRect().top < window.place.clientHeight && e.getBoundingClientRect().bottom > 0)
          .every((e) => [...e.querySelectorAll('img')].some((image) => getComputedStyle(image).opacity === '1')),
      ),
    )
    .toBe(true)

test('while it is covered it reads no pictures, does not say what is in sight, and takes no pinch', async ({ grid }) => {
  await open(grid, { columns: 3 })
  await pictures(grid)
  await grid.evaluate(() => {
    const view = window.store.photos.view('library')
    const look = view.look.bind(view)
    window.asked = []
    const tellToo: typeof look = (first, last) => {
      window.asked.push(first)
      look(first, last)
    }
    Object.assign(view, { look: tellToo })
    window.grid.cover(true)
  })
  // Those asked for before are told of by now
  await grid.evaluate(() => fetch('api/status'))
  const asked: string[] = []
  grid.on('request', (request) => {
    if (request.url().includes('/photo/')) asked.push(request.url())
  })
  await scrollTo(grid, 9000)
  await wheel(grid, -100)
  // The list is at rest by then, which is when it would read what is missing
  await grid.waitForTimeout(300)
  expect(asked).toEqual([])
  expect(await grid.evaluate(() => window.asked)).toEqual([])
  expect((await told(grid)).chosen).toEqual([])
  await grid.evaluate(() => window.grid.cover(false))
  await pictures(grid)
  expect((await grid.evaluate(() => window.asked)).length).toBeGreaterThan(0)
  await wheel(grid, -100)
  expect((await told(grid)).chosen).not.toEqual([])
})

test('a pinch that goes on while it is covered comes to nothing, also afterwards', async ({ grid }) => {
  await open(grid, { columns: 3 })
  // All in one moment, as it is over when nothing comes for a while
  const chosen = await grid.evaluate(() => {
    const turn = () => window.place.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: 100 }))
    const { chosen: all } = window.pinched
    turn()
    const before = all.length
    window.grid.cover(true)
    turn()
    const during = all.length
    window.grid.cover(false)
    window.place.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: 0.1 }))
    return [before, during, all.length]
  })
  expect(chosen).toEqual([1, 1, 1])
})

test('a photo that gets the focus is brought into sight, though it is in the page already', async ({ grid }) => {
  await open(grid, { columns: 3 })
  const at = await grid.evaluate(() => {
    window.grid.set({ covered: 80, bottom: 60 })
    const { clientHeight } = window.place
    const index = [...window.place.querySelectorAll('button')].findIndex((e) => e.getBoundingClientRect().top > clientHeight)
    window.grid.focus(index)
    const { top, bottom } = document.activeElement?.getBoundingClientRect() ?? new DOMRect()
    return { index, top, bottom }
  })
  expect(at.index).toBeGreaterThan(0)
  expect(at.top).toBeGreaterThanOrEqual(80)
  expect(at.bottom).toBeLessThanOrEqual(540)
})

test('a photo is brought into sight, and one that is there stays where it is', async ({ grid }) => {
  await open(grid, { columns: 3 })
  await grid.evaluate(() => window.grid.set({ covered: 80, bottom: 60 }))
  const all = await names(grid)
  await grid.evaluate(() => window.grid.bring(4))
  expect(await topOf(grid)).toBe(0)
  for (const index of [200, 100]) {
    await grid.evaluate((i) => window.grid.bring(i), index)
    const spot = await spotOf(grid, index)
    if (!spot) throw new Error('no spot')
    expect(spot.y).toBeGreaterThanOrEqual(80)
    expect(spot.y + spot.height).toBeLessThanOrEqual(540)
    const top = await topOf(grid)
    await grid.evaluate((i) => window.grid.bring(i), index)
    expect(await topOf(grid)).toBe(top)
  }
  await grid.evaluate(() => window.grid.bring(4))
  const spot = await spotOf(grid, 4)
  if (!spot) throw new Error('no spot')
  expect(await photoAt(grid, spot.x + spot.width / 2, spot.y + spot.height / 2)).toBe(all[4])
  expect(await spotOf(grid, 420)).toBeUndefined()
  expect(await spotOf(grid, -1)).toBeUndefined()
})

test('it gives the picture of a photo once that has come', async ({ grid }) => {
  await open(grid, { columns: 3 })
  await pictures(grid)
  const isThat = await grid.evaluate(() => window.grid.pictureOf(4) === window.place.querySelectorAll('button')[4]?.querySelector('img'))
  expect(isThat).toBe(true)
  expect(await grid.evaluate(() => window.grid.pictureOf(300) === undefined)).toBe(true)
})

test('the place of a photo that is shown elsewhere stays empty, also after a scroll and in another list', async ({ grid }) => {
  await open(grid, { columns: 3 })
  const name = (await names(grid))[4]
  const empty = () =>
    grid.evaluate(() => [...window.place.querySelectorAll('button')].filter((e) => getComputedStyle(e).visibility === 'hidden').map((e) => e.ariaLabel))
  await grid.evaluate(() => window.grid.lift(4))
  expect(await empty()).toEqual([name])
  await scrollTo(grid, 9000)
  expect(await empty()).toEqual([])
  await scrollTo(grid, 0)
  expect(await empty()).toEqual([name])
  await add(grid, 2)
  await comeBack(grid)
  await expect.poll(() => grid.evaluate(() => window.store.photos.view('library').state().list?.count)).toBe(422)
  expect(await empty()).toEqual([name])
  await grid.evaluate(() => window.grid.lift(undefined))
  expect(await empty()).toEqual([])
})

test('a photo that is not in the list is no reason to fail', async ({ grid }) => {
  await open(grid, { columns: 3 })
  await grid.evaluate(() => {
    window.place.tabIndex = 0
    for (const index of [-1, 420]) {
      window.grid.bring(index)
      window.grid.focus(index)
    }
  })
  expect(await topOf(grid)).toBe(0)
  expect(await grid.evaluate(() => document.activeElement === window.place)).toBe(true)
})

test('a photo far away is brought into the page to have the focus', async ({ grid }) => {
  await open(grid, { columns: 3 })
  await grid.evaluate(() => window.grid.focus(200))
  const spot = await spotOf(grid, 200)
  const at = await grid.evaluate(() => {
    const { x, y, width, height } = document.activeElement?.getBoundingClientRect() ?? new DOMRect()
    return { x, y, width, height, isPhoto: document.activeElement?.tagName === 'BUTTON' }
  })
  expect(at).toEqual({ ...spot, isPhoto: true })
})
