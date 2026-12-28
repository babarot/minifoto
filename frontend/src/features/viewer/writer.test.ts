import { expect, test } from 'vitest'
import { madeUpClock } from './madeUpClock'
import { createWriter } from './writer'

test('the first is written at once, then not all of them, and always the last', () => {
  const clock = madeUpClock()
  const written: number[] = []
  const writer = createWriter((n: number) => written.push(n), clock)
  for (let n = 1; n <= 10; n++) {
    writer.put(n)
    clock.pass(60)
  }
  expect(written).toEqual([1, 5, 9])
  clock.pass(1000)
  expect(written).toEqual([1, 5, 9, 10])
  writer.put(11)
  expect(written.at(-1)).toBe(11)
})

test('what waits can be dropped', () => {
  const clock = madeUpClock()
  const written: number[] = []
  const writer = createWriter((n: number) => written.push(n), clock)
  writer.put(1)
  writer.put(2)
  writer.drop()
  clock.pass(1000)
  expect(written).toEqual([1])
})
