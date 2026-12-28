import { expect, test } from 'vitest'
import { madeUpClock } from './madeUpClock'
import { createPictures, orderOf, type Needs } from './pictures'

/** Five photos, and which of their pictures are still missing. */
const needs = (from = 0, has: string[] = []): Needs[] =>
  [-2, -1, 0, 1, 2].map((by) => {
    const missing = (name: string) => (has.includes(name) ? undefined : name)
    return { by, thumb: missing(`t${from + by}`), preview: missing(`p${from + by}`) }
  })
const never = () => false

test('the photo that is looked at comes first, and the large ones of the others wait for its own', () => {
  expect(orderOf(needs(), 1, never)).toEqual({ first: ['t0', 'p0'], then: ['t1', 't-1', 't2', 't-2'] })
  expect(orderOf(needs(0, ['p0', 't0']), 1, never)).toEqual({
    first: [],
    then: ['t1', 't-1', 't2', 't-2', 'p1', 'p-1', 'p2', 'p-2'],
  })
  // Those on the way come before those behind
  expect(orderOf(needs(0, ['p0', 't0']), -1, never).then.slice(4)).toEqual(['p-1', 'p1', 'p-2', 'p2'])
})

test('when its own has failed the others need not wait', () => {
  expect(orderOf(needs(), 1, (url) => url === 'p0').then).toContain('p1')
})

function make() {
  const clock = madeUpClock()
  const going = new Map<string, (ok: boolean) => void>()
  const asked: string[] = []
  const given: string[] = []
  const pictures = createPictures((url, { begun, end }) => {
    asked.push(url)
    going.set(url, (ok) => {
      going.delete(url)
      begun()
      end(ok)
    })
    return () => {
      going.delete(url)
      given.push(url)
    }
  }, clock)
  return { clock, going, asked, given, pictures }
}

test('gone past quickly, a photo is asked for only once it stays', () => {
  const { clock, asked, given, pictures } = make()
  pictures.need(needs(0))
  expect(asked).toEqual(['t0', 'p0', 't1', 't-1'])
  // The first step is no passing
  pictures.need(needs(1), 1)
  const before = asked.length
  for (const at of [2, 3, 4, 5, 6, 7]) {
    clock.pass(100)
    pictures.need(needs(at), 1)
  }
  expect(asked).toHaveLength(before)
  // Of what was on its way nothing is left
  expect(given).toEqual(expect.arrayContaining(['p0', 't0']))
  clock.pass(149)
  expect(asked).toHaveLength(before)
  clock.pass(1)
  expect(asked.slice(before)).toEqual(['t7', 'p7', 't8', 't6'])
})

test('those of photos that are no longer near are given up', () => {
  const { given, going, pictures } = make()
  pictures.need(needs(0))
  pictures.need(needs(10), 1)
  expect(given.toSorted()).toEqual(['p0', 't-1', 't0', 't1'])
  expect([...going.keys()]).toEqual(['t10', 'p10', 't11', 't9'])
})

test('a large one that fails, or does not come, lets the others follow', () => {
  for (const fail of [({ going }: ReturnType<typeof make>) => going.get('p0')?.(false), ({ clock }: ReturnType<typeof make>) => clock.pass(4001)]) {
    const made = make()
    made.pictures.need(needs(0, ['t0', 't1', 't-1', 't2', 't-2']))
    expect(made.asked).toEqual(['p0'])
    fail(made)
    made.clock.pass(1)
    expect(made.asked.slice(1, 5)).toEqual(['p1', 'p-1', 'p2', 'p-2'])
  }
})

test('stopped, it asks for nothing more', () => {
  const { asked, clock, going, pictures } = make()
  pictures.need(needs(0))
  const before = asked.length
  pictures.stop()
  clock.pass(100_000)
  expect(asked).toHaveLength(before)
  expect(going.size).toBe(0)
})
