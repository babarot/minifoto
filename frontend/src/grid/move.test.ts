import { expect, test } from 'vitest'
import { framesOf, isSeen, milliseconds } from './move'

const at = (x: number, y: number, width = 100, height = 100) => ({ x, y, width, height })

test('what touches the screen is seen', () => {
  expect(isSeen(at(0, -99), 600)).toBe(true)
  expect(isSeen(at(0, -100), 600)).toBe(false)
  expect(isSeen(at(0, 599), 600)).toBe(true)
  expect(isSeen(at(0, 600), 600)).toBe(false)
})

test('a photo moves from where it was, and is as large as it was', () => {
  expect(framesOf(at(10, 20, 50, 50), at(110, 5))).toEqual([{ transform: 'translate(-100px, 15px) scale(0.5, 0.5)' }, { transform: 'none' }])
})

test('a photo that changes its shape is not stretched', () => {
  expect(framesOf(at(0, 0, 200, 100), at(0, 0))).toEqual([
    { transform: 'translate(0px, 0px)', width: '200px', height: '100px' },
    { transform: 'none', width: '100px', height: '100px' },
  ])
  // Rounded to whole pixels, the same shape is not quite the same
  expect(framesOf(at(0, 0, 43, 42), at(0, 0, 130, 130))[0]).not.toHaveProperty('width')
})

test('what stays where it is does not move', () => {
  expect(framesOf(at(3, 4), at(3, 4))).toEqual([])
})

test('a time of the CSS is read in either unit', () => {
  expect(milliseconds(' 0.32s')).toBe(320)
  expect(milliseconds('.32s')).toBe(320)
  expect(milliseconds('320ms')).toBe(320)
  expect(milliseconds('')).toBe(0)
  expect(milliseconds('soon')).toBe(0)
})
