import type { Page } from '@playwright/test'
import { expect, test } from './fixture'
import { below, isWide, open, ready, region, rest, scrollTo, scrollToRow } from './library'
import { named } from './named'
import { Fingers, send } from './pinch'

// Pinches in the page of the library, with its header, its menu and what it keeps.

/** The number of columns, by all the photos in the page: those that have no name yet are in their places. */
const inRow = (page: Page) =>
  region(page).evaluate((e) => new Set([...e.querySelectorAll<HTMLElement>(':scope > div:first-child > button')].map((photo) => photo.style.left)).size)

/** The middle of the screen, where the fingers are. */
const middleOf = (page: Page) => {
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }
  return { x: Math.round(width / 2) - 20, y: Math.round(height / 2) }
}

const photoAt = (page: Page, { x, y }: { x: number; y: number }) =>
  page.evaluate(([left, top]) => document.elementFromPoint(left, top)?.closest('button[aria-label]')?.getAttribute('aria-label') ?? '', [x, y] as const)

/** Whether a photo is seen at a height, give or take the gap between two rows. */
const isAt = (page: Page, name: string, y: number) =>
  region(page).evaluate(
    (e, [label, at]) =>
      [...e.querySelectorAll('button[aria-label]')].some((photo) => {
        const { top, bottom } = photo.getBoundingClientRect()
        return photo.getAttribute('aria-label') === label && top - 2 <= at && at <= bottom + 2
      }),
    [name, y] as const,
  )

const pinch = (page: Page, deltaY: number, { x, y } = middleOf(page)) =>
  send(page, '[role=region] button[aria-label]', 'wheel', { ctrlKey: true, deltaY, deltaMode: 0, clientX: x, clientY: y })

test('a pinch changes the columns, and they are there when the page is opened again', async ({ page }) => {
  await open(page)
  await scrollTo(page, 2000)
  await named(region(page))
  const middle = middleOf(page)
  const before = await inRow(page)
  const name = await photoAt(page, middle)
  await pinch(page, -30)
  await rest(page)
  const after = isWide(page) ? 5 : 2
  expect(before).toBe(isWide(page) ? 7 : 3)
  expect(await inRow(page)).toBe(after)
  expect(await isAt(page, name, middle.y)).toBe(true)
  await page.reload()
  await ready(page)
  await expect.poll(() => inRow(page)).toBe(after)
})

test('real fingers change the columns, and the photo between them stays', async ({ page, browserName, isMobile }) => {
  test.skip(browserName !== 'chromium' || !isMobile, 'only Chromium can be given real fingers')
  await open(page)
  await scrollTo(page, 2000)
  await named(region(page))
  const { x, y } = middleOf(page)
  const name = await photoAt(page, { x, y })
  const fingers = await Fingers.of(page)
  await fingers.down([x - 40, y], [x + 40, y])
  await fingers.to([
    [x - 80, y],
    [x + 80, y],
  ])
  await fingers.up()
  await rest(page)
  expect(await inRow(page)).toBe(1)
  expect(await isAt(page, name, y)).toBe(true)
})

test('a pinch on the title changes the columns as well', async ({ page }) => {
  await open(page)
  await scrollTo(page, 2000)
  const before = await inRow(page)
  const { x, y, width, height } = (await page.getByRole('heading', { level: 1 }).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 }
  const isKept = await page.evaluate(
    ([clientX, clientY]) => {
      // The header lets through what is not on a button, so it is for what is below
      const turn = new WheelEvent('wheel', { ctrlKey: true, deltaY: -30, clientX, clientY, bubbles: true, cancelable: true })
      document.elementFromPoint(clientX, clientY)?.dispatchEvent(turn)
      return turn.defaultPrevented
    },
    [x + width / 2, y + height / 2] as const,
  )
  expect(isKept).toBe(true)
  await rest(page)
  expect(await inRow(page)).toBeLessThan(before)
})

for (const [from, y, by] of [
  ['the photos', 600, -300],
  ['the header', 40, 300],
] as const) {
  test(`one finger scrolls the photos and changes no columns, from ${from}`, async ({ page, browserName, isMobile }) => {
    test.skip(browserName !== 'chromium' || !isMobile, 'only Chromium can be given real fingers')
    await open(page)
    await scrollTo(page, 2000)
    const before = await inRow(page)
    const fingers = await Fingers.of(page)
    await fingers.down([180, y])
    await fingers.to([[180, y + by]])
    await fingers.up()
    // The finger has to go a little before it is a scroll
    const gone = () => region(page).evaluate((e) => e.scrollTop - 2000)
    await expect.poll(async () => (await gone()) * -Math.sign(by)).toBeGreaterThan(200)
    expect(await inRow(page)).toBe(before)
  })
}

test('behind the open menu nothing changes, and the page is not zoomed', async ({ page, words, browserName, isMobile }) => {
  await open(page)
  const before = await inRow(page)
  await page.getByRole('button', { name: words.viewOptions }).click()
  const menu = page.getByRole('menu', { name: words.viewOptions })
  await expect(menu).toBeVisible()
  const touches = (far: number) => ({ touches: [{ x: 150 - far, y: 300 }, { x: 150 + far, y: 300 }] })
  expect(await send(page, '[role=menu]', 'touchstart', touches(30))).toBe(true)
  expect(await send(page, '[role=menu]', 'touchmove', touches(120))).toBe(true)
  await send(page, '[role=menu]', 'touchend', { touches: [] })
  expect(await send(page, '[role=menu]', 'wheel', { ctrlKey: true, deltaY: -100, deltaMode: 0, clientX: 150, clientY: 300 })).toBe(true)
  expect(await send(page, '[role=menu]', 'gesturestart', { scale: 1, clientX: 150, clientY: 300 })).toBe(true)
  expect(await send(page, '[role=menu]', 'gesturechange', { scale: 3, clientX: 150, clientY: 300 })).toBe(true)
  if (browserName === 'chromium' && isMobile) {
    const fingers = await Fingers.of(page)
    await fingers.down([150, 500], [200, 500])
    await fingers.to([
      [40, 500],
      [340, 500],
    ])
    await fingers.up()
    expect(await page.evaluate(() => visualViewport?.scale)).toBe(1)
  }
  expect(await inRow(page)).toBe(before)
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  // And with the menu gone they do again
  await pinch(page, -30)
  await rest(page)
  expect(await inRow(page)).toBeLessThan(before)
})

test('the buttons move the photos, also when pressed again on the way', async ({ page, words }) => {
  test.skip(!isWide(page), 'there are no buttons')
  await open(page)
  const name = await scrollToRow(page, 2000)
  const larger = page.getByRole('button', { name: words.largerPhotos })
  // Never at rest in between
  await page.addStyleTag({ content: ':root { --time-move: 1000s !important }' })
  const count = () => region(page).evaluate((e) => e.getAnimations({ subtree: true }).filter((a) => !(a instanceof CSSTransition)).length)
  for (const columns of [5, 3, 2]) {
    await larger.click()
    await expect.poll(() => inRow(page)).toBe(columns)
    expect(await count()).toBeGreaterThan(0)
  }
  await region(page).evaluate((e) => {
    for (const a of e.getAnimations({ subtree: true })) a.finish()
  })
  await expect.poll(count).toBe(0)
  expect(await inRow(page)).toBe(2)
  expect(await below(page, name)).toBe(0)
})

for (const way of ['buttons', 'pinch', 'width'] as const) {
  test(`right after days got their headings, photos of another size do not hide them: ${way}`, async ({ page, words }) => {
    test.skip(way === 'buttons' && !isWide(page), 'there are no buttons')
    await open(page)
    await scrollToRow(page, 2000)
    await page.getByRole('button', { name: words.viewOptions }).click()
    await page.getByRole('menuitemradio', { name: words.byDay, exact: true }).click()
    await rest(page)
    await named(region(page))
    const heading = () =>
      region(page).evaluate((e) => {
        const bottom = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0
        const first = [...e.querySelectorAll('h2')].find((h) => h.getBoundingClientRect().bottom > bottom)
        return { name: first?.textContent, top: Math.round((first?.getBoundingClientRect().top ?? 0) - bottom) }
      })
    const before = await heading()
    // Or this test says nothing
    expect(before.top).toBe(0)
    if (way === 'buttons') await page.getByRole('button', { name: words.largerPhotos }).click()
    else if (way === 'width') {
      const { width = 0, height = 0 } = page.viewportSize() ?? {}
      const high = await region(page).evaluate((e) => e.scrollHeight)
      await page.setViewportSize({ width: width + 30, height })
      await expect.poll(() => region(page).evaluate((e) => e.scrollHeight)).not.toBe(high)
    } else {
      const { x } = middleOf(page)
      const y = await region(page).evaluate((e) => [...e.querySelectorAll('h2 + button[aria-label]')].map((p) => p.getBoundingClientRect()).find((b) => b.top > 60)?.top ?? 0)
      await pinch(page, -30, { x, y: y + 1 })
    }
    await rest(page)
    const after = await heading()
    expect(after.name).toBe(before.name)
    // What a pinch holds is a point of a photo, which grows from there
    expect(Math.abs(after.top)).toBeLessThanOrEqual(way === 'pinch' ? 2 : 0)
  })
}
