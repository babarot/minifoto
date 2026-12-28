import { expect, test } from 'vitest'
import { createOriginal, type Known } from './original'
import { madeUpClock } from './madeUpClock'
import type { Photo } from './photo'

const photoOf = (id: string, more: Partial<Photo> = {}): Photo => ({
  month: '2041-06', id, name: id, ratio: 1, taken: 0, city: '', isVideo: false, thumbhash: '', thumb: `t-${id}`, preview: `p-${id}`, ...more,
})
const jpeg: Known = { type: 'image/jpeg', width: 3000, height: 4000 }

/** Lets everything run that waits for a promise. */
const turn = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

function make() {
  const clock = madeUpClock()
  const asked: { id: string; signal: AbortSignal; answer(known: Known): void; fail(): void }[] = []
  const original = createOriginal(
    { info: (id, signal) => new Promise((answer, fail) => asked.push({ id, signal, answer, fail: () => fail(new Error('no')) })) },
    clock,
  )
  return { clock, asked, original }
}

test('it is asked what is known of a photo that is looked at for a while, and of none that is passed', async () => {
  const { asked, clock, original } = make()
  original.look(photoOf('a'))
  clock.pass(200)
  original.look(photoOf('b'))
  clock.pass(249)
  expect(asked).toEqual([])
  original.look(photoOf('b'))
  clock.pass(1)
  expect(asked.map(({ id }) => id)).toEqual(['b'])
  expect(original.pixels()).toBe(0)
  asked[0]?.answer(jpeg)
  await turn()
  expect(original.pixels()).toBe(4000)
  original.look(photoOf('a'))
  expect(original.pixels()).toBe(0)
})

test('a photo that is zoomed is asked about at once, and again after a failure', async () => {
  const { asked, clock, original } = make()
  original.look(photoOf('a'))
  original.ask()
  original.ask()
  expect(asked).toHaveLength(1)
  asked[0]?.fail()
  await turn()
  clock.pass(100_000)
  expect(asked).toHaveLength(1)
  original.ask()
  expect(asked).toHaveLength(2)
  asked[1]?.answer(jpeg)
  await turn()
  original.ask()
  expect(asked).toHaveLength(2)
})

test('no video and no unknown photo is asked about', () => {
  const { asked, clock, original } = make()
  for (const photo of [photoOf('a', { isVideo: true }), undefined]) {
    original.look(photo)
    original.ask()
    clock.pass(1000)
  }
  expect(asked).toEqual([])
})

test('the question is given up with the photo, and when no answer comes', async () => {
  const { asked, clock, original } = make()
  original.look(photoOf('a'))
  original.ask()
  original.look(photoOf('b'))
  expect(asked[0]?.signal.aborted).toBe(true)
  original.ask()
  // What comes too late is of another photo
  asked[0]?.answer(jpeg)
  await turn()
  expect(original.pixels()).toBe(0)
  clock.pass(9999)
  expect(asked[1]?.signal.aborted).toBe(false)
  clock.pass(1)
  expect(asked[1]?.signal.aborted).toBe(true)
  original.ask()
  original.look(undefined)
  expect(asked[2]?.signal.aborted).toBe(true)
})

test('a photo that was edited is another file', async () => {
  const { asked, original } = make()
  original.look(photoOf('a'))
  original.ask()
  asked[0]?.answer(jpeg)
  await turn()
  original.look(photoOf('a', { preview: 'p-a-2' }))
  expect(original.pixels()).toBe(0)
})
