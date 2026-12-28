import { expect, test } from 'vitest'
import { allowed, defaultColumns, nextColumns, stepOf, stepsFor } from './columns'

test('a narrow screen stops where photos get smaller than a finger', () => {
  expect(stepsFor(599)).toEqual([1, 2, 3, 5, 7, 9])
  expect(stepsFor(600)).toEqual([1, 2, 3, 5, 7, 9, 12, 16])
})

test.each([
  [320, 3],
  [390, 3],
  [599, 3],
  [600, 3],
  [768, 5],
  [1024, 5],
  [1440, 7],
  [1920, 9],
  [2560, 12],
  [3840, 16],
  [7680, 16],
])('at %d px there are %d columns to begin with', (width, columns) => {
  expect(defaultColumns(width)).toBe(columns)
})

test('one step more or fewer, and no further than the ends', () => {
  expect(nextColumns(390, 3, 1)).toBe(5)
  expect(nextColumns(390, 3, -1)).toBe(2)
  expect(nextColumns(390, 1, -1)).toBe(1)
  expect(nextColumns(390, 9, 1)).toBe(9)
  expect(nextColumns(1440, 9, 1)).toBe(12)
})

test('a number that is no step becomes the next larger one, or the last', () => {
  expect(allowed(1440, 4)).toBe(5)
  expect(allowed(390, 16)).toBe(9)
  expect(allowed(390, 0)).toBe(1)
  expect(allowed(1440, 100)).toBe(16)
  expect(nextColumns(390, 16, -1)).toBe(7)
})

test.each([
  [1.28, 0],
  [1.29, -1],
  [4, -1],
  [0.78, 0],
  [0.77, 1],
  [0.1, 1],
  [1, 0],
] as const)('fingers %f times as far apart take %d steps to more columns', (scale, step) => {
  expect(stepOf(scale)).toBe(step)
})
