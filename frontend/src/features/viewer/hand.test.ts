import { expect, test } from 'vitest'
import { createHand, type Way } from './hand'

/** A hand of which everything it tells is written down. */
function make({ takes = true } = {}) {
  const told: string[] = []
  const round = ({ x, y }: { x: number; y: number }) => `${Number(x.toFixed(2))},${Number(y.toFixed(2))}`
  const hand = createHand({
    touch: () => told.push('touch'),
    drag(way: Way) {
      told.push(way)
      return takes
        ? {
            move: (by) => told.push(`move ${round(by)}`),
            end: (by, speed) => told.push(`end ${round(by)} at ${round(speed)}`),
            cancel: () => told.push('cancel'),
          }
        : undefined
    },
    tap: (at) => told.push(`tap ${round(at)}`),
    nothing: () => told.push('nothing'),
  })
  return { told, hand }
}
const at = (x: number, y: number, time = 0) => ({ x, y, time })

test('a finger that hardly moves presses', () => {
  const { told, hand } = make()
  hand.down(1, at(100, 100))
  hand.move(1, at(104, 104, 10))
  hand.up(1, at(104, 104, 20))
  expect(told).toEqual(['touch', 'tap 104,104'])
})

test.each([
  [[110, 105], 'across'],
  [[90, 95], 'across'],
  [[105, 110], 'down'],
  [[95, 90], 'up'],
] as const)('to %j is %s, and stays so', ([x, y], way) => {
  const { told, hand } = make()
  hand.down(1, at(100, 100))
  hand.move(1, at(x, y, 10))
  hand.move(1, at(100, 300, 20))
  hand.move(1, at(300, 100, 30))
  expect(told).toEqual(['touch', way, `move ${x - 100},${y - 100}`, 'move 0,200', 'move 200,0'])
})

test('the speed is that of the last moment', () => {
  const { told, hand } = make()
  hand.down(1, at(0, 0))
  hand.move(1, at(200, 0, 100))
  hand.move(1, at(210, 0, 200))
  hand.up(1, at(260, 0, 250))
  expect(told.at(-1)).toBe('end 260,0 at 1,0')
})

test('a finger that rests before it is up has no speed', () => {
  const { told, hand } = make()
  hand.down(1, at(0, 0))
  hand.move(1, at(200, 0, 50))
  hand.up(1, at(200, 0, 400))
  expect(told.at(-1)).toBe('end 200,0 at 0,0')
})

test('with a second finger nothing counts until all are up', () => {
  const { told, hand } = make()
  hand.down(1, at(0, 0))
  hand.move(1, at(50, 0, 10))
  hand.down(2, at(200, 0, 20))
  hand.move(1, at(90, 0, 30))
  hand.up(1, at(90, 0, 40))
  hand.move(2, at(100, 0, 50))
  hand.down(3, at(10, 0, 55))
  hand.up(2, at(100, 0, 60))
  hand.up(3, at(10, 0, 70))
  expect(told).toEqual(['touch', 'across', 'move 50,0', 'cancel'])
  hand.down(4, at(0, 0, 100))
  hand.up(4, at(0, 0, 110))
  expect(told.slice(4)).toEqual(['touch', 'tap 0,0'])
})

test('two fingers at once are no press', () => {
  const { told, hand } = make()
  hand.down(1, at(0, 0))
  hand.down(2, at(200, 0))
  hand.up(2, at(200, 0, 10))
  hand.up(1, at(0, 0, 20))
  expect(told).toEqual(['touch', 'nothing'])
})

test('a finger the browser takes is let go of', () => {
  const { told, hand } = make()
  hand.down(1, at(0, 0))
  hand.move(1, at(0, 50, 10))
  hand.lost(1)
  hand.up(1, at(0, 50, 20))
  hand.down(2, at(0, 0, 30))
  hand.lost(2)
  expect(told).toEqual(['touch', 'down', 'move 0,50', 'cancel', 'touch', 'nothing'])
})

test('a way nobody wants is no press either', () => {
  const { told, hand } = make({ takes: false })
  hand.down(1, at(0, 0))
  hand.move(1, at(0, -50, 10))
  hand.move(1, at(50, -50, 20))
  hand.up(1, at(0, 0, 30))
  expect(told).toEqual(['touch', 'up', 'nothing'])
})
