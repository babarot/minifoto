import { expect, test } from 'vitest'
import { boxOf } from '@/grid/find'
import { layout, type Month, type Options } from '@/grid/layout'
import { findPlace, placeIn } from './place'

const options: Options = { width: 390, columns: 3, shape: 'square', dates: 'float', top: 72, bottom: 100 }
const month = (name: string, count: number, version = name): Month => ({
  month: name,
  version,
  days: [[1, count]],
  ratios: new Uint8Array(count).fill(128),
})
/** A list as photos/ gives it. */
function listOf(...bones: Month[]) {
  const starts = new Uint32Array(bones.length + 1)
  bones.forEach((bone, i) => (starts[i + 1] = (starts[i] ?? 0) + bone.ratios.length))
  return { bones: bones.map((bone) => ({ ...bone, days: [...bone.days] })), starts, count: starts.at(-1) ?? 0, pictures: '0' }
}
const months = [month('2041-06', 30), month('2041-05', 40), month('2041-03', 50)]
const l = layout(months, options)
/** The screen when a photo is right below the header. */
const at = (index: number) => ({ scrollTop: boxOf(l, index).y - 72, height: 600, covered: 72 })

test('a place is found again in the same list', () => {
  const place = placeIn(l, at(45))
  expect(place).toEqual({ month: '2041-05', version: '2041-05', at: 15, within: 0, y: 0 })
  expect(place && findPlace(listOf(...months), place, 72)).toEqual({ index: 45, within: 0, y: 72 })
  // The header is of another height by now
  expect(place && findPlace(listOf(...months), place, 52)).toEqual({ index: 45, within: 0, y: 52 })
})

test('at the top there is none, so that it is the top again', () => {
  expect(placeIn(l, { scrollTop: 0, height: 600, covered: 72 })).toBeUndefined()
  expect(placeIn(layout([], options), { scrollTop: 0, height: 600, covered: 72 })).toBeUndefined()
})

test('with other photos before it, it is still the same one', () => {
  const place = placeIn(l, at(45))
  const list = listOf(month('2041-07', 7), ...months)
  expect(place && findPlace(list, place, 72)?.index).toBe(52)
})

test('without the photo it is one near to it', () => {
  const place = placeIn(l, at(45))
  if (!place) throw new Error('no place')
  const [june, , march] = months
  if (!june || !march) throw new Error('no months')
  // The month is another one, and may be shorter
  expect(findPlace(listOf(june, month('2041-05', 60, 'x'), march), place, 72)?.index).toBe(45)
  expect(findPlace(listOf(june, month('2041-05', 4, 'x'), march), place, 72)?.index).toBe(33)
  // The month is gone: the first photo before it in time, or the last there is
  expect(findPlace(listOf(june, march), place, 72)?.index).toBe(30)
  expect(findPlace(listOf(june), place, 72)?.index).toBe(29)
  expect(findPlace(listOf(), place, 72)).toBeUndefined()
})
