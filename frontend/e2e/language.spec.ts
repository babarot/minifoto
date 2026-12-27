import { expect, test } from './fixture'

// The other tests take the words from the UI itself, so these name them
for (const [locale, lang, library] of [
  ['ja-JP', 'ja', 'ライブラリ'],
  ['en-GB', 'en', 'Library'],
  ['fr-FR', 'en', 'Library'],
] as const) {
  test.describe(locale, () => {
    test.use({ locale })
    test(`a browser in ${locale} gets the UI in ${lang}`, async ({ page }) => {
      await page.goto('./')
      await expect(page.getByRole('heading', { name: library, exact: true })).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('lang', lang)
    })
  })
}
