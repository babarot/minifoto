import { expect, test } from 'vitest'
import { boxOf, dayOf, photoNear, visible } from './find'
import { holdAt, holdTop, moved, scrollFor, type View } from './hold'
import { layout, type Layout, type Options } from './layout'
import { madeUp, month, withoutDays } from './madeUp'

const options: Options = { width: 390, columns: 3, shape: 'square', dates: 'float', top: 80, bottom: 100 }
const months = madeUp(3000, 400)
const lay = (some: Partial<Options> = {}) => layout(months, { ...options, ...some })
const view: View = { scrollTop: 40_000, height: 844, covered: 80 }

/** Where a place in a photo is on the screen. */
const seenAt = (l: Layout, index: number, within: number, scrollTop: number) => {
  const b = boxOf(l, index)
  return b.y + within * b.height - scrollTop
}

const changes: Partial<Options>[] = [
  { columns: 1 },
  { columns: 2 },
  { columns: 5 },
  { columns: 9 },
  { shape: 'ratio' },
  { dates: 'split' },
  { shape: 'ratio', dates: 'split', columns: 2 },
  { width: 844 },
  { width: 1440, columns: 7 },
]

test.each(changes)('the photo under a finger stays there, and going back scrolls back: %j', (change) => {
  const before = lay()
  const after = lay(change)
  for (const scrollTop of [20_000, 33_333, 51_234]) {
    for (const [x, y] of [[10, 100], [200, 420], [380, 800]] as const) {
      const now = { ...view, scrollTop }
      const anchor = holdAt(before, now, x, y)
      if (!anchor) throw new Error('nothing was held')
      expect(anchor.index).toBe(photoNear(before, x, scrollTop + y))
      const there = scrollFor(after, anchor, now)
      expect(there).toBeGreaterThan(0)
      expect(seenAt(after, anchor.index, anchor.within, there)).toBeCloseTo(anchor.y, 6)
      expect(Math.abs(anchor.y - y)).toBeLessThanOrEqual(2)
      expect(scrollFor(before, anchor, { ...now, scrollTop: there })).toBeCloseTo(scrollTop, 6)
    }
  }
})

test('a finger beside the photos holds the edge of the nearest', () => {
  // The heading is at 80, the photos from 126 to 255
  const l = layout([month('2041-06', [[20, 3]]), month('2041-05', [[3, 90]])], { ...options, dates: 'split' })
  const now = { ...view, scrollTop: 50 }
  expect(holdAt(l, now, 10, 40)).toEqual({ index: 0, within: 0, y: 76 })
  expect(holdAt(l, now, 10, 210)).toEqual({ index: 0, within: 1, y: 205 })
  expect(holdAt(l, now, 10, 76 + 129 / 2)).toEqual({ index: 0, within: 0.5, y: 76 + 129 / 2 })
})

test('what is read is the first row below the header that is not mostly under it', () => {
  // Rows of 129 px every 131 px, from 80 on
  const l = lay()
  const top = (scrollTop: number) => holdTop(l, { ...view, scrollTop })
  expect(top(131)).toEqual({ index: 3, within: 0, y: 80 })
  expect(top(131 + 30)).toEqual({ index: 3, within: 30 / 129, y: 80 })
  expect(top(131 + 64)?.index).toBe(3)
  expect(top(131 + 66)).toEqual({ index: 6, within: 0, y: 80 + 131 - 66 })
  expect(top(131 + 130)).toEqual({ index: 6, within: 0, y: 81 })
})

test('a row higher than the screen is read, however much of it is above', () => {
  const l = layout([month('2041-06', [[20, 3]], [0])], { ...options, columns: 1 })
  // 1560 px high, and what is left of it still fills the screen
  expect(holdTop(l, { scrollTop: 900, height: 400, covered: 80 })).toMatchObject({ index: 0, y: 80 })
})

test('at the top of the list it stays at the top', () => {
  expect(holdTop(lay(), { ...view, scrollTop: 0 })).toBeUndefined()
  expect(holdTop(lay(), { ...view, scrollTop: -30 })).toBeUndefined()
  expect(holdTop(layout([], options), view)).toBeUndefined()
  expect(holdAt(layout([], options), view, 10, 10)).toBeUndefined()
  expect(scrollFor(lay(), undefined, view)).toBe(0)
})

test.each(changes)('what is read stays on the screen: %j', (change) => {
  const before = lay()
  const after = lay(change)
  for (let scrollTop = 30_000; scrollTop < 30_262; scrollTop += 13) {
    const now = { ...view, scrollTop }
    const anchor = holdTop(before, now)
    if (!anchor) throw new Error('nothing was held')
    const there = scrollFor(after, anchor, now)
    const b = boxOf(after, anchor.index)
    // At least half of it is below the header, as far as the screen has room
    expect(b.y + b.height - there - view.covered).toBeGreaterThanOrEqual(Math.min(b.height / 2 - 1, view.height))
    expect(b.y - there).toBeLessThan(view.height)
  }
})

test('the scroll position stays within the list', () => {
  const l = lay()
  const end = l.height - view.height
  expect(scrollFor(l, { index: 0, within: 0, y: 700 }, view)).toBe(0)
  expect(scrollFor(l, { index: l.count - 1, within: 0, y: 0 }, view)).toBe(end)
  expect(scrollFor(layout([month('2041-06', [[1, 2]])], options), { index: 1, within: 0, y: 0 }, view)).toBe(0)
})

test('the heading of a day comes into sight when it is asked for', () => {
  const l = lay({ dates: 'split' })
  const heading = visible(l, 30_000, 40_000).headings.find((h) => h.count > 3)
  if (!heading) throw new Error('no heading')
  const first = { index: heading.first, within: 0, y: view.covered }
  expect(heading.y - scrollFor(l, first, view)).toBe(view.covered - heading.height)
  expect(heading.y - scrollFor(l, { ...first, heading: 'show' }, view)).toBe(view.covered)
  // It is in sight already, or the photo is not in the first row of its day
  const lower = { ...first, y: 400 }
  expect(scrollFor(l, { ...lower, heading: 'show' }, view)).toBe(scrollFor(l, lower, view))
  const second = { ...first, index: heading.first + 3 }
  expect(scrollFor(l, { ...second, heading: 'show' }, view)).toBe(scrollFor(l, second, view))
})

test('when the list changed, a photo near the one before is found', () => {
  const list = (...m: Parameters<typeof month>[]) => layout(m.map((a) => month(...a)), options)
  const before = list(['2041-06', [[20, 2], [9, 4], [3, 1]]], ['2041-04', [[30, 2]]], ['2041-01', [[7, 3]]])
  const named = (l: Layout, index: number | undefined) => (index === undefined ? undefined : { index, ...dayOf(l, index) })

  // Another month came, and the others are as they were
  const more = list(['2041-07', [[1, 5]]], ['2041-06', [[20, 2], [9, 4], [3, 1]]], ['2041-04', [[30, 2]]], ['2041-01', [[7, 3]]])
  for (let i = 0; i < before.count; i++) expect(moved(before, more, i)).toBe(i + 5)

  // The same place in the same day, or the last of it. Photo 5 is the fourth of the 9th
  const other = list(['2041-06', [[25, 3], [9, 2], [2, 6]]], ['2041-01', [[7, 3]]])
  expect(named(other, moved(before, other, 3))).toEqual({ index: 4, month: '2041-06', day: 9 })
  expect(named(other, moved(before, other, 5))).toEqual({ index: 4, month: '2041-06', day: 9 })
  // The 20th is gone, so the first of the next older day
  expect(named(other, moved(before, other, 1))).toEqual({ index: 3, month: '2041-06', day: 9 })
  expect(named(other, moved(before, other, 6))).toEqual({ index: 5, month: '2041-06', day: 2 })
  // April is gone, so the first of the next older month
  expect(named(other, moved(before, other, 8))).toEqual({ index: 11, month: '2041-01', day: 7 })

  // In a month that is not the same, the same day means nothing
  const older = list(['2041-01', [[20, 3], [9, 2]]])
  expect(moved(before, older, 2)).toBe(0)

  // No older day in the month, and no older month
  const newer = list(['2041-06', [[25, 3]]])
  expect(moved(before, newer, 6)).toBe(2)
  expect(moved(before, newer, 9)).toBe(2)
  expect(moved(before, list(), 0)).toBeUndefined()
})

test('without days, it is the same place in the month', () => {
  const list = (first: number) => layout(withoutDays([month('2041-06', [[1, first]]), month('2041-05', [[1, 4]])]), options)
  expect(moved(list(5), list(7), 3)).toBe(3)
  expect(moved(list(5), list(2), 3)).toBe(1)
  expect(moved(list(5), list(2), 6)).toBe(3)
})
