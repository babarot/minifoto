import type { Page } from '@playwright/test'
import { expect } from './fixture'
import { named } from './named'

// What the tests of the library page share.

export const region = (page: Page) => page.getByRole('region')

/** Whether the page has the layout of a wide screen, with the tabs at the top. */
export const isWide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 900

/**
 * Waits until the photos are there, with their names, and can be scrolled.
 * The grid is told of its size before a frame shows them, but on a slow
 * machine a test is ahead of that, and what it scrolls is undone.
 */
export async function ready(page: Page) {
  await expect(region(page).getByRole('img').first()).toBeVisible()
  await region(page).evaluate((e) => new Promise((done) => new ResizeObserver(done).observe(e)))
}

/** Scrolls by so much, and waits until the grid is told and has drawn it. */
export const scrollBy = (page: Page, by: number) =>
  region(page).evaluate(async (e, y) => {
    const before = e.scrollTop
    const told = new Promise((done) => e.addEventListener('scroll', done, { once: true }))
    e.scrollTop += y
    if (e.scrollTop !== before) await told
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame)
  }, by)

export const scrollTo = async (page: Page, top: number) => scrollBy(page, top - (await region(page).evaluate((e) => e.scrollTop)))

export async function open(page: Page) {
  await page.goto('./')
  await ready(page)
}

/** What the header says, and the first photo that is below it, if only in part. */
export const seen = (page: Page) =>
  page.evaluate(() => {
    const head = document.querySelector('header')
    const bottom = head?.getBoundingClientRect().bottom ?? 0
    const photos = [...document.querySelectorAll('[role=region] [role=img]')]
    const first = photos.find((e) => e.getBoundingClientRect().bottom > bottom)
    const lines = [...(head?.querySelectorAll('p') ?? [])].map((e) => e.textContent)
    return { lines, name: first?.getAttribute('aria-label') ?? '', top: first?.getBoundingClientRect().top, bottom }
  })

/** Waits until the photos rest: they may move to their places. */
export const rest = (page: Page) =>
  region(page).evaluate(async (e) => {
    await Promise.allSettled(e.getAnimations({ subtree: true }).map((a) => a.finished))
  })

/** Scrolls to about there, so that a row begins right below the header, and gives the first photo of it. */
export async function scrollToRow(page: Page, about: number) {
  await scrollTo(page, about)
  await named(region(page))
  const down = await page.evaluate(() => {
    const bottom = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0
    const tops = [...document.querySelectorAll('[role=region] [role=img]')].map((e) => e.getBoundingClientRect().top)
    return Math.min(...tops.filter((top) => top >= bottom)) - bottom
  })
  await scrollBy(page, down)
  const { name, top, bottom } = await seen(page)
  expect(top).toBe(bottom)
  expect(name).not.toBe('')
  // Not the first row of all, from where there is no way up
  expect(await region(page).evaluate((e) => e.scrollTop)).toBeGreaterThanOrEqual(about)
  return name
}

/** How far below the header a photo is, by its name. */
export const below = (page: Page, name: string) =>
  page.evaluate((label) => {
    const bottom = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0
    const photo = [...document.querySelectorAll('[role=region] [role=img]')].find((e) => e.getAttribute('aria-label') === label)
    return photo && photo.getBoundingClientRect().top - bottom
  }, name)

/** A phone that is opened from its home screen: there is a strip behind the clock, and a bar at the bottom. */
export const upright = { width: 390, height: 844, top: 59, bottom: 34 }
/** The same one turned on its side. */
export const lying = { width: 844, height: 390, top: 0, bottom: 21 }

type Screen = { width: number; height: number; top?: number; bottom?: number }

/** Gives the page a screen of another size. Only Chromium can be told what the edges of it take. */
export async function resize(page: Page, { width, height, top, bottom = 0 }: Screen) {
  if (top !== undefined) {
    const session = await page.context().newCDPSession(page)
    await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, bottom } })
  }
  await page.setViewportSize({ width, height })
}

/** The same while the photos are there. It waits until they and the header are laid out for it. */
export async function turn(page: Page, screen: Screen) {
  await resize(page, screen)
  const header = (screen.width < 900 ? 72 : 52) + (screen.top ?? 0)
  // The edges come before the size, and may be laid out by themselves
  await expect.poll(() => region(page).evaluate((e) => [innerWidth, innerHeight, e.style.scrollPaddingTop])).toEqual([screen.width, screen.height, `${header}px`])
  await page.evaluate(async () => {
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame)
  })
  await rest(page)
}
