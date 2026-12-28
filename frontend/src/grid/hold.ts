import { boxOf, photoNear, placeOf, rowOf } from './find'
import { at, type Layout } from './layout'

// Keeps a photo where it is on the screen while the list around it is laid
// out in another way: hold it in the Layout before, and scroll to where
// scrollFor says in the one after. Keep an Anchor until the reader scrolls.
// With a new one after every change, small differences would add up, such as
// those from the ends of the list.

/**
 * A point of a photo, and how far below the top of the screen it is. It is a
 * point and not the upper edge, which can be far above the screen when the
 * photo is large: once it is small, all of it would be there.
 */
export type Anchor = {
  /** The number of the photo in the list. */
  index: number
  /** From 0, the upper edge of the photo, to 1, the lower one. */
  within: number
  y: number
  /**
   * Has the heading of its day not left under the header, if the photo is
   * right below it: for when the headings have just appeared. It is for as
   * long as the photo is held, or the next change would hide the heading.
   */
  heading?: 'show'
}

/** The part of the list that is on the screen. covered is how much of it a header hides. */
export type View = { scrollTop: number; height: number; covered: number }

/** Holds a photo at a height in the list, or at its edge that is nearest to it. */
function hold(l: Layout, index: number, y: number, scrollTop: number): Anchor {
  const box = boxOf(l, index)
  const point = Math.min(Math.max(y, box.y), box.y + box.height)
  return { index, within: (point - box.y) / box.height, y: point - scrollTop }
}

/** Holds the photo nearest to a point of the screen, such as the one between two fingers. */
export function holdAt(l: Layout, { scrollTop }: View, x: number, y: number): Anchor | undefined {
  const index = photoNear(l, x, scrollTop + y)
  return index === undefined ? undefined : hold(l, index, scrollTop + y, scrollTop)
}

/**
 * Holds what is being read: the first row below the header, or the one after
 * it when more than half of it is hidden and that one is on the screen. At
 * the top of the list it is nothing, and the list stays at the top.
 */
export function holdTop(l: Layout, { scrollTop, height, covered }: View): Anchor | undefined {
  const line = scrollTop + covered
  const index = scrollTop > 0 ? photoNear(l, 0, line) : undefined
  if (index === undefined) return undefined
  const box = boxOf(l, index)
  if (line > box.y + box.height / 2) {
    const next = at(l.rowFirst, rowOf(l, index) + 1)
    if (next < l.count && boxOf(l, next).y < scrollTop + height) return hold(l, next, line, scrollTop)
  }
  return hold(l, index, line, scrollTop)
}

/** Where to scroll so that what is held is where it was, or its heading is in sight. */
export function scrollFor(l: Layout, anchor: Anchor | undefined, view: View): number {
  if (!anchor) return 0
  const box = boxOf(l, anchor.index)
  let top = box.y + anchor.within * box.height - anchor.y
  if (anchor.heading) {
    const day = l.headingFirst.findLastIndex((first) => first <= anchor.index)
    if (day >= 0 && boxOf(l, at(l.headingFirst, day)).y === box.y) top = Math.min(top, at(l.headingTop, day) - view.covered)
  }
  return Math.max(0, Math.min(top, l.height - view.height))
}

/**
 * The number in another list of a photo near to this one, for when it is not
 * known where the photo itself went. Months and days are all there is to go
 * by. It is nothing only when the list is empty.
 */
export function moved(before: Layout, after: Layout, index: number): number | undefined {
  if (after.count === 0) return undefined
  const place = placeOf(before, index)
  const from = before.months[place.month]
  // The latest month comes first, and the names go up with the time
  const i = after.months.findIndex((m) => from && m.month <= from.month)
  const to = after.months[i]
  if (!from || !to) return after.count - 1
  const start = at(after.starts, i)
  if (to.month !== from.month) return start
  const last = to.ratios.length - 1

  let inDay = place.at
  const day = from.days.find(([, count]) => (inDay -= count) < 0)
  if (!day || to.days.length === 0) return start + Math.min(place.at, last)
  inDay += day[1]
  let first = 0
  for (const [name, count] of to.days) {
    if (name === day[0]) return start + first + Math.min(inDay, count - 1)
    if (name < day[0]) return start + first
    first += count
  }
  return start + last
}
