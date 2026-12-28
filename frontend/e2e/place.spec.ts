import { expect, test } from './fixture'
import { below, isWide, open, ready, region, scrollToRow } from './library'

for (const [how, back] of [
  ['the tab', (page, words) => page.getByRole('link', { name: words.library }).click()],
  ['the back of the browser', (page) => page.goBack()],
] as [string, (page: import('@playwright/test').Page, words: import('../src/messages/en').Messages) => Promise<unknown>][]) {
  test(`back from the collection by ${how}, the photo is where it was`, async ({ page, words }) => {
    await open(page)
    const name = await scrollToRow(page, 3000)
    // Not only a row that begins there
    await region(page).evaluate((e) => void (e.scrollTop -= 30))
    await expect.poll(() => below(page, name)).toBe(30)
    for (let i = 0; i < 2; i++) {
      await page.getByRole('link', { name: words.collections }).click()
      await expect(page.getByRole('heading', { name: words.collections })).toBeVisible()
      await expect(region(page)).toHaveCount(0)
      await back(page, words)
      await ready(page)
      await expect.poll(() => below(page, name)).toBe(30)
    }
    await expect(region(page).getByRole('img', { name, exact: true }).locator('img')).toHaveCSS('opacity', '1')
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
  await page.getByRole('link', { name: words.library }).click()
  await ready(page)
  await expect.poll(() => below(page, name)).toBe(0)
  await page.getByRole('link', { name: words.library }).focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => region(page).evaluate((e) => e.scrollTop)).toBe(0)
})
