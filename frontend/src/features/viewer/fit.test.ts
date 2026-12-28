import { expect, test } from 'vitest'
import { fitted, followed, isPulledOut, pulled, shownIn, stepOf } from './fit'

const screen = { width: 400, height: 800 }

test.each([
  [1, { x: 0, y: 200, width: 400, height: 400 }],
  [2, { x: 0, y: 300, width: 400, height: 200 }],
  [0.25, { x: 100, y: 0, width: 200, height: 800 }],
])('a photo of the shape %d is all there', (ratio, rect) => {
  expect(fitted(ratio, screen)).toEqual(rect)
})

/** What is seen of a photo that is shown like that, by hand. */
function seen(whole: ReturnType<typeof fitted>, { transform, clipPath }: { transform: string; clipPath: string }) {
  const [x = 0, y = 0, scale = 1] = (transform.match(/-?[\d.]+/g) ?? []).map(Number)
  const [down = 0, side = 0] = (clipPath.match(/[\d.]+/g) ?? []).map(Number)
  const [width, height] = [(whole.width - 2 * side) * scale, (whole.height - 2 * down) * scale]
  const middle = { x: whole.x + whole.width / 2 + x, y: whole.y + whole.height / 2 + y }
  return { x: middle.x - width / 2, y: middle.y - height / 2, width, height }
}

test.each([1, 1.5, 0.5, 3])('in a square of the list only its middle is seen, for the shape %d', (ratio) => {
  const whole = fitted(ratio, screen)
  const cell = { x: 134, y: 520, width: 130, height: 130 }
  const found = seen(whole, shownIn(cell, whole))
  for (const side of ['x', 'y', 'width', 'height'] as const) expect(found[side]).toBeCloseTo(cell[side])
})

test('in a place of its own shape all of it is seen', () => {
  const whole = fitted(1.5, screen)
  expect(shownIn({ x: 0, y: 0, width: 150, height: 100 }, whole).clipPath).toBe('inset(0px 0px)')
})

test.each([
  // Slowly, it has to be more than half of the screen
  [{ by: -150, moved: -150, speed: 0 }, 0],
  [{ by: -210, moved: -210, speed: 0 }, 1],
  [{ by: 210, moved: 210, speed: 0 }, -1],
  // A throw is enough
  [{ by: -20, moved: -20, speed: -0.5 }, 1],
  [{ by: 20, moved: 20, speed: 0.5 }, -1],
  // Thrown back it stays, however far it was
  [{ by: -210, moved: -210, speed: 0.5 }, 0],
  // The last throw had not arrived yet
  [{ by: 260, moved: -40, speed: -0.5 }, 1],
])('what a finger does with %j is %d', (hand, step) => {
  expect(stepOf(hand, 400)).toBe(step)
})

test('past the ends it follows less', () => {
  expect(followed(100, { before: false, after: true })).toBe(30)
  expect(followed(-100, { before: false, after: true })).toBe(-100)
  expect(followed(-100, { before: true, after: false })).toBe(-30)
})

test('pulled down, it gets smaller, and what is behind it is seen more and more', () => {
  expect(pulled(0, 800)).toEqual({ scale: 1, ground: 1, chrome: 1 })
  expect(pulled(45, 800).chrome).toBe(0.5)
  expect(pulled(160, 800)).toEqual({ scale: 0.88, ground: 0.5, chrome: 0 })
  expect(pulled(700, 800)).toEqual({ scale: 0.55, ground: 0, chrome: 0 })
  // Above where it was it stays as it is
  expect(pulled(-50, 800)).toEqual({ scale: 1, ground: 1, chrome: 1 })
})

test.each([
  [60, 0, false],
  [111, 0, true],
  [30, 0.6, true],
  // Taken back at the last moment
  [200, -0.4, false],
  [200, -0.2, true],
])('pulled down by %d and let go at %d, it closes: %s', (by, speed, closes) => {
  expect(isPulledOut(by, speed)).toBe(closes)
})
