import { en, type Messages } from './en'
import { ja } from './ja'

const languages = { en, ja } satisfies Record<string, Messages>

export type Language = keyof typeof languages

/** The first language of the reader that there are words for, or English. */
export function pickLanguage(wanted: readonly string[]): Language {
  for (const tag of wanted) {
    const [name = ''] = tag.toLowerCase().split('-')
    if (Object.hasOwn(languages, name)) return name as Language
  }
  return 'en'
}

export function wordsOf(language: Language): Messages {
  return languages[language]
}
