import { expect, test } from 'vitest'
import { pickLanguage } from './pick'

test.each([
  [['ja-JP', 'en-US'], 'ja'],
  [['ja'], 'ja'],
  [['en-GB', 'ja'], 'en'],
  [['fr-FR', 'ja-JP', 'en'], 'ja'],
  [['JA-jp'], 'ja'],
  [['fr'], 'en'],
  [['constructor'], 'en'],
  [[], 'en'],
])('for a reader of %j it is %s', (wanted, language) => {
  expect(pickLanguage(wanted)).toBe(language)
})
