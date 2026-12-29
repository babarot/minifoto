import type { Page } from '@playwright/test'
import { expect } from './fixture'
import { ready, region } from './library'
import { named } from './named'
import { Fingers } from './pinch'

// What the tests of a photo that fills the screen share.

/** The dialog the photo is in. There is none for those who hear the page while it is closed. */
export const viewer = (page: Page) => page.getByRole('dialog')

/** What a photo is known by. Its color follows from its ID, and is the same in the list and by itself. */
export type Known = { name: string; color: string }

/** The photos of the list that are in the page, from its top as long as it is there. */
export const inList = (page: Page): Promise<Known[]> =>
  region(page).evaluate((e) => [...e.querySelectorAll('button')].map((photo) => ({ name: photo.ariaLabel ?? '', color: photo.style.backgroundColor })))

/** Opens the library, and gives its first photos. */
export async function openList(page: Page) {
  await page.goto('./')
  await ready(page)
  await named(region(page))
  return inList(page)
}

/**
 * Waits until nothing in the photo moves, and it is seen where it rests: WebKit
 * on Linux gives its old place from the end of the motion to the next frame.
 */
export async function rest(page: Page) {
  await expect.poll(() => viewer(page).evaluate((e) => e.getAnimations({ subtree: true }).filter((a) => !(a instanceof CSSTransition)).length)).toBe(0)
  await page.evaluate(async () => {
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame)
  })
}

/** Has the photos take so long to the next one that a slow page can be stopped on its way, or as long as ever again. */
export const slowRow = (page: Page, isSlow: boolean) =>
  viewer(page).evaluate((e, is) => {
    if (is) e.style.setProperty('--time-slide', '60s')
    else e.style.removeProperty('--time-slide')
  }, isSlow)

/** Has the photos stand still on their way to the next one, which the page does not notice. It comes after slowRow. */
export async function stopRow(page: Page) {
  const stopped = await viewer(page).evaluate((e) => {
    const all = e.querySelector('[style*="--between"]')?.getAnimations() ?? []
    for (const one of all) {
      one.pause()
      one.currentTime = 10_000
    }
    return all.length
  })
  expect(stopped).toBe(1)
}

/** Where all the photos beside each other are, on their way as well. */
export const rowAt = (page: Page) => viewer(page).evaluate((e) => e.querySelector('[style*="--between"]')?.getBoundingClientRect().left ?? NaN)

/** Presses a photo of the list by its place in the page, and waits until it is open and rests. */
export async function openPhoto(page: Page, at: number) {
  await region(page).getByRole('button').nth(at).click()
  await isOpen(page)
}

export async function isOpen(page: Page) {
  await expect(viewer(page)).toHaveAttribute('data-solid', 'true')
  await rest(page)
}

/** What is in the middle of the screen: its color, and how long its largest picture is. */
export const middle = (page: Page) =>
  viewer(page).evaluate((e) => {
    const here = [...e.querySelectorAll<HTMLElement>('[style*="--n"]')].find((slide) => {
      const { left, right } = slide.getBoundingClientRect()
      return left <= innerWidth / 2 && innerWidth / 2 < right
    })
    const long = [...(here?.querySelectorAll('img') ?? [])].map((image) => Math.max(image.naturalWidth, image.naturalHeight))
    return { color: (here?.firstElementChild as HTMLElement | undefined)?.style.backgroundColor, long: Math.max(0, ...long) }
  })

/** A large picture has this many pixels on its long side, and a small one far less. */
export const large = 1440

/** Waits until that photo is seen, and the dialog is called by it. */
export async function shows(page: Page, photo: Known | undefined) {
  if (!photo) throw new Error('there is no such photo in the list')
  const { name, color } = photo
  await expect.poll(async () => (await middle(page)).color).toBe(color)
  expect((await viewer(page).getAttribute('aria-label'))?.startsWith(name), name).toBe(true)
}

/** Waits until the photos beside it have their large pictures as well. */
export const allLarge = (page: Page, count: number) =>
  expect
    .poll(() => viewer(page).evaluate((e, long) => [...e.querySelectorAll('img')].filter((i) => Math.max(i.naturalWidth, i.naturalHeight) === long).length, large), {
      timeout: 15_000,
    })
    .toBe(count)

/** Waits until the way back is over: the list is there again, with its own URL. */
export async function isClosed(page: Page) {
  await expect(viewer(page)).toHaveCount(0)
  await expect(region(page)).toBeVisible()
  expect(await inURL(page)).toBeUndefined()
}

/** The month and the ID in the URL. */
export const inURL = async (page: Page) => /photo\/([^/]+\/[^/?]+)$/.exec(await page.evaluate(() => location.pathname))?.[1]

/** What has the focus in the list. */
export const focused = (page: Page) => page.evaluate(() => document.activeElement?.closest('[role=region] button')?.ariaLabel)

type Point = [x: number, y: number]

/**
 * Moves one finger, or the mouse where there is none, and lets it rest before
 * it is lifted, so that it is no throw: how fast one is depends on the
 * machine. Chromium takes the fingers for real ones, and Safari is told of
 * them.
 */
export async function drag(page: Page, [from, to]: [Point, Point], { isMobile, name }: { isMobile: boolean; name: string }, before: () => Promise<unknown> = async () => {}) {
  if (!isMobile) {
    await page.mouse.move(...from)
    await page.mouse.down()
    await page.mouse.move(...to, { steps: 8 })
    await page.waitForTimeout(150)
    await before()
    return page.mouse.up()
  }
  if (name === 'chromium') {
    const fingers = await Fingers.of(page)
    await fingers.down(from)
    await fingers.to([to], 8)
    await page.waitForTimeout(150)
    await before()
    return fingers.up()
  }
  const send = (type: string, [x, y]: Point) =>
    page.evaluate(
      ([what, left, top]) => {
        const about = { bubbles: true, pointerId: 7, pointerType: 'touch', clientX: left, clientY: top, button: what === 'pointermove' ? -1 : 0 }
        // A finger belongs to what it touched first
        const touched = window as unknown as { touched?: Element | null }
        if (what === 'pointerdown') touched.touched = document.elementFromPoint(left, top)
        touched.touched?.dispatchEvent(new PointerEvent(what, about))
      },
      [type, x, y] as const,
    )
  await send('pointerdown', from)
  for (let i = 1; i <= 8; i++) await send('pointermove', [from[0] + ((to[0] - from[0]) * i) / 8, from[1] + ((to[1] - from[1]) * i) / 8])
  await page.waitForTimeout(150)
  await before()
  await send('pointerup', to)
}
