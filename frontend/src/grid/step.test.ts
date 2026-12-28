import { expect, test } from 'vitest'
import { layout, type Options } from './layout'
import { madeUp } from './madeUp'
import { stepFrom } from './step'

const options: Options = { width: 1440, columns: 7, shape: 'square', dates: 'float', top: 52, bottom: 100 }

test('a step is the next number of columns there can be, and none at the ends', () => {
  const few = madeUp(300, 30)
  const of = (more: Partial<Options>) => layout(few, { ...options, ...more })
  expect([stepFrom(of({}), 1), stepFrom(of({}), -1)]).toEqual([9, 5])
  expect([stepFrom(of({ columns: 16 }), 1), stepFrom(of({ columns: 16 }), -1)]).toEqual([undefined, 12])
  expect([stepFrom(of({ columns: 1 }), 1), stepFrom(of({ columns: 1 }), -1)]).toEqual([2, undefined])
  expect(stepFrom(of({ width: 390, columns: 9 }), 1)).toBeUndefined()
})

test.each([{}, { shape: 'ratio' }, { dates: 'split' }, { shape: 'ratio', dates: 'split' }, { width: 390 }] as Partial<Options>[])(
  'there is no step to fewer columns that would be too high: %j',
  (more) => {
    const many = madeUp(200_000, 3000)
    let l = layout(many, { ...options, ...more })
    // Down to where there is no other
    for (let next = stepFrom(l, -1); next !== undefined; next = stepFrom(l, -1)) {
      const after = layout(many, { ...options, ...more, columns: next })
      expect(after.columns).toBeLessThan(l.columns)
      l = after
    }
    expect(l.columns).toBeGreaterThan(1)
    expect(layout(many, { ...options, ...more, columns: 1 }).columns).toBe(l.columns)
  },
)
