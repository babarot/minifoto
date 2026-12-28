import type { Page } from '@playwright/test'
import { expect, test } from './fixture'
import { Fingers, send } from './pinch'

const pages = { library: './', collection: 'collection', map: 'map' }

/** Opens a page, once what is in it is there. */
async function show(page: Page, name: keyof typeof pages) {
  await page.goto(pages[name])
  await expect(name === 'map' ? page.locator('canvas') : page.locator('h1')).toBeVisible()
}

const scale = (page: Page) => page.evaluate(() => visualViewport?.scale)

for (const name of ['library', 'collection', 'map'] as const) {
  test(`the browser does not zoom the page: ${name}`, async ({ page }) => {
    await show(page, name)
    const two = { touches: [{ x: 100, y: 100 }, { x: 200, y: 100 }] }
    for (const on of ['a', 'main']) {
      expect(await send(page, on, 'touchstart', two)).toBe(true)
      expect(await send(page, on, 'touchmove', two)).toBe(true)
      await send(page, on, 'touchend', { touches: [] })
      expect(await send(page, on, 'wheel', { ctrlKey: true, deltaY: 5, deltaMode: 0 })).toBe(true)
      for (const type of ['gesturestart', 'gesturechange', 'gestureend']) expect(await send(page, on, type, { scale: 1 })).toBe(true)
      // What is no zoom is left alone
      expect(await send(page, on, 'touchstart', { touches: [{ x: 100, y: 100 }] })).toBe(false)
      expect(await send(page, on, 'wheel', { ctrlKey: false, deltaY: 5, deltaMode: 0 })).toBe(false)
    }
    // Neither with two fingers nor with two taps, wherever they are
    const allowing = await page.evaluate(() =>
      [...document.querySelectorAll('body, body *')].map((e) => getComputedStyle(e).touchAction).filter((action) => /auto|manipulation|pinch-zoom/.test(action)),
    )
    expect(allowing).toEqual([])
  })

  test(`real fingers do not zoom the page either: ${name}`, async ({ page, browserName, isMobile }) => {
    test.skip(browserName !== 'chromium' || !isMobile, 'only Chromium can be given real fingers')
    await show(page, name)
    const fingers = await Fingers.of(page)
    // On the tabs, and in the middle
    for (const y of [30, 400]) {
      await fingers.down([180, y], [230, y])
      await fingers.to([
        [60, y],
        [350, y],
      ], 8)
      await fingers.up()
      expect(await scale(page)).toBe(1)
    }
  })
}

test('the map zooms with two fingers, and the page around it does not', async ({ page, browserName, isMobile }) => {
  test.skip(browserName !== 'chromium' || !isMobile, 'only Chromium can be given real fingers')
  // An island where the map begins: the land of the other tests fills the screen
  const [west, north, east, south] = [136.5, 38.5, 139.5, 35.5]
  const ring = [[west, south], [east, south], [east, north], [west, north], [west, south]]
  const island = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }
  const style = {
    version: 8,
    sources: { land: { type: 'geojson', data: island } },
    layers: [{ id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': '#ff0000' } }],
  }
  await page.route('https://tiles.openfreemap.org/styles/positron', (route) => route.fulfill({ json: style, headers: { 'access-control-allow-origin': '*' } }))
  await show(page, 'map')
  const canvas = page.locator('canvas')
  /** How much of the map is land, which is red. */
  const land = async () => {
    const shot = await canvas.screenshot()
    return page.evaluate(async (bytes) => {
      const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d')
      if (!context) throw new Error('no canvas')
      context.drawImage(image, 0, 0)
      const { data } = context.getImageData(0, 0, image.width, image.height)
      let red = 0
      for (let i = 0; i < data.length; i += 4) if ((data[i] ?? 0) > 200 && (data[i + 1] ?? 0) < 60) red++
      return red / (data.length / 4)
    }, [...shot])
  }
  await expect.poll(land, { timeout: 15_000 }).toBeGreaterThan(0)
  const before = await land()
  const fingers = await Fingers.of(page)
  await fingers.down([180, 420], [230, 420])
  await fingers.to([
    [60, 420],
    [350, 420],
  ], 8)
  await fingers.up()
  await expect.poll(land, { timeout: 15_000 }).toBeGreaterThan(before * 2)
  expect(await scale(page)).toBe(1)
})

test('a field does not zoom the page when it is typed into', async ({ page }) => {
  await show(page, 'library')
  const sizes = await page.evaluate(() =>
    ['input', 'textarea', 'select'].map((name) => {
      const field = document.createElement(name)
      document.body.append(field)
      return parseFloat(getComputedStyle(field).fontSize)
    }),
  )
  expect(sizes).toEqual([16, 16, 16])
  await expect(page.locator('meta[name=viewport]')).toHaveAttribute('content', /maximum-scale=1\b/)
})
