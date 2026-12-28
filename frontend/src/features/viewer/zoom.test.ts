import { expect, test } from 'vitest'
import { closeOf, edgesOf, isWhole, kept, limitOf, loosened, placed, resisted, tightened, under, unresisted } from './zoom'

const phone = { width: 400, height: 800 }
/** A photo that is wider than high, as large as it can be there. */
const wide = { width: 400, height: 300 }

test('at the largest, a pixel of the photo is one of the page, within reason', () => {
  expect(limitOf(4000, wide)).toBe(10)
  expect(limitOf(2000, { width: 300, height: 400 })).toBe(5)
  // A small photo can be looked at closely as well, and a panorama has an end
  expect(limitOf(800, wide)).toBe(3)
  expect(limitOf(9000, wide)).toBe(12)
  expect(limitOf(0, wide)).toBe(3)
})

test('two presses fill the screen, or come close, and never closer than the limit', () => {
  expect(closeOf(wide, phone, 10)).toBeCloseTo(800 / 300)
  expect(closeOf({ width: 400, height: 780 }, phone, 10)).toBe(2.5)
  expect(closeOf({ width: 400, height: 90 }, phone, 12)).toBe(4)
  expect(closeOf({ width: 400, height: 90 }, phone, 3)).toBe(3)
})

test('the point under the fingers stays under them', () => {
  const at = { scale: 1.5, x: 20, y: -10 }
  const point = under(at, { x: 60, y: 90 })
  const next = placed(4, point, { x: 100, y: 50 })
  const now = under(next, { x: 100, y: 50 })
  expect(now.x).toBeCloseTo(point.x)
  expect(now.y).toBeCloseTo(point.y)
})

test('it is kept over the screen, and in its middle where it is narrower', () => {
  expect(edgesOf(2, wide, phone)).toEqual({ x: 200, y: 0 })
  expect(kept({ scale: 2, x: -500, y: 40 }, wide, phone, 10)).toEqual({ scale: 2, x: -200, y: 0 })
  expect(kept({ scale: 4, x: 30, y: 300 }, wide, phone, 10)).toEqual({ scale: 4, x: 30, y: 200 })
  expect(kept({ scale: 0.5, x: 30, y: 30 }, wide, phone, 10)).toEqual({ scale: 1, x: 0, y: 0 })
  expect(kept({ scale: 20, x: 0, y: 0 }, wide, phone, 10).scale).toBe(10)
})

test('past its sizes and its edges it goes less far, and nothing jumps when it is taken up there', () => {
  expect(resisted(5, 10)).toBe(5)
  expect(resisted(0.8, 10)).toBeCloseTo(0.9)
  expect(resisted(15, 10)).toBeCloseTo(11)
  for (const scale of [0.6, 0.9, 1, 4, 10, 11]) expect(resisted(unresisted(scale, 10), 10)).toBeCloseTo(scale)
  const edges = { x: 200, y: 0 }
  expect(loosened({ x: 100, y: 0 }, edges)).toEqual({ x: 100, y: 0 })
  expect(loosened({ x: -300, y: 50 }, edges)).toEqual({ x: -230, y: 15 })
  for (const x of [-260, -200, 0, 230]) expect(loosened(tightened({ x, y: 12 }, edges), edges).x).toBeCloseTo(x)
})

test('hardly larger than the screen is as large as it', () => {
  expect([0.7, 1, 1.019].every(isWhole)).toBe(true)
  expect(isWhole(1.03)).toBe(false)
})
