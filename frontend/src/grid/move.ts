import type { Box } from './find'

// How photos move to their places when these have changed. They are put there
// at once, and are only shown on their way: far down a long list a transform
// is still made of small numbers, and at its end there is none.

/** Where something is. A y is from the top of the screen, unlike that of a Box. */
export type Rect = Omit<Box, 'index'>

/** Up to this a shape counts as the same: sizes are rounded to whole pixels. */
const sameShape = 1.05

export const isSeen = ({ y, height }: Rect, screen: number) => y + height > 0 && y < screen

/** From where it was to where it is, or nothing when that is the same place. */
export function framesOf(from: Rect, to: Rect): Keyframe[] {
  const [x, y] = [from.x - to.x, from.y - to.y]
  const [wider, higher] = [from.width / to.width, from.height / to.height]
  if (x === 0 && y === 0 && wider === 1 && higher === 1) return []
  const moved = `translate(${x}px, ${y}px)`
  // A photo that is cut in another way would be stretched. To change its size
  // takes the browser longer, but there are few of those: only a single
  // column shows whole photos
  if (Math.max(wider / higher, higher / wider) > sameShape) {
    return [
      { transform: moved, width: `${from.width}px`, height: `${from.height}px` },
      { transform: 'none', width: `${to.width}px`, height: `${to.height}px` },
    ]
  }
  return [{ transform: `${moved} scale(${wider}, ${higher})` }, { transform: 'none' }]
}

/** Shows an element on its way, and nothing when it has none. */
export function move(element: HTMLElement, from: Rect, to: Rect, how: { duration: number; easing: string }): Animation | undefined {
  const frames = framesOf(from, to)
  return frames.length > 0 ? element.animate(frames, how) : undefined
}

/** A time as the CSS has it, or 0 when it is none. */
export function milliseconds(time: string): number {
  const [, number, unit] = /^\s*([\d.]+)(m?s)\s*$/.exec(time) ?? []
  return Number(number ?? 0) * (unit === 's' ? 1000 : 1)
}
