import { change, comeBack } from './change'
import { expect } from './fixture'
import { named } from './named'
import { Fingers, open, photoAt, scrollTo, test } from './pinch'
import type { Page } from '@playwright/test'

// Which photo is chosen in the grid, with a finger, a mouse or the keys.

/** The names of the photos the grid was told to open. */
const opened = (page: Page) => page.evaluate(() => window.pinched.opened)

/** What has the focus, by its name. */
const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))

/** Waits until a scroll is over for the grid as well: a finger before that only stops it. */
const rest = (page: Page) => page.waitForTimeout(200)

const press = async (page: Page, x: number, y: number, isMobile: boolean) => (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y))

test('a tap or a click chooses the photo under it, also far down', async ({ grid, isMobile }) => {
  await open(grid, { columns: 3 })
  for (const top of [0, 3000]) {
    await scrollTo(grid, top)
    await rest(grid)
    const name = await photoAt(grid, 180, 250)
    await press(grid, 180, 250, isMobile)
    await expect.poll(() => opened(grid)).toEqual([name])
    await grid.evaluate(() => void window.pinched.opened.splice(0))
  }
})

test('above what the header covers nothing is chosen', async ({ grid, isMobile }) => {
  await open(grid, { columns: 3, top: 3000 })
  await grid.evaluate(() => window.grid.set({ covered: 100 }))
  await rest(grid)
  await press(grid, 180, 95, isMobile)
  await press(grid, 180, 140, isMobile)
  await expect.poll(() => opened(grid)).toHaveLength(1)
  expect(await opened(grid)).toEqual([await photoAt(grid, 180, 140)])
})

test('a photo of which nothing is known yet is not chosen', async ({ grid, isMobile }) => {
  await grid.route('**/api/view/library/*', () => {})
  await grid.evaluate(() => void document.addEventListener('click', () => void (document.body.dataset['clicked'] = 'yes')))
  await open(grid, { columns: 3, named: false })
  const cells = grid.locator('#place > div > button')
  await expect(cells.first()).toHaveAttribute('aria-hidden', 'true')
  await press(grid, 60, 60, isMobile)
  await expect(grid.locator('body')).toHaveAttribute('data-clicked', 'yes')
  expect(await opened(grid)).toEqual([])
})

test('a finger that stops the list does not choose', async ({ grid, isMobile }) => {
  test.skip(!isMobile, 'without a finger')
  await open(grid, { columns: 3, top: 3000 })
  await rest(grid)
  const name = await photoAt(grid, 180, 250)
  const tapped = await grid.evaluate(async () => {
    const cell = document.elementFromPoint(180, 250)?.closest('button')
    const down = () => cell?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }))
    const click = () => cell?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 180, clientY: 250 }))
    // The scroll is told of, and the finger is there before the list is at rest
    const told = new Promise((done) => window.place.addEventListener('scroll', done, { once: true }))
    window.place.scrollTop += 2
    await told
    down()
    click()
    return window.pinched.opened.length
  })
  expect(tapped).toBe(0)
  await rest(grid)
  await grid.touchscreen.tap(180, 250)
  await expect.poll(() => opened(grid)).toEqual([name])
})

test('fingers that scrolled or pinched do not choose', async ({ grid, browserName, isMobile }) => {
  test.skip(browserName !== 'chromium' || !isMobile, 'only Chromium can be given real fingers')
  await open(grid, { columns: 3, top: 3000 })
  await rest(grid)
  const fingers = await Fingers.of(grid)
  await fingers.down([180, 300])
  await fingers.to([[180, 200]])
  await fingers.up()
  await fingers.down([150, 300], [210, 300])
  await fingers.to([
    [60, 300],
    [300, 300],
  ])
  await fingers.upOne()
  await fingers.up()
  await expect.poll(() => grid.evaluate(() => window.pinched.chosen.length)).toBeGreaterThan(0)
  await rest(grid)
  expect(await opened(grid)).toEqual([])
  // And the next tap is one
  await grid.touchscreen.tap(180, 250)
  await expect.poll(() => opened(grid)).toHaveLength(1)
})

test('the keys go from photo to photo, and one of them is a stop of the Tab key', async ({ grid, browserName }) => {
  await open(grid, { columns: 3, top: 3000 })
  expect(await grid.locator('#place button[tabindex="0"]').count()).toBe(1)
  // Safari goes on to buttons only when it is told to
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab'
  await grid.evaluate(() => {
    window.place.tabIndex = 0
    window.place.focus()
  })
  await grid.keyboard.press(tab)
  const names = await grid.evaluate(() => [...window.place.querySelectorAll('button')].map((e) => e.getAttribute('aria-label')))
  const at = names.indexOf((await focused(grid)) ?? '')
  expect(at).toBeGreaterThan(0)
  for (const [key, by] of [
    ['ArrowRight', 1],
    ['ArrowDown', 4],
    ['ArrowLeft', 3],
    ['ArrowUp', 0],
  ] as const) {
    await grid.keyboard.press(key)
    expect(await focused(grid)).toBe(names[at + by])
  }
  await grid.keyboard.press('Enter')
  await expect.poll(() => opened(grid)).toEqual([names[at]])
  await grid.keyboard.press('Space')
  await expect.poll(() => opened(grid)).toEqual([names[at], names[at]])
  expect(await grid.locator('#place button[tabindex="0"]').count()).toBe(1)
})

test('the keys take the list along, below what is covered', async ({ grid }) => {
  await open(grid, { columns: 3, top: 3000 })
  await grid.evaluate(() => {
    window.grid.set({ covered: 80, bottom: 60 })
    document.querySelector<HTMLElement>('#place button[tabindex="0"]')?.focus({ preventScroll: true })
  })
  for (const [key, times] of [
    ['ArrowDown', 9],
    ['ArrowUp', 14],
  ] as const) {
    for (let i = 0; i < times; i++) {
      await grid.keyboard.press(key)
      await named(grid.locator('#place'))
      const { top, bottom } = await grid.evaluate(() => {
        const box = document.activeElement?.getBoundingClientRect()
        return { top: box?.top ?? 0, bottom: box?.bottom ?? 0 }
      })
      expect(top).toBeGreaterThanOrEqual(80)
      expect(bottom).toBeLessThanOrEqual(540)
    }
  }
})

/** How many photos the list has, once it has been read again. */
const count = (page: Page) => page.evaluate(() => window.store.photos.view('library').state().list?.count)

/** Has the server answer with two more photos in the list, which have a picture of their own. */
async function add(page: Page) {
  const picture = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
  await page.route(/\/ffffffff-/, (route) => route.fulfill({ contentType: 'image/gif', body: picture }))
  await change(page, 2)
}

test('the photo with the focus keeps it while the list is far away', async ({ grid }) => {
  await open(grid, { columns: 3 })
  const names = await grid.evaluate(() => [...window.place.querySelectorAll('button')].slice(0, 6).map((e) => e.ariaLabel))
  await grid.evaluate(() => window.place.querySelectorAll('button')[4]?.focus({ preventScroll: true }))
  await scrollTo(grid, 9000)
  expect(await focused(grid)).toBe(names[4])
  await grid.keyboard.press('ArrowRight')
  expect(await focused(grid)).toBe(names[5])
  expect(await grid.evaluate(() => window.place.scrollTop)).toBeLessThan(1000)
})

test('the photo with the focus keeps it when there are others before it', async ({ grid }) => {
  await open(grid, { columns: 3 })
  await grid.evaluate(() => window.place.querySelectorAll('button')[4]?.focus({ preventScroll: true }))
  const name = await focused(grid)
  await add(grid)
  await comeBack(grid)
  await expect.poll(() => count(grid)).toBe(422)
  expect(await focused(grid)).toBe(name)
  // It is the seventh by now
  await grid.keyboard.press('Enter')
  await expect.poll(() => opened(grid)).toEqual([name])
})

test('when the photo with the focus is gone, the list has it', async ({ grid }) => {
  await add(grid)
  await open(grid, { columns: 3 })
  await grid.evaluate(() => {
    window.place.tabIndex = 0
    window.place.querySelector('button')?.focus({ preventScroll: true })
  })
  await grid.unroute('**/api/view/library')
  await comeBack(grid)
  await expect.poll(() => count(grid)).toBe(420)
  expect(await grid.evaluate(() => document.activeElement === window.place)).toBe(true)
})
