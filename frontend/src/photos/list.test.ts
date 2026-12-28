import { expect, test } from 'vitest'
import { makeList, monthAt, sameList } from './list'

const month = (name: string, version: string, bytes: number[]) => ({
  month: name,
  version,
  days: [[1, bytes.length] as [number, number]],
  ratios: btoa(String.fromCharCode(...bytes)),
})
const skeleton = (pictures: string, ...months: ReturnType<typeof month>[]) => ({ ready: true, pictures, months })

test('a list has the ratios in bytes, and where each month starts', () => {
  const list = makeList(skeleton('0', month('2031-04', 'a', [0, 128, 255]), month('2031-02', 'b', [7])))
  expect(list.bones[0]).toEqual({ month: '2031-04', version: 'a', days: [[1, 3]], ratios: Uint8Array.of(0, 128, 255) })
  expect([...list.starts]).toEqual([0, 3, 4])
  expect(list.count).toBe(4)
  expect([0, 2, 3].map((i) => monthAt(list, i))).toEqual([0, 0, 1])
})

test('a list may have no photos', () => {
  const list = makeList(skeleton('0'))
  expect([list.count, [...list.starts]]).toEqual([0, [0]])
})

test('the recently added have no days', () => {
  const [bone] = makeList(skeleton('0', { ...month('2031-04', 'a', [1, 2]), days: [] })).bones
  expect(bone?.days).toEqual([])
  expect(bone?.ratios).toHaveLength(2)
})

test('a month that did not change is the same object in the next list', () => {
  const before = makeList(skeleton('0', month('2031-04', 'a', [1]), month('2031-02', 'b', [2])))
  const after = makeList(skeleton('0', month('2031-04', 'c', [1, 1]), month('2031-02', 'b', [2])), before.bones)
  expect(after.bones[0]).not.toBe(before.bones[0])
  expect(after.bones[1]).toBe(before.bones[1])
})

test('a list is the same as a skeleton only with the same months, versions and pictures', () => {
  const april = month('2031-04', 'a', [1])
  const march = month('2031-03', 'b', [1])
  const list = makeList(skeleton('0', april, march))
  expect(sameList(list, skeleton('0', april, march))).toBe(true)
  expect(sameList(list, skeleton('1', april, march))).toBe(false)
  expect(sameList(list, skeleton('0', april))).toBe(false)
  expect(sameList(list, skeleton('0', march, april))).toBe(false)
  expect(sameList(list, skeleton('0', { ...april, version: 'c' }, march))).toBe(false)
})
