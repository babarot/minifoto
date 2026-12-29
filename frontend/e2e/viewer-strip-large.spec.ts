import { go, play, settled } from './closeup'
import { expect, test } from './fixture'
import { agree, pitch, smalls, spotOf, strip } from './strip'
import { openList, openPhoto } from './viewer'

// The strip of a list with very many photos.

test.use({ photos: 'large' })

test('the strip is as exact far from the first, and as small', async ({ page }) => {
  await openList(page)
  await openPhoto(page, 0)
  await settled(page)
  const [x, y] = await spotOf(page, 0)
  const far = x - 190_000 * pitch
  await play(page, [...go([x, y], [far, y]), { finger: 1, at: [far, y], does: 'up' }])
  await agree(page)
  const near = (await smalls(page)).filter((one) => Math.abs(one.x) < 80).map((one) => Math.round(one.x))
  expect(near).toEqual([-66, -38, 0, 38, 66])
  const { width = 0 } = (await strip(page).boundingBox()) ?? {}
  expect((await smalls(page)).length).toBeLessThan(width / pitch + 8)
  // Between two photos as well, where browsers have no parts of a pixel left that far away
  await play(page, go([x, y], [x - 9, y]))
  await expect.poll(async () => (await smalls(page)).map((one) => Math.round(one.x * 10) / 10)).toContain(-12.2)
  await play(page, [{ finger: 1, at: [x - 9, y], does: 'up' }])
  await agree(page)
  await page.mouse.click(...(await spotOf(page, 2)))
  await agree(page)
})
