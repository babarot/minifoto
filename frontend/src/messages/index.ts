import { formatsOf } from './format'
import { pickLanguage, wordsOf } from './pick'

/** The language of the screen, which is the one the browser asks for. */
export const language = pickLanguage(navigator.languages)

/** The words on the screen. */
export const words = wordsOf(language)

/** Dates as the reader writes them: English has them in another order in each country. */
export const formats = formatsOf(navigator.languages.find((tag) => pickLanguage([tag]) === language && tag.toLowerCase().startsWith(language)) ?? language)
