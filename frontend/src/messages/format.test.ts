import { expect, test } from 'vitest'
import { formatsOf } from './format'
import { wordsOf } from './pick'

const en = formatsOf('en-US')
const ja = formatsOf('ja-JP')

test('a moment is what the clock on the wall showed', () => {
  const taken = Date.UTC(2041, 5, 20, 23, 5)
  // What stands between a time and its AM or PM differs between versions of Intl
  expect(en.moment(taken).replace(/\s/g, ' ')).toBe('June 20, 2041 at 11:05 PM')
  expect(formatsOf('en-GB').moment(taken)).toBe('20 June 2041 at 23:05')
  // Japanese has the year first, and a clock of 24 hours
  expect(ja.moment(taken).match(/\d+/g)).toEqual(['2041', '6', '20', '23', '05'])
})

test('a day is named by its month, and by its weekday', () => {
  expect(en.day('2041-06', 1)).toEqual({ date: 'June 1', weekday: 'Saturday', year: '2041' })
  expect(ja.day('2041-06', 30).date.match(/\d+/g)).toEqual(['6', '30'])
  expect(ja.day('2041-06', 30).year).toMatch(/^2041\D$/)
  expect(ja.day('2041-06', 30).weekday).toBe(new Intl.DateTimeFormat('ja', { weekday: 'long' }).format(new Date(2041, 5, 30, 12)))
})

test.each([
  [200, '0:01'],
  [1000, '0:01'],
  [65_400, '1:05'],
  [3_599_600, '1:00:00'],
  [3_725_000, '1:02:05'],
])('a video of %i ms is %s long', (ms, text) => {
  expect(en.length(ms)).toBe(text)
})

test.each([
  [0, '0:00'],
  [999, '0:00'],
  [65_900, '1:05'],
  [3_600_000, '1:00:00'],
])('%i ms into a video is %s', (ms, text) => {
  expect(en.position(ms)).toBe(text)
})

test('photos are counted in the way of each language', () => {
  expect([0, 1, 2, 1234].map(wordsOf('en').photoCount)).toEqual(['0 photos', '1 photo', '2 photos', '1,234 photos'])
  expect(wordsOf('ja').photoCount(1234)).toMatch(/^1,234\D+$/)
  expect(wordsOf('ja').inDay(1234)).toMatch(/^1,234\D+$/)
  expect(wordsOf('en').howMany(1)).toBe('1 photo')
  expect(wordsOf('ja').howMany(1234)).toMatch(/^1,234\D+$/)
})
