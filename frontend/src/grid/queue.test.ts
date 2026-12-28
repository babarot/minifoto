import { beforeEach, expect, test } from 'vitest'
import { createQueue, limits, type Queue } from './queue'

/** What was asked for and has no end yet, in the order it was. */
let going: Map<string, { begun(): void; end(ok: boolean): void }>
let asked: string[]
let given: string[]
let now: number
let timers: Set<{ at: number; run: () => void }>
let queue: Queue

beforeEach(() => {
  going = new Map()
  asked = []
  given = []
  now = 0
  timers = new Set()
  queue = createQueue(
    (url, on) => {
      asked.push(url)
      going.set(url, on)
      return () => {
        given.push(url)
        going.delete(url)
      }
    },
    {
      now: () => now,
      after(ms, run) {
        const timer = { at: now + ms, run }
        timers.add(timer)
        return () => void timers.delete(timer)
      },
    },
  )
})

function pass(ms: number) {
  const until = now + ms
  for (;;) {
    const [next] = [...timers].filter((t) => t.at <= until).toSorted((a, b) => a.at - b.at)
    if (!next) break
    timers.delete(next)
    now = next.at
    next.run()
  }
  now = until
}

function end(url: string, ok = true) {
  const on = going.get(url)
  if (!on) throw new Error(`${url} was not asked for`)
  going.delete(url)
  on.end(ok)
}

const names = (from: string, count: number) => Array.from({ length: count }, (_, i) => `${from}${i}`)

test('those on the screen are first, in order, and a few at once', () => {
  queue.want(names('near', 5), names('far', 5))
  expect(asked).toEqual(names('near', limits.atOnce))
  for (let i = 0; i < 10; i++) {
    expect(going.size).toBeLessThanOrEqual(limits.atOnce)
    end([...going.keys()][0] ?? '')
  }
  expect(asked).toEqual([...names('near', 5), ...names('far', 5)])
  expect(timers.size).toBe(0)
})

test('one that came is not asked for again while it is still in the list', () => {
  queue.want(['a', 'b'], [])
  end('a')
  end('b')
  expect(asked).toEqual(['a', 'b'])
})

test('one off the screen makes room for one on it', () => {
  queue.want([], names('far', 6))
  queue.want(['near'], names('far', 6))
  expect(given).toHaveLength(1)
  expect([...going.keys()]).toContain('near')
  expect(going.size).toBe(limits.atOnce)
})

test('one on the screen is not given up for another', () => {
  queue.want(names('near', 6), [])
  expect(given).toEqual([])
})

test('while photos rush by nothing is started, also when one ends', () => {
  queue.want(['a', 'b'], [], true)
  queue.want(['a', 'b', 'c'], [], false)
  end('a')
  expect(asked).toEqual(['a', 'b'])
  queue.want(['b', 'c'], [], true)
  expect(asked).toEqual(['a', 'b', 'c'])
})

test('one that is dropped is given up, and makes room', () => {
  queue.want(names('near', 5), [])
  queue.drop('near1')
  expect(given).toEqual(['near1'])
  expect([...going.keys()]).toEqual(['near0', 'near2', 'near3', 'near4'])
  queue.drop('never asked for')
})

test('an answer after it was given up says nothing', () => {
  queue.want(['a'], [])
  const on = going.get('a')
  queue.drop('a')
  on?.end(false)
  on?.begun()
  expect(timers.size).toBe(0)
  queue.want(['a'], [])
  expect(asked).toEqual(['a', 'a'])
})

test('without a word it is given up, and waited for longer each time', () => {
  queue.want(['a'], [])
  pass(limits.firstWord - 1)
  expect(given).toEqual([])
  pass(1)
  expect(given).toEqual(['a'])
  pass(limits.firstPause)
  expect(asked).toHaveLength(2)
  pass(limits.firstWord * 2 - 1)
  expect(given).toHaveLength(1)
  pass(1)
  expect(given).toHaveLength(2)
})

test('one that has begun may take its time, but not for ever', () => {
  queue.want(['a'], [])
  pass(limits.firstWord - 1)
  going.get('a')?.begun()
  pass(limits.wholeAnswer - 1)
  expect(given).toEqual([])
  pass(1)
  expect(given).toEqual(['a'])
})

test('one that fails is asked for again, less and less often', () => {
  queue.want(['a'], [])
  const at: number[] = []
  for (let i = 0; i < 9; i++) {
    at.push(now)
    end('a', false)
    while (!going.has('a')) pass(500)
  }
  const pauses = at.slice(1).map((t, i) => t - (at[i] ?? 0))
  expect(pauses.slice(0, 3)).toEqual([2000, 4000, 8000])
  expect(pauses.at(-1)).toBe(limits.lastPause)
})

test('those that never answer do not hold up the others on the screen', () => {
  const bad = names('bad', 8)
  const good = names('good', 20)
  queue.want([...bad, ...good], [])
  const came = new Set<string>()
  for (let i = 0; i < 400 && came.size < 20; i++) {
    for (const url of [...going.keys()].filter((u) => !u.startsWith('bad'))) {
      came.add(url)
      end(url)
    }
    pass(100)
  }
  expect(came.size).toBe(20)
  expect(now).toBeLessThan(15_000)
})

test('one on the screen that failed goes before one off it that did not', () => {
  queue.want(['near'], [])
  end('near', false)
  queue.want(['near'], names('far', 9))
  expect(going.size).toBe(limits.atOnce)
  pass(limits.firstPause)
  expect([...going.keys()]).toContain('near')
  expect(going.size).toBe(limits.atOnce)
})

test('stopped, it leaves nothing behind and forgets what failed', () => {
  queue.want(names('near', 6), [])
  end('near0', false)
  queue.stop()
  expect(going.size).toBe(0)
  expect(timers.size).toBe(0)
  pass(100_000)
  expect(asked).toHaveLength(5)
  queue.want(['near0'], [])
  expect(going.has('near0')).toBe(true)
})
