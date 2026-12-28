import { expect } from './fixture'
import { isAt, moving, open, photoAt, spots, test, told, topOf, wheel } from './pinch'

test.use({ photos: 'large' })

test('photos get no larger than the height of the list allows', async ({ grid }) => {
  await open(grid, { columns: 3, time: '1000s' })
  await wheel(grid, -30)
  expect((await told(grid)).chosen).toEqual([2])
  expect(await moving(grid)).toBeGreaterThan(0)
  const top = await topOf(grid)
  await wheel(grid, -30)
  await wheel(grid, -30)
  expect((await told(grid)).chosen).toEqual([2])
  expect(await topOf(grid)).toBe(top)
  // To turn back works at once
  await wheel(grid, 30)
  expect((await told(grid)).chosen).toEqual([2, 3])
})

test('far down a long list the photo stays, and photos end where they are', async ({ grid }) => {
  // About 17,000,000 px down with two columns
  await open(grid, { columns: 3, top: 7_600_000, time: '1000s' })
  await expect.poll(() => photoAt(grid, 170, 300)).toBeTruthy()
  const photo = await photoAt(grid, 170, 300)
  await wheel(grid, -30)
  const near = await grid.evaluate(async () => {
    for (const a of window.place.getAnimations({ subtree: true })) {
      a.pause()
      a.currentTime = 1_000_000 - 0.001
    }
    await new Promise(requestAnimationFrame)
    return window.place.scrollTop
  })
  expect(near).toBeGreaterThan(16_777_216)
  const before = await spots(grid)
  await grid.evaluate(() => {
    for (const a of window.place.getAnimations({ subtree: true })) a.finish()
  })
  await expect.poll(() => moving(grid)).toBe(0)
  expect(await isAt(grid, photo, 300)).toBe(true)
  const after = new Map((await spots(grid)).map((spot) => [spot.name, spot]))
  const both = before.flatMap((spot) => {
    const now = after.get(spot.name)
    return now ? [[spot, now] as const] : []
  })
  expect(both.length).toBeGreaterThan(5)
  for (const [spot, now] of both) {
    for (const side of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(spot[side] - now[side])).toBeLessThan(0.1)
  }
})
