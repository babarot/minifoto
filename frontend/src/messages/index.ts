import { pickLanguage, wordsOf } from './pick'

/** The language of the screen, which is the one the browser asks for. */
export const language = pickLanguage(navigator.languages)

/** The words on the screen. */
export const words = wordsOf(language)
