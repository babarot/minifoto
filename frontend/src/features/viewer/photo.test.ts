import { expect, test } from 'vitest'
import type { Skeleton } from '@/api/gen/server'
import type { ListChange, PhotoView } from '@/photos'
import { makeList, monthAt } from '@/photos/list'
import { MonthPhotos } from '@/photos/month'
import { besideOf, find, photoAt, placeAfter } from './photo'

/** A view of months with these IDs. Those in unread are not there yet. */
function viewOf(months: Record<string, string[]>, unread: string[] = []) {
  const skeleton: Skeleton = {
    ready: true,
    pictures: '0',
    months: Object.entries(months).map(([month, ids]) => ({
      month,
      version: ids.join(),
      days: [[1, ids.length]],
      ratios: btoa(String.fromCharCode(...ids.map(() => 128))),
    })),
  } as Skeleton
  const list = makeList(skeleton)
  const contents = Object.entries(months).map(([month, ids]) =>
    unread.includes(month)
      ? undefined
      : new MonthPhotos({
          ids,
          thumbhashes: ids.map(() => ''),
          taken: ids.map(() => Date.UTC(2041, 5, 1)),
          ratios: ids.map(() => 1.5),
          lengths: ids.map(() => 0),
          loved: ids.map(() => false),
          videos: ids.map(() => false),
          cities: ids.map(() => 'Ostmere'),
        }),
  )
  const view: Pick<PhotoView, 'state' | 'photos' | 'picture'> = {
    state: () => ({ list, waiting: false, trouble: undefined }),
    photos: (month) => contents[month],
    picture: (size, index) => {
      const month = monthAt(list, index)
      const id = contents[month]?.id(index - (list.starts[month] ?? 0))
      return id && `${size}/${id}`
    },
  }
  return { list, view, contents }
}

/** What is told when one list takes the place of another. Months are found by their IDs. */
function changeOf(from: ReturnType<typeof viewOf>, to: ReturnType<typeof viewOf>): ListChange {
  return {
    from: from.list,
    to: to.list,
    place(index) {
      if (index < 0 || index >= from.list.count) return undefined
      const photo = photoAt(from.view, index)
      const found = photo && find(to.view, photo)
      return typeof found === 'object' ? found.index : undefined
    },
  }
}

const before = viewOf({ '2041-06': ['a', 'b', 'c'], '2041-05': ['d', 'e'] })
const at = (index: number) => ({ index, isGone: false })
/** Where the photo with that index goes when the list becomes this one. */
function goes(index: number, months: Record<string, string[]>) {
  const to = viewOf(months)
  const place = placeAfter(at(index), photoAt(before.view, index), changeOf(before, to), to.view)
  const beside = (by: number) => {
    const found = besideOf(place, by, to.list.count)
    return found === undefined ? undefined : photoAt(to.view, found)?.id
  }
  return { ...place, beside: [beside(-1), beside(0), beside(1)] }
}

test('a photo has its month and what is known of it', () => {
  expect(photoAt(before.view, 3)).toMatchObject({ month: '2041-05', id: 'd', ratio: 1.5, city: 'Ostmere', thumb: 'thumb/d', preview: 'preview/d' })
  expect(photoAt(before.view, 5)).toBeUndefined()
  expect(photoAt(viewOf({ '2041-06': ['a'] }, ['2041-06']).view, 0)).toBeUndefined()
})

test('it is found by its month and its ID', () => {
  expect(find(before.view, { month: '2041-05', id: 'e' })).toEqual({ index: 4 })
  expect(find(before.view, { month: '2041-05', id: 'a' })).toBe('missing')
  expect(find(before.view, { month: '2040-01', id: 'a' })).toBe('missing')
  expect(find(viewOf({ '2041-06': ['a'] }, ['2041-06']).view, { month: '2041-06', id: 'a' })).toBe('unread')
})

test('with more or fewer photos before it, it is still the same one', () => {
  expect(goes(1, { '2041-06': ['x', 'a', 'b', 'c'], '2041-05': ['d', 'e'] })).toEqual({ index: 2, isGone: false, beside: ['a', 'b', 'c'] })
  expect(goes(1, { '2041-06': ['b', 'c'], '2041-05': ['d', 'e'] })).toEqual({ index: 0, isGone: false, beside: [undefined, 'b', 'c'] })
})

test('when it is gone, those beside it are where they were', () => {
  expect(goes(1, { '2041-06': ['a', 'c'], '2041-05': ['d', 'e'] })).toEqual({ index: 1, isGone: true, beside: ['a', undefined, 'c'] })
  expect(goes(0, { '2041-06': ['b', 'c'], '2041-05': ['d', 'e'] })).toEqual({ index: 0, isGone: true, beside: [undefined, undefined, 'b'] })
  expect(goes(4, { '2041-06': ['a', 'b', 'c'], '2041-05': ['d'] })).toEqual({ index: 4, isGone: true, beside: ['d', undefined, undefined] })
})

test('when its month is gone, it is between the months around it', () => {
  expect(goes(1, { '2041-05': ['d', 'e'] })).toEqual({ index: 0, isGone: true, beside: [undefined, undefined, 'd'] })
  expect(goes(4, { '2041-06': ['a', 'b', 'c'] })).toEqual({ index: 3, isGone: true, beside: ['c', undefined, undefined] })
  expect(goes(1, {})).toEqual({ index: 0, isGone: true, beside: [undefined, undefined, undefined] })
})

test('gone, it goes on from where it was, and it can come back', () => {
  const photo = photoAt(before.view, 1)
  const without = viewOf({ '2041-06': ['a', 'c'], '2041-05': ['d', 'e'] })
  const gone = placeAfter(at(1), photo, changeOf(before, without), without.view)
  const more = viewOf({ '2041-06': ['x', 'a', 'c'], '2041-05': ['d', 'e'] })
  expect(placeAfter(gone, photo, changeOf(without, more), more.view)).toEqual({ index: 2, isGone: true })
  expect(placeAfter(gone, photo, changeOf(without, before), before.view)).toEqual({ index: 1, isGone: false })
})

test('one of which nothing is known yet becomes one beside it', () => {
  const to = viewOf({ '2041-06': ['a', 'c'], '2041-05': ['d', 'e'] })
  expect(placeAfter(at(1), undefined, changeOf(before, to), to.view)).toEqual({ index: 1, isGone: false })
  const last = viewOf({ '2041-06': ['a', 'b', 'c'] })
  expect(placeAfter(at(4), undefined, changeOf(before, last), last.view)).toEqual({ index: 2, isGone: false })
})
