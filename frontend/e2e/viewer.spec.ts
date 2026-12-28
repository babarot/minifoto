import { expect, test } from './fixture'
import { region } from './library'
import { focused, inURL, isClosed, isOpen, large, middle, openList, openPhoto, shows, viewer } from './viewer'

// A photo that fills the screen: what it shows and says, in every language.

test('a photo that is pressed fills the screen, sharp, with when it was taken', async ({ page, words }) => {
  const photos = await openList(page)
  await openPhoto(page, 4)
  await shows(page, photos[4])
  await expect.poll(async () => (await middle(page)).long).toBe(large)
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }
  const frame = await viewer(page).locator('[style*="--ratio"]').filter({ has: page.locator('img') }).first().boundingBox()
  // All of it, and as large as it can be
  expect(Math.min(Math.abs((frame?.width ?? 0) - width), Math.abs((frame?.height ?? 0) - height))).toBeLessThan(1)
  await expect(viewer(page).getByRole('button', { name: words.close })).toBeVisible()
  await expect(viewer(page).locator('p').first()).toHaveText(/\d.*\d:\d\d/)
  expect(await inURL(page)).toMatch(/^\d{4}-\d\d\/[0-9a-f-]{36}$/)
})

test('closed by its button, the list is where it was', async ({ page, words }) => {
  const photos = await openList(page)
  await openPhoto(page, 4)
  await viewer(page).getByRole('button', { name: words.close }).click()
  await isClosed(page)
  expect(await focused(page)).toBe(photos[4]?.name)
  expect(await region(page).evaluate((e) => e.scrollTop)).toBe(0)
})

test('the buttons go on, say which photo it is, and are off at the end', async ({ page, words, isMobile }) => {
  const photos = await openList(page)
  await openPhoto(page, 0)
  const previous = viewer(page).getByRole('button', { name: words.previous })
  const next = viewer(page).getByRole('button', { name: words.next })
  await expect(previous).toHaveAttribute('aria-disabled', 'true')
  await expect(next).toHaveAttribute('aria-disabled', 'false')
  const status = viewer(page).getByRole('status')
  await expect(status).toHaveText('')
  // On a phone they are there for those who hear the page alone
  if (isMobile) await next.dispatchEvent('click')
  else await next.click()
  await shows(page, photos[1])
  await expect(status).toContainText(photos[1]?.name ?? 'a name')
  await expect(previous).toHaveAttribute('aria-disabled', 'false')
})

for (const [what, path] of [
  ['an ID that is nobody’s', async (url: string) => url.replace(/[^/]+$/, '00000000-0000-4000-8000-000000000000')],
  ['a month without photos', async (url: string) => url.replace(/photo\/[^/]+/, 'photo/1999-01')],
] as const) {
  test(`${what} opens no other photo, and leads to the list`, async ({ page, words }) => {
    await openList(page)
    await openPhoto(page, 4)
    await page.goto(await path(page.url()))
    await expect(viewer(page).getByText(words.noSuchPhoto)).toBeVisible()
    expect(await viewer(page).locator('[style*="--n"]').count()).toBe(0)
    await page.keyboard.press('ArrowRight')
    await expect(viewer(page).getByText(words.noSuchPhoto)).toBeVisible()
    // Twice, as an impatient finger does
    await viewer(page).getByRole('button', { name: words.close }).dblclick()
    await isClosed(page)
  })
}

test('a video shows its picture', async ({ page, words }) => {
  await openList(page)
  await region(page).getByRole('button', { name: new RegExp(`^${words.video}`) }).first().click()
  await isOpen(page)
  await expect.poll(async () => (await middle(page)).long).toBe(large)
  await expect(page.locator('video')).toHaveCount(0)
})
