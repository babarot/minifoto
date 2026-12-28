import { beforeEach, expect, test } from 'vitest'
import { createPinches, type Finger, type Pinches } from './pinch'

let told: string[]
/** Where each move was. */
let middles: string[]
let accepts: boolean
let timer: (() => void) | undefined
let pinches: Pinches

beforeEach(() => {
  told = []
  middles = []
  accepts = true
  timer = undefined
  pinches = createPinches(
    {
      begin: ({ x, y, byTouch }) => {
        told.push(`begin ${x},${y}${byTouch ? ' by touch' : ''}`)
        return accepts
      },
      move: (scale, { x, y }) => {
        told.push(`move ${scale.toFixed(2)}`)
        middles.push(`${x},${y}`)
      },
      hold: () => void told.push('hold'),
      end: () => void told.push('end'),
    },
    {
      now: () => 0,
      after: (_, run) => {
        timer = run
        return () => (timer = undefined)
      },
    },
  )
})

const a: Finger = { id: 1, x: 100, y: 200 }
const b: Finger = { id: 2, x: 200, y: 200 }
const at = (finger: Finger, x: number): Finger => ({ ...finger, x })
const down = (...all: Finger[]) => pinches.touch(all, { isStart: true, isTaken: false })
const go = (...all: Finger[]) => pinches.touch(all, { isStart: false, isTaken: false })

test('one finger is left to the browser', () => {
  expect(down(a)).toBe(false)
  expect(go(at(a, 150))).toBe(false)
  expect(go()).toBe(false)
  expect(told).toEqual([])
})

test('two fingers tell how much further apart they are than when they began', () => {
  down(a)
  expect(down(a, b)).toBe(true)
  go(at(a, 50), at(b, 250))
  go(at(a, 125), at(b, 175))
  expect(go()).toBe(true)
  expect(told).toEqual(['begin 150,200 by touch', 'move 2.00', 'move 0.50', 'end'])
})

test('each move tells where the middle of the fingers is by now, or the pointer', () => {
  down(a, b)
  go(at(a, 50), at(b, 170))
  go()
  pinches.wheel(-10, { x: 5, y: 6, isTaken: false })
  pinches.scroll()
  pinches.gesture('start', 1, { x: 5, y: 6, isTaken: false })
  pinches.gesture('change', 1.5, { x: 7, y: 8, isTaken: false })
  expect(middles).toEqual(['110,200', '5,6', '7,8'])
})

test('a finger that is left over does nothing, and is kept from the browser', () => {
  down(a, b)
  expect(go(a)).toBe(true)
  expect(go(at(a, 300))).toBe(true)
  expect(told).toEqual(['begin 150,200 by touch'])
  go()
  expect(told.at(-1)).toBe('end')
  expect(down(a)).toBe(false)
})

test('another second finger begins anew, in the same pinch', () => {
  down(a, b)
  go(a)
  down(a, { id: 3, x: 300, y: 200 })
  go(a, { id: 3, x: 500, y: 200 })
  go()
  expect(told).toEqual(['begin 150,200 by touch', 'begin 200,200 by touch', 'move 2.00', 'end'])
})

test('nothing changes with three fingers, and two of them begin anew', () => {
  const c = { id: 3, x: 300, y: 200 }
  down(a, b)
  expect(down(a, b, c)).toBe(true)
  go(at(a, 0), b, c)
  go(a, c)
  expect(told).toEqual(['begin 150,200 by touch', 'begin 200,200 by touch'])
})

test('the order in which the fingers are told makes no difference', () => {
  down(a, b)
  go(b, at(a, 0))
  expect(told).toEqual(['begin 150,200 by touch', 'move 2.00'])
})

test('fingers on each other are not infinitely far from where they go', () => {
  down(a, at(b, 100))
  go(a, b)
  expect(told.at(-1)).toBe('move 3.33')
})

test('what was taken or is not wanted stays so until all fingers are up', () => {
  expect(pinches.touch([a, b], { isStart: true, isTaken: true })).toBe(false)
  go(a, at(b, 400))
  go(a)
  expect(down(a, b)).toBe(false)
  expect(go()).toBe(false)
  expect(told).toEqual([])

  accepts = false
  expect(down(a, b)).toBe(false)
  expect(go(a, at(b, 400))).toBe(false)
  go()
  expect(told).toEqual(['begin 150,200 by touch'])
})

test('a first finger ends a pinch whose end was not told', () => {
  down(a, b)
  expect(down(a)).toBe(false)
  expect(told.at(-1)).toBe('end')
})

test('a wheel with the key of a pinch is one until it rests', () => {
  expect(pinches.wheel(-10, { x: 5, y: 6, isTaken: false })).toBe(true)
  pinches.wheel(-20, { x: 9, y: 9, isTaken: false })
  expect(told).toEqual(['begin 5,6', 'move 1.11', 'move 1.35'])
  timer?.()
  expect(told.at(-1)).toBe('end')
  pinches.wheel(10, { x: 9, y: 9, isTaken: false })
  expect(told.slice(-2)).toEqual(['begin 9,9', 'move 0.90'])
})

test('a scroll ends the pinch of a wheel at once, and no other', () => {
  pinches.wheel(-10, { x: 5, y: 6, isTaken: false })
  pinches.scroll()
  expect(told.at(-1)).toBe('end')
  expect(timer).toBeUndefined()
  pinches.scroll()
  down(a, b)
  pinches.scroll()
  expect(told.slice(2)).toEqual(['end', 'begin 150,200 by touch'])
})

test('a wheel that was taken is no pinch', () => {
  expect(pinches.wheel(-10, { x: 5, y: 6, isTaken: true })).toBe(false)
  expect(told).toEqual([])
})

test('a gesture of Safari tells its own scale', () => {
  expect(pinches.gesture('start', 1, { x: 5, y: 6, isTaken: false })).toBe(true)
  pinches.gesture('change', 1.5, { x: 5, y: 6, isTaken: false })
  expect(pinches.wheel(-10, { x: 5, y: 6, isTaken: false })).toBe(false)
  pinches.gesture('end', 1.5, { x: 5, y: 6, isTaken: false })
  expect(told).toEqual(['begin 5,6', 'move 1.50', 'end'])
})

test('a gesture that was taken is no pinch', () => {
  expect(pinches.gesture('start', 1, { x: 5, y: 6, isTaken: true })).toBe(false)
  expect(pinches.gesture('change', 2, { x: 5, y: 6, isTaken: false })).toBe(false)
  pinches.gesture('end', 2, { x: 5, y: 6, isTaken: false })
  expect(told).toEqual([])
})

test('fingers on a phone are not counted a second time as a gesture or a wheel', () => {
  down(a)
  down(a, b)
  expect(pinches.gesture('start', 1, { x: 5, y: 6, isTaken: false })).toBe(false)
  pinches.gesture('change', 2, { x: 5, y: 6, isTaken: false })
  pinches.wheel(-50, { x: 5, y: 6, isTaken: false })
  expect(told).toEqual(['begin 150,200 by touch'])
})

test.each<[string, () => void]>([
  ['fingers', () => void down(a, b)],
  ['a wheel', () => void pinches.wheel(-10, { x: 5, y: 6, isTaken: false })],
  ['a gesture', () => void pinches.gesture('start', 1, { x: 5, y: 6, isTaken: false })],
])('stopped, a pinch of %s ends', (_, begin) => {
  begin()
  pinches.stop()
  expect(told.at(-1)).toBe('end')
  expect(timer).toBeUndefined()
  const { length } = told
  pinches.stop()
  expect(told).toHaveLength(length)
})
