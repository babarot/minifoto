import { rgbaToThumbHash } from 'thumbhash'
import { expect, test } from 'vitest'
import { averageColor, blurOf } from './thumbhash'

/** The thumbhash, in base64, of a picture that is one color all over. */
function hashOf(width: number, height: number, color: [number, number, number, number]) {
  const pixels = Array.from({ length: width * height }, () => color).flat()
  return btoa(String.fromCharCode(...rgbaToThumbHash(width, height, pixels)))
}

test('the average color is that of the picture', () => {
  const color = averageColor(hashOf(30, 20, [200, 100, 50, 255]))
  const [red = 0, green = 0, blue = 0] = (color?.match(/\d+/g) ?? []).map(Number)
  expect(Math.abs(red - 200)).toBeLessThan(12)
  expect(Math.abs(green - 100)).toBeLessThan(12)
  expect(Math.abs(blue - 50)).toBeLessThan(12)
})

test('the blur has the shape of the picture, and its color', () => {
  const blur = blurOf(hashOf(40, 20, [200, 100, 50, 255]))
  if (!blur) throw new Error('no blur')
  expect(blur.width).toBe(32)
  expect(blur.height).toBeLessThan(20)
  expect(blur.pixels).toHaveLength(blur.width * blur.height * 4)
  expect(Math.abs((blur.pixels[0] ?? 0) - 200)).toBeLessThan(16)
})

test.each([
  ['nothing', ''],
  ['no base64', '%%%%%%%%'],
  ['too short', btoa('abc')],
])('%s has neither, and is no error', (_, hash) => {
  expect(averageColor(hash)).toBeUndefined()
  expect(blurOf(hash)).toBeUndefined()
})
