import { expect, test } from 'vitest'
import type { Why } from './ask'
import { madeUpClock } from './madeUpClock'
import { createSaver } from './save'

/** A saver whose server answers when it is told to. */
function made() {
  const clock = madeUpClock()
  const asked: { url: string; answer(why?: Why): Promise<void> }[] = []
  const saved: string[] = []
  const saver = createSaver(
    (url) =>
      new Promise((done) =>
        asked.push({
          url,
          answer: async (why) => {
            done(why)
            for (let i = 0; i < 5; i++) await Promise.resolve()
          },
        }),
      ),
    (url) => saved.push(url),
    clock,
  )
  saver.look('a')
  return { clock, asked, saved, saver }
}

test('a file is saved once it is known to be there', async () => {
  const { asked, saved, saver } = made()
  saver.save('a')
  expect(saved).toEqual([])
  await asked[0]?.answer()
  expect(saved).toEqual(['api/photo/a/download'])
  expect(saver.state().failed).toBeUndefined()
})

test.each(['no_picture', 'no_answer'] as const)('one that cannot be had is not saved: %s', async (why) => {
  const { clock, asked, saved, saver } = made()
  saver.save('a')
  await asked[0]?.answer(why)
  expect(saved).toEqual([])
  expect(saver.state().failed).toEqual({ id: 'a', why })
  // Pressed again, it says nothing until it is known anew
  clock.pass(1000)
  await expect.poll(() => saver.state().busy).toEqual([])
  saver.save('a')
  expect(saver.state().failed).toBeUndefined()
  await asked[1]?.answer()
  expect(saved).toHaveLength(1)
})

test('pressed twice it is saved once, however soon the answer is there', async () => {
  const { clock, asked, saved, saver } = made()
  saver.save('a')
  saver.save('a')
  await asked[0]?.answer()
  clock.pass(999)
  saver.save('a')
  expect(asked).toHaveLength(1)
  expect(saver.state().busy).toEqual(['a'])
  clock.pass(1)
  await expect.poll(() => saver.state().busy).toEqual([])
  saver.save('a')
  await asked[1]?.answer()
  expect(saved).toHaveLength(2)
})

test('pressed again while the answer takes long, it is still saved once', () => {
  const { clock, asked, saver } = made()
  saver.save('a')
  clock.pass(5000)
  saver.save('a')
  expect(asked).toHaveLength(1)
})

test('another photo does not wait for the first one', async () => {
  const { asked, saved, saver } = made()
  saver.save('a')
  saver.save('b')
  await asked[1]?.answer()
  expect(saved).toEqual(['api/photo/b/download'])
  await asked[0]?.answer()
  expect(saved).toEqual(['api/photo/b/download', 'api/photo/a/download'])
})

test('what has failed is forgotten once another photo is looked at', async () => {
  const { asked, saver } = made()
  saver.save('a')
  await asked[0]?.answer('no_answer')
  saver.look('a')
  expect(saver.state().failed).toBeDefined()
  saver.look('b')
  expect(saver.state().failed).toBeUndefined()
})

test('what fails after its photo is left is not said, neither then nor later', async () => {
  const { asked, saver } = made()
  saver.save('a')
  saver.look('b')
  saver.save('b')
  await asked[1]?.answer('no_picture')
  await asked[0]?.answer('no_answer')
  expect(saver.state().failed).toEqual({ id: 'b', why: 'no_picture' })
  saver.look('a')
  expect(saver.state().failed).toBeUndefined()
})
