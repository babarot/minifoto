import { expect, test } from './fixture'

test('the tabs change the page, and back returns', async ({ page }) => {
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'ライブラリ' })).toBeVisible()
  await page.getByRole('link', { name: 'コレクション' }).click()
  await expect(page.getByRole('heading', { name: 'コレクション' })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'ライブラリ' })).toBeVisible()
})

test('a page deep in the UI loads again from its own URL', async ({ page, server }) => {
  await page.goto('collection')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'コレクション' })).toBeVisible()
  expect(page.url()).toBe(`${server}collection`)
})

test('without the token there is nothing', async ({ request, server }) => {
  const answer = await request.get(new URL('/', server).href)
  expect(answer.status()).toBe(404)
  expect(await answer.text()).not.toContain('miniroll')
})
