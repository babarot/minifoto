import type { Page } from '@playwright/test'
import { expect } from './fixture'

// What the tests of the library page share.

export const region = (page: Page) => page.getByRole('region')

/** Whether the page has the layout of a wide screen, with the tabs at the top. */
export const isWide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 900

/** Waits until the photos are there, with their names. */
export const ready = (page: Page) => expect(region(page).getByRole('img').first()).toBeVisible()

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
  let name = ''
  await expect(async () => {
    await region(page).evaluate((e, y) => void (e.scrollTop = y), about)
    await region(page).evaluate((e) => {
      const bottom = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0
      const next = [...e.querySelectorAll('[role=img]')].find((photo) => photo.getBoundingClientRect().top >= bottom)
      e.scrollTop += (next?.getBoundingClientRect().top ?? 0) - bottom
    })
    const now = await seen(page)
    expect(now.top).toBe(now.bottom)
    expect(now.name).not.toBe('')
    name = now.name
  }).toPass()
  return name
}

/** How far below the header a photo is, by its name. */
export const below = (page: Page, name: string) =>
  page.evaluate((label) => {
    const bottom = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0
    const photo = [...document.querySelectorAll('[role=region] [role=img]')].find((e) => e.getAttribute('aria-label') === label)
    return photo && photo.getBoundingClientRect().top - bottom
  }, name)
