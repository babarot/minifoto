import type { Page } from '@playwright/test'
import { expect, test } from './fixture'
import { region, scrollTo } from './library'
import { named } from './named'
import { drag, focused, inList, inURL, isClosed, isOpen, middle, openList, openPhoto, rest, shows, viewer } from './viewer'

// A photo that is pulled down, pressed, or gone on from with a trackpad.

const centerOf = (page: Page) => {
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }
  return [width / 2, height / 2] as const
}

/** How much is there of the color behind the photo, and whether the list is seen. */
const behind = (page: Page) =>
  viewer(page).evaluate((e) => ({
    color: Number(getComputedStyle(e.firstElementChild as Element).opacity),
    isList: getComputedStyle(document.querySelector('[role=region]') as Element).visibility === 'visible',
  }))

test('pulled down a little, the list is seen, and hidden again when it is let go', async ({ page, isMobile, browserName }) => {
  const photos = await openList(page)
  await openPhoto(page, 4)
  const [x, y] = centerOf(page)
  expect(await behind(page)).toEqual({ color: 1, isList: false })
  await drag(page, [[x, y], [x + 10, y + 80]], { isMobile, name: browserName }, async () => {
    const { color, isList } = await behind(page)
    expect(color).toBeCloseTo(0.75)
    expect(isList).toBe(true)
    // Its own place in the list is empty
    const empty = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[role=region] button')].filter((e) => e.style.visibility === 'hidden').map((e) => e.ariaLabel))
    expect(await empty()).toEqual([photos[4]?.name])
  })
  await isOpen(page)
  expect(await behind(page)).toEqual({ color: 1, isList: false })
  await shows(page, photos[4])
  expect(await inURL(page)).toBeDefined()
})

test('pulled down far, it goes back into the list, also after others', async ({ page, isMobile, browserName }) => {
  const photos = await openList(page)
  await openPhoto(page, 4)
  await page.keyboard.press('ArrowRight')
  const [x, y] = centerOf(page)
  await drag(page, [[x, y], [x - 20, y + 200]], { isMobile, name: browserName })
  await isClosed(page)
  expect(await focused(page)).toBe(photos[5]?.name)
  // Nothing of it stays behind
  expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[role=region] button')].filter((e) => e.style.visibility === 'hidden').length)).toBe(0)
  await openPhoto(page, 4)
  expect(await behind(page)).toEqual({ color: 1, isList: false })
})

test('up, nothing happens', async ({ page, isMobile, browserName }) => {
  const photos = await openList(page)
  await openPhoto(page, 4)
  const [x, y] = centerOf(page)
  await drag(page, [[x, y], [x, y - 200]], { isMobile, name: browserName })
  await isOpen(page)
  await shows(page, photos[4])
  await expect(viewer(page)).not.toHaveAttribute('data-bare')
})

test('the back of the browser while it is pulled is one step', async ({ page, words, isMobile, browserName }) => {
  await page.goto('./collection')
  await page.getByRole('link', { name: words.library }).click()
  await expect.poll(() => region(page).getByRole('button').count()).toBeGreaterThan(9)
  await openPhoto(page, 4)
  const [x, y] = centerOf(page)
  await drag(page, [[x, y], [x, y + 200]], { isMobile, name: browserName }, async () => {
    await page.goBack()
    await isClosed(page)
  })
  await page.waitForTimeout(300)
  await isClosed(page)
  await page.goBack()
  await expect(page.getByRole('heading', { name: words.collections })).toBeVisible()
})

test('pressed, it is by itself on black until it is pressed again', async ({ page, words, isMobile }) => {
  const photos = await openList(page)
  await openPhoto(page, 4)
  const press = async () => {
    // A press right after it was opened is the second one of two. Longer than that does no harm
    await page.evaluate(() => new Promise((done) => setTimeout(done, 500)))
    const [x, y] = centerOf(page)
    await (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y))
  }
  const close = viewer(page).getByRole('button', { name: words.close })
  const color = () => viewer(page).evaluate((e) => getComputedStyle(e.firstElementChild as Element).backgroundColor)
  const before = await color()
  await press()
  await expect(close).toHaveCount(0)
  await expect.poll(color).toBe('rgb(0, 0, 0)')
  // It stays so for the next one
  await page.keyboard.press('ArrowRight')
  await shows(page, photos[5])
  await expect(close).toHaveCount(0)
  // While it moves, a press would only stop it
  await rest(page)
  await press()
  await expect(close).toBeVisible()
  await expect.poll(color).toBe(before)
  // The Tab key brings the buttons back, which it could not go to
  await press()
  await expect(close).toHaveCount(0)
  await page.keyboard.press('Tab')
  await expect(close).toBeVisible()
  await press()
  await expect(close).toHaveCount(0)
  await page.keyboard.press('Shift+Tab')
  await expect(close).toBeVisible()
  // The next time it is opened they are there
  await press()
  await page.keyboard.press('Escape')
  await isClosed(page)
  await openPhoto(page, 4)
  await expect(close).toBeVisible()
})

test('a swipe on a trackpad is one photo, and the list behind stays', async ({ page }) => {
  await openList(page)
  await scrollTo(page, 3000)
  await named(region(page))
  const photos = await inList(page)
  const at = Math.floor(photos.length / 2)
  await openPhoto(page, at)
  const turn = (deltas: number[], deltaX: boolean) =>
    viewer(page).evaluate(
      (e, [all, across]) =>
        all.map((by) => {
          const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, [across ? 'deltaX' : 'deltaY']: by })
          e.dispatchEvent(event)
          return event.defaultPrevented
        }),
      [deltas, deltaX] as const,
    )
  expect(await turn([30, 40, 60, 60, 40, 20, 10, 5, 2], true)).not.toContain(false)
  await rest(page)
  await shows(page, photos[at + 1])
  expect(await turn([100, 100], false)).not.toContain(false)
  await rest(page)
  await shows(page, photos[at + 1])
  expect((await middle(page)).color).toBe(photos[at + 1]?.color)
})
