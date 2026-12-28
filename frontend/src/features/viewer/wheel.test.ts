import { expect, test } from 'vitest'
import { createWheel } from './wheel'

function make() {
  const steps: number[] = []
  return { steps, ...createWheel((by) => steps.push(by)) }
}

test('one swipe is one photo, however long the wheel turns on', () => {
  const { steps, turn } = make()
  let time = 0
  for (let by = 60; by > 4; by *= 0.95) turn({ x: by, y: 0 }, (time += 16))
  expect(time).toBeGreaterThan(700)
  expect(steps).toEqual([1])
  turn({ x: -60, y: 0 }, time + 400)
  expect(steps).toEqual([1, -1])
})

test('a slow turn adds up, and one down the page is none', () => {
  const { steps, turn } = make()
  for (let i = 0; i < 5; i++) turn({ x: 10, y: 0 }, i * 50)
  expect(steps).toEqual([])
  turn({ x: 10, y: 3 }, 300)
  expect(steps).toEqual([1])
  // Hardly ever is it straight down
  for (let i = 0; i < 20; i++) turn({ x: 6, y: 40 }, 2000 + i * 16)
  expect(steps).toEqual([1])
})

test('what still turns after it was for something else goes on to no photo', () => {
  const { steps, turn, rest } = make()
  turn({ x: 40, y: 0 }, 0)
  rest(100)
  let time = 100
  for (let by = 60; by > 4; by *= 0.95) turn({ x: by, y: 0 }, (time += 16))
  expect(steps).toEqual([])
  // Nor does what had turned before count
  turn({ x: 40, y: 0 }, time + 400)
  expect(steps).toEqual([])
  turn({ x: 40, y: 0 }, time + 410)
  expect(steps).toEqual([1])
})
