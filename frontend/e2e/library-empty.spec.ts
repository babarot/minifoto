import { expect, test } from './fixture'

test.use({ photos: 'empty' })

test('a library without photos says so', async ({ page, words }) => {
  await page.goto('./')
  await expect(page.getByRole('status')).toHaveText(words.noPhotos)
  await expect(page.getByRole('status')).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('heading', { name: words.library })).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('region', { name: words.photoCount(0) }).getByRole('button')).toHaveCount(0)
})
