import { expect, test } from 'vitest'
import { createLooks } from './looks'

const key = 'minifoto.looks'

/** What a browser keeps, from what is there already. */
function storage(text?: string) {
  const all = new Map(text === undefined ? [] : [[key, text]])
  return {
    getItem: (name: string) => all.get(name) ?? null,
    setItem: (name: string, value: string) => void all.set(name, value),
    read: () => JSON.parse(all.get(key) ?? 'null') as unknown,
  }
}
const plain = { shape: 'square', dates: 'float', columns: {} }

test('to begin with there are squares, and dates that float', () => {
  const kept = storage()
  expect(createLooks(() => kept).use.getState()).toEqual(plain)
  // Nothing is kept that nobody chose
  expect(kept.read()).toBeNull()
})

test('what is chosen is there again', () => {
  const kept = storage()
  const { change, chooseColumns } = createLooks(() => kept)
  change({ shape: 'ratio' })
  change({ dates: 'split' })
  chooseColumns('narrow', 5)
  chooseColumns('wide', 9)
  const all = { shape: 'ratio', dates: 'split', columns: { narrow: 5, wide: 9 } }
  expect(kept.read()).toEqual(all)
  expect(createLooks(() => kept).use.getState()).toEqual(all)
})

test.each([
  ['', plain],
  ['{', plain],
  ['null', plain],
  ['[1]', plain],
  ['"ratio"', plain],
  ['{"shape":"round","dates":"split"}', { ...plain, dates: 'split' }],
  ['{"shape":"ratio","dates":7,"columns":3}', { ...plain, shape: 'ratio' }],
  ['{"columns":{"narrow":"5","wide":9}}', { ...plain, columns: { wide: 9 } }],
  ['{"columns":{"narrow":0,"wide":2.5}}', plain],
  ['{"columns":{"narrow":-3,"wide":1e999}}', plain],
  ['{"shape":"ratio","more":1}', { ...plain, shape: 'ratio' }],
])('of %s it takes what makes sense', (text, looks) => {
  expect(createLooks(() => storage(text)).use.getState()).toEqual(looks)
})

test('a browser that keeps nothing forgets, and all works until then', () => {
  const refuse = () => {
    throw new DOMException('no', 'SecurityError')
  }
  for (const kept of [refuse, () => ({ getItem: () => null, setItem: refuse })]) {
    const { use, change, chooseColumns } = createLooks(kept)
    change({ shape: 'ratio' })
    chooseColumns('wide', 3)
    expect(use.getState()).toEqual({ shape: 'ratio', dates: 'float', columns: { wide: 3 } })
  }
})

test('two tabs do not undo what the other one chose', () => {
  const kept = storage()
  const [one, other] = [createLooks(() => kept), createLooks(() => kept)]
  one.change({ shape: 'ratio' })
  other.change({ dates: 'split' })
  one.chooseColumns('narrow', 2)
  other.chooseColumns('wide', 12)
  expect(kept.read()).toEqual({ shape: 'ratio', dates: 'split', columns: { narrow: 2, wide: 12 } })
  // What is on the screen changes only where it was chosen
  expect(other.use.getState()).toEqual({ shape: 'square', dates: 'split', columns: { wide: 12 } })
})
