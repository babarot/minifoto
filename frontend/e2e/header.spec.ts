import type { Page } from '@playwright/test'
import { expect, test } from './fixture'

const region = (page: Page) => page.getByRole('region')
const header = (page: Page) => page.locator('header')
const isWide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 900

/** Opens the library, and waits until the names of the photos are there. */
async function open(page: Page) {
  await page.goto('./')
  await expect(region(page).getByRole('img').first()).toBeVisible()
}

/** What the header says, and the name of the first photo below it. */
const seen = (page: Page) =>
  page.evaluate(() => {
    const head = document.querySelector('header')
    const bottom = head?.getBoundingClientRect().bottom ?? 0
    const photos = [...document.querySelectorAll('[role=region] [role=img]')]
    const first = photos.find((e) => e.getBoundingClientRect().bottom > bottom)
    const lines = [...(head?.querySelectorAll('p') ?? [])].map((e) => e.textContent)
    return { lines, name: first?.getAttribute('aria-label') ?? '', top: first?.getBoundingClientRect().top, bottom }
  })

test('the header has the date of the first photo below it, wherever the list is', async ({ page }) => {
  await open(page)
  const dates = new Set<string>()
  for (const part of [0, 0.3, 0.62, 1]) {
    await region(page).evaluate((e, p) => void (e.scrollTop = p * e.scrollHeight), part)
    await expect(async () => {
      const { lines, name } = await seen(page)
      const [date = '', year = ''] = lines
      expect(date).not.toBe('')
      expect(name).toContain(date)
      expect(name).toContain(/\d{4}/.exec(year)?.[0] ?? 'no year')
      dates.add(`${year} ${date}`)
    }).toPass()
  }
  expect(dates.size).toBe(4)
})

test('scrolling changes nothing but the date, and only with the day', async ({ page }) => {
  await open(page)
  await page.evaluate(() => {
    const told: string[] = []
    Object.assign(window, { told })
    const list = document.querySelector('[role=region]')
    new MutationObserver((changes) => {
      // React would change what is around the list, and the grid only what is in it
      const outside = changes.filter((c) => !list?.contains(c.target))
      if (outside.length > 0) told.push([...document.querySelectorAll('header p')].map((e) => e.textContent).join(' '))
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
  })
  const told = () => page.evaluate(() => (window as unknown as { told: string[] }).told)
  const last = () => page.evaluate(() => [...document.querySelectorAll('header p')].map((e) => e.textContent).join(' '))
  const before = await last()
  await region(page).evaluate(async (e) => {
    for (let i = 0; i < 60; i++) {
      e.scrollTop += 25
      await new Promise(requestAnimationFrame)
    }
  })
  await expect.poll(last).not.toBe(before)
  const all = [before, ...(await told())]
  for (const [i, text] of all.slice(1).entries()) expect(text).not.toBe(all[i])
  expect(all.length).toBeLessThan(40)
})

test('the photos start below the header and pass under it, and the page itself does not scroll', async ({ page }) => {
  await open(page)
  const { top, bottom } = await seen(page)
  expect(top).toBe(bottom)
  await page.evaluate(() => scrollBy(0, 500))
  expect(await page.evaluate(() => [scrollY, document.documentElement.scrollHeight - innerHeight])).toEqual([0, 0])
  await region(page).evaluate((e) => void (e.scrollTop = 300))
  await expect
    .poll(() => page.evaluate(() => Math.min(...[...document.querySelectorAll('[role=region] [role=img]')].map((e) => e.getBoundingClientRect().top))))
    .toBeLessThan(0)
})

test('on a phone the colors of the first photos go on under the header', async ({ page }) => {
  await open(page)
  const { bottom } = await seen(page)
  const under = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[role=region] canvas')]
        .filter((e) => !e.closest('[role=img]') && e.getClientRects().length > 0)
        .map((e) => e.getBoundingClientRect())
        .map(({ x, y, width, height }) => ({ x, y, width, height })),
    )
  if (isWide(page)) {
    expect(await under()).toEqual([])
    return
  }
  await expect.poll(async () => (await under()).length).toBe(3)
  const row = await page.evaluate(() =>
    [...document.querySelectorAll('[role=region] [role=img]')].slice(0, 3).map((e) => e.getBoundingClientRect()).map(({ x, width }) => ({ x, width })),
  )
  expect(await under()).toEqual(row.map((photo) => ({ ...photo, y: 0, height: bottom })))
})

test('the tabs are at the bottom of a phone, and in the header of a wide screen', async ({ page, words }) => {
  await open(page)
  const tabs = await page.getByRole('navigation').boundingBox()
  const head = await header(page).boundingBox()
  const { width = 0, height = 0 } = page.viewportSize() ?? {}
  if (!tabs || !head) throw new Error('no tabs or no header')
  expect(Math.abs(tabs.x + tabs.width / 2 - width / 2)).toBeLessThan(10)
  if (isWide(page)) expect(tabs.y + tabs.height).toBeLessThan(head.y + head.height)
  else {
    expect(tabs.y).toBeGreaterThan(height - 100)
    for (const link of await page.getByRole('navigation').getByRole('link').all()) expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  }
  // The last photos can be scrolled out from behind them
  await region(page).evaluate((e) => void (e.scrollTop = e.scrollHeight))
  await expect(region(page).getByRole('img', { name: /2020/ }).last()).toBeInViewport({ ratio: 1 })
  const last = await region(page).getByRole('img').last().boundingBox()
  expect((last?.y ?? Infinity) + (last?.height ?? 0)).toBeLessThanOrEqual(isWide(page) ? height : tabs.y)

  await page.getByRole('link', { name: words.collections }).click()
  const title = await page.getByRole('heading', { name: words.collections }).boundingBox()
  expect(title?.y).toBeLessThan(head.y + head.height)
})
