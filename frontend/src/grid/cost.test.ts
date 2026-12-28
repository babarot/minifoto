import { expect, test } from 'vitest'
import { layout, type Layout, type Options } from './layout'
import { madeUp } from './madeUp'

// What it costs to lay out 200,000 photos. The aim is 12 ms on a processor a
// quarter as fast as that of a laptop, which is measured by hand. Here it is
// the fastest of ten runs, which other work on the machine hardly changes. The
// machines of the CI differ among themselves, so the limit is far enough away
// that only a loss of another order reaches it.

const months = madeUp(200_000, 5475)

const limit = 40

const cases: [Partial<Options>, tries: 'at once' | 'again'][] = [
  [{ shape: 'square', dates: 'float' }, 'at once'],
  [{ shape: 'ratio', dates: 'split' }, 'at once'],
  [{ shape: 'ratio', dates: 'split', width: 1440, columns: 7 }, 'at once'],
  // Too high, so other numbers of columns are tried
  [{ shape: 'ratio', dates: 'split', width: 900, columns: 1 }, 'again'],
]

const bytesOf = (l: Layout) => Object.values(l).reduce<number>((sum, v) => sum + (ArrayBuffer.isView(v) ? v.byteLength : 0), 0)

test.each(cases)('%j, laid out %s', (some) => {
  const options: Options = { width: 390, columns: 3, shape: 'square', dates: 'float', top: 80, bottom: 100, ...some }
  let fastest = Infinity
  let last: Layout | undefined
  for (let i = 0; i < 10; i++) {
    const start = performance.now()
    last = layout(months, options)
    fastest = Math.min(fastest, performance.now() - start)
  }
  if (!last) throw new Error('nothing was laid out')
  expect(last.count).toBe(200_000)
  expect(fastest).toBeLessThan(limit)
  expect(bytesOf(last)).toBeLessThan(2_000_000)
})
