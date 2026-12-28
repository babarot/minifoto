import { expect, test } from 'vitest'
import { createWheel } from './wheel'

function make() {
  const steps: number[] = []
  return { steps, turn: createWheel((by) => steps.push(by)) }
}

test('one swipe is one photo, however long the wheel turns on', () => {
  const { steps, turn } = make()
  let time = 0
  for (let by = 60; by > 4; by *= 0.95) turn(by, (time += 16))
  expect(time).toBeGreaterThan(700)
  expect(steps).toEqual([1])
  turn(-60, time + 400)
  expect(steps).toEqual([1, -1])
})

test('a slow turn adds up, and one down the page is none', () => {
  const { steps, turn } = make()
  for (let i = 0; i < 5; i++) turn(10, i * 50)
  expect(steps).toEqual([])
  turn(10, 300)
  expect(steps).toEqual([1])
  turn(0, 2000)
  expect(steps).toEqual([1])
})
