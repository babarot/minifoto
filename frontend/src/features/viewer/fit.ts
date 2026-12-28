import type { Rect } from '@/grid/move'

// Where a photo is on the screen, and what a finger has it do. It is only
// counted here: nothing in the page is looked at.

/** What is free between two photos, in pixels. The CSS does not repeat it. */
export const between = 24

type Size = { width: number; height: number }

/** Where a photo is when all of it is on the screen, as large as it can be. The CSS says the same with units of the screen. */
export function fitted(ratio: number, screen: Size): Rect {
  const width = Math.min(screen.width, screen.height * ratio)
  const height = Math.min(screen.height, screen.width / ratio)
  return { x: (screen.width - width) / 2, y: (screen.height - height) / 2, width, height }
}

/**
 * How a photo that is laid out in one place is shown in another, where only
 * the middle of it is seen, as in a square of the list.
 */
export function shownIn(cell: Rect, whole: Rect): { transform: string; clipPath: string } {
  const scale = Math.max(cell.width / whole.width, cell.height / whole.height)
  const x = cell.x + cell.width / 2 - (whole.x + whole.width / 2)
  const y = cell.y + cell.height / 2 - (whole.y + whole.height / 2)
  const cut = (all: number, seen: number) => `${Math.max(0, (all - seen / scale) / 2)}px`
  return {
    transform: `translate(${x}px, ${y}px) scale(${scale})`,
    clipPath: `inset(${cut(whole.height, cell.height)} ${cut(whole.width, cell.width)})`,
  }
}

/** From which speed on a finger throws the photo, in pixels a millisecond. */
const throwing = 0.3

/**
 * Which photo a finger goes on to: the next one, the one before, or none. by
 * is how far the row is from where it belongs, which it may have been before
 * the finger moved it.
 */
export function stepOf({ by, moved, speed }: { by: number; moved: number; speed: number }, width: number): 1 | 0 | -1 {
  // Thrown back to where the finger came from, it is to stay
  if (speed < -throwing) return moved < 0 ? 1 : 0
  if (speed > throwing) return moved > 0 ? -1 : 0
  return by < -width / 2 ? 1 : by > width / 2 ? -1 : 0
}

/** How far the row goes with a finger. Past its ends it goes less far. */
export const followed = (by: number, hasPhoto: { before: boolean; after: boolean }) => ((by > 0 ? hasPhoto.before : hasPhoto.after) ? by : by * 0.3)

const between0and1 = (value: number) => Math.min(1, Math.max(0, value))

/** How a photo looks that is pulled down by so much: its size, and how much is there of the color behind it and of the buttons. */
export const pulled = (by: number, height: number) => ({
  scale: Math.min(1, Math.max(0.55, 1 - (by / height) * 0.6)),
  ground: between0and1(1 - by / 320),
  chrome: between0and1(1 - by / 90),
})

/** Whether a photo that is let go of there closes. */
export const isPulledOut = (by: number, speed: number) => (by > 110 && speed >= -throwing) || speed > 0.5
