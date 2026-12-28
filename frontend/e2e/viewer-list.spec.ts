import { add, change, comeBack } from './change'
import { expect, leaveOut, test } from './fixture'
import { ready, region } from './library'
import { named } from './named'
import { focused, inURL, isClosed, openList, openPhoto, shows, viewer } from './viewer'

// The list changes while a photo of it is open.

test('with more photos before it, it is the same one, and so are those beside it', async ({ page, words }) => {
  const photos = await openList(page)
  await openPhoto(page, 4)
  const url = await inURL(page)
  await add(page, 2)
  await comeBack(page)
  await expect(page.locator('[role=region]')).toHaveAttribute('aria-label', words.photoCount(422))
  await shows(page, photos[4])
  expect(await inURL(page)).toBe(url)
  await page.keyboard.press('ArrowRight')
  await shows(page, photos[5])
  await page.keyboard.press('Escape')
  await isClosed(page)
  expect(await focused(page)).toBe(photos[5]?.name)
})

test('a photo that is gone stays as long as it is looked at', async ({ page, words, problems }) => {
  // Two that are there only until the list is read again
  await change(page, 2)
  const picture = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
  await page.route(/\/ffffffff-/, (route) => route.fulfill({ contentType: 'image/gif', body: picture }))
  await page.goto('./')
  await ready(page)
  await named(region(page))
  await openPhoto(page, 1)
  const url = await inURL(page)
  expect(url).toContain('ffffffff-')
  await page.unroute('**/api/view/library')
  await comeBack(page)
  await expect(page.locator('[role=region]')).toHaveAttribute('aria-label', words.photoCount(420))
  expect(await inURL(page)).toBe(url)
  await expect(viewer(page).getByRole('button', { name: words.previous })).toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => inURL(page)).not.toContain('ffffffff-')
  await page.keyboard.press('Escape')
  await isClosed(page)
  expect(await focused(page)).toBeTruthy()
  leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 404 (Not Found)')
})
