import { expect, test } from 'vitest'
import { MonthPhotos } from './month'

const photos = new MonthPhotos({
  ids: ['one', 'a-longer-one', 'on'],
  taken: [1934700000000, -5, 0],
  ratios: [1.5, 0.75, 1],
  thumbhashes: ['AQID', '', 'BAUGBw=='],
  loved: [true, false, true],
  videos: [false, true, true],
  lengths: [0, 12000, 7],
  cities: ['Ostmere', '', 'Ostmere'],
})

const all = <T>(read: (offset: number) => T) => [0, 1, 2].map(read)

test('every part of every photo is given back', () => {
  expect(photos.count).toBe(3)
  expect(all((i) => photos.id(i))).toEqual(['one', 'a-longer-one', 'on'])
  expect(all((i) => photos.taken(i))).toEqual([1934700000000, -5, 0])
  expect(all((i) => photos.ratio(i))).toEqual([1.5, 0.75, 1])
  expect(all((i) => photos.thumbhash(i))).toEqual(['AQID', '', 'BAUGBw=='])
  expect(all((i) => photos.loved(i))).toEqual([true, false, true])
  expect(all((i) => photos.video(i))).toEqual([false, true, true])
  expect(all((i) => photos.length(i))).toEqual([0, 12000, 7])
  expect(all((i) => photos.city(i))).toEqual(['Ostmere', '', 'Ostmere'])
})

test('a photo is found by its whole ID', () => {
  expect(['one', 'a-longer-one', 'on', 'o', 'ea', ''].map((id) => photos.find(id))).toEqual([0, 1, 2, undefined, undefined, undefined])
})
