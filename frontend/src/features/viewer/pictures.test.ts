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

test('those of the strip come last, once the large one is there, and none is read twice', () => {
  const small = ['t0', 't1', 't3', 't-3']
  expect(orderOf(needs(), 1, never, small)).toEqual({ first: ['t0', 'p0'], then: ['t1', 't-1', 't2', 't-2'] })
  expect(orderOf(needs(0, ['p0', 't0']), 1, never, small).then).toEqual(['t1', 't-1', 't2', 't-2', 'p1', 'p-1', 'p2', 'p-2', 't0', 't3', 't-3'])
})

test('one that both the strip and the photo want is asked for once, and one that left the strip is given up', () => {
  const { asked, given, pictures } = make()
  pictures.need([{ by: 0, thumb: 't0' }], undefined, ['t0', 't1', 't2'])
  expect(asked).toEqual(['t0', 't1', 't2'])
  pictures.need([{ by: 0, thumb: 't1' }], undefined, ['t1', 't2', 't3'])
  expect(asked).toEqual(['t0', 't1', 't2', 't3'])
  expect(given).toEqual(['t0'])
})

test('while the strip runs no large one is read, however long it takes for each photo', () => {
  const { asked, clock, given, pictures } = make()
  pictures.need(needs(0))
  expect(asked).toContain('p0')
  for (let at = 1; at < 6; at++) {
    pictures.run(false, true)
    pictures.need([{ by: 0, thumb: `t${at}`, preview: `p${at}` }], undefined, [`t${at}`, `t${at + 1}`])
    // Slowly: a photo stays for longer than one has to that is only passed by the keys
    for (let i = 0; i < 10; i++) {
      clock.pass(40)
      pictures.run(false, false)
    }
  }
  expect(asked.filter((url) => url.startsWith('p'))).toEqual(['p0'])
  expect(given).toContain('p0')
  expect(asked).toContain('t6')
  // The finger is still there, and rests
  clock.pass(149)
  expect(asked).not.toContain('p5')
  clock.pass(1)
  expect(asked.filter((url) => url.startsWith('p'))).toEqual(['p0', 'p5'])
  // A finger that rests is never quite still
  pictures.run(false, false)
  expect(given).not.toContain('p5')
  // It goes on, and the photo is another one
  pictures.run(false, true)
  expect(given).toContain('p5')
})

test('while the strip rushes by nothing is begun, and once it has arrived all is at once', () => {
  const { asked, clock, pictures } = make()
  pictures.run(true, true)
  pictures.need([{ by: 0, thumb: 't9', preview: 'p9' }], undefined, ['t9', 't10'])
  clock.pass(100)
  expect(asked).toEqual([])
  pictures.arrive()
  pictures.need(needs(20))
  expect(asked).toEqual(['t20', 'p20', 't21', 't19'])
})
