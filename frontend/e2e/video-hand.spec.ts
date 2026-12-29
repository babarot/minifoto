import { centerOf, drawn, isBare, play, press, seen, settled, twoPresses, zoomBy } from './closeup'
import { expect, test } from './fixture'
import { drag, isClosed, isOpen, rest, shows, viewer } from './viewer'
import { about, goesOn, openVideo, video } from './video'

// What a finger and the keys do to a video.

test('paused and played by its button', async ({ page, words }) => {
  await openVideo(page, words)
  await goesOn(page)
  await viewer(page).getByRole('button', { name: words.pause, exact: true }).click()
  await expect.poll(async () => (await about(page)).paused).toBe(true)
  await viewer(page).getByRole('button', { name: words.play, exact: true }).click()
  await goesOn(page)
})

test('taken to another place, the slider does not go back while the browser still tells of the old one', async ({ page, words }) => {
  await openVideo(page, words)
  await goesOn(page)
  const after = await viewer(page).evaluate(async (e) => {
    const [film, slider] = [e.querySelector('video') as HTMLVideoElement, e.querySelector('input') as HTMLInputElement]
    // As WebKit on Linux has it: no longer seeking, and not there yet
    const { set } = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime') as { set(to: number): void }
    Object.defineProperty(film, 'currentTime', { configurable: true, get: () => 0.2, set })
    Object.defineProperty(film, 'seeking', { configurable: true, get: () => false })
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(slider, '3')
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    film.dispatchEvent(new Event('timeupdate'))
    await Promise.resolve()
    const { value } = slider
    for (const name of ['currentTime', 'seeking']) Reflect.deleteProperty(film, name)
    return Number(value)
  })
  expect(after).toBe(3)
  await expect.poll(async () => Number(await viewer(page).getByRole('slider').inputValue())).toBeGreaterThan(3)
})

test('once it is paused the slider is where it is, before the browser tells of it', async ({ page, words }) => {
  await page.addInitScript(() => window.addEventListener('timeupdate', (event) => event.stopImmediatePropagation(), { capture: true }))
  await openVideo(page, words)
  await goesOn(page)
  const slider = viewer(page).getByRole('slider')
  await expect(slider).toHaveValue('0')
  // Both at once, since the browser may set the time right a little later
  const [at, value] = await viewer(page).evaluate(async (e) => {
    const [film, bar] = [e.querySelector('video') as HTMLVideoElement, e.querySelector('input') as HTMLInputElement]
    e.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
    const { currentTime } = film
    await Promise.resolve()
    return [currentTime, Number(bar.value)] as const
  })
  expect(value).toBeCloseTo(at, 1)
  await expect(viewer(page).getByRole('button', { name: words.play, exact: true })).toBeVisible()
  // At 0 it would have nowhere to go, and the video would stay where it is
  await slider.focus()
  await page.keyboard.press('Home')
  await expect.poll(async () => (await about(page)).currentTime).toBe(0)
})

test('the space bar pauses and plays, and on a button it is that button', async ({ page, words }) => {
  await openVideo(page, words)
  await goesOn(page)
  await page.keyboard.press(' ')
  await expect.poll(async () => (await about(page)).paused).toBe(true)
  await page.keyboard.press(' ')
  await goesOn(page)
  await viewer(page).getByRole('button', { name: words.pause, exact: true }).focus()
  await page.keyboard.press(' ')
  await expect(viewer(page).getByRole('button', { name: words.play, exact: true })).toBeVisible()
  await expect.poll(async () => (await about(page)).paused).toBe(true)
  await viewer(page).getByRole('button', { name: words.sound, exact: true }).focus()
  await page.keyboard.press(' ')
  await expect(viewer(page).getByRole('button', { name: words.sound, exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect((await about(page)).paused).toBe(true)
})

test('the slider goes where it is pressed and pulled, and the video goes on from there', async ({ page, words, isMobile, browserName }) => {
  const { photos, at } = await openVideo(page, words)
  await goesOn(page)
  const box = await viewer(page).getByRole('slider').boundingBox()
  if (!box) throw new Error('no slider')
  const [y, xOf] = [box.y + box.height / 2, (part: number) => box.x + box.width * part]
  await drag(page, [[xOf(0.2), y], [xOf(0.75), y]], { isMobile, name: browserName }, async () => {
    await expect.poll(async () => (await about(page)).currentTime).toBeCloseTo(4.5, 0)
    expect((await about(page)).paused).toBe(true)
  })
  await goesOn(page)
  // It was no swipe
  await shows(page, photos[at])
  await expect(viewer(page)).not.toHaveAttribute('data-bare')
})

test('a pull that is gone on from, or whose end nobody is told of, keeps no video still', async ({ page, words, isMobile }) => {
  test.skip(isMobile, 'with a mouse')
  const { photos, at } = await openVideo(page, words)
  await goesOn(page)
  const box = await viewer(page).getByRole('slider').boundingBox()
  if (!box) throw new Error('no slider')
  const [x, y] = [box.x + box.width / 4, box.y + box.height / 2]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await expect.poll(async () => (await about(page)).paused).toBe(true)
  await page.keyboard.press('ArrowRight')
  await shows(page, photos[at + 1])
  await page.keyboard.press('ArrowLeft')
  await shows(page, photos[at])
  await page.mouse.up()
  await goesOn(page)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await expect.poll(async () => (await about(page)).paused).toBe(true)
  await page.evaluate(() => {
    for (const name of ['pointerup', 'lostpointercapture']) window.addEventListener(name, (event) => event.stopImmediatePropagation(), { capture: true })
  })
  await page.mouse.up()
  await page.mouse.move(x + 20, y)
  await goesOn(page)
  await page.keyboard.press(' ')
  await expect.poll(async () => (await about(page)).paused).toBe(true)
})

test('up and down move the slider, left and right go to other photos', async ({ page, words }) => {
  const { photos, at } = await openVideo(page, words)
  await goesOn(page)
  await page.keyboard.press(' ')
  await expect.poll(async () => (await about(page)).paused).toBe(true)
  const slider = viewer(page).getByRole('slider')
  await slider.focus()
  await page.keyboard.press('Home')
  await expect.poll(async () => (await about(page)).currentTime).toBe(0)
  await page.keyboard.press('PageUp')
  await expect.poll(async () => (await about(page)).currentTime).toBeGreaterThan(0)
  await page.keyboard.press('ArrowRight')
  await shows(page, photos[at + 1])
})

for (const which of ['sound', 'pause', 'position'] as const) {
  test(`the keys go on after ${which} is gone, which had the focus`, async ({ page, words }) => {
    const { photos, at } = await openVideo(page, words)
    await goesOn(page)
    await viewer(page).locator(`[aria-label="${words[which]}"]`).focus()
    await page.keyboard.press('ArrowRight')
    await shows(page, photos[at + 1])
    await expect(viewer(page).getByRole('slider')).toHaveCount(0)
    await page.keyboard.press('ArrowLeft')
    await shows(page, photos[at])
  })
}

test('over a video a press hides the buttons, and a finger goes on or closes it', async ({ page, words, isMobile, browserName }) => {
  const { photos, at } = await openVideo(page, words)
  await goesOn(page)
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }
  const [x, y] = [width / 2, height / 2]
  const how = { isMobile, name: browserName }
  // Longer after it was opened than the second press of two would come
  await expect(async () => {
    await page.mouse.click(x, y)
    await expect(viewer(page)).toHaveAttribute('data-bare', 'true', { timeout: 200 })
  }).toPass()
  await expect(viewer(page).getByRole('slider')).toBeHidden()
  await goesOn(page)
  await page.mouse.click(x, y)
  await expect(viewer(page)).not.toHaveAttribute('data-bare')
  await drag(page, [[x, y], [x - width * 0.6, y]], how)
  await shows(page, photos[at + 1])
  await page.keyboard.press('ArrowLeft')
  await shows(page, photos[at])
  await goesOn(page)
  await rest(page)
  await drag(page, [[x, y], [x, y + 200]], how, async () => {
    // Pulled along with its picture
    const [film, frame] = await video(page).evaluate((e) => [e, e.parentElement as Element].map((one) => ({ ...one.getBoundingClientRect().toJSON() })))
    expect(film).toEqual(frame)
    expect(film.top).toBeGreaterThan(0)
  })
  await isClosed(page)
})

test('two presses and two fingers leave a video as large as it is, and it goes on', async ({ page, words }) => {
  const { photos, at } = await openVideo(page, words)
  await goesOn(page)
  await settled(page)
  const before = await video(page).elementHandle()
  const point = centerOf(page)
  await play(page, twoPresses(point))
  expect(await isBare(page)).toBe(false)
  await zoomBy(page, point, 60, 200)
  expect(await isBare(page)).toBe(false)
  expect((await seen(page)).scale).toBeCloseTo(1)
  await play(page, press(point))
  expect(await isBare(page)).toBe(true)
  await shows(page, photos[at])
  // It is still the same one, which was not begun again
  expect(await before?.evaluate((e) => e.isConnected)).toBe(true)
  await goesOn(page)
})

test('gone on to from a zoomed photo, a video plays in its place with its buttons', async ({ page, words }) => {
  const { photos, at } = await openVideo(page, words)
  await page.keyboard.press('ArrowRight')
  await shows(page, photos[at + 1])
  await drawn(page)
  await settled(page)
  await play(page, twoPresses(centerOf(page)))
  await expect.poll(async () => (await seen(page)).scale).toBeGreaterThan(1.5)
  await page.keyboard.press('ArrowLeft')
  await shows(page, photos[at])
  await goesOn(page)
  // It may play before the row is there
  await rest(page)
  expect(await isBare(page)).toBe(false)
  expect((await seen(page)).scale).toBeCloseTo(1)
  const [film, frame] = await video(page).evaluate((e) => [e, e.parentElement as Element].map((one) => JSON.stringify(one.getBoundingClientRect())))
  expect(film).toBe(frame)
})

test('on its way back into the list, the video is over its picture', async ({ page, words }) => {
  await openVideo(page, words)
  await goesOn(page)
  const spots = await viewer(page).evaluate((e) => {
    e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    const moving = e.getAnimations({ subtree: true })
    const all = []
    for (const part of [0, 0.5, 0.9]) {
      for (const one of moving) {
        one.pause()
        one.currentTime = part * Number(one.effect?.getComputedTiming().duration)
      }
      const film = e.querySelector('video')
      all.push([film, film?.parentElement].map((one) => JSON.stringify(one?.getBoundingClientRect())))
    }
    for (const one of moving) one.finish()
    return all
  })
  for (const [film, frame] of spots) {
    expect(film).toBeDefined()
    expect(film).toBe(frame)
  }
  await isClosed(page)
})

test.describe('without motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } })
  test('it plays only when it is told to', async ({ page, words }) => {
    await openVideo(page, words)
    await isOpen(page)
    const button = viewer(page).getByRole('button', { name: words.play, exact: true })
    await expect(button).toBeVisible()
    await expect(page.locator('video')).toHaveCount(0)
    await button.click()
    await goesOn(page)
  })
})
