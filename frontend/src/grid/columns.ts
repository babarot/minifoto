// How many columns there can be. A step is large enough for a pinch or a
// button to make a difference that is seen.

/** Up to where a screen is that of a phone, which has fewer steps. */
const narrow = 600

const steps = [1, 2, 3, 5, 7, 9, 12, 16] as const

/** With more, a photo on a phone would be smaller than what a finger can hit. */
const narrowSteps = steps.slice(0, 6)

/** About how wide a photo is to begin with: thumbnails are 250 px, and tens of them are seen at once. */
const goodWidth = 190

export const isNarrow = (width: number) => width < narrow

/** The numbers of columns there can be in a list of this width, the fewest first. */
export const stepsFor = (width: number): readonly number[] => (isNarrow(width) ? narrowSteps : steps)

/** The columns of a reader who has not chosen any. */
export function defaultColumns(width: number): number {
  if (isNarrow(width)) return 3
  const off = (columns: number) => Math.abs(width / columns - goodWidth)
  return stepsFor(width).reduce((best, columns) => (off(columns) < off(best) ? columns : best))
}

/** The step for a number that may be none, such as one chosen on a wider screen. */
export function allowed(width: number, columns: number): number {
  const all = stepsFor(width)
  return all.find((step) => step >= columns) ?? all.at(-1) ?? 1
}

/** One step more columns, or one fewer. At the ends it stays. */
export function nextColumns(width: number, columns: number, by: 1 | -1): number {
  const all = stepsFor(width)
  const now = allowed(width, columns)
  return all[all.indexOf(now) + by] ?? now
}

/**
 * How far apart fingers have to go for a step: a little, so that several
 * steps fit into one pinch, and enough that none comes by itself.
 */
const apart = 1.28
const together = 0.78

/** The step to take when fingers are this many times as far apart as at the last one. Photos grow with them, so there are fewer. */
export const stepOf = (scale: number): 1 | -1 | 0 => (scale > apart ? -1 : scale < together ? 1 : 0)
