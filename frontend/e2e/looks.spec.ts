import type { Page } from '@playwright/test'
import type { Skeleton } from '../src/api/gen/server'
import type { Messages } from '../src/messages/en'
import { expect, test } from './fixture'
import { below, isWide, open, ready, region, rest, scrollToRow, seen } from './library'

const key = 'minifoto.looks'
const kept = (page: Page) => page.evaluate((name) => JSON.parse(localStorage.getItem(name) ?? 'null') as unknown, key)
const keep = (page: Page, text: string) =>
  page.addInitScript(([name, value]) => localStorage.getItem(name) ?? localStorage.setItem(name, value), [key, text] as const)

const button = (page: Page, words: Messages) => page.getByRole('button', { name: words.viewOptions })
const menu = (page: Page, words: Messages) => page.getByRole('menu', { name: words.viewOptions })

async function choose(page: Page, words: Messages, name: string) {
  await button(page, words).click()
  await menu(page, words).getByRole('menuitemradio', { name, exact: true }).click()
  await expect(menu(page, words)).toHaveCount(0)
}

/** How many photos are beside each other in the first row in sight. */
const inRow = (page: Page) =>
  page.evaluate(() => {
    const tops = [...document.querySelectorAll('[role=region] > div:first-child > button')].map((e) => e.getBoundingClientRect().top)
    return tops.filter((top) => top === tops[0]).length
  })

test('the menu says what is chosen, and is on the screen', async ({ page, words }) => {
  await open(page)
  await expect(button(page, words)).toHaveAttribute('aria-expanded', 'false')
  await button(page, words).click()
  await expect(button(page, words)).toHaveAttribute('aria-expanded', 'true')
  const items = menu(page, words).getByRole('menuitemradio')
  await expect(items).toHaveText([words.square, words.ownShape, words.floating, words.byDay])
  await expect(menu(page, words).getByRole('menuitemradio', { checked: true })).toHaveText([words.square, words.floating])
  await expect(menu(page, words).getByRole('group', { name: words.shape }).getByRole('menuitemradio')).toHaveCount(2)
  await expect(menu(page, words).getByRole('group', { name: words.dates }).getByRole('menuitemradio')).toHaveCount(2)
  await expect(menu(page, words)).toBeInViewport({ ratio: 1 })
  // On a wide screen there are buttons for the size
  const sizes = menu(page, words).getByRole('group', { name: words.photoSize }).getByRole('menuitem')
  await expect(sizes).toHaveText(isWide(page) ? [] : [words.smaller, words.larger])
  if (isWide(page)) return
  // It grows to its size
  for (const item of [...(await sizes.all()), ...(await items.all())]) await expect.poll(async () => (await item.boundingBox())?.height).toBeGreaterThanOrEqual(44)
})

test('a click outside only closes the menu', async ({ page, words }) => {
  await open(page)
  const url = page.url()
  // Where the other tab is, which is over the photos and must not be over this
  const tab = await page.getByRole('link', { name: words.collections }).boundingBox()
  if (!tab) throw new Error('no tab')
  await button(page, words).click()
  await expect(menu(page, words)).toBeVisible()
  await page.mouse.click(tab.x + tab.width / 2, tab.y + tab.height / 2)
  await expect(menu(page, words)).toHaveCount(0)
  expect(page.url()).toBe(url)
  await page.mouse.click(tab.x + tab.width / 2, tab.y + tab.height / 2)
  await expect(page).toHaveURL(/collection$/)
})

test('the keys do all there is in the menu', async ({ page, words }) => {
  await open(page)
  const item = (name: string) => menu(page, words).getByRole('menuitemradio', { name, exact: true })
  // What is above it is for narrow screens
  const first = isWide(page) ? item(words.square) : menu(page, words).getByRole('menuitem', { name: words.smaller })
  await button(page, words).focus()
  await page.keyboard.press('Enter')
  await expect(first).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(item(words.byDay)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(first).toBeFocused()
  await page.keyboard.press('End')
  await expect(item(words.byDay)).toBeFocused()
  await page.keyboard.press('Home')
  await page.keyboard.press('Escape')
  await expect(menu(page, words)).toHaveCount(0)
  await expect(button(page, words)).toBeFocused()
  expect(await kept(page)).toBeNull()

  await page.keyboard.press('Enter')
  await expect(first).toBeFocused()
  await page.keyboard.press('End')
  for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowUp')
  await expect(item(words.ownShape)).toBeFocused()
  await page.keyboard.press('Space')
  await expect(button(page, words)).toBeFocused()
  expect(await kept(page)).toMatchObject({ shape: 'ratio' })

  // The focus goes on from the button, and is not lost with the menu
  await page.keyboard.press('Enter')
  await expect(menu(page, words)).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(menu(page, words)).toHaveCount(0)
  await expect(page.locator('body')).not.toBeFocused()
})

test('a click on the name of a group does not take the keys from the menu', async ({ page, words }) => {
  await open(page)
  await button(page, words).click()
  await menu(page, words).getByText(words.shape, { exact: true }).click()
  await page.keyboard.press('End')
  await expect(menu(page, words).getByRole('menuitemradio', { name: words.byDay, exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu(page, words)).toHaveCount(0)
  await expect(button(page, words)).toBeFocused()
})

test('what would zoom does not reach the photos behind the menu', async ({ page, words }) => {
  await open(page)
  await button(page, words).click()
  await expect(menu(page, words)).toBeVisible()
  const stopped = await menu(page, words).evaluate((e) => {
    const give = (event: Event) => !e.dispatchEvent(event)
    const touch = (count: number) => {
      const touches = Array.from({ length: count }, (_, identifier) => ({ identifier, clientX: 50 * identifier, clientY: 300, target: e }))
      return Object.assign(new Event('touchstart', { bubbles: true, cancelable: true }), { touches })
    }
    return {
      pinch: give(new WheelEvent('wheel', { ctrlKey: true, bubbles: true, cancelable: true })),
      wheel: give(new WheelEvent('wheel', { bubbles: true, cancelable: true })),
      fingers: give(touch(2)),
      finger: give(touch(1)),
      gesture: give(new Event('gesturestart', { bubbles: true, cancelable: true })),
    }
  })
  expect(stopped).toEqual({ pinch: true, wheel: false, fingers: true, finger: false, gesture: true })
})

test('the photo being read stays where it is in every look', async ({ page, words }) => {
  await open(page)
  const name = await scrollToRow(page, 2000)
  await choose(page, words, words.ownShape)
  await expect.poll(() => below(page, name)).toBe(0)
  await choose(page, words, words.square)
  await expect.poll(() => below(page, name)).toBe(0)

  // The heading of its day is not left under the header
  await choose(page, words, words.byDay)
  await expect(page.locator('header')).toContainText(words.howMany(420))
  // Right below it, or below the heading if it is among the first of its day
  expect([0, 46]).toContain(await below(page, name))
  await expect(region(page).getByRole('heading', { level: 2 }).first()).toBeAttached()
  await expect(page.locator('header canvas, [role=region] > div:last-child canvas')).toHaveCount(0)
  await choose(page, words, words.floating)
  await expect.poll(() => below(page, name)).toBe(0)
  expect((await seen(page)).lines[0]).not.toBe('')
})

test('what was chosen is there when the page is opened again', async ({ page, words }) => {
  await open(page)
  await choose(page, words, words.ownShape)
  await choose(page, words, words.byDay)
  await page.reload()
  await ready(page)
  await expect(region(page).getByRole('heading', { level: 2 }).first()).toBeVisible()
  await button(page, words).click()
  await expect(menu(page, words).getByRole('menuitemradio', { checked: true })).toHaveText([words.ownShape, words.byDay])
})

test('without a storage, or with nonsense in it, there are the photos all the same', async ({ page, words }) => {
  await keep(page, '{"shape":"round","dates":7,"columns":{"narrow":-1,"wide":"x"}}')
  await open(page)
  await button(page, words).click()
  await expect(menu(page, words).getByRole('menuitemradio', { checked: true })).toHaveText([words.square, words.floating])
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('no', 'SecurityError')
      },
    })
  })
  await open(page)
  await choose(page, words, words.byDay)
  await expect(region(page).getByRole('heading', { level: 2 }).first()).toBeAttached()
})

test('the buttons make the photos larger and smaller, to the last step', async ({ page, words }) => {
  await open(page)
  const [smaller, larger] = [page.getByRole('button', { name: words.smallerPhotos }), page.getByRole('button', { name: words.largerPhotos })]
  if (!isWide(page)) {
    await expect(smaller).toHaveCount(0)
    await expect(larger).toHaveCount(0)
    return
  }
  const name = await scrollToRow(page, 2000)
  expect(await inRow(page)).toBe(7)
  await larger.click()
  await expect.poll(() => inRow(page)).toBe(5)
  await rest(page)
  expect(await below(page, name)).toBe(0)
  expect(await kept(page)).toMatchObject({ columns: { wide: 5 } })

  // The focus stays on a button that can do no more
  await larger.focus()
  for (const columns of [3, 2, 1, 1]) {
    await page.keyboard.press('Enter')
    await expect.poll(() => inRow(page)).toBe(columns)
  }
  await expect(larger).toBeDisabled()
  await expect(larger).toBeFocused()
  await expect(smaller).toBeEnabled()
  await smaller.focus()
  for (const columns of [2, 3, 5, 7, 9, 12, 16, 16]) {
    await page.keyboard.press('Enter')
    await expect.poll(() => inRow(page)).toBe(columns)
  }
  await expect(smaller).toBeDisabled()
  expect(await kept(page)).toMatchObject({ columns: { wide: 16 } })

  await page.reload()
  await ready(page)
  expect(await inRow(page)).toBe(16)
})

test('on a phone the menu makes the photos larger and smaller, and stays open', async ({ page, words }) => {
  test.skip(isWide(page), 'there are buttons')
  await open(page)
  const name = await scrollToRow(page, 2000)
  expect(await inRow(page)).toBe(3)
  await button(page, words).click()
  const [smaller, larger] = [words.smaller, words.larger].map((to) => menu(page, words).getByRole('menuitem', { name: to, exact: true }))
  if (!smaller || !larger) throw new Error('no items')
  await larger.click()
  await expect.poll(() => inRow(page)).toBe(2)
  await rest(page)
  expect(await below(page, name)).toBe(0)
  // The keys go on from what was pressed
  await expect(larger).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(() => inRow(page)).toBe(1)
  await expect(larger).toBeDisabled()
  expect(await kept(page)).toMatchObject({ columns: { narrow: 1 } })

  // The keys do the same, and stay on an item that can do no more
  await page.keyboard.press('Home')
  await expect(smaller).toBeFocused()
  for (const columns of [2, 3, 5, 7, 9, 9]) {
    await page.keyboard.press('Enter')
    await expect.poll(() => inRow(page)).toBe(columns)
  }
  await expect(smaller).toBeDisabled()
  await expect(smaller).toBeFocused()
  await expect(larger).toBeEnabled()
  await expect(menu(page, words)).toBeVisible()
  expect(await kept(page)).toMatchObject({ columns: { narrow: 9 } })
  await page.keyboard.press('Escape')
  await expect(button(page, words)).toBeFocused()
})

test('photos cannot be larger than the list may be high, and what was wanted is kept', async ({ page, words }) => {
  // 200,000 squares are too high in two columns, on a phone as well
  const ratios = Buffer.alloc(50_000, 128).toString('base64')
  const months = ['2041-06', '2041-05', '2041-04', '2041-03'].map((month) => ({ month, version: '0'.repeat(32), days: [[1, 50_000]], ratios }))
  await page.route('**/api/view/library', (route) => route.fulfill({ json: { ready: true, pictures: '0', months } as unknown as Skeleton }))
  // Only the places are looked at
  await page.route('**/api/view/library/*', () => {})
  await keep(page, '{"columns":{"wide":1,"narrow":1}}')
  await page.goto('./')
  await expect.poll(() => inRow(page)).toBeGreaterThan(1)
  const columns = await inRow(page)
  if (!isWide(page)) await button(page, words).click()
  const [smaller, larger] = isWide(page)
    ? [page.getByRole('button', { name: words.smallerPhotos }), page.getByRole('button', { name: words.largerPhotos })]
    : [page.getByRole('menuitem', { name: words.smaller, exact: true }), page.getByRole('menuitem', { name: words.larger, exact: true })]
  await expect(larger).toBeDisabled()
  await larger.focus()
  await page.keyboard.press('Enter')
  expect(await kept(page)).toEqual({ columns: { wide: 1, narrow: 1 } })
  await smaller.click()
  await expect.poll(() => inRow(page)).toBeGreaterThan(columns)
  await expect(larger).toBeEnabled()
  const other = await inRow(page)
  expect(await kept(page)).toMatchObject({ columns: isWide(page) ? { wide: other, narrow: 1 } : { wide: 1, narrow: other } })
})

test('nothing in the header lies over another, also where it is narrowest', async ({ page }) => {
  await open(page)
  const { height = 800 } = page.viewportSize() ?? {}
  for (const width of isWide(page) ? [900, 1280] : [320, 390]) {
    await page.setViewportSize({ width, height })
    await expect(async () => {
      const boxes = await page.evaluate(() => {
        const texts = [...document.querySelectorAll('header p')].map((e) => {
          const range = document.createRange()
          range.selectNodeContents(e)
          return range.getBoundingClientRect()
        })
        const others = [...document.querySelectorAll('header button, nav')].map((e) => e.getBoundingClientRect())
        return [texts, others].map((all) => all.map(({ left, right, top, bottom }) => ({ left, right, top, bottom })))
      })
      const [texts = [], others = []] = boxes
      expect(texts.length).toBe(2)
      expect(others.length).toBe(width >= 900 ? 4 : 2)
      const all = [...others, ...texts]
      for (const [i, a] of others.entries()) {
        expect(a.left >= 0 && a.right <= width).toBe(true)
        for (const b of all.slice(i + 1)) expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true)
      }
    }).toPass()
  }
})
