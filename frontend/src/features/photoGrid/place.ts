import { placeOf } from '@/grid/find'
import { holdTop, type Anchor, type View } from '@/grid/hold'
import type { Layout } from '@/grid/layout'
import type { List } from '@/photos/list'
import type { Place } from '@/stores/places'

/** What is being read, so that it can be found again in a later list. At the top it is nothing. */
export function placeIn(l: Layout, view: View): Place | undefined {
  const anchor = holdTop(l, view)
  if (!anchor) return undefined
  const { month, at } = placeOf(l, anchor.index)
  const found = l.months[month]
  return found && { month: found.month, version: found.version, at, within: anchor.within, y: anchor.y - view.covered }
}

/** Finds it again below a header that covers so much, or a photo near to it when it may not be there any more. */
export function findPlace({ bones, starts, count }: List, { month, at, within, y }: Place, covered: number): Anchor | undefined {
  if (count === 0) return undefined
  // The latest month comes first, and the names go up with the time
  const i = bones.findIndex((bone) => bone.month <= month)
  const bone = bones[i]
  const start = starts[i] ?? 0
  const index = !bone ? count - 1 : bone.month === month ? start + Math.min(at, bone.ratios.length - 1) : start
  return { index, within, y: y + covered }
}
