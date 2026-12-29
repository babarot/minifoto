import { expect, test } from 'vitest'
import { goalOf, held, indexAt, nearer, pitch, placeOf, sizes } from './pitch'

test('the photo in the middle is wider, with more space around it, and the others are as far apart as each other', () => {
  expect(placeOf(0)).toEqual({ x: 0, width: sizes.current })
  const [one, two, three] = [placeOf(1), placeOf(2), placeOf(3)]
  expect(one.width).toBe(sizes.photo)
  expect(one.x - one.width / 2 - sizes.current / 2).toBe(sizes.around)
  expect(two.x - one.x).toBe(sizes.photo + sizes.gap)
  expect(three.x - two.x).toBe(pitch)
  expect(placeOf(-2)).toEqual({ ...two, x: -two.x })
})

test('between two photos the width goes over from one to the other, and none lies over another', () => {
  for (let at = 0; at <= 1; at += 0.05) {
    const [a, b] = [placeOf(-at), placeOf(1 - at)]
    expect(a.width + b.width).toBeCloseTo(sizes.photo + sizes.current)
    expect(b.x - b.width / 2 - (a.x + a.width / 2)).toBeGreaterThanOrEqual(sizes.gap)
  }
})

test('a press is for the photo that is seen there, also on its way', () => {
  for (const at of [7, 7.2, 7.5, 7.9]) {
    for (let index = 0; index < 15; index++) {
      const { x, width } = placeOf(index - at)
      for (const side of [-1, 0, 1]) expect(indexAt(x + side * (width / 2 - 0.5), at, 15)).toBe(index)
    }
  }
})

test('beside the first and the last photo there is nothing to press', () => {
  expect(indexAt(placeOf(-1).x, 0, 15)).toBeUndefined()
  expect(indexAt(placeOf(1).x, 14, 15)).toBeUndefined()
  expect(indexAt(0, 0, 0)).toBeUndefined()
})

test('past its ends the strip goes less far with a finger', () => {
  expect(held(3.4, 10)).toBe(3.4)
  expect(held(-2, 10)).toBeCloseTo(-0.6)
  expect(held(11, 10)).toBeCloseTo(9.6)
})

test('let go of, it goes to a photo: the nearest one, or one further on when it is thrown', () => {
  expect(goalOf(3.4, 0, 100)).toBe(3)
  expect(goalOf(3.6, 0, 100)).toBe(4)
  // A finger that goes left brings those further on
  expect(goalOf(10, -1, 100)).toBeGreaterThan(20)
  expect(goalOf(50, 1, 100)).toBeLessThan(40)
  expect(goalOf(10, -100, 100)).toBe(99)
  expect(goalOf(10, 100, 100)).toBe(0)
  expect(goalOf(-0.4, 0, 100)).toBe(0)
})

test('on its way it is as far after a while however many frames there were, and it gets there', () => {
  let many = 0
  for (let i = 0; i < 12; i++) many = nearer(many, 5, 10, 70)
  expect(many).toBeCloseTo(nearer(0, 5, 120, 70))
  expect(nearer(0, 5, 5000, 70)).toBe(5)
})
