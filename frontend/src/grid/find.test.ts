import { expect, test } from 'vitest'
import { beside, boxOf, dayOf, indexOf, photoAt, photoNear, placeOf, rowOf, visible } from './find'
import { layout, type Options } from './layout'
import { madeUp, month, numbers, withoutDays } from './madeUp'

const options: Options = { width: 390, columns: 3, shape: 'square', dates: 'float', top: 80, bottom: 100 }
const looks: Partial<Options>[] = [
  {},
  { dates: 'split' },
  { shape: 'ratio' },
  { shape: 'ratio', dates: 'split', columns: 5 },
  { columns: 1 },
  { width: 1440, columns: 12, shape: 'ratio' },
]

test.each(looks)('what is on the screen is what going through all of it finds: %j', (look) => {
  const l = layout(madeUp(600, 90), { ...options, ...look })
  const all = Array.from({ length: l.count }, (_, i) => boxOf(l, i))
  const headings = visible(l, 0, l.height).headings
  const random = numbers()
  for (let k = 0; k < 200; k++) {
    const from = Math.floor(random() * (l.height + 400)) - 200
    const to = from + Math.floor(random() * 1500) + 1
    const meets = (b: { y: number; height: number }) => b.y < to && b.y + b.height > from
    expect(visible(l, from, to)).toEqual({ photos: all.filter(meets), headings: headings.filter(meets) })
  }
})

test.each(looks)('every point of a photo finds it: %j', (look) => {
  const l = layout(madeUp(600, 90), { ...options, ...look })
  for (let i = 0; i < l.count; i++) {
    const b = boxOf(l, i)
    for (const x of [b.x, b.x + b.width - 0.5, b.x + b.width / 2]) {
      for (const y of [b.y, b.y + b.height - 0.5]) {
        expect(photoAt(l, x, y)).toBe(i)
        expect(photoNear(l, x, y)).toBe(i)
      }
    }
  }
})

test('beside the photos', () => {
  // Two days: 0 to 3 in rows at 126 and 257, then the heading at 400 and 4 at 446
  const l = layout([month('2041-06', [[20, 4], [3, 1]])], { ...options, dates: 'split' })
  const both = (x: number, y: number) => [photoAt(l, x, y), photoNear(l, x, y)]
  expect(both(130, 130), 'a gap, from the side').toEqual([0, 0])
  expect(both(10, 256), 'a gap, from below').toEqual([0, 0])
  expect(both(300, 300), 'the rest of a row').toEqual([undefined, 3])
  expect(both(300, 395), 'the space after a day').toEqual([undefined, 3])
  expect(both(300, 410), 'a heading').toEqual([undefined, 4])
  expect(both(300, 90), 'the first heading').toEqual([undefined, 2])
  expect(both(10, 5), 'above the list').toEqual([undefined, 0])
  expect(both(10, 9999), 'below the list').toEqual([undefined, 4])
  expect(both(-20, 130), 'left of the list').toEqual([undefined, 0])
  expect(both(400, 130), 'right of the list').toEqual([undefined, 2])
})

test('a list without photos has none anywhere', () => {
  const l = layout([], options)
  expect(photoAt(l, 10, 90)).toBeUndefined()
  expect(photoNear(l, 10, 90)).toBeUndefined()
  expect(() => boxOf(l, 0)).toThrow(RangeError)
  expect(() => boxOf(layout([], { ...options, columns: 1 }), 0)).toThrow(RangeError)
  expect(visible(l, 0, 1000)).toEqual({ photos: [], headings: [] })
})

test('a number is a place in a month, and back', () => {
  const months = [month('2041-06', [[20, 2]]), month('2041-05', [[9, 1]]), month('2041-01', [[8, 3]])]
  const l = layout(months, options)
  expect([0, 1, 2, 3, 4, 5].map((i) => placeOf(l, i))).toEqual([
    { month: 0, at: 0 },
    { month: 0, at: 1 },
    { month: 1, at: 0 },
    { month: 2, at: 0 },
    { month: 2, at: 1 },
    { month: 2, at: 2 },
  ])
  const many = layout(madeUp(5000, 900), options)
  for (let i = 0; i < many.count; i++) {
    const place = placeOf(many, i)
    expect(indexOf(many, place.month, place.at)).toBe(i)
    expect(place.at).toBeLessThan(many.months[place.month]?.ratios.length ?? 0)
  }
})

test('the day of a photo', () => {
  const months = [month('2041-06', [[20, 2], [3, 1]]), month('2041-05', [[9, 1]])]
  const l = layout(months, options)
  expect([0, 1, 2, 3].map((i) => dayOf(l, i))).toEqual([
    { month: '2041-06', day: 20 },
    { month: '2041-06', day: 20 },
    { month: '2041-06', day: 3 },
    { month: '2041-05', day: 9 },
  ])
  expect(dayOf(layout(withoutDays(months), options), 3)).toEqual({ month: '2041-05', day: undefined })
})

test.each(looks)('the keys go to the photo beside, and to the nearest one in the next row: %j', (look) => {
  const l = layout(madeUp(600, 90), { ...options, ...look })
  const middle = (i: number) => {
    const { x, width } = boxOf(l, i)
    return x + width / 2
  }
  for (let i = 0; i < l.count; i++) {
    expect(beside(l, i, 'ArrowRight')).toBe(i + 1 < l.count ? i + 1 : undefined)
    expect(beside(l, i, 'ArrowLeft')).toBe(i > 0 ? i - 1 : undefined)
    for (const [way, by] of [
      ['ArrowDown', 1],
      ['ArrowUp', -1],
    ] as const) {
      const row = rowOf(l, i) + by
      const there = Array.from({ length: l.count }, (_, k) => k).filter((k) => rowOf(l, k) === row)
      const found = beside(l, i, way)
      if (there.length === 0) expect(found).toBeUndefined()
      else {
        expect(there).toContain(found)
        const far = (k: number) => Math.abs(middle(k) - middle(i))
        expect(far(found ?? -1)).toBe(Math.min(...there.map(far)))
      }
    }
    if (i > 60) i += 37
  }
})
