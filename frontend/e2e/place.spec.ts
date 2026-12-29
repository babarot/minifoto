import { expect, test } from './fixture'
import { below, isWide, lying, open, ready, region, resize, rest, scrollBy, scrollTo, scrollToRow, seen, turn, upright } from './library'
import { named } from './named'
import { send } from './pinch'

for (const [how, back] of [
  ['the tab', (page, words) => page.getByRole('link', { name: words.library }).click()],
  ['the back of the browser', (page) => page.goBack()],
] as [string, (page: import('@playwright/test').Page, words: import('../src/messages/en').Messages) => Promise<unknown>][]) {
  test(`back from the collection by ${how}, the photo is where it was`, async ({ page, words }) => {
    await open(page)
    const name = await scrollToRow(page, 3000)
    // Not only a row that begins there
    await scrollBy(page, -30)
    await expect.poll(() => below(page, name)).toBe(30)
    for (let i = 0; i < 2; i++) {
      await page.getByRole('link', { name: words.collections }).click()
      await expect(page.getByRole('heading', { name: words.collections })).toBeVisible()
      await expect(region(page)).toHaveCount(0)
      await back(page, words)
      await ready(page)
      await expect.poll(() => below(page, name)).toBe(30)
    }
    await expect(region(page).getByRole('button', { name, exact: true }).locator('img')).toHaveCSS('opacity', '1')
  })
}

test('back in a window of another width, it is still that photo', async ({ page, words }) => {
  await open(page)
  const name = await scrollToRow(page, 3000)
  await page.getByRole('link', { name: words.collections }).click()
  await expect(region(page)).toHaveCount(0)
  const { height = 800 } = page.viewportSize() ?? {}
  await page.setViewportSize({ width: isWide(page) ? 700 : 340, height })
  await page.getByRole('link', { name: words.library }).click()
  await ready(page)
  // The header can be of another height as well
  await expect.poll(() => below(page, name)).toBeGreaterThan(-60)
  await expect.poll(() => below(page, name)).toBeLessThan(60)
})

test('left at the top, it is at the top again', async ({ page, words }) => {
  await open(page)
  await page.getByRole('link', { name: words.collections }).click()
  await expect(region(page)).toHaveCount(0)
  await page.getByRole('link', { name: words.library }).click()
  await ready(page)
  expect(await region(page).evaluate((e) => e.scrollTop)).toBe(0)
})

test('the tab of the library goes to the top when that is open already', async ({ page, words }) => {
  await open(page)
  await scrollToRow(page, 3000)
  const steps = await page.evaluate(() => history.length)
  await page.getByRole('link', { name: words.library }).click()
  await expect.poll(() => region(page).evaluate((e) => e.scrollTop)).toBe(0)
  expect(await page.evaluate(() => history.length)).toBe(steps)

  // It did not only go there once, and does not when the page is opened by it
  const name = await scrollToRow(page, 2000)
  await page.getByRole('link', { name: words.collections }).click()
  await expect(region(page)).toHaveCount(0)
  await page.getByRole('link', { name: words.library }).click()
  await ready(page)
  await expect.poll(() => below(page, name)).toBe(0)
  await page.getByRole('link', { name: words.library }).focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => region(page).evaluate((e) => e.scrollTop)).toBe(0)
})

for (const [what, one, other] of [
  ['a window made narrow', { width: 1000, height: 800 }, { width: 880, height: 800 }],
  ['a phone that is turned', upright, lying],
] as const) {
  test.describe(what, () => {
    test.skip(({ browserName, isMobile }) => what === 'a phone that is turned' && (browserName !== 'chromium' || !isMobile), 'only Chromium can be told of the edges')

    for (const [from, to] of [
      [one, other],
      [other, one],
    ] as const) {
      test(`what is read stays right below the header, from ${from.width} px to ${to.width}`, async ({ page, words }) => {
        await resize(page, from)
        await open(page)
        const name = await scrollToRow(page, 3000)
        const top = await region(page).evaluate((e) => e.scrollTop)
        await turn(page, to)
        await expect.poll(() => below(page, name)).toBe(0)
        await turn(page, from)
        await expect.poll(() => below(page, name)).toBe(0)
        expect(await region(page).evaluate((e) => e.scrollTop)).toBe(top)

        // Also when it happens while another page is open
        await page.getByRole('link', { name: words.collections }).click()
        await expect(region(page)).toHaveCount(0)
        await resize(page, to)
        await page.getByRole('link', { name: words.library }).click()
        await ready(page)
        await expect.poll(() => below(page, name)).toBe(0)
      })
    }

    test('after a pinch, and at the ends of the list, it is there again', async ({ page }) => {
      await resize(page, one)
      await open(page)
      const topOf = () => region(page).evaluate((e) => e.scrollTop)
      await turn(page, other)
      expect(await topOf()).toBe(0)
      await named(region(page))
      const first = await seen(page)
      expect(first.top).toBe(first.bottom)
      await turn(page, one)

      await scrollToRow(page, 3000)
      await send(page, '[role=region] button[aria-label]', 'wheel', { ctrlKey: true, deltaY: 30, deltaMode: 0, clientX: 200, clientY: 300 })
      await rest(page)
      for (const top of [undefined, 1_000_000]) {
        if (top !== undefined) await scrollTo(page, top)
        await named(region(page))
        const [before, at] = [await topOf(), await seen(page)]
        await turn(page, other)
        await turn(page, one)
        expect(await topOf()).toBe(before)
        await named(region(page))
        expect(await seen(page)).toEqual(at)
      }
    })
  })
}
