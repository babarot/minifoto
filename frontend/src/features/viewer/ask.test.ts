import { expect, test } from 'vitest'
import { Failed } from '@/api/client'
import { createAsk } from './ask'
import { madeUpClock } from './madeUpClock'

const never = (_: string, signal?: AbortSignal) =>
  new Promise<void>((_done, reject) => signal?.addEventListener('abort', () => reject(new Error('given up'))))

test('a file that can be had has nothing against it', async () => {
  expect(await createAsk(async () => {}, madeUpClock())('a')).toBeUndefined()
})

test.each([
  ['no_picture', 'no_picture'],
  ['immich_failed', 'no_answer'],
  ['no_answer', 'no_answer'],
] as const)('%s is told as %s', async (code, why) => {
  const ask = createAsk(() => Promise.reject(new Failed(code)), madeUpClock())
  expect(await ask('a')).toBe(why)
})

test('without an answer it gives up, and the request ends', async () => {
  const clock = madeUpClock()
  const answer = createAsk(never, clock)('a')
  clock.pass(10_000)
  expect(await answer).toBe('no_answer')
})

test('whoever asked can give up as well', async () => {
  const stop = new AbortController()
  const answer = createAsk(never, madeUpClock())('a', stop.signal)
  stop.abort()
  expect(await answer).toBe('no_answer')
})
