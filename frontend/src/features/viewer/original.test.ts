import { expect, test } from 'vitest'
import { Failed } from '@/api/client'
import { createOriginal, type Known } from './original'
import { madeUpClock } from './madeUpClock'
import type { Photo } from './photo'

const photoOf = (id: string, more: Partial<Photo> = {}): Photo => ({
  month: '2041-06', id, name: id, ratio: 1, taken: 0, city: '', isVideo: false, thumbhash: '', thumb: `t-${id}`, preview: `p-${id}`, ...more,
})
const jpeg: Known = { type: 'image/jpeg', width: 3000, height: 4000 }

/** Lets everything run that waits for a promise. */
const turn = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

const frame = {} as HTMLElement
/** Zoomed so far that the preview does not do any more. */
const close = { frame, needed: 3000, shown: 1440 }

function make() {
  const clock = madeUpClock()
  const asked: { id: string; signal: AbortSignal; answer(known: Known): void; fail(): void }[] = []
  const files: { url: string; signal: AbortSignal; begin(): void; answer(): void; fail(code?: string): void }[] = []
  /** What happened to each picture that was made of a file. */
  const drawn: { log: string[]; done(): void; fail(): void }[] = []
  const told = { known: 0, busy: [] as boolean[] }
  const original = createOriginal(
    {
      info: (id, signal) => new Promise((answer, fail) => asked.push({ id, signal, answer, fail: () => fail(new Failed('no_answer')) })),
      file: (url, begin, signal) =>
        new Promise((answer, fail) => files.push({ url, signal, begin, answer: () => answer({} as Blob), fail: (code = 'no_answer') => fail(new Failed(code)) })),
      draw() {
        const log: string[] = []
        const ready = new Promise<void>((done, fail) => drawn.push({ log, done, fail: () => fail(new Error('no picture')) }))
        return { ready, put: () => log.push('put'), show: (is) => log.push(is ? 'shown' : 'hidden'), drop: () => log.push('dropped') }
      },
    },
    clock,
    { known: () => told.known++, busy: () => told.busy.push(original.isReading()) },
  )
  /** Looks at a photo of which everything is known. */
  async function open(id: string, known = jpeg) {
    original.look(photoOf(id))
    original.ask()
    asked.at(-1)?.answer(known)
    await turn()
  }
  /** Reads the file of the photo that is looked at, and shows it. */
  async function read() {
    original.want(close)
    files.at(-1)?.begin()
    files.at(-1)?.answer()
    await turn()
    drawn.at(-1)?.done()
    await turn()
  }
  return { clock, asked, files, drawn, told, original, open, read }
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

test('the file is read once the preview does not do, and lies over it when all of it can be drawn', async () => {
  const { drawn, files, open, original, told } = make()
  await open('a')
  expect(told.known).toBe(1)
  original.want({ ...close, needed: 1440 })
  expect(files).toEqual([])
  original.want(close)
  original.want(close)
  expect(files.map(({ url }) => url)).toEqual(['api/photo/a/original'])
  expect(original.isReading()).toBe(true)
  files[0]?.begin()
  files[0]?.answer()
  await turn()
  expect(drawn[0]?.log).toEqual([])
  drawn[0]?.done()
  await turn()
  expect(drawn[0]?.log).toEqual(['put'])
  expect(told.busy).toEqual([true, false])
  original.want(close)
  expect(files).toHaveLength(1)
})

for (const [what, known, isRead] of [
  ['one that has no more pixels than the preview', { ...jpeg, width: 1080, height: 1440 }, false],
  ['one of unknown size', { ...jpeg, width: 0, height: 0 }, false],
  ['one of 64 million pixels', { ...jpeg, width: 8000, height: 8000 }, true],
  ['one of more', { ...jpeg, width: 8000, height: 8001 }, false],
  ['a PNG', { ...jpeg, type: 'image/png' }, true],
  ['a HEIC', { ...jpeg, type: 'image/heic' }, true],
  ['a raw file', { ...jpeg, type: 'image/dng' }, false],
  ['an SVG', { ...jpeg, type: 'image/svg+xml' }, false],
  ['one of no known type', { ...jpeg, type: 'application/octet-stream' }, false],
] as const) {
  test(`${what} is ${isRead ? '' : 'not '}read`, async () => {
    const { files, open, original } = make()
    await open('a', known)
    original.want(close)
    expect(files).toHaveLength(isRead ? 1 : 0)
  })
}

test('it is asked what is known first, when that is still to come', async () => {
  const { asked, files, original } = make()
  original.look(photoOf('a'))
  original.want(close)
  expect(asked).toHaveLength(1)
  expect(files).toEqual([])
})

test('a file that is not there is not asked for again, and one that did not come is', async () => {
  const { files, open, original } = make()
  await open('a')
  original.want(close)
  files[0]?.fail()
  await turn()
  expect(original.isReading()).toBe(false)
  original.want(close)
  expect(files).toHaveLength(2)
  files[1]?.fail('no_picture')
  await turn()
  original.want(close)
  await open('b')
  await open('a')
  original.want(close)
  expect(files).toHaveLength(2)
})

test('what the browser cannot draw is not read again, and nothing else of a type like HEIC', async () => {
  const { drawn, files, open, original } = make()
  const heic = { ...jpeg, type: 'image/heic' }
  for (const [id, known, count] of [
    ['a', jpeg, 1],
    ['b', jpeg, 2],
    ['c', heic, 3],
    ['d', heic, 3],
    ['e', jpeg, 4],
  ] as const) {
    await open(id, known)
    original.want(close)
    expect(files, id).toHaveLength(count)
    files.at(-1)?.answer()
    await turn()
    drawn.at(-1)?.fail()
    await turn()
    original.want(close)
    expect(files, id).toHaveLength(count)
  }
  expect(drawn.map(({ log }) => log)).toEqual(Array(4).fill(['dropped']))
})

test('it is given up when its answer does not begin, and not once it has', async () => {
  const { clock, files, open, original } = make()
  await open('a')
  original.want(close)
  clock.pass(10_000)
  expect(files[0]?.signal.aborted).toBe(true)
  expect(original.isReading()).toBe(false)
  original.want(close)
  files[1]?.begin()
  clock.pass(100_000)
  expect(files[1]?.signal.aborted).toBe(false)
})

for (const [what, stop] of [
  ['another photo', (original: ReturnType<typeof make>['original']) => original.look(photoOf('b'))],
  ['none', (original: ReturnType<typeof make>['original']) => original.look(undefined)],
  ['all of it', (original: ReturnType<typeof make>['original']) => original.rest()],
  ['a page that is hidden', (original: ReturnType<typeof make>['original']) => original.drop()],
] as const) {
  test(`it is given up for ${what}, whether its answer has begun, has come or is drawn`, async () => {
    for (const reached of ['asked', 'begun', 'come'] as const) {
      const { drawn, files, open, original } = make()
      await open('a')
      original.want(close)
      if (reached !== 'asked') files[0]?.begin()
      if (reached === 'come') files[0]?.answer()
      await turn()
      stop(original)
      expect(files[0]?.signal.aborted).toBe(true)
      expect(original.isReading()).toBe(false)
      drawn[0]?.done()
      await turn()
      expect(drawn.map(({ log }) => log)).toEqual(reached === 'come' ? [['dropped']] : [])
    }
  })
}

test('all of it seen again, it is hidden and kept, and shown when it is zoomed again', async () => {
  const { drawn, files, open, original, read } = make()
  await open('a')
  await read()
  original.rest()
  expect(drawn[0]?.log).toEqual(['put'])
  original.hide()
  original.hide()
  original.show()
  original.want(close)
  expect(drawn[0]?.log).toEqual(['put', 'hidden', 'shown'])
  expect(files).toHaveLength(1)
})

test('it goes when it is out of sight, or at once when it is hidden or nothing is looked at', async () => {
  const { drawn, open, original, read } = make()
  await open('a')
  await read()
  original.look(photoOf('b'))
  expect(drawn[0]?.log).toEqual(['put'])
  original.dropGone()
  expect(drawn[0]?.log).toEqual(['put', 'dropped'])

  await open('c')
  await read()
  original.hide()
  original.look(photoOf('d'))
  expect(drawn[1]?.log).toEqual(['put', 'hidden', 'dropped'])

  await open('e')
  await read()
  original.look(undefined)
  expect(drawn[2]?.log).toEqual(['put', 'dropped'])

  await open('f')
  await read()
  original.drop()
  expect(drawn[3]?.log).toEqual(['put', 'dropped'])
  original.want(close)
  expect(original.isReading()).toBe(true)
})

test('two are never open at once: the next one waits for one that is still being drawn, and for the last one to go', async () => {
  const { drawn, files, open, original, read } = make()
  await open('a')
  original.want(close)
  files[0]?.answer()
  await turn()
  // Given up, but the browser does not stop
  await open('b')
  original.want(close)
  files[1]?.answer()
  await turn()
  expect(drawn).toHaveLength(1)
  // Nor does one that is given up meanwhile let the one after it go ahead
  await open('c')
  original.want(close)
  files[2]?.answer()
  await turn()
  expect(drawn).toHaveLength(1)
  drawn[0]?.done()
  await turn()
  expect(drawn).toHaveLength(2)
  expect(drawn[0]?.log).toEqual(['dropped'])
  drawn[1]?.done()
  await turn()
  expect(drawn[1]?.log).toEqual(['put'])

  // Still on its way out of sight
  await open('d')
  original.want(close)
  files[3]?.answer()
  expect(drawn[1]?.log).toEqual(['put'])
  await turn()
  expect(drawn).toHaveLength(3)
  expect(drawn[1]?.log).toEqual(['put', 'dropped'])
  drawn[2]?.done()
  await turn()

  await open('e')
  await read()
  await open('f')
  await open('g')
  expect(drawn.map(({ log }) => log.at(-1))).toEqual(['dropped', 'dropped', 'dropped', 'dropped'])
})
