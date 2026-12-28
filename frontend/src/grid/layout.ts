import type { DayCount } from '@/api/gen/server'
import { allowed, isNarrow, stepsFor } from './columns'

// Where every photo goes, from the skeleton of the list alone, before
// anything else of a photo is known: nothing moves while the list scrolls.
// Only the rows are kept. What is in a row is worked out again when it is
// needed (find.ts), which for 200,000 photos saves most of the memory.
//
// Every position and size is a whole number of pixels. Sums stay exact that
// way, gaps look the same everywhere, and a browser that counts in 32-bit
// floats far down a long list has no fractions to lose.

// These sizes are here and not in the CSS, because the positions are made of
// them. What is drawn takes its place and size from the layout.

/** Between two photos, and between two rows. */
export const gap = 2
/** How high the heading of a day is. */
export const headingHeight = 46
/** After the last row of a day. */
const afterDay = 12

/**
 * How high a list may get. Chrome stops at about 33,550,000 px, and the
 * photos below that could not be reached.
 */
export const maxHeight = 30_000_000

/** Below this there is no room for photos. A list that is hidden has a width of 0. */
const minWidth = 100

/** What is known of a month before its photos are read. The latest month comes first. */
export type Month = {
  month: string
  version: string
  /** Empty in a list that does not keep days together. */
  days: readonly DayCount[]
  /** A byte for each photo, as in the skeleton. */
  ratios: Uint8Array
}

export type Options = {
  /** Of the list, in whole pixels. */
  width: number
  /** How many are wanted. There are more if the list would be too high. */
  columns: number
  /** Photos cut to squares, or in their own shape. */
  shape: 'square' | 'ratio'
  /** Dates that float over the photos, or a heading for each day. */
  dates: 'float' | 'split'
  /** Space above the first row, for a header that lies over the list. */
  top: number
  /** Space below the last row. */
  bottom: number
}

/** What a row is: one whole photo, squares, or photos that share a height. */
type Kind = 'single' | 'squares' | 'shared'

/** Where everything is. It never changes: another list or other options make another one. */
export type Layout = {
  readonly months: readonly Month[]
  /** The first photo of each month, and at the end the number of photos. */
  readonly starts: Int32Array
  readonly count: number
  /** How many there really are, which can be more than were wanted. */
  readonly columns: number
  readonly height: number
  /** What it was made with, where columns is how many were wanted. */
  readonly options: Options
  // From here on for this folder alone
  readonly width: number
  readonly kind: Kind
  /** The width of a column, not rounded. */
  readonly cell: number
  readonly ratios: Uint8Array
  /** The first photo of each row, and at the end the number of photos. */
  readonly rowFirst: Int32Array
  readonly rowTop: Int32Array
  readonly rowHeight: Int32Array
  /** The first photo of each day that has a heading. */
  readonly headingFirst: Int32Array
  readonly headingTop: Int32Array
}

/** The width divided by the height that a byte of the skeleton stands for. */
const ratioOf = Float64Array.from({ length: 256 }, (_, byte) => 2 ** ((byte - 128) / 64))

/** Reads a list at a place that is known to be in it. For one kind of list alone: with more, it is several times slower. */
export const at = (list: Int32Array, i: number): number => list[i] ?? 0

export const ratioAt = (ratios: Uint8Array, i: number) => ratioOf[ratios[i] ?? 0] ?? 0

/**
 * Whether photos fill a row. Half a pixel is left to errors of the sums:
 * squares in as many columns are exactly as wide as the row.
 */
const isFull = (used: number, width: number) => used >= width - 0.5

/**
 * The height, not rounded, of a row of count photos that share it. used is how
 * wide they are with the gaps at the height of cell, and sum adds up their
 * ratios. A row that is not full keeps the height of cell.
 */
export const sharedHeight = (used: number, sum: number, count: number, width: number, cell: number) =>
  isFull(used, width) ? (width - (count - 1) * gap) / sum : cell

/** Rows on their way into a Layout. The lists have room for a row for each photo. */
type Rows = { first: Int32Array; top: Int32Array; height: Int32Array; count: number }

type Fit = { width: number; columns: number; cell: number; max: number }

/**
 * Adds the rows of the photos from i to end, from y down, and gives where the
 * next would go. It stops early once that is beyond max. These are functions
 * of their own, with everything as an argument, because reading variables
 * from outside takes twice the time.
 */
type AddRows = (rows: Rows, ratios: Uint8Array, i: number, end: number, y: number, fit: Fit) => number

const addRows: Record<Kind, AddRows> = {
  single(rows, ratios, i, end, y, { width, max }) {
    const { first, top, height } = rows
    let row = rows.count
    for (; i < end && y <= max; i++) {
      const h = Math.round(width / ratioAt(ratios, i))
      first[row] = i
      top[row] = y
      height[row++] = h
      y += h + gap
    }
    rows.count = row
    return y
  },
  squares(rows, _, i, end, y, { columns, cell, max }) {
    const { first, top, height } = rows
    const h = Math.round(cell)
    let row = rows.count
    for (; i < end && y <= max; i += columns) {
      first[row] = i
      top[row] = y
      height[row++] = h
      y += h + gap
    }
    rows.count = row
    return y
  },
  shared(rows, ratios, i, end, y, { width, cell, max }) {
    const { first, top, height } = rows
    let row = rows.count
    while (i < end && y <= max) {
      const from = i
      let used = -gap
      let sum = 0
      do {
        const ratio = ratioAt(ratios, i++)
        sum += ratio
        used += ratio * cell + gap
      } while (i < end && !isFull(used, width))
      const h = Math.round(sharedHeight(used, sum, i - from, width, cell))
      first[row] = from
      top[row] = y
      height[row++] = h
      y += h + gap
    }
    rows.count = row
    return y
  },
}

const cellOf = (width: number, columns: number) => (width - gap * (columns - 1)) / columns

/** A single column shows whole photos. On a wide screen, photos in their own shape share rows even then. */
const kindOf = (width: number, columns: number, shape: Options['shape']): Kind =>
  columns === 1 && (shape === 'square' || isNarrow(width)) ? 'single' : shape === 'square' ? 'squares' : 'shared'

/**
 * About how high the photos get with a number of columns. It is only used to
 * choose what to try first, so that few are tried in vain.
 */
function guesser(ratios: Uint8Array, headings: number, width: number, shape: Options['shape']) {
  const counts = new Int32Array(256)
  // Not for...of, which takes several times longer
  for (let i = 0; i < ratios.length; i++) {
    const byte = ratios[i] ?? 0
    counts[byte] = at(counts, byte) + 1
  }
  let sum = 0
  let squares = 0
  let inverses = 0
  for (const [byte, ratio] of ratioOf.entries()) {
    const n = at(counts, byte)
    sum += n * ratio
    squares += n * ratio * ratio
    inverses += n / ratio
  }
  return (columns: number) => {
    const cell = cellOf(width, columns)
    const kind = kindOf(width, columns, shape)
    const days = headings * (headingHeight + afterDay)
    if (kind === 'single') return days + width * inverses + gap * ratios.length
    // The last row of a day is half empty on average
    const ends = (headings * cell) / 2
    if (kind === 'squares') return days + ends + (ratios.length / columns) * (cell + gap)
    // The photo that fills a row reaches beyond it by half its width, and wide photos are more often the one
    const inRow = width / (cell + gap) + squares / sum / 2
    return days + ends + (sum / inRow) * (width / inRow + gap)
  }
}

export function layout(months: readonly Month[], options: Options): Layout {
  const { shape, top, bottom } = options
  const width = Math.max(options.width, minWidth)

  const starts = new Int32Array(months.length + 1)
  for (const [i, m] of months.entries()) starts[i + 1] = at(starts, i) + m.ratios.length
  const count = at(starts, months.length)
  const ratios = new Uint8Array(count)
  for (const [i, m] of months.entries()) ratios.set(m.ratios, at(starts, i))

  const isSplit = options.dates === 'split' && months.every((m) => m.days.length > 0)
  const days = isSplit ? months.flatMap((m) => m.days.map(([, n]) => n)) : []
  const rows: Rows = { first: new Int32Array(count + 1), top: new Int32Array(count), height: new Int32Array(count), count: 0 }

  const steps = stepsFor(width)
  const attempt = (step: number): Layout | undefined => {
    const columns = steps[step] ?? 1
    // The last step has to do, however high the list gets
    const max = step === steps.length - 1 ? Infinity : maxHeight - bottom
    const kind = kindOf(width, columns, shape)
    const fit = { width, columns, cell: cellOf(width, columns), max }
    const headingFirst = new Int32Array(days.length)
    const headingTop = new Int32Array(days.length)
    rows.count = 0
    let y = top
    if (isSplit) {
      let i = 0
      for (const [day, n] of days.entries()) {
        headingFirst[day] = i
        headingTop[day] = y
        y = addRows[kind](rows, ratios, i, i + n, y + headingHeight, fit) + afterDay
        i += n
        if (y > max) break
      }
    } else {
      y = addRows[kind](rows, ratios, 0, count, y, fit)
    }
    if (y > max) return undefined
    rows.first[rows.count] = count
    return {
      months,
      starts,
      count,
      columns,
      height: y + bottom,
      options,
      width,
      kind,
      cell: fit.cell,
      ratios,
      rowFirst: rows.first.slice(0, rows.count + 1),
      rowTop: rows.top.slice(0, rows.count),
      rowHeight: rows.height.slice(0, rows.count),
      headingFirst,
      headingTop,
    }
  }

  const guess = guesser(ratios, days.length, width, shape)
  const wanted = steps.indexOf(allowed(width, options.columns))
  let step = wanted
  while (step < steps.length - 1 && top + guess(steps[step] ?? 1) + bottom > maxHeight) step++
  let best = attempt(step)
  if (best) {
    // The guess may have been too high, so fewer columns are tried as well
    while (step > wanted) {
      const fewer = attempt(--step)
      if (!fewer) break
      best = fewer
    }
    return best
  }
  while (!best) best = attempt(++step)
  return best
}
