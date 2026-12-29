import type { Page } from '@playwright/test'
import { expect, test } from './fixture'
import { ready, region } from './library'
import { focused, inURL, isClosed, isOpen, openList, openPhoto, shows, viewer } from './viewer'

// The ways out of a photo. The browser goes back in its own time, and none of
// them may lead past the list.

/** Goes to the library from another page, which is what a step back too many would show. */
async function fromCollection(page: Page, words: { collections: string; library: string }) {
  await page.goto('./collection')
  await page.getByRole('link', { name: words.library }).click()
  await ready(page)
  await expect.poll(() => region(page).getByRole('button').count()).toBeGreaterThan(9)
}

/** Expects the list, and the other page one step before it. */
async function isAtList(page: Page, words: { collections: string }) {
  await isClosed(page)
  // Long enough for whatever may still be on its way
  await page.waitForTimeout(500)
  await isClosed(page)
  await page.goBack()
  await expect(page.getByRole('heading', { name: words.collections })).toBeVisible()
}

for (const motion of ['no-preference', 'reduce'] as const) {
  test.describe(`with motion: ${motion}`, () => {
    test.use({ contextOptions: { reducedMotion: motion } })

    test('the close button twice is one step back', async ({ page, words }) => {
      await fromCollection(page, words)
      await openPhoto(page, 2)
      await viewer(page)
        .getByRole('button', { name: words.close })
        .evaluate((e) => {
          ;(e as HTMLElement).click()
          ;(e as HTMLElement).click()
        })
      await isAtList(page, words)
    })

    test('a key right after Escape opens nothing', async ({ page, words }) => {
      await fromCollection(page, words)
      await openPhoto(page, 2)
      await viewer(page).evaluate((e) => {
        for (const key of ['Escape', 'ArrowRight', 'Escape']) e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      })
      await isAtList(page, words)
    })

    test('the back of the browser closes it, and forward opens it again', async ({ page }) => {
      const photos = await openList(page)
      await openPhoto(page, 2)
      const url = await inURL(page)
      await page.goBack()
      await isClosed(page)
      expect(await focused(page)).toBe(photos[2]?.name)
      await page.goForward()
      await isOpen(page)
      expect(await inURL(page)).toBe(url)
      await shows(page, photos[2])
    })
  })
}

test.describe('without motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } })
  test('nothing is animated', async ({ page }) => {
    await page.addInitScript(() => {
      const animate = Element.prototype.animate
      Element.prototype.animate = function (...how) {
        document.documentElement.dataset['animated'] = 'yes'
        return animate.apply(this, how)
      }
    })
    await openList(page)
    await openPhoto(page, 2)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Escape')
    await isClosed(page)
    await expect(page.locator('html[data-animated]')).toHaveCount(0)
  })
})

test('closed soon after it went on, the last photo does not come back into the URL', async ({ page, words }) => {
  await fromCollection(page, words)
  await openPhoto(page, 2)
  await viewer(page).evaluate((e) => {
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'Escape']) e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  })
  await isAtList(page, words)
})

test('a photo that is pressed twice is open once', async ({ page, words }) => {
  await fromCollection(page, words)
  await region(page).getByRole('button').nth(2).dblclick()
  await isOpen(page)
  // The second one does nothing to it
  await expect(viewer(page)).not.toHaveAttribute('data-bare')
  await page.keyboard.press('Escape')
  await isAtList(page, words)
})

test('it can be closed on its way out of the list', async ({ page, words }) => {
  await fromCollection(page, words)
  await region(page).getByRole('button').nth(2).click()
  await page.keyboard.press('Escape')
  await isAtList(page, words)
})

test('gone back as soon as it is opened, it closes', async ({ page }) => {
  await openList(page)
  await region(page)
    .getByRole('button')
    .nth(2)
    .evaluate(async (e) => {
      const old = location.href
      ;(e as HTMLElement).click()
      // Before React has drawn anything for the new URL
      while (location.href === old) await Promise.resolve()
      history.back()
    })
  await isClosed(page)
  await openPhoto(page, 1)
})

test('gone forward while it closes, it is open again', async ({ page }) => {
  const photos = await openList(page)
  await openPhoto(page, 2)
  const url = await inURL(page)
  await viewer(page).evaluate(async (e) => {
    const told = new Promise((done) => window.addEventListener('popstate', done, { once: true }))
    e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    // The way back is held until the browser has gone forward
    const moving = e.getAnimations({ subtree: true })
    for (const one of moving) one.pause()
    await told
    const again = new Promise((done) => window.addEventListener('popstate', done, { once: true }))
    history.forward()
    await again
    for (const one of moving) one.finish()
  })
  await isOpen(page)
  await shows(page, photos[2])
  expect(await inURL(page)).toBe(url)
  await page.keyboard.press('Escape')
  await isClosed(page)
})

for (const comes of ['never', 'late'] as const) {
  test(`when the browser goes back ${comes}, it closes all the same`, async ({ page }) => {
    await openList(page)
    await openPhoto(page, 2)
    await page.evaluate(() => {
      const go = history.go.bind(history)
      history.go = (by) => void Object.assign(window, { goLate: () => go(by) })
    })
    await page.keyboard.press('Escape')
    await isClosed(page)
    if (comes === 'late') {
      const told = page.evaluate(async () => {
        const popped = new Promise((done) => window.addEventListener('popstate', done, { once: true }))
        ;(window as unknown as { goLate(): void }).goLate()
        await popped
      })
      await told
      await page.waitForTimeout(300)
    }
    await isClosed(page)
    // And the next one opens as ever
    await openPhoto(page, 1)
  })
}

test('opened by its URL, it leads to the list, where the photo is', async ({ page, context }) => {
  await openList(page)
  await region(page).evaluate((e) => void (e.scrollTop = 3000))
  await expect.poll(() => region(page).evaluate((e) => e.querySelectorAll('button:not([aria-label])').length)).toBe(0)
  await openPhoto(page, 20)
  const name = await viewer(page).getAttribute('aria-label')
  const url = page.url()
  const other = await context.newPage()
  await other.goto(url)
  await isOpen(other)
  // It fills the screen before it is known which one it is
  await expect(viewer(other)).toHaveAttribute('aria-label', name ?? '')
  await other.keyboard.press('Escape')
  await isClosed(other)
  const found = await other.evaluate(() => ({ name: document.activeElement?.ariaLabel ?? '', top: document.activeElement?.getBoundingClientRect().top ?? -1 }))
  expect(name?.startsWith(found.name) && found.name !== '').toBe(true)
  expect(found.top).toBeGreaterThanOrEqual(0)
})

test('while its month does not come, the list can be gone to', async ({ page, words }) => {
  await openList(page)
  await openPhoto(page, 2)
  await page.route('**/api/view/library/*', () => {})
  await page.goto(page.url())
  await expect(viewer(page).getByText(words.loadingPhotos)).toBeVisible()
  await viewer(page).getByRole('button', { name: words.close }).click()
  await isClosed(page)
})
