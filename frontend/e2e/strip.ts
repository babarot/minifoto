import type { Page } from '@playwright/test'
import { expect } from './fixture'
import { viewer, type Known } from './viewer'

// What the tests of the strip share. It is not there for those who hear the
// page, so it is found by where it is: above the button to save.

/** The strip, which is in the page also when it is not shown. */
export const strip = (page: Page) => viewer(page).locator('div[aria-hidden=true]')

/** From one photo of it to the next, in pixels. */
export const pitch = 28

type Small = { color: string; x: number; width: number; /** Whether its picture is there. */ isDrawn: boolean }

/** The photos in it from the left, by where their middle is from that of the strip, and how wide they are seen. */
export const smalls = (page: Page): Promise<Small[]> =>
  strip(page).evaluate((e) => {
    const { left, width: all } = e.getBoundingClientRect()
    return [...(e.firstElementChild?.children ?? [])]
      .map((one) => {
        const box = one.getBoundingClientRect()
        const cut = Number(/inset\(0(?:px)? ([\d.]+)px/.exec((one as HTMLElement).style.clipPath)?.[1] ?? 0)
        return { color: (one as HTMLElement).style.backgroundColor, x: box.left + box.width / 2 - left - all / 2, width: box.width - 2 * cut, isDrawn: one.childElementCount > 0 }
      })
      .toSorted((a, b) => a.x - b.x)
  })

/** Waits until a photo is in the middle, and the strip rests there. */
export const centers = (page: Page, photo: Known | undefined) =>
  expect
    .poll(async () => {
      const one = (await smalls(page)).find(({ x }) => Math.abs(x) < 0.1)
      return one && { color: one.color, width: Math.round(one.width) }
    })
    .toEqual({ color: photo?.color, width: 34 })

/** Where the photo is on the screen that is so many after the one in the middle, once the strip rests. */
export async function spotOf(page: Page, by: number): Promise<[number, number]> {
  const box = await strip(page).boundingBox()
  if (!box) throw new Error('there is no strip')
  return [box.x + box.width / 2 + Math.sign(by) * (38 + (Math.abs(by) - 1) * pitch), box.y + box.height / 2]
}

/** Waits until the strip and the photo above it rest at the same one, whose month is there. */
export const agree = (page: Page) =>
  expect
    .poll(() =>
      viewer(page).evaluate((e) => {
        const all = e.querySelector('div[aria-hidden=true]')
        const { left, width } = all?.getBoundingClientRect() ?? new DOMRect()
        const small = [...(all?.querySelectorAll<HTMLElement>(':scope > div > div') ?? [])].find((one) => {
          const box = one.getBoundingClientRect()
          return Math.abs(box.left + box.width / 2 - left - width / 2) < 0.1
        })
        const slide = [...e.querySelectorAll<HTMLElement>('[style*="--n"]')].find((one) => Math.abs(one.getBoundingClientRect().left) < 1)
        const color = small?.style.backgroundColor
        return Boolean(color) && color === (slide?.firstElementChild as HTMLElement | undefined)?.style.backgroundColor
      }),
    )
    .toBe(true)
