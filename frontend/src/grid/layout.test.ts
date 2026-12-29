import { expect, test } from 'vitest'
import { stepsFor } from './columns'
import { boxOf, visible } from './find'
import { layout, maxHeight, type Month, type Options } from './layout'
import { byteOf, madeUp, month, withoutDays } from './madeUp'

const options: Options = { width: 390, columns: 3, shape: 'square', dates: 'float', top: 80, bottom: 100 }
const shapes = ['square', 'ratio'] as const
const looks = ['float', 'split'] as const

const boxes = (months: Month[], some: Partial<Options>) => {
  const l = layout(months, { ...options, ...some })
  return Array.from({ length: l.count }, (_, i) => boxOf(l, i))
}

test('squares go in rows of whole pixels, with the same gap everywhere', () => {
  const [a, b, c, d] = boxes([month('2041-06', [[20, 4]])], {})
  expect(a).toEqual({ index: 0, x: 0, y: 80, width: 129, height: 129 })
  expect(b).toEqual({ index: 1, x: 131, y: 80, width: 128, height: 129 })
  expect(c).toEqual({ index: 2, x: 261, y: 80, width: 129, height: 129 })
  expect(d).toEqual({ index: 3, x: 0, y: 211, width: 129, height: 129 })
})

test('in their own shapes, photos fill the width of a row, and the last row keeps the height', () => {
  const wide = byteOf(2)
  const all = boxes([month('2041-06', [[20, 3]], [wide])], { shape: 'ratio', width: 402 })
  // Two of them are wider than the row, so they get lower
  expect(all.map((b) => [b.x, b.y, b.width, b.height])).toEqual([
    [0, 80, 200, 100],
    [202, 80, 200, 100],
    [0, 182, 265, 133],
  ])
})

test('one column of squares shows whole photos', () => {
  const months = [month('2041-06', [[20, 2]], [byteOf(2), byteOf(0.5)])]
  for (const width of [390, 1000]) {
    expect(boxes(months, { columns: 1, width }).map((b) => [b.width, b.height])).toEqual([
      [width, width / 2],
      [width, width * 2],
    ])
  }
  expect(boxes(months, { columns: 1, shape: 'ratio' }).map((b) => b.height)).toEqual([195, 780])
  // On a wide screen, tall photos in their own shape share a row even then
  const tall = [month('2041-06', [[20, 2]], [byteOf(0.5)])]
  expect(boxes(tall, { columns: 1, shape: 'ratio', width: 1000 }).map((b) => [b.x, b.width, b.height])).toEqual([
    [0, 499, 998],
    [501, 499, 998],
  ])
})

test('by day, each day has a heading and rows of its own', () => {
  const l = layout([month('2041-06', [[20, 4], [3, 1]]), month('2041-05', [[31, 1]])], { ...options, dates: 'split' })
  expect(visible(l, 0, l.height).headings).toEqual([
    { month: '2041-06', day: 20, count: 4, first: 0, y: 80, height: 46 },
    { month: '2041-06', day: 3, count: 1, first: 4, y: 400, height: 46 },
    { month: '2041-05', day: 31, count: 1, first: 5, y: 589, height: 46 },
  ])
  expect(boxOf(l, 4)).toMatchObject({ x: 0, y: 446 })
  expect(l.height).toBe(589 + 46 + 129 + 2 + 12 + 100)
})

test('with floating dates, rows go on across days and months', () => {
  const l = layout([month('2041-06', [[20, 1]]), month('2041-05', [[31, 1], [2, 1]])], options)
  expect(boxOf(l, 2).y).toBe(80)
  expect(visible(l, 0, l.height).headings).toEqual([])
})

test('a list that does not say the days has no headings', () => {
  const months = withoutDays(madeUp(500, 60))
  expect(boxes(months, { dates: 'split' })).toEqual(boxes(months, { dates: 'float' }))
  // Headings for some of the photos would put the others on the wrong day
  const some = [...madeUp(100, 60), ...withoutDays([month('2030-01', [[1, 5]])])]
  expect(boxes(some, { dates: 'split' })).toEqual(boxes(some, { dates: 'float' }))
})

test('no photos', () => {
  const none = layout([], { ...options, dates: 'split' })
  expect(none).toMatchObject({ count: 0, columns: 3, height: 180 })
  expect(layout([], { ...options, shape: 'ratio' }).height).toBe(180)
})

test('the gap stays 2 px where two edges would be rounded apart', () => {
  const all = boxes([month('2041-06', [[20, 4]], [142])], { shape: 'ratio', width: 1023, columns: 2 })
  expect(all.map((b) => [b.x, b.width])).toEqual([
    [0, 510],
    [512, 511],
    [0, 510],
    [512, 511],
  ])
})

test('squares in their own shape are as many in a row as there are columns', () => {
  const months = [month('2041-06', [[20, 40]])]
  const wrongs: string[] = []
  for (let width = 320; width < 2600; width += 7) {
    for (const columns of stepsFor(width).slice(1)) {
      const all = boxes(months, { shape: 'ratio', width, columns })
      const count = all.filter((b) => b.y === 80).length
      if (count !== columns) wrongs.push(`${count} in a row for ${columns} columns in ${width} px`)
    }
  }
  expect(wrongs).toEqual([])
})

/** What is wrong with how a list is laid out, by going through all of it. */
function wrong(months: Month[], o: Options): string | undefined {
  const l = layout(months, o)
  const { photos, headings } = visible(l, 0, l.height)
  const count = months.reduce((sum, m) => sum + m.ratios.length, 0)
  if (photos.length !== count) return `${photos.length} photos of ${count}`
  const starts = new Map(headings.map((h) => [h.first, h]))
  let below = o.top
  let last = photos[0]
  for (const [i, b] of photos.entries()) {
    const at = `photo ${i} at ${JSON.stringify(b)}`
    if (b.index !== i) return `${at}: out of order`
    if (![b.x, b.y, b.width, b.height].every(Number.isInteger) || b.width < 1 || b.height < 1) return `${at}: size`
    if (b.x < 0 || b.x + b.width > o.width) return `${at}: beyond the width`
    if (i > 0 && last && b.y === last.y) {
      if (b.x !== last.x + last.width + 2 || b.height !== last.height) return `${at}: not beside the one before`
    } else {
      const heading = starts.get(i)
      const from = heading ? heading.y + heading.height : below
      if (heading && heading.y !== below + (i > 0 ? 12 : 0)) return `${at}: its heading is at ${heading.y}`
      if (b.x !== 0 || b.y !== from) return `${at}: not below the row before`
      const isEnd = !last || i === 0 || heading || last.x + last.width === o.width
      if (!isEnd) return `${at}: the row before is not full`
    }
    below = b.y + b.height + 2
    last = b
  }
  const end = below + (headings.length > 0 ? 12 : 0) + o.bottom
  return l.height === end ? undefined : `${l.height} px high, and not ${end}`
}

test('photos never overlap, leave the width or change their order', () => {
  const lists = [madeUp(400, 40), madeUp(300, 90, [0, 255, 128, 142, 64, 192]), madeUp(120, 200, [255])]
  for (const months of lists) {
    for (const width of [320, 390, 599, 600, 777, 1023, 1440, 2559]) {
      for (const columns of stepsFor(width)) {
        for (const shape of shapes) {
          for (const dates of looks) {
            const o = { ...options, width, columns, shape, dates }
            expect(wrong(months, o), JSON.stringify(o)).toBeUndefined()
          }
        }
      }
    }
  }
})

test('columns are added until the list is no higher than a browser can show', () => {
  const months = madeUp(200_000, 5475)
  for (const width of [390, 880, 1440, 3840]) {
    for (const shape of shapes) {
      for (const dates of looks) {
        const o = { ...options, width, shape, dates }
        const wanted = layout(months, { ...o, columns: 1 })
        expect(wanted.height).toBeLessThanOrEqual(maxHeight)
        expect(wanted.columns).toBeGreaterThan(1)
        // One step fewer does not fit, so asking for it changes nothing
        const steps = stepsFor(width)
        const fewer = steps[steps.indexOf(wanted.columns) - 1] ?? 1
        expect(layout(months, { ...o, columns: fewer }).columns).toBe(wanted.columns)
        expect(layout(months, { ...o, columns: wanted.columns }).height).toBe(wanted.height)
      }
    }
  }
})

test('no more columns than it takes, whatever the shapes of the photos', () => {
  const months = madeUp(200_000, 900, [byteOf(4 / 3)])
  const found = new Set<boolean>()
  for (let width = 740; width <= 820; width += 10) {
    const o = { ...options, width, columns: 2, shape: 'ratio', dates: 'split' } as const
    // By day, a list is as high as its months together, and each of them fits
    const height = months.reduce((sum, m) => sum + layout([m], { ...o, top: 0, bottom: 0 }).height, 180)
    expect(layout(months, o).columns === 2, `${width} px wide, ${height} px high`).toBe(height <= maxHeight)
    found.add(height <= maxHeight)
  }
  expect(found.size, 'some fit and some do not').toBe(2)
})

test('one photo decides whether the list is too high', () => {
  // Rows of 202 px, and the space above and below
  const rows = Math.floor((maxHeight - 180) / 202)
  const some = (count: number) => layout([month('2041-06', [[1, count]])], { ...options, width: 402, columns: 2 })
  expect(some(rows * 2)).toMatchObject({ columns: 2, height: rows * 202 + 180 })
  expect(some(rows * 2 + 1).columns).toBe(3)
})

test('the last step is used however high the list gets', () => {
  // The same month again and again: to make so many photos takes much longer than to lay them out
  const l = layout(Array<Month>(10).fill(month('2041-06', [[1, 700_000]])), { ...options, columns: 1 })
  expect(l.count).toBe(7_000_000)
  expect(l.columns).toBe(9)
  expect(l.height).toBeGreaterThan(maxHeight)
})

test('a place too narrow for photos does not break it', () => {
  for (const shape of shapes) {
    const l = layout(madeUp(50, 9), { ...options, width: 0, columns: 16, shape })
    expect(l.columns).toBe(9)
    expect(boxOf(l, 49).width).toBeGreaterThan(0)
  }
})
