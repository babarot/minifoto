import { expect, type Locator } from '@playwright/test'

/**
 * Waits until every photo in the page has its name, given the element the grid
 * scrolls. It has one once its month was read. Until then its cell is there
 * without one, and is no image yet: a test that reads or touches the photos
 * where it scrolled to has to wait for it. Most months are read one at a
 * time, and with many columns there are many of them in the page.
 */
export const named = (place: Locator) => expect(place.locator(':scope > div:first-child > button:not([aria-label])')).toHaveCount(0, { timeout: 15_000 })
