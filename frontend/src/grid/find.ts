import { at, gap, headingHeight, ratioAt, sharedHeight, type Layout } from './layout'

// What is where in a Layout. A y is from the top of the list, not of the
// screen.

/** A photo by its number in the list, and its place. */
export type Box = { index: number; x: number; y: number; width: number; height: number }

/** The heading of a day. first is the number of its first photo, and count how many it has. */
export type Heading = { month: string; day: number; count: number; first: number; y: number; height: number }

/** The last place in a list that goes up whose value is not above value, or -1. */
function lastUpTo(list: Int32Array, value: number): number {
  let from = -1
  let to = list.length - 1
  while (from < to) {
    const middle = (from + to + 1) >> 1
    if (at(list, middle) <= value) from = middle
    else to = middle - 1
  }
  return from
}

/** The row a photo is in. */
export const rowOf = (l: Layout, index: number) => lastUpTo(l.rowFirst.subarray(0, -1), index)

/** The photos of a row, from the left. */
function boxesOf(l: Layout, row: number): Box[] {
  const first = at(l.rowFirst, row)
  const count = at(l.rowFirst, row + 1) - first
  const y = at(l.rowTop, row)
  const height = at(l.rowHeight, row)
  if (l.kind === 'single') return [{ index: first, x: 0, y, width: l.width, height }]

  // How wide a photo is without the gaps. Where two photos meet is rounded
  // once for both, and the gaps are added after that: they stay whole
  let widthOf: (i: number) => number = () => l.cell
  if (l.kind === 'shared') {
    let used = -gap
    let sum = 0
    for (let i = first; i < first + count; i++) {
      const ratio = ratioAt(l.ratios, i)
      sum += ratio
      used += ratio * l.cell + gap
    }
    const exact = sharedHeight(used, sum, count, l.width, l.cell)
    widthOf = (i) => ratioAt(l.ratios, i) * exact
  }
  let end = 0
  return Array.from({ length: count }, (_, i) => {
    const start = end
    end += widthOf(first + i)
    const x = Math.round(start)
    return { index: first + i, x: x + i * gap, y, width: Math.round(end) - x, height }
  })
}

function headingAt(l: Layout, i: number): Heading {
  const first = at(l.headingFirst, i)
  const next = i + 1 < l.headingFirst.length ? at(l.headingFirst, i + 1) : l.count
  const { month, day = 0 } = dayOf(l, first)
  return { month, day, count: next - first, first, y: at(l.headingTop, i), height: headingHeight }
}

/** The photos and headings that are between two heights, from the top. Of a row, all photos are. */
export function visible(l: Layout, from: number, to: number): { photos: Box[]; headings: Heading[] } {
  const photos: Box[] = []
  for (let row = Math.max(0, lastUpTo(l.rowTop, from)); row < l.rowTop.length && at(l.rowTop, row) < to; row++) {
    if (at(l.rowTop, row) + at(l.rowHeight, row) > from) photos.push(...boxesOf(l, row))
  }
  const headings: Heading[] = []
  for (let i = Math.max(0, lastUpTo(l.headingTop, from)); i < l.headingTop.length && at(l.headingTop, i) < to; i++) {
    if (at(l.headingTop, i) + headingHeight > from) headings.push(headingAt(l, i))
  }
  return { photos, headings }
}

/** The heading of the day whose first photo this is. */
export const headingOf = (l: Layout, first: number): Heading => headingAt(l, lastUpTo(l.headingFirst, first))

export function boxOf(l: Layout, index: number): Box {
  const row = rowOf(l, index)
  const box = row < 0 ? undefined : boxesOf(l, row)[index - at(l.rowFirst, row)]
  if (!box) throw new RangeError(`no photo ${index} among ${l.count}`)
  return box
}

/** The last of the boxes of a row that starts at x or before it, or the first. */
const boxNear = (boxes: Box[], x: number) => boxes.findLast((b) => b.x <= x) ?? boxes[0]

/** The photo at a point. A gap belongs to the photo before it, so that a finger moving over the photos is always on one. */
export function photoAt(l: Layout, x: number, y: number): number | undefined {
  const row = lastUpTo(l.rowTop, y)
  if (row < 0 || y >= at(l.rowTop, row) + at(l.rowHeight, row) + gap || x < 0 || x >= l.width) return undefined
  const box = boxNear(boxesOf(l, row), x)
  return box && x < box.x + box.width + gap ? box.index : undefined
}

/** The photo nearest to a point: from a heading the one below it, and from an empty place the last one before. */
export function photoNear(l: Layout, x: number, y: number): number | undefined {
  if (l.count === 0) return undefined
  const heading = lastUpTo(l.headingTop, y)
  const below = heading < 0 ? 0 : rowOf(l, at(l.headingFirst, heading))
  return boxNear(boxesOf(l, Math.max(lastUpTo(l.rowTop, y), below)), x)?.index
}

/** The keys that go from one photo to another. */
export type Way = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'

/** The photo a key goes to: the one before or after, or in the next row the one whose middle is nearest. */
export function beside(l: Layout, index: number, way: Way): number | undefined {
  if (way === 'ArrowLeft') return index > 0 ? index - 1 : undefined
  if (way === 'ArrowRight') return index + 1 < l.count ? index + 1 : undefined
  const row = rowOf(l, index) + (way === 'ArrowDown' ? 1 : -1)
  if (row < 0 || row >= l.rowTop.length) return undefined
  const middle = ({ x, width }: Box) => x + width / 2
  const from = middle(boxOf(l, index))
  const far = (box: Box) => Math.abs(middle(box) - from)
  return boxesOf(l, row).reduce((best, box) => (far(box) < far(best) ? box : best)).index
}

/** Which month a photo is in, and which one of it, both counted from 0. */
export function placeOf(l: Layout, index: number): { month: number; at: number } {
  // Months without photos would share a start: the last one is the one with the photo
  const month = lastUpTo(l.starts.subarray(0, -1), index)
  return { month, at: index - at(l.starts, month) }
}

export const indexOf = (l: Layout, month: number, place: number) => at(l.starts, month) + place

/** The day a photo was taken on, which a list that does not keep days together does not know. */
export function dayOf(l: Layout, index: number): { month: string; day: number | undefined } {
  const place = placeOf(l, index)
  const { month = '', days = [] } = l.months[place.month] ?? {}
  let left = place.at
  const found = days.find(([, count]) => (left -= count) < 0)
  return { month, day: found?.[0] }
}
