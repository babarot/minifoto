import { expect, test } from './fixture'
import { isWide, lying, open, ready, region, resize, scrollTo, seen, turn, upright } from './library'
import { named } from './named'

test('the header has the date of the first photo below it, wherever the list is', async ({ page }) => {
  await open(page)
  const dates = new Set<string>()
  for (const part of [0, 0.3, 0.62, 1]) {
    await scrollTo(page, part * (await region(page).evaluate((e) => e.scrollHeight)))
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
  await named(region(page))
  const { top, bottom } = await seen(page)
  expect(top).toBe(bottom)
  await page.evaluate(() => scrollBy(0, 500))
  expect(await page.evaluate(() => [scrollY, document.documentElement.scrollHeight - innerHeight])).toEqual([0, 0])
  await scrollTo(page, 300)
  await expect
    .poll(() => page.evaluate(() => Math.min(...[...document.querySelectorAll('[role=region] button[aria-label]')].map((e) => e.getBoundingClientRect().top))))
    .toBeLessThan(0)
})

test('on a phone the colors of the first photos go on under the header', async ({ page }) => {
  await open(page)
  const { bottom } = await seen(page)
  const under = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[role=region] canvas')]
        .filter((e) => !e.closest('button[aria-label]') && e.getClientRects().length > 0)
        .map((e) => e.getBoundingClientRect())
        .map(({ x, y, width, height }) => ({ x, y, width, height })),
    )
  if (isWide(page)) {
    expect(await under()).toEqual([])
    return
  }
  await expect.poll(async () => (await under()).length).toBe(3)
  const row = await page.evaluate(() =>
    [...document.querySelectorAll('[role=region] button[aria-label]')].slice(0, 3).map((e) => e.getBoundingClientRect()).map(({ x, width }) => ({ x, width })),
  )
  expect(await under()).toEqual(row.map((photo) => ({ ...photo, y: 0, height: bottom })))
})

test('the tabs are at the bottom of a phone, and in the header of a wide screen', async ({ page, words }) => {
  await open(page)
  const tabs = await page.getByRole('navigation').boundingBox()
  const head = await page.locator('header').boundingBox()
  const { width = 0, height = 0 } = page.viewportSize() ?? {}
  if (!tabs || !head) throw new Error('no tabs or no header')
  expect(Math.abs(tabs.x + tabs.width / 2 - width / 2)).toBeLessThan(10)
  if (isWide(page)) expect(tabs.y + tabs.height).toBeLessThan(head.y + head.height)
  else {
    expect(tabs.y).toBeGreaterThan(height - 100)
    for (const link of await page.getByRole('navigation').getByRole('link').all()) expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  }
  // The last photos can be scrolled out from behind them
  await scrollTo(page, await region(page).evaluate((e) => e.scrollHeight))
  await expect(region(page).getByRole('button', { name: /2020/ }).last()).toBeInViewport({ ratio: 1 })
  const last = await region(page).getByRole('button').last().boundingBox()
  expect((last?.y ?? Infinity) + (last?.height ?? 0)).toBeLessThanOrEqual(isWide(page) ? height : tabs.y)

  await page.getByRole('link', { name: words.collections }).click()
  const title = await page.getByRole('heading', { name: words.collections }).boundingBox()
  expect(title?.y).toBeLessThan(head.y + head.height)
})

test('the last photo ends above the tabs, also where a phone has a bar below them', async ({ page, browserName, isMobile }) => {
  test.skip(browserName !== 'chromium' || !isMobile, 'only Chromium can be told of the edges')
  /** How much is free below the last photo, and between it and the tabs. */
  const free = async () => {
    await scrollTo(page, 1_000_000)
    await expect.poll(() => region(page).evaluate((e) => e.scrollHeight - e.clientHeight - e.scrollTop)).toBe(0)
    await named(region(page))
    const last = await region(page).evaluate((e) => Math.max(...[...e.querySelectorAll('button[aria-label]')].map((photo) => photo.getBoundingClientRect().bottom)))
    const tabs = await page.getByRole('navigation').boundingBox()
    return [(page.viewportSize()?.height ?? 0) - last, (tabs?.y ?? 0) - last]
  }
  const large = { ...lying, width: 932 }
  await resize(page, { width: 412, height: 844, top: 0, bottom: 0 })
  await open(page)
  const [below, above] = await free()
  // With the gap below a row
  expect(below).toBe(102)
  await turn(page, upright)
  expect(await free()).toEqual([136, above])
  // The tabs are at the top there
  await turn(page, large)
  expect((await free())[0]).toBe(102)
  await page.reload()
  await ready(page)
  expect((await free())[0]).toBe(102)
  await turn(page, upright)
  expect(await free()).toEqual([136, above])
})

test.describe('in the dark', () => {
  test.use({ colorScheme: 'dark' })

  test('the tab that is open can be read over dark photos and strong colors', async ({ page }) => {
    test.skip(isWide(page), 'there the photos hardly shine through')
    await open(page)
    const tab = page.getByRole('navigation').getByRole('link').first()
    await expect(tab).toHaveAttribute('aria-current', 'page')
    const box = await tab.boundingBox()
    if (!box) throw new Error('no tab')
    // Beside the word, still on what is around it
    const clip = { x: Math.round(box.x + 9), y: Math.round(box.y + box.height / 2), width: 1, height: 1 }
    for (const color of ['#000', '#808080', '#f00', '#00f']) {
      // Over the photos and below the tabs
      await page.evaluate((to) => {
        const paint = document.querySelector<HTMLElement>('#paint') ?? document.createElement('div')
        paint.id = 'paint'
        paint.style.cssText = `position:absolute;inset:0;background:${to}`
        document.querySelector('main')?.append(paint)
      }, color)
      const png = [...(await page.screenshot({ clip }))]
      const contrast = await tab.evaluate(async (e, bytes) => {
        const image = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }))
        const context = new OffscreenCanvas(1, 1).getContext('2d')
        if (!context) throw new Error('no canvas')
        // How bright a color is, as WCAG has it
        const light = () => {
          const [r = 0, g = 0, b = 0] = [...context.getImageData(0, 0, 1, 1).data].map((v) => (v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4))
          return 0.2126 * r + 0.7152 * g + 0.0722 * b
        }
        context.drawImage(image, 0, 0, 1, 1)
        const behind = light()
        context.fillStyle = getComputedStyle(e).color
        context.fillRect(0, 0, 1, 1)
        const word = light()
        return (Math.max(word, behind) + 0.05) / (Math.min(word, behind) + 0.05)
      }, png)
      expect(contrast, color).toBeGreaterThanOrEqual(4.5)
    }
  })
})
