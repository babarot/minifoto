import { expect, test } from './fixture'
import { isWide, open, region, scrollTo, seen } from './library'
import { named } from './named'

const styles = /\/assets\/index-[^/]*\.css$/

test('the page is laid out as ever when its styles come late', async ({ page }) => {
  // Long after the script. Some browsers do not wait for them before they run it
  const script = page.waitForResponse((r) => /\/assets\/index-[^/]*\.js$/.test(r.url()))
  await page.route(styles, async (route) => {
    await (await script).finished()
    await new Promise((done) => setTimeout(done, 1000))
    await route.continue()
  })
  // The list finds its places again once they are there, so its end does not tell
  await page.addInitScript(() => {
    new MutationObserver((_, all) => {
      if (!document.querySelector('[role=region] button')) return
      all.disconnect()
      const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')]
      document.documentElement.dataset['begun'] = links.every((link) => link.sheet) ? 'with styles' : 'without'
    }).observe(document, { subtree: true, childList: true })
  })
  await open(page)
  await expect(page.locator('html')).toHaveAttribute('data-begun', 'with styles')
  await named(region(page))
  // The first row begins below the header, and the last one ends above the tabs
  const { top, bottom } = await seen(page)
  expect(top).toBe(bottom)
  await scrollTo(page, await region(page).evaluate((e) => e.scrollHeight))
  await expect(region(page).getByRole('button', { name: /2020/ }).last()).toBeInViewport({ ratio: 1 })
  const last = await region(page).getByRole('button').last().boundingBox()
  const tabs = await page.getByRole('navigation').boundingBox()
  if (!last || !tabs) throw new Error('no photo or no tabs')
  expect(last.y + last.height).toBeLessThanOrEqual(isWide(page) ? (page.viewportSize()?.height ?? 0) - 100 : tabs.y)
})

test('without its styles the page is there all the same', async ({ page, words, problems }) => {
  await page.route(styles, (route) => route.abort())
  const failed = page.waitForEvent('requestfailed', (request) => styles.test(request.url()))
  await page.goto('./')
  await failed
  await expect(page.getByRole('link', { name: words.collections })).toBeVisible()
  // Chrome says that a file is missing. Safari does not, but may say that the
  // header, which has no fixed height now, grew with the date in it. Once the
  // page is left, nothing more is said
  await page.goto('about:blank')
  expect(problems.filter((p) => !/^console: .*(load|access control)|^error: ResizeObserver loop/i.test(p))).toEqual([])
  problems.length = 0
})
