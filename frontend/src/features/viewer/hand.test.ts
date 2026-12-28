import { expect, test } from 'vitest'
import { createHand, type Way } from './hand'
import { madeUpClock } from './madeUpClock'

/** A hand of which everything it tells is written down. */
function make({ takes = true, waits = false, refuses = false } = {}) {
  const told: string[] = []
  const round = ({ x, y }: { x: number; y: number }) => `${Number(x.toFixed(2))},${Number(y.toFixed(2))}`
  const clock = madeUpClock()
  const hand = createHand({
    touch: () => told.push('touch'),
    drag(way: Way, _, isLeft) {
      told.push(isLeft ? `left ${way}` : way)
      return takes
        ? {
            move: (by) => told.push(`move ${round(by)}`),
            end: (by, speed) => told.push(`end ${round(by)} at ${round(speed)}`),
            cancel: () => told.push('cancel'),
          }
        : undefined
    },
    tap(at) {
      told.push(`tap ${round(at)}`)
      return refuses ? false : waits ? () => told.push('later') : undefined
    },
    twice: (at) => told.push(`twice ${round(at)}`),
    nothing: () => told.push('nothing'),
  }, clock)
  const press = (x: number, y: number, time: number) => {
    hand.down(1, at(x, y, time))
    hand.up(1, at(x, y, time))
  }
  return { told, hand, clock, press }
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

test('with a second finger nothing counts but the one that is left over', () => {
  const { told, hand } = make()
  hand.down(1, at(0, 0))
  hand.move(1, at(50, 0, 10))
  hand.down(2, at(200, 0, 20))
  hand.move(1, at(90, 0, 30))
  expect(told).toEqual(['touch', 'across', 'move 50,0', 'cancel'])
  hand.up(1, at(90, 0, 40))
  hand.move(2, at(203, 0, 45))
  // From where it was when the other one went
  hand.move(2, at(200, 40, 50))
  hand.down(3, at(10, 0, 55))
  hand.up(2, at(200, 40, 60))
  hand.up(3, at(10, 0, 70))
  expect(told.slice(4)).toEqual(['left down', 'move 0,40', 'cancel', 'nothing'])
  hand.down(4, at(0, 0, 100))
  hand.up(4, at(0, 0, 110))
  expect(told.slice(8)).toEqual(['touch', 'tap 0,0'])
})

test('two fingers at once are no press', () => {
  const { told, hand } = make()
  hand.down(1, at(0, 0))
  hand.down(2, at(200, 0))
  hand.up(2, at(200, 0, 10))
  hand.up(1, at(0, 0, 20))
  // Nor is the one that went up last the first of two
  hand.down(1, at(0, 0, 50))
  hand.up(1, at(0, 0, 60))
  expect(told).toEqual(['touch', 'nothing', 'nothing', 'touch', 'tap 0,0'])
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

test('a second press soon after, and near, is one of two, and a third is a first again', () => {
  const { told, press } = make()
  press(100, 100, 0)
  press(120, 110, 280)
  press(120, 110, 400)
  expect(told).toEqual(['touch', 'tap 100,100', 'touch', 'twice 120,110', 'touch', 'tap 120,110'])
})

test.each([
  ['late', 100, 281],
  ['elsewhere', 150, 100],
])('a second press that is %s is one of its own', (_, x, time) => {
  const { told, press } = make()
  press(100, 100, 0)
  press(x, 100, time)
  expect(told.at(-1)).toBe(`tap ${x},100`)
})

test('what waits for a second press is done when none comes', () => {
  const { told, clock, press } = make({ waits: true })
  press(100, 100, 0)
  clock.pass(279)
  expect(told).not.toContain('later')
  clock.pass(1)
  expect(told).toEqual(['touch', 'tap 100,100', 'later'])
})

test('it is not done when the second one comes, however long that is down', () => {
  const { told, clock, hand, press } = make({ waits: true })
  press(100, 100, 0)
  clock.pass(200)
  hand.down(1, at(100, 100, 200))
  clock.pass(1000)
  hand.up(1, at(100, 100, 1200))
  clock.pass(1000)
  expect(told).toEqual(['touch', 'tap 100,100', 'touch', 'twice 100,100'])
})

test.each<[string, (hand: ReturnType<typeof make>['hand']) => void, string]>([
  ['moves', (hand) => hand.move(1, at(150, 100, 210)), 'across'],
  ['gets another one', (hand) => hand.down(2, at(200, 100, 210)), 'nothing'],
])('it is done at once when the second finger %s', (_, act, next) => {
  const { told, clock, hand, press } = make({ waits: true })
  press(100, 100, 0)
  hand.down(1, at(100, 100, 200))
  act(hand)
  clock.pass(1000)
  expect(told.slice(2, 5)).toEqual(['touch', 'later', next])
  expect(told.filter((one) => one === 'later')).toHaveLength(1)
})

test('a press that was refused is not the first of two', () => {
  const { told, press } = make({ refuses: true })
  press(5, 5, 0)
  press(5, 5, 100)
  expect(told).toEqual(['touch', 'tap 5,5', 'touch', 'tap 5,5'])
})
