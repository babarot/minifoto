import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { strayWords } from './words'

const src = fileURLToPath(new URL('../src/', import.meta.url))

test('the words on the screen are all in messages', () => {
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))
  expect(files.length).toBeGreaterThan(5)
  expect(files.flatMap((f) => strayWords(f, readFileSync(src + f, 'utf8')))).toEqual([])
})

test.each([
  ['Japanese', `const x = '\u5730\u56f3'`],
  ['text', `const x = <h1>Library</h1>`],
  ['text in braces', `const x = <h1>{'Library'}</h1>`],
  ['text in a fragment', `const x = <>{'Library'}</>`],
  ['text added to a number', `const x = <p>{n + ' photos'}</p>`],
  ['a label given to a component', `const x = <Button label="Save" />`],
  ['one of two texts', `const x = <h1>{open ? words.a : 'Closed'}</h1>`],
  ['text around a number', 'const x = <p>{`${n} photos`}</p>'],
  ['a name for a screen reader', `const x = <div aria-label="Map" />`],
])('finds %s', (_, code) => {
  expect(strayWords('ui/X.tsx', code)).toHaveLength(1)
})

test('lets words of messages and names for the code be', () => {
  const code = `const x = <a className="wide" role="region" aria-label={words.map}>{words.library} · {n}</a>`
  expect(strayWords('ui/X.tsx', code)).toEqual([])
})
