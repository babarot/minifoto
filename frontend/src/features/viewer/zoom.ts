import type { Point } from './hand'

// How large a photo is that is looked at closely, and where. It is only
// counted here: nothing in the page is looked at. All points are from the
// middle of the screen, where the photo is while all of it is seen.

type Size = { width: number; height: number }

/** How many times as large as on the whole screen, and how far its middle is from that of the screen. */
export type At = Point & { scale: number }

/** All of it is on the screen. */
export const whole: At = { scale: 1, x: 0, y: 0 }

const clamp = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value))
// Not a -0, which no one would expect
const within = (value: number, edge: number) => (edge === 0 ? 0 : clamp(value, -edge, edge))

/**
 * The largest it gets: a pixel of its file is one of the page. pixels is how
 * many the file has on its long side, or 0 as long as that is not known.
 */
export const limitOf = (pixels: number, fit: Size) => clamp(pixels / Math.max(fit.width, fit.height), 3, 12)

/** How large two presses have it: the screen is full, but it is neither hardly larger nor far too large. */
export const closeOf = (fit: Size, screen: Size, limit: number) =>
  Math.min(limit, clamp(Math.max(screen.width / fit.width, screen.height / fit.height), 2.5, 4))

/** How far its middle may go until an edge of it is at that of the screen. */
export const edgesOf = (scale: number, fit: Size, screen: Size): Point => ({
  x: Math.max(0, (fit.width * scale - screen.width) / 2),
  y: Math.max(0, (fit.height * scale - screen.height) / 2),
})

/** The nearest place and size where it can rest. */
export function kept({ scale, x, y }: At, fit: Size, screen: Size, limit: number): At {
  const size = clamp(scale, 1, limit)
  const edges = edgesOf(size, fit, screen)
  return { scale: size, x: within(x, edges.x), y: within(y, edges.y) }
}

/** The point of the photo that is seen at a point of the screen. */
export const under = ({ scale, x, y }: At, on: Point): Point => ({ x: (on.x - x) / scale, y: (on.y - y) / scale })

/** Where it is when a point of it is seen at a point of the screen. */
export const placed = (scale: number, point: Point, on: Point): At => ({ scale, x: on.x - scale * point.x, y: on.y - scale * point.y })

/** How much of what is too small, or too large, is seen. */
const small = 0.5
const large = 0.2
/** How far it goes past an edge with a finger. */
const past = 0.3

/** How large it is seen when the fingers ask for a size. */
export const resisted = (scale: number, limit: number) =>
  scale < 1 ? 1 - (1 - scale) * small : scale > limit ? limit + (scale - limit) * large : scale

/** What the fingers have to ask for to see that size. */
export const unresisted = (scale: number, limit: number) =>
  // Never nothing, which no spreading of the fingers would make larger
  scale < 1 ? Math.max(0.1, 1 - (1 - scale) / small) : scale > limit ? limit + (scale - limit) / large : scale

const both = ({ x, y }: Point, edges: Point, by: number): Point => {
  const one = (value: number, edge: number) => {
    const inside = within(value, edge)
    return inside + (value - inside) * by
  }
  return { x: one(x, edges.x), y: one(y, edges.y) }
}

/** Where it is seen when a finger has it somewhere, and the other way round. */
export const loosened = (to: Point, edges: Point) => both(to, edges, past)
export const tightened = (at: Point, edges: Point) => both(at, edges, 1 / past)

/** Let go of at that size, all of it is seen again. */
export const isWhole = (scale: number) => scale < 1.02
