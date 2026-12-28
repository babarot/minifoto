import { describe, expect, test } from 'vitest'
import type { Month, Skeleton } from '@/api/gen/server'
import { Failed, type ViewKey } from '@/api/client'
import type { ListChange } from './list'
import { createPhotos } from './photos'
import type { PhotoView } from './view'

type Made = { month: string; version: string; ids: string[]; days?: [number, number][] }

/** Months named down from 2039-12, each with one photo but for what is given. */
const months = (count: number, ids: (i: number) => string[] = (i) => [`p${i}`]): Made[] =>
  Array.from({ length: count }, (_, i) => ({
    month: `${2039 - Math.floor(i / 12)}-${String(12 - (i % 12)).padStart(2, '0')}`,
    version: 'v1',
    ids: ids(i),
  }))

const skeletonOf = (made: Made[], pictures = '0'): Skeleton => ({
  ready: true,
  pictures,
  months: made.map(({ month, version, ids, days }) => ({
    month,
    version,
    days: days ?? [[1, ids.length]],
    ratios: btoa('\x80'.repeat(ids.length)),
  })),
})

const contentOf = (ids: string[]): Month => ({
  ids,
  taken: ids.map(() => 0),
  ratios: ids.map(() => 1),
  thumbhashes: ids.map(() => 'AQID'),
  loved: ids.map(() => false),
  videos: ids.map(() => false),
  lengths: ids.map(() => 0),
  cities: ids.map(() => ''),
})

type Asked = {
  /** 'skeleton', or the month with its version. */
  what: string
  at: number
  open: boolean
  give(answer: unknown): Promise<void>
  fail(code: string): Promise<void>
}

/** Lets the promises that are settled run what waits for them. */
async function rest() {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

/** A store with a server and a clock that do only what the test says. */
function setUp() {
  let now = 0
  const timers = new Set<{ at: number; run: () => void }>()
  const asked: Asked[] = []
  let shown = true
  const pageListeners = new Set<() => void>()
  const server = { made: [] as Made[], pictures: '0' }

  const ask = <T>(what: string, signal: AbortSignal) =>
    new Promise<T>((resolve, reject) => {
      const one: Asked = {
        what,
        at: now,
        open: true,
        give: (answer) => ((one.open = false), resolve(answer as T), rest()),
        fail: (code) => ((one.open = false), reject(new Failed(code)), rest()),
      }
      asked.push(one)
      signal.addEventListener('abort', () => {
        one.open = false
        reject(signal.reason)
      })
    })

  const photos = createPhotos({
    read: {
      skeleton: (_key, signal) => ask('skeleton', signal),
      month: (_key, name, version, signal) => ask(`${name}/${version}`, signal),
    },
    clock: {
      now: () => now,
      after(ms, run) {
        const timer = { at: now + ms, run }
        timers.add(timer)
        return () => timers.delete(timer)
      },
    },
    page: {
      shown: () => shown,
      onChange(listener) {
        pageListeners.add(listener)
        return () => pageListeners.delete(listener)
      },
    },
  })

  const open = () => asked.filter((a) => a.open)
  const pass = async (ms: number) => {
    const end = now + ms
    for (;;) {
      const [next] = [...timers].filter((t) => t.at <= end).sort((a, b) => a.at - b.at)
      if (!next) break
      timers.delete(next)
      now = Math.max(now, next.at)
      next.run()
      await rest()
    }
    now = end
  }
  /** Answers one request as a server with these months does. */
  const answer = (one: Asked) => {
    if (one.what === 'skeleton') return one.give(skeletonOf(server.made, server.pictures))
    const found = server.made.find((m) => `${m.month}/${m.version}` === one.what)
    return found ? one.give(contentOf(found.ids)) : one.fail('old_version')
  }

  return {
    photos,
    server,
    asked,
    timers,
    pageListeners,
    open,
    pass,
    answer,
    /** What is asked for now and has no answer. */
    waiting: () => open().map((a) => a.what),
    /** The one open request for something. */
    the(what: string): Asked {
      const found = open().find((a) => a.what === what)
      if (!found) throw new Error(`${what} is not asked for, but ${open().map((a) => a.what)}`)
      return found
    },
    /** Answers everything until nothing is asked for any more. */
    async answerAll() {
      for (let one = open()[0]; one; one = open()[0]) await answer(one)
    },
    /** Passes time until something is so, or fails after two minutes. */
    async passUntil(so: () => boolean) {
      for (let i = 0; !so(); i++) {
        if (i === 1200) throw new Error(`still waits for ${open().map((a) => a.what)}`)
        await pass(100)
      }
    },
    async show(is: boolean) {
      shown = is
      for (const listener of [...pageListeners]) listener()
      await rest()
    },
  }
}

type World = ReturnType<typeof setUp>

/** Opens a view, and keeps what it tells. */
function watch(world: World, key: ViewKey = 'library') {
  const view = world.photos.view(key)
  const told = { state: 0, changes: [] as ListChange[], months: [] as (number | undefined)[] }
  const stops = [
    view.watch((change) => {
      told.state++
      if (change) told.changes.push(change)
    }),
    view.watchMonths((month) => told.months.push(month)),
  ]
  return { view, told, close: () => stops.forEach((stop) => stop()) }
}

/** A view that has its skeleton, with its months still to come. */
async function opened(made: Made[], look?: [number, number]) {
  const world = setUp()
  world.server.made = made
  const seen = watch(world)
  let looked = false
  const stopLooking = seen.view.watch(() => {
    if (look && !looked) seen.view.look(...look)
    looked = true
  })
  await world.the('skeleton').give(skeletonOf(made))
  await world.pass(0)
  stopLooking()
  return { world, ...seen }
}

/** A view that has read everything. */
async function loaded(made: Made[], look: [number, number] = [0, 0]) {
  const all = await opened(made, look)
  await all.world.answerAll()
  all.world.asked.length = 0
  all.told.state = 0
  all.told.changes.length = all.told.months.length = 0
  return all
}

const change = (made: Made[], i: number, ids?: string[]): Made[] =>
  made.map((m, k) => (k === i ? { ...m, version: `${m.version}+`, ids: ids ?? m.ids } : m))

const names = (made: Made[], ...at: number[]) => at.map((i) => `${made[i]?.month}/${made[i]?.version}`)
const idAt = (view: PhotoView, index: number) => {
  const { list } = view.state()
  const month = list?.starts.findLastIndex((start) => start <= index) ?? 0
  return view.photos(month)?.id(index - (list?.starts[month] ?? 0))
}

describe('the order of reading', () => {
  test('is what is in sight, the older and the newer month next to it, and then the rest from the latest', async () => {
    const made = months(8)
    const { world } = await opened(made, [3, 4])
    // The newest was begun before anyone said what is in sight, and gives way
    expect(world.waiting()).toEqual(names(made, 3, 4))
    const order: string[] = []
    for (let one = world.open()[0]; one; one = world.open()[0]) {
      order.push(one.what)
      await world.answer(one)
    }
    expect(order).toEqual(names(made, 3, 4, 5, 2, 0, 1, 6, 7))
  })

  test('has two requests at once near the sight, and one for the rest', async () => {
    const made = months(12)
    const { world } = await opened(made, [2, 8])
    let most = 0
    while (world.open().length > 0) {
      const [first] = world.open()
      const near = world.waiting().filter((w) => names(made, 1, 2, 3, 4, 5, 6, 7, 8, 9).includes(w))
      most = Math.max(most, world.open().length)
      if (near.length === 0) expect(world.open()).toHaveLength(1)
      if (first) await world.answer(first)
    }
    expect(most).toBe(2)
  })

  test('follows the sight, and gives up only what makes room for it', async () => {
    const made = months(20)
    const { world, view } = await opened(made)
    view.look(5, 5)
    await world.pass(0)
    expect(world.waiting()).toEqual(names(made, 5, 6))
    view.look(15, 15)
    await world.pass(100)
    expect(world.waiting()).toEqual(names(made, 15, 16))
    for (const name of names(made, 15, 16)) await world.answer(world.the(name))
    expect(world.waiting()).toEqual(names(made, 14))
    await world.answerAll()
    expect(made.every((_, i) => view.photos(i))).toBe(true)
  })

  test('lets a request finish that is not in the way', async () => {
    const made = months(6)
    const { world, view } = await opened(made, [0, 0])
    for (const name of names(made, 0, 1, 2, 3)) await world.answer(world.the(name))
    const far = world.the(names(made, 4)[0] ?? '')
    view.look(1, 1)
    await world.pass(100)
    expect(world.open()).toEqual([far])
  })

  test('knows the sight by its months, so a list that comes right after look changes nothing', async () => {
    const all = months(10)
    const { world, view } = await loaded(all.slice(1), [0, 0])
    world.server.made = all.map((m) => ({ ...m, version: 'v2' }))
    await world.show(false)
    await world.show(true)
    view.look(5, 5)
    await world.answer(world.the('skeleton'))
    expect(world.waiting()).toEqual(names(world.server.made, 6, 7))
    await world.pass(100)
    expect(world.waiting()).toEqual(names(world.server.made, 6, 7))
  })

  test('looks at a sight that keeps moving ten times a second, and always at the last one', async () => {
    const made = months(100)
    const { world, view } = await opened(made)
    await world.pass(1000)
    world.asked.length = 0
    for (let frame = 0; frame < 60; frame++) {
      view.look(frame, frame)
      await world.pass(16)
    }
    expect(world.asked.length).toBeLessThanOrEqual(2 * 11)
    await world.pass(100)
    expect(world.waiting()).toContain(names(made, 59)[0])
  })
})

test('200,000 photos are read in that order, each month once, and later only the months that changed', async () => {
  let n = 0
  const made = months(180, (i) => Array.from({ length: i < 20 ? 1112 : 1111 }, () => `p${n++}`))
  expect(n).toBeGreaterThanOrEqual(199_980)
  const sight = 90 * 1111
  const { world, view, told } = await opened(made, [sight, sight])
  const middle = view.state().list?.bones.findIndex((_, i) => (view.state().list?.starts[i + 1] ?? 0) > sight) ?? 0
  const first = world.asked.length
  const order: string[] = []
  for (let one = world.open()[0]; one; one = world.open()[0]) {
    order.push(one.what)
    await world.answer(one)
  }
  const near = [middle, middle + 1, middle - 1]
  const others = made.map((_, i) => i).filter((i) => !near.includes(i))
  expect(order).toEqual(names(made, ...near, ...others))
  expect(world.asked.length - first).toBe(178)
  expect(view.state().list?.count).toBe(n)
  expect(idAt(view, 123_456)).toBe('p123456')

  world.asked.length = told.state = 0
  world.server.made = change(change(made, 7), 170)
  await world.show(false)
  await world.show(true)
  await world.answerAll()
  expect(world.asked.map((a) => a.what)).toEqual(['skeleton', ...names(world.server.made, 7, 170)])
  expect(told.state).toBe(1)
  expect(made.every((_, i) => view.photos(i))).toBe(true)
})

describe('a skeleton that is read again', () => {
  test('is no news when nothing changed', async () => {
    const { world, view, told } = await loaded(months(4))
    const before = view.state()
    await world.show(false)
    await world.show(true)
    await world.answerAll()
    expect(world.asked.map((a) => a.what)).toEqual(['skeleton'])
    expect(view.state()).toBe(before)
    expect(told).toEqual({ state: 0, changes: [], months: [] })
  })

  test('is shown once the months in sight are there, and has the same photo at its new index', async () => {
    const made = months(4, (i) => [`a${i}`, `b${i}`, `c${i}`])
    const { world, view, told } = await loaded(made, [3, 4])
    const before = view.state().list
    world.server.made = change(change(made, 0, ['new', 'a0', 'b0', 'c0']), 1, ['x', 'c1', 'a1'])
    await world.show(false)
    await world.show(true)
    await world.answer(world.the('skeleton'))
    expect(view.state().list).toBe(before)
    expect(idAt(view, 3)).toBe('a1')
    expect(told.state).toBe(0)
    expect(world.waiting()[0]).toBe(names(world.server.made, 1)[0])
    await world.answerAll()

    expect(told.changes).toHaveLength(1)
    // Those who read a month by its place have to look again
    expect(told.months).toContain(undefined)
    const [moved] = told.changes
    expect(moved?.from).toBe(before)
    expect(moved?.to).toBe(view.state().list)
    // The month in sight: by ID. b1 is gone
    expect([3, 4, 5].map((i) => moved?.place(i))).toEqual([6, undefined, 5])
    // Months that did not change
    expect([6, 11].map((i) => moved?.place(i))).toEqual([7, 12])
    expect([-1, 12].map((i) => moved?.place(i))).toEqual([undefined, undefined])
  })

  test('has no certain index for a photo of a month that was not read, or is gone', async () => {
    const made = months(5)
    const { world, view, told } = await opened(made, [0, 0])
    for (const name of names(made, 0, 1)) await world.answer(world.the(name))
    world.server.made = change(made, 3).filter((_, i) => i !== 4)
    await world.show(false)
    await world.show(true)
    await world.answer(world.the('skeleton'))
    expect(told.changes.at(-1)?.to).toBe(view.state().list)
    expect([0, 1, 2, 3, 4].map((i) => told.changes.at(-1)?.place(i))).toEqual([0, 1, 2, undefined, undefined])
  })

  test('waits at the top for the latest month, and not for the others that are new', async () => {
    const all = months(40)
    const { world, view } = await loaded(all.slice(38), [0, 0])
    world.server.made = all
    await world.show(false)
    await world.show(true)
    await world.answer(world.the('skeleton'))
    expect(view.state().list?.count).toBe(2)
    await world.answer(world.the(names(all, 0)[0] ?? ''))
    expect(view.state().list?.count).toBe(40)
  })

  test('does not wait for months that are new between those in sight', async () => {
    const all = months(6)
    const { world, view } = await loaded([all[1], all[4]].flatMap((m) => m ?? []), [0, 1])
    world.server.made = all.slice(1)
    await world.show(false)
    await world.show(true)
    await world.answer(world.the('skeleton'))
    expect(view.state().list?.count).toBe(5)
    expect(world.waiting()).toEqual(names(all, 2, 3))
  })

  test('goes before the months, and gives up those in a version that is no more', async () => {
    const made = months(6)
    const { world, view } = await opened(made, [2, 2])
    world.server.made = change(change(made, 2), 3)
    await world.the(names(made, 2)[0] ?? '').fail('old_version')
    expect(world.waiting()).toEqual([names(made, 3)[0], 'skeleton'])
    view.look(5, 5)
    await world.pass(100)
    expect(world.waiting()).toEqual([names(made, 3)[0], 'skeleton'])
    await world.answer(world.the('skeleton'))
    expect(world.waiting()).toEqual(names(world.server.made, 5, 4))
  })

  test('gives up a month that is gone, though nothing else needs the room', async () => {
    const made = months(2)
    const { world } = await opened(made, [0, 0])
    world.server.made = change(made, 0).slice(0, 1)
    await world.the(names(made, 0)[0] ?? '').fail('old_version')
    await world.answer(world.the('skeleton'))
    expect(world.waiting()).toEqual(names(world.server.made, 0))
  })

  test('is shown at once when what was in sight is gone', async () => {
    const made = months(5)
    const { world, view } = await loaded(made, [2, 2])
    world.server.made = made.filter((_, i) => i !== 2)
    await world.show(false)
    await world.show(true)
    await world.answer(world.the('skeleton'))
    expect(view.state().list?.count).toBe(4)
  })

  test('is shown when the sight moves to months that are there', async () => {
    const made = months(6)
    const { world, view } = await loaded(made, [1, 1])
    world.server.made = change(made, 1)
    await world.show(false)
    await world.show(true)
    await world.answer(world.the('skeleton'))
    expect(view.state().list?.bones[1]?.version).toBe('v1')
    view.look(4, 4)
    await world.pass(100)
    expect(view.state().list?.bones[1]?.version).toBe('v1+')
  })

  test('gives way to a newer one, and to the old one when that is back', async () => {
    const made = months(4)
    const { world, view, told } = await loaded(made, [1, 1])
    const before = view.state()
    const again = async (next: Made[]) => {
      world.server.made = next
      await world.show(false)
      await world.show(true)
      await world.answer(world.the('skeleton'))
    }
    await again(change(made, 1))
    await again(change(change(made, 1), 1, ['z']))
    expect(world.waiting()).toEqual([`${made[1]?.month}/v1++`])
    await again(made)
    expect(world.waiting()).toEqual([])
    expect(view.state()).toBe(before)
    expect(told.state).toBe(0)
  })

  test('shows the first photos at once', async () => {
    const { world, view } = await opened([])
    view.look(0, 0)
    world.server.made = months(3)
    await world.show(false)
    await world.show(true)
    await world.answer(world.the('skeleton'))
    expect(view.state().list?.count).toBe(3)
  })

  test('changes the pictures without reading a month', async () => {
    const { world, view, told } = await loaded(months(2))
    expect(view.picture('thumb', 1)).toBe('api/photo/p1/thumb?v=0-AQID')
    world.server.pictures = '1'
    await world.show(false)
    await world.show(true)
    await world.answerAll()
    expect(world.asked.map((a) => a.what)).toEqual(['skeleton'])
    expect(told.changes).toHaveLength(1)
    expect(view.picture('thumb', 1)).toBe('api/photo/p1/thumb?v=1-AQID')
  })
})

describe('a list that is not there yet', () => {
  test('is asked for every three seconds, and is not one without photos', async () => {
    const world = setUp()
    const { view } = watch(world)
    expect(view.state()).toEqual({ list: undefined, waiting: false, trouble: undefined })
    for (let i = 0; i < 5; i++) {
      await world.the('skeleton').give(undefined)
      expect(view.state()).toEqual({ list: undefined, waiting: true, trouble: undefined })
      await world.pass(2999)
      expect(world.waiting()).toEqual([])
      await world.pass(1)
    }
    await world.the('skeleton').give(skeletonOf([]))
    expect(view.state()).toMatchObject({ list: { count: 0 }, waiting: false })
    await world.pass(60_000)
    expect(world.waiting()).toEqual([])
  })

  test('does not take away the one that is there, whose months are left alone', async () => {
    const { world, view, told } = await opened(months(4))
    await world.show(false)
    await world.show(true)
    await world.the('skeleton').give(undefined)
    expect(view.state()).toMatchObject({ list: { count: 4 }, waiting: false })
    expect(world.waiting()).toEqual([])
    await world.pass(3000)
    expect(world.waiting()).toEqual(['skeleton'])
    expect(told.state).toBe(1)
  })
})

describe('failing', () => {
  /** How many requests there are in a minute when all are answered at once by reply. */
  async function inAMinute(world: World, reply: (one: Asked) => Promise<void>) {
    const from = world.asked.length
    for (let t = 0; t < 600; t++) {
      for (let one = world.open()[0]; one; one = world.open()[0]) await reply(one)
      await world.pass(100)
    }
    return world.asked.slice(from)
  }

  test('of the first skeleton is told after three times, with ever longer waits', async () => {
    const world = setUp()
    const { view } = watch(world)
    const at: number[] = []
    for (const wait of [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000]) {
      const one = world.the('skeleton')
      at.push(one.at)
      expect(view.state().trouble).toBe(at.length > 3 ? 'no_answer' : undefined)
      await one.fail('no_answer')
      await world.pass(wait)
    }
    expect(at).toEqual([0, 1000, 3000, 7000, 15_000, 31_000, 61_000])
    await world.the('skeleton').give(skeletonOf([]))
    expect(view.state().trouble).toBeUndefined()
  })

  test('of a skeleton is not told while there is one, and the months are read meanwhile', async () => {
    const { world, view } = await opened(months(3), [0, 0])
    await world.show(false)
    await world.show(true)
    for (let i = 0; i < 4; i++) {
      await world.the('skeleton').fail('no_answer')
      for (const one of world.open()) await world.answer(one)
      await world.pass(1000 * 2 ** i)
    }
    expect(view.photos(0)).toBeDefined()
    expect(view.state().trouble).toBeUndefined()
  })

  test('of a view there is none of is told at once and not tried again, until the page is back', async () => {
    const world = setUp()
    const { view } = watch(world, 'area:0,0,0,0')
    await world.the('skeleton').fail('no_such_view')
    expect(view.state().trouble).toBe('no_such_view')
    await world.pass(600_000)
    expect(world.asked).toHaveLength(1)
    await world.show(false)
    await world.show(true)
    expect(world.waiting()).toEqual(['skeleton'])
  })

  test('of one month does not hold up the others, and is told when it is in sight', async () => {
    const made = months(30)
    const [bad = ''] = names(made, 0)
    const { world, view } = await opened(made, [0, 0])
    const asked = await inAMinute(world, (one) => (one.what === bad ? one.fail('immich_failed') : world.answer(one)))
    const at = [0, ...asked.filter((a) => a.what === bad).map((a) => a.at)]
    // The waits get longer although the others go well in between
    expect(at.length).toBeLessThanOrEqual(8)
    expect(made.slice(1).every((_, i) => view.photos(i + 1))).toBe(true)
    expect(view.state().trouble).toBe('immich_failed')
    view.look(5, 5)
    await world.pass(100)
    expect(view.state().trouble).toBeUndefined()
    view.look(0, 0)
    await world.pass(100)
    expect(view.state().trouble).toBe('immich_failed')
    await world.passUntil(() => world.waiting().includes(bad))
    await world.answer(world.the(bad))
    expect(view.state().trouble).toBeUndefined()
  })

  test.each([0, 20])('of two months neither holds up the others, nor is hurried by them, with month %i in sight', async (at) => {
    const made = months(40)
    const bad = names(made, 0, 1)
    const { world, view } = await opened(made, [at, at])
    const asked = await inAMinute(world, (one) => (bad.includes(one.what) ? one.fail('immich_failed') : world.answer(one)))
    expect(made.map((_, i) => i).filter((i) => !view.photos(i))).toEqual([0, 1])
    for (const name of bad) expect(asked.filter((a) => a.what === name).length).toBeLessThanOrEqual(8)
  })

  test('of one month alone, however often, keeps its wait when another is read', async () => {
    const made = months(2)
    const [bad = '', other = ''] = names(made, 0, 1)
    const { world } = await opened(made, [0, 0])
    for (const wait of [1000, 2000, 4000, 0]) {
      await world.the(bad).fail('no_answer')
      await world.pass(wait)
    }
    await world.answer(world.the(other))
    await world.pass(7999)
    expect(world.waiting()).not.toContain(bad)
    await world.pass(1)
    expect(world.waiting()).toContain(bad)
  })

  test('does not have a new sight wait for months elsewhere that get no answer', async () => {
    const made = months(60)
    const { world, view } = await opened(made, [0, 1])
    for (const name of names(made, 0, 1)) await world.the(name).fail('no_answer')
    // Months out of sight take both places, and nothing comes of them
    await world.passUntil(() => world.open().length === 2)
    view.look(40, 40)
    await world.pass(100)
    expect(world.waiting()).toContain(names(made, 40)[0])
    expect(world.open()).toHaveLength(2)
  })

  test('of everything asks for few months, and is over for the sight as soon as the server is back', async () => {
    const made = months(100)
    const { world, view } = await opened(made, [50, 50])
    const asked = await inAMinute(world, (one) => one.fail('no_answer'))
    expect(asked.length).toBeLessThanOrEqual(10)
    expect(view.state().trouble).toBe('no_answer')
    await world.passUntil(() => world.open().length > 0)
    // One of the others is there first, and then the one in sight does not wait
    const [sight = ''] = names(made, 50)
    if (world.waiting().includes(sight)) await world.the(sight).fail('no_answer')
    await world.passUntil(() => world.waiting().some((w) => w !== sight))
    for (const one of world.open()) if (one.what !== sight) await world.answer(one)
    expect(world.waiting()).toContain(sight)
    await world.answerAll()
    expect(view.photos(50)).toBeDefined()
    expect(view.state().trouble).toBeUndefined()
  })

  test('is what no answer for 20 seconds is, told at once', async () => {
    const made = months(1)
    const world = setUp()
    const { view } = watch(world)
    view.watch(() => view.look(0, 0))
    await world.pass(19_999)
    expect(view.state().trouble).toBeUndefined()
    await world.pass(1)
    expect(view.state().trouble).toBe('no_answer')
    expect(world.waiting()).toEqual([])
    await world.pass(1000)
    await world.the('skeleton').give(skeletonOf(made))
    expect(view.state().trouble).toBeUndefined()
    await world.pass(20_000)
    expect(view.state().trouble).toBe('no_answer')
  })

  test('is what a month with another number of photos is, which is never shown', async () => {
    const { world, view } = await opened(months(1), [0, 0])
    await world.the(names(months(1), 0)[0] ?? '').give(contentOf(['p0', 'p1']))
    expect(view.photos(0)).toBeUndefined()
    await world.pass(1000)
    expect(world.waiting()).toEqual(names(months(1), 0))
  })
})

describe('an old version', () => {
  test('twice with no month read in between holds back every month, but not one that is on its way', async () => {
    const made = months(8)
    const [bad = '', next = ''] = names(made, 0, 1)
    const { world } = await opened(made, [0, 0])
    await world.the(bad).fail('old_version')
    await world.answer(world.the('skeleton'))
    await world.the(bad).fail('old_version')
    expect(world.waiting()).toEqual([next])
    await world.answer(world.the(next))
    await world.pass(999)
    expect(world.waiting()).toEqual([])
    await world.pass(1)
    await world.answer(world.the('skeleton'))
    expect(world.waiting()).toContain(bad)
  })

  test('is not asked for while the skeleton fails, though the others are', async () => {
    const made = months(8)
    const [bad = ''] = names(made, 0)
    const { world } = await opened(made, [0, 0])
    await world.the(bad).fail('old_version')
    await world.the('skeleton').fail('no_answer')
    const from = world.asked.length
    for (let t = 0; t < 9; t++) {
      for (const one of world.open()) await world.answer(one)
      await world.pass(100)
    }
    const during = world.asked.slice(from).map((a) => a.what)
    expect(during).not.toContain(bad)
    expect(during.length).toBeGreaterThan(3)
    await world.pass(100)
    await world.answer(world.the('skeleton'))
    expect(world.waiting()).toContain(bad)
  })

  test('has the skeleton read again, and then the month in its new version', async () => {
    const made = months(3)
    const { world, view } = await opened(made, [1, 1])
    world.server.made = change(made, 1)
    await world.the(names(made, 1)[0] ?? '').fail('old_version')
    expect(world.waiting()).toContain('skeleton')
    await world.answerAll()
    expect(world.asked.filter((a) => a.what === 'skeleton')).toHaveLength(2)
    expect(view.photos(1)?.id(0)).toBe('p1')
    expect(view.state().trouble).toBeUndefined()
  })

  test('that stays is asked for ever less often, while the others are read', async () => {
    const made = months(30)
    const [bad = ''] = names(made, 0)
    const { world, view } = await opened(made, [0, 0])
    for (let t = 0; t < 600; t++) {
      for (let one = world.open()[0]; one; one = world.open()[0]) {
        await (one.what === bad ? one.fail('old_version') : world.answer(one))
      }
      await world.pass(100)
    }
    expect(world.asked.filter((a) => a.what === 'skeleton').length).toBeLessThanOrEqual(9)
    // More than once, or a skeleton that did not change would leave it unread
    const tries = world.asked.filter((a) => a.what === bad).length
    expect(tries).toBeGreaterThan(3)
    expect(tries).toBeLessThanOrEqual(9)
    expect(made.slice(1).every((_, i) => view.photos(i + 1))).toBe(true)
  })

  test.each([
    [0, [0]],
    [0, [0, 1]],
    [20, [0]],
    [20, [0, 1]],
  ])('that stays does not hold up the others, with %i in sight and of %j', async (at, stay) => {
    const made = months(30)
    const bad = names(made, ...stay)
    const { world, view } = await opened(made, [at, at])
    for (let t = 0; t < 600; t++) {
      for (let one = world.open()[0]; one; one = world.open()[0]) {
        await (bad.includes(one.what) ? one.fail('old_version') : world.answer(one))
      }
      await world.pass(100)
    }
    expect(made.map((_, i) => i).filter((i) => !view.photos(i))).toEqual(stay)
  })

  test('of every month does not make a storm', async () => {
    const { world } = await opened(months(180), [90, 90])
    for (let t = 0; t < 600; t++) {
      for (let one = world.open()[0]; one; one = world.open()[0]) {
        await (one.what === 'skeleton' ? world.answer(one) : one.fail('old_version'))
      }
      await world.pass(100)
    }
    expect(world.asked.filter((a) => a.what === 'skeleton').length).toBeLessThanOrEqual(9)
    expect(world.asked.length).toBeLessThanOrEqual(30)
    // It is over when the server is whole again
    await world.passUntil(() => world.open().length > 0)
    await world.answerAll()
    expect(world.asked.length).toBeGreaterThan(180)
  })
})

describe('a view works', () => {
  test('only while someone watches it', async () => {
    const world = setUp()
    const view = world.photos.view('library')
    await world.pass(1000)
    expect(world.asked).toEqual([])
    const stop = view.watch(() => {})
    world.server.made = months(5)
    await world.answer(world.the('skeleton'))
    expect(world.open()).toHaveLength(1)
    stop()
    await world.pass(0)
    expect(world.open()).toEqual([])
    expect(world.timers.size).toBe(0)
    expect(world.pageListeners.size).toBe(0)
    // What it has stays, and is looked at again
    expect(view.state().list?.count).toBe(5)
    view.watchMonths(() => {})
    expect(world.waiting()).toEqual(['skeleton'])
  })

  test('on when the one who stops is back at once, as React does it', async () => {
    const world = setUp()
    const { watch: subscribe } = world.photos.view('library')
    subscribe(() => {})()
    subscribe(() => {})
    await world.pass(0)
    expect(world.asked).toHaveLength(1)
    expect(world.open()).toHaveLength(1)
  })

  test('only while the page is shown', async () => {
    const { world } = await opened(months(5))
    await world.show(false)
    expect(world.open()).toEqual([])
    expect(world.timers.size).toBe(0)
    await world.pass(60_000)
    await world.show(true)
    expect(world.waiting()).toEqual(['skeleton'])
  })

  test('without the waits of before when the page is back', async () => {
    const made = months(1)
    const { world } = await opened(made, [0, 0])
    for (const wait of [1000, 2000, 4000]) {
      await world.the(names(made, 0)[0] ?? '').fail('no_answer')
      await world.pass(wait)
    }
    await world.the(names(made, 0)[0] ?? '').fail('no_answer')
    world.server.made = made
    await world.show(false)
    await world.show(true)
    await world.answer(world.the('skeleton'))
    expect(world.waiting()).toEqual(names(made, 0))
  })

  test('from the top again after it was closed', async () => {
    const made = months(9)
    const { world, view, close } = await opened(made, [6, 6])
    close()
    await world.pass(0)
    view.watch(() => {})
    await world.answer(world.the('skeleton'))
    expect(world.waiting()).toEqual(names(made, 0))
  })

  test('without an answer that comes after it was given up', async () => {
    const { world, view, told } = await opened(months(2), [0, 0])
    const late = world.the(names(months(2), 0)[0] ?? '')
    told.months.length = 0
    // Both at once: the answer is there, but the view has stopped
    const given = late.give(contentOf(['p0']))
    void world.show(false)
    await given
    expect(view.photos(0)).toBeUndefined()
    expect(told.months).toEqual([])
  })

  test('and is kept for a while after it was closed: the library, and the last three others', async () => {
    const world = setUp()
    const keys = ['library', 'loved', 'video', 'recent', 'place:Ostmere'] as const
    const views: PhotoView[] = []
    for (const key of keys) {
      const { view, close } = watch(world, key)
      views.push(view)
      close()
      await world.pass(0)
    }
    expect(keys.map((key, i) => world.photos.view(key) === views[i])).toEqual([true, false, true, true, true])
  })
})

describe('what is told', () => {
  test('may have a listener watch, stop another and look', async () => {
    const world = setUp()
    world.server.made = months(4)
    const view = world.photos.view('library')
    let added = 0
    let stopOther = () => {}
    let stopAdded: (() => void) | undefined
    const stop = view.watch(() => {
      stopOther()
      stopAdded ??= view.watch(() => added++)
      view.look(0, 0)
    })
    stopOther = view.watch(() => {})
    await world.answer(world.the('skeleton'))
    await world.pass(0)
    await world.answerAll()
    expect(view.photos(3)).toBeDefined()
    expect(added).toBe(0)
    stop()
    stopAdded?.()
    await world.pass(0)
    expect([world.timers.size, world.pageListeners.size]).toEqual([0, 0])
  })

  test('of a month that came in is only that month', async () => {
    const made = months(3)
    const { world, view, told } = await opened(made)
    const before = view.state()
    const state = told.state
    await world.answerAll()
    expect(told.state).toBe(state)
    expect(told.months).toEqual([0, 1, 2])
    expect(view.state()).toBe(before)
  })

  test('is never told from within look', async () => {
    const made = months(6)
    const { world, view, told } = await loaded(made, [1, 1])
    world.server.made = change(made, 1)
    await world.show(false)
    await world.show(true)
    await world.answer(world.the('skeleton'))
    view.look(4, 4)
    expect(told.state).toBe(0)
    await world.pass(100)
    expect(told.state).toBe(1)
  })
})
