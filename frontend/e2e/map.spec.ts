import { expect, test } from './fixture'

test('the map draws, which takes its worker', async ({ page, words }) => {
  const workers: string[] = []
  page.on('worker', (w) => workers.push(w.url()))
  await page.goto('collection')
  await page.getByRole('link', { name: words.map }).click()
  const map = page.getByRole('region', { name: words.map })
  await expect(map.locator('canvas')).toBeVisible()
  // The land is red, and is there only once the worker has made its tiles
  await expect(async () => {
    const shot = await map.locator('canvas').screenshot()
    const red = await page.evaluate(async (bytes) => {
      const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d')
      if (!context) throw new Error('no canvas')
      context.drawImage(image, 0, 0)
      return [...context.getImageData(image.width / 2, image.height / 2, 1, 1).data.slice(0, 3)]
    }, [...shot])
    expect(red[0]).toBeGreaterThan(200)
    expect(red[1]).toBeLessThan(60)
  }).toPass({ timeout: 15_000 })
  expect(workers.length).toBeGreaterThan(0)

  // Who made the map can be read and pressed: the tabs do not lie over it
  const made = map.locator('.maplibregl-ctrl-attrib')
  await expect(made).toBeVisible()
  const [box, tabs] = [await made.boundingBox(), await page.getByRole('navigation').boundingBox()]
  if (!box || !tabs) throw new Error('no attribution or no tabs')
  expect(box.y + box.height <= tabs.y || box.y >= tabs.y + tabs.height).toBe(true)
})
