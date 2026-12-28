import { expect, test } from 'vitest'
import { layout, type Month, type Options } from '@/grid/layout'
import { createShown } from './shown'

const options: Options = { width: 390, columns: 3, shape: 'square', dates: 'float', top: 80, bottom: 100 }
const month = (name: string, days: [number, number][]): Month => ({
  month: name,
  version: name,
  days,
  ratios: new Uint8Array(days.reduce((sum, [, count]) => sum + count, 0)).fill(128),
})
const months = [month('2041-06', [[20, 4], [3, 5]]), month('2041-05', [[20, 9]])]

test('it tells of another day, and not of another photo of the same one', () => {
  const shown = createShown()
  const told: unknown[] = []
  shown.watch(() => told.push(shown.day()))
  const l = layout(months, options)
  for (const first of [0, 1, 3, 3, 4, 8, 9, 17, 0]) shown.look(l, first)
  expect(told).toEqual([
    { month: '2041-06', day: 20 },
    { month: '2041-06', day: 3 },
    { month: '2041-05', day: 20 },
    { month: '2041-06', day: 20 },
  ])
  // What is read of it stays the same object, or React would draw it again
  expect(shown.day()).toBe(shown.day())
})

test('the same photo can be of another day once the list is another', () => {
  const shown = createShown()
  shown.look(layout(months, options), 0)
  shown.look(layout([month('2041-06', [[21, 1], [20, 4]])], options), 0)
  expect(shown.day()).toEqual({ month: '2041-06', day: 21 })
})

test('it tells of another layout, also when the day stays', () => {
  const shown = createShown()
  const l = layout(months, options)
  let times = 0
  shown.look(l, 0)
  shown.watch(() => times++)
  shown.look(l, 1)
  expect(times).toBe(0)
  const other = layout(months, { ...options, columns: 5 })
  shown.look(other, 0)
  expect(times).toBe(1)
  expect(shown.layout()).toBe(other)
})

test('there is no day without photos, or in a list that does not know them', () => {
  const shown = createShown()
  shown.look(layout([], options), undefined)
  expect(shown.day()).toBeUndefined()
  shown.look(layout([{ ...month('2041-06', [[1, 3]]), days: [] }], options), 0)
  expect(shown.day()).toBeUndefined()
})
