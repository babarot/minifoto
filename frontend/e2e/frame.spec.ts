import { expect, test } from './fixture'

test('the tabs change the page, and back returns', async ({ page, words }) => {
  await page.goto('./')
  await expect(page.getByRole('heading', { name: words.library })).toBeVisible()
  await page.getByRole('link', { name: words.collections }).click()
  await expect(page.getByRole('heading', { name: words.collections })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('heading', { name: words.library })).toBeVisible()
})

test('a page deep in the UI loads again from its own URL', async ({ page, server, words }) => {
  await page.goto('collection')
  await page.reload()
  await expect(page.getByRole('heading', { name: words.collections })).toBeVisible()
  expect(page.url()).toBe(`${server}collection`)
})

test('without the token there is nothing', async ({ request, server }) => {
  const answer = await request.get(new URL('/', server).href)
  expect(answer.status()).toBe(404)
  expect(await answer.text()).not.toContain('minifoto')
})
