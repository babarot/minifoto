// Where the small photos of the strip are, and where a finger has it go. It
// is only counted here: nothing in the page is looked at. at is the photo in
// the middle, by its index in the list. Between two photos it is a fraction.

/** Everything the strip looks like, in pixels. The CSS does not repeat it. */
export const sizes = {
  /** How wide a photo is, and the one in the middle. */
  photo: 26,
  current: 34,
  height: 40,
  /** What is free between two photos, and beside the one in the middle. */
  gap: 2,
  around: 8,
  round: 3,
  /** How wide the edge around the one in the middle is. */
  edge: 2,
  /** How wide the strip gets, and what is left free beside it, where a phone has its own way back. */
  widest: 720,
  beside: 24,
  /** On a screen that is no higher there is no strip. */
  lowest: 500,
}

/** How the strip moves by itself: the time after which about a third of the way is left, in milliseconds. */
export const paces = {
  /** To a photo that was gone to. It takes about as long as the photo itself. */
  step: 70,
  /** Thrown by a finger. */
  throw: 325,
}

/** From one photo to the next. */
export const pitch = sizes.photo + sizes.gap
/** How much further away the others are for the one in the middle. */
const aside = (sizes.current + sizes.photo) / 2 + sizes.around - pitch
/** How far the strip goes with a finger past its ends. */
const resisted = 0.3
/** Nearer than this it is there, in photos. */
const there = 0.02

const between = (least: number, value: number, most: number) => Math.min(most, Math.max(least, value))

/** Where a photo is, from the middle of the strip to its own, and how wide it is. by is how many photos it is from the middle. */
export function placeOf(by: number): { x: number; width: number } {
  const near = between(-1, by, 1)
  return { x: by * pitch + near * aside, width: sizes.photo + (sizes.current - sizes.photo) * (1 - Math.abs(near)) }
}

/**
 * How much of the edge a photo has, from 0 to 1. Between two photos each has
 * its part, and both together all of it, so that it does not flicker however
 * fast they go by. Past an end the last one keeps it.
 */
export const edgeOf = (index: number, at: number, count: number) => Math.max(0, 1 - Math.abs(index - between(0, at, count - 1)))

/** Which photo is so far from the middle, if there is one. */
export function indexAt(x: number, at: number, count: number): number | undefined {
  const next = pitch + aside
  const by = Math.abs(x) <= next ? x / next : (x - Math.sign(x) * aside) / pitch
  // Around the middle the widths change, so the two beside it may be nearer
  const guess = Math.round(at + by) + 0
  const off = (index: number) => {
    const place = placeOf(index - at)
    return Math.abs(x - place.x) - place.width / 2
  }
  const index = [guess, guess - 1, guess + 1].toSorted((a, b) => off(a) - off(b))[0] ?? guess
  return index >= 0 && index < count ? index : undefined
}

/** Where the strip is with a finger that wants it at a place, which may be past its ends. */
export function held(wanted: number, count: number): number {
  const inside = between(0, wanted, Math.max(0, count - 1))
  return inside + (wanted - inside) * resisted
}

/** The photo it comes to rest at when it is let go of. speed is that of the finger, in pixels a millisecond. */
export const goalOf = (at: number, speed: number, count: number) =>
  between(0, Math.round(at - (speed * paces.throw) / pitch), Math.max(0, count - 1))

/** Where it is after so many milliseconds on its way. */
export function nearer(at: number, to: number, ms: number, pace: number): number {
  const next = to + (at - to) * Math.exp(-ms / pace)
  return Math.abs(next - to) < there ? to : next
}
