import type { Page } from '@playwright/test'
import { add, comeBack } from './change'
import { centerOf, go, infoOf, isBare, lift, near, openOf, play, pointAt, press, seen, settled, spread, twoPresses, zoomBy, type Act } from './closeup'
import { expect, test } from './fixture'
import { region } from './library'
import { Fingers, send } from './pinch'
import { goesOn, openVideo } from './video'
import { focused, inURL, isClosed, isOpen, openList, openPhoto, rest, shows, slowRow, stopRow, viewer } from './viewer'

// A photo that is looked at closely.

// By its attribute: hidden behind the photo, the list has no role
const columns = (page: Page) =>
  page.evaluate(() => new Set([...document.querySelectorAll<HTMLElement>('[role=region] button')].map((photo) => photo.style.left)).size)
const pageScale = (page: Page) => page.evaluate(() => visualViewport?.scale)

/** Opens a photo, and zooms it by two presses in the middle. */
async function openClose(page: Page) {
  const { photos, at } = await openOf(page, 'image/jpeg')
  await play(page, twoPresses(centerOf(page)))
  await rest(page)
  expect((await seen(page)).scale).toBeGreaterThan(2)
  return { photo: photos[at], next: photos[at + 1], at }
}

test('two fingers have it larger, and the point between them stays there', async ({ page }) => {
  const { photos, at } = await openOf(page, 'image/jpeg')
  const [x, y] = centerOf(page)
  const on: [number, number] = [x + 20, y + 10]
  const [before, inRow] = [await pointAt(page, on), await columns(page)]
  await play(page, spread(on, 60, 180))
  expect((await seen(page)).scale).toBeCloseTo(3, 1)
  near(await pointAt(page, on), before)
  // It goes along with them
  await play(page, [1, 2].map((finger): Act => ({ finger, at: [on[0] + (finger === 1 ? -90 : 90) + 30, on[1] - 40], does: 'move' })))
  near(await pointAt(page, [on[0] + 30, on[1] - 40]), before)
  await play(page, lift([0, 0], [0, 0]))
  await rest(page)
  expect((await seen(page)).scale).toBeCloseTo(3, 1)
  expect(await isBare(page)).toBe(true)
  await shows(page, photos[at])
  expect(await pageScale(page)).toBe(1)
  expect(await columns(page)).toBe(inRow)
})

test('real fingers do so as well, and neither the page nor the list is zoomed', async ({ page, browserName, isMobile }) => {
  test.skip(browserName !== 'chromium' || !isMobile, 'only Chromium can be given real fingers')
  const { photos, at } = await openOf(page, 'image/jpeg')
  const [x, y] = centerOf(page)
  const [before, inRow] = [await pointAt(page, [x, y]), await columns(page)]
  const fingers = await Fingers.of(page)
  await fingers.down([x - 30, y])
  await fingers.down([x + 30, y])
  await fingers.to([[x - 90, y], [x + 90, y]], 8)
  await expect.poll(async () => (await seen(page)).scale).toBeCloseTo(3, 1)
  near(await pointAt(page, [x, y]), before)
  await fingers.up()
  await rest(page)
  expect((await seen(page)).scale).toBeCloseTo(3, 1)
  await shows(page, photos[at])
  expect(await isBare(page)).toBe(true)
  // A real one moves it, and goes on to no other photo
  await page.evaluate(() => new Promise((done) => setTimeout(done, 400)))
  await fingers.down([x, y])
  await fingers.to([[x - 60, y + 30]], 4)
  await fingers.up()
  await rest(page)
  await shows(page, photos[at])
  expect(await pageScale(page)).toBe(1)
  expect(await columns(page)).toBe(inRow)
})

test('the last finger to go up of a pinch has pressed nothing', async ({ page }) => {
  await openOf(page, 'image/jpeg')
  const [x, y] = centerOf(page)
  const pinch = [...spread([x, y], 60, 150), ...lift([x - 75, y], [x + 75, y])]
  await play(page, pinch)
  expect(await isBare(page)).toBe(true)
  // Nor is it the first of two. In one go, so that it is soon enough for that
  await play(page, [...pinch, ...press([x + 75, y], 50)])
  await rest(page)
  expect((await seen(page)).scale).toBeGreaterThan(2)
})

test('a finger that only rests while the one on a button moves has pressed nothing', async ({ page, words }) => {
  await openOf(page, 'image/jpeg')
  await settled(page)
  const close = viewer(page).getByRole('button', { name: words.close })
  const box = await close.boundingBox()
  if (!box) throw new Error('no button')
  const button: [number, number] = [box.x + box.width / 2, box.y + box.height / 2]
  const [x, y] = centerOf(page)
  const resting = (after: number): Act[] => [
    { finger: 1, at: button, does: 'down', after },
    { finger: 2, at: [x, y], does: 'down' },
    { finger: 1, at: [button[0], button[1] - 1], does: 'move' },
    { finger: 2, at: [x, y], does: 'up' },
    { finger: 1, at: [button[0], button[1] - 1], does: 'up' },
  ]
  // Not once
  await play(page, resting(600))
  expect(await isBare(page)).toBe(false)
  // Nor as the first of two
  await play(page, [...resting(600), ...press([x, y], 50)])
  await rest(page)
  expect((await seen(page)).scale).toBeLessThan(1.1)
  expect(await isBare(page)).toBe(true)

  // Nor as the second, after a press that waits for one
  await play(page, [...press([x, y]), ...twoPresses([x, y])])
  await rest(page)
  expect((await seen(page)).scale).toBeGreaterThan(2)
  if (await isBare(page)) await play(page, press([x, y]))
  await expect(close).toBeVisible()
  await play(page, [...press([x, y]), ...resting(20)])
  await rest(page)
  expect((await seen(page)).scale).toBeGreaterThan(2)
})

test('pinched while it still comes out of the list, it is zoomed', async ({ page }) => {
  const photos = await openList(page)
  // With no picture it is not zoomed
  const picture = region(page).getByRole('button').first().locator('img')
  await expect.poll(() => picture.evaluateAll((all) => all.some((e) => getComputedStyle(e).opacity === '1'))).toBe(true)
  await region(page).evaluate((list) => {
    // The first that is no video, which has more to be called by
    list.querySelector('button')?.click()
    const ground = document.querySelector('dialog > div')
    for (let i = 0; i < 6; i++) {
      const event = Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), { ctrlKey: true, deltaY: -15, deltaMode: 0, clientX: innerWidth / 2, clientY: innerHeight / 2 })
      ground?.dispatchEvent(event)
    }
  })
  await isOpen(page)
  await shows(page, photos[0])
  expect((await seen(page)).scale).toBeGreaterThan(2)
  expect(await isBare(page)).toBe(true)
})

/** Has the page not told of the end of a motion from now on, as a busy browser tells of it later. */
const tellNoEnd = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(Animation.prototype, 'onfinish', { configurable: true, set() {} })
  })

/** Presses in the moment in which the photo has come to rest. */
const pressAtRest = (page: Page) =>
  expect(async () => {
    expect(await viewer(page).evaluate((e) => e.getAnimations({ subtree: true }).every((one) => one instanceof CSSTransition))).toBe(true)
    await play(page, press(centerOf(page)))
  }).toPass()

test('a press counts as soon as a zoomed photo is at rest, though the page is told of that later', async ({ page }) => {
  await openOf(page, 'image/jpeg')
  await settled(page)
  await tellNoEnd(page)
  await play(page, twoPresses(centerOf(page)))
  await pressAtRest(page)
  expect(await isBare(page)).toBe(false)
  expect((await seen(page)).scale).toBeGreaterThan(2)
})

test('so it does after another photo was gone to, on a screen that is no whole number of pixels wide', async ({ page }) => {
  const { photos, at } = await openOf(page, 'image/jpeg')
  await settled(page)
  await tellNoEnd(page)
  await viewer(page).evaluate((e) => {
    e.style.width = `${innerWidth - 0.4}px`
  })
  await page.keyboard.press('ArrowRight')
  await pressAtRest(page)
  expect(await isBare(page)).toBe(true)
  await shows(page, photos[at + 1])
})

test('two presses that are none of a pair each count, though one soon follows the other', async ({ page }) => {
  await openClose(page)
  await settled(page)
  const [x, y] = centerOf(page)
  // Too far from each other for a pair
  await play(page, [...press([x - 40, y]), ...press([x + 40, y], 50)])
  // The first one shows the buttons, and the second one hides them
  await rest(page)
  await expect.poll(() => isBare(page)).toBe(true)
  await play(page, press([x, y]))
  expect(await isBare(page)).toBe(false)
})

test('a pinch with one finger on a button is one, and goes on to no photo', async ({ page, words }) => {
  const { photos, at } = await openOf(page, 'image/jpeg')
  const box = await viewer(page).getByRole('button', { name: words.close }).boundingBox()
  if (!box) throw new Error('no button')
  const button: [number, number] = [box.x + box.width / 2, box.y + box.height / 2]
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }
  const from: [number, number] = [width * 0.5, height * 0.3]
  const to: [number, number] = [width * 0.9, height * 0.6]
  await play(page, [{ finger: 1, at: button, does: 'down' }, ...go(from, to, 2)])
  expect((await seen(page)).scale).toBeGreaterThan(1.3)
  // Its place in the row is still the middle of the screen
  expect(await viewer(page).evaluate((e) => Math.round(e.querySelector('[style*="--n: 0"], [style*="--n:0"]')?.getBoundingClientRect().left ?? NaN))).toBe(0)
  await play(page, [{ finger: 2, at: to, does: 'up' }, { finger: 1, at: button, does: 'up' }])
  await rest(page)
  await shows(page, photos[at])
  await play(page, twoPresses(from))
  await rest(page)
  expect((await seen(page)).scale).toBeCloseTo(1)
  // Also when the other one was about to go on to the next photo
  const on: [number, number] = [from[0] - 60, from[1]]
  await play(page, [...go(from, on, 2), { finger: 1, at: button, does: 'down' }, { finger: 2, at: [width * 0.7, on[1]], does: 'move' }, { finger: 2, at: to, does: 'move' }])
  expect(await viewer(page).evaluate((e) => Math.round(e.querySelector('[style*="--n: 0"], [style*="--n:0"]')?.getBoundingClientRect().left ?? NaN))).toBe(0)
  await play(page, [{ finger: 2, at: to, does: 'up' }, { finger: 1, at: button, does: 'up' }])
  await rest(page)
  await shows(page, photos[at])
  expect((await seen(page)).scale).toBeGreaterThan(1.3)
  expect(await isBare(page)).toBe(true)
})

test('it goes a little past its sizes, and back when it is let go', async ({ page }) => {
  await openOf(page, 'image/jpeg')
  const [x, y] = centerOf(page)
  const { width, height } = await infoOf(page)
  const all = await seen(page)
  const most = Math.min(12, Math.max(3, Math.max(width, height) / Math.max(all.width, all.height)))
  for (let i = 0; i < 3; i++) await zoomBy(page, [x, y], 60, 300)
  expect((await seen(page)).scale).toBeCloseTo(most, 1)
  await play(page, spread([x, y], 100, 200))
  const more = await seen(page)
  expect(more.scale).toBeGreaterThan(most * 1.1)
  expect(more.scale).toBeLessThan(most * 1.5)
  await play(page, lift([0, 0], [0, 0]))
  await rest(page)
  expect((await seen(page)).scale).toBeCloseTo(most, 1)

  for (let i = 0; i < 3; i++) await zoomBy(page, [x, y], 300, 60)
  expect((await seen(page)).scale).toBeCloseTo(1)
  expect(await isBare(page)).toBe(false)
  await play(page, spread([x, y], 200, 100))
  expect((await seen(page)).scale).toBeCloseTo(0.75, 1)
  // That is no zoom, so nothing is hidden
  expect(await isBare(page)).toBe(false)
  await play(page, lift([0, 0], [0, 0]))
  await rest(page)
  expect(await seen(page)).toEqual(all)
})

test('two presses have the point under them larger, and two more bring all of it back', async ({ page, words, isMobile }) => {
  await openOf(page, 'image/jpeg')
  const all = await seen(page)
  const [x, y] = centerOf(page)
  const before = await pointAt(page, [x, y])
  await play(page, twoPresses([x, y]))
  await rest(page)
  expect((await seen(page)).scale).toBeGreaterThan(2.45)
  near(await pointAt(page, [x, y]), before)
  const close = viewer(page).getByRole('button', { name: words.close })
  await expect(close).toHaveCount(0)
  await play(page, twoPresses([x, y]))
  await rest(page)
  expect(await seen(page)).toEqual(all)
  await expect(close).toBeVisible()
  if (isMobile) return
  // The mouse does the same. How far apart its clicks are is up to the machine, so it may take another two
  await expect(async () => {
    await page.waitForTimeout(600)
    await page.mouse.dblclick(x, y)
    await rest(page)
    expect((await seen(page)).scale).toBeGreaterThan(2.45)
  }).toPass()
})

test('pressed twice beside it, it fills the screen all the same, or is in its middle', async ({ page }) => {
  await openOf(page, 'image/jpeg')
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }
  // It is wider than a phone and narrower than a Mac for its height, so nothing of it is there
  await play(page, twoPresses(width > height ? [4, height / 2] : [width / 2, height * 0.1]))
  await rest(page)
  const box = await seen(page)
  for (const [start, long, all] of [[box.x, box.width, width], [box.y, box.height, height]] as const) {
    if (long < all) expect(start + long / 2).toBeCloseTo(all / 2, 0)
    else {
      expect(start).toBeLessThan(0.5)
      expect(start + long).toBeGreaterThan(all - 0.5)
    }
  }
})

test('the first press of two hides the buttons at once, and never shows them', async ({ page }) => {
  await openOf(page, 'image/jpeg')
  await settled(page)
  const at = centerOf(page)
  await play(page, press(at))
  expect(await isBare(page)).toBe(true)
  // What it was before every change from here on: all of one go are told of together
  await viewer(page).evaluate((e) => {
    const was: (string | null)[] = []
    Object.assign(window, { was })
    new MutationObserver((all) => was.push(...all.map(({ oldValue }) => oldValue))).observe(e, { attributeFilter: ['data-bare'], attributeOldValue: true })
  })
  const wasShown = () => page.evaluate(() => (window as unknown as { was: (string | null)[] }).was.includes(null))
  for (let i = 0; i < 2; i++) {
    await play(page, twoPresses(at))
    await rest(page)
    expect(await isBare(page)).toBe(true)
  }
  expect(await wasShown()).toBe(false)
  expect((await seen(page)).scale).toBeCloseTo(1)
  // One press alone does show them, once no other one can follow
  await play(page, press(at))
  await expect.poll(() => isBare(page)).toBe(false)
})

test('a press that waits for a second one is none of the next photo', async ({ page }) => {
  await openOf(page, 'image/jpeg')
  await settled(page)
  const at = centerOf(page)
  await play(page, press(at))
  const isStillBare = await viewer(page).evaluate(async (e, [x, y]) => {
    const ground = document.elementFromPoint(x, y)
    const about = { bubbles: true, pointerId: 9, pointerType: 'touch', clientX: x, clientY: y, button: 0 }
    // After the last one by the times play has given out
    const time = ((window as unknown as { time: number }).time += 1000)
    for (const type of ['pointerdown', 'pointerup']) {
      ground?.dispatchEvent(Object.defineProperty(new PointerEvent(type, about), 'timeStamp', { value: time }))
    }
    e.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    await new Promise((done) => setTimeout(done, 600))
    return (e as HTMLElement).dataset['bare'] === 'true'
  }, at)
  expect(isStillBare).toBe(true)
})

test('one finger moves it whichever way it goes, and neither goes on nor closes', async ({ page }) => {
  const { photo } = await openClose(page)
  const [x, y] = centerOf(page)
  const url = await inURL(page)
  for (const [dx, dy] of [[-60, 0], [0, 150], [0, -150], [150, 10]] as const) {
    const before = await seen(page)
    await play(page, go([x, y], [x + dx, y + dy]))
    const during = await seen(page)
    // As far as the finger, or less far past an edge
    const by = dx === 0 || Math.abs(dy) > Math.abs(dx) ? [during.y - before.y, dy] : [during.x - before.x, dx]
    expect(Math.sign(by[0] ?? 0)).toBe(Math.sign(by[1] ?? 0))
    expect(Math.abs(by[0] ?? 0)).toBeLessThanOrEqual(Math.abs(by[1] ?? 0) + 1)
    expect(await viewer(page).getAttribute('data-solid')).toBe('true')
    await play(page, lift([x + dx, y + dy]))
    await rest(page)
  }
  await shows(page, photo)
  expect(await inURL(page)).toBe(url)
  expect(await isBare(page)).toBe(true)
})

test('pulled past its edge it goes less far, and back to the edge', async ({ page }) => {
  await openClose(page)
  const [x, y] = centerOf(page)
  const { width } = page.viewportSize() ?? { width: 0 }
  for (let i = 0; i < 8; i++) {
    await play(page, [...go([x, y], [x + width * 0.45, y]), ...lift([x + width * 0.45, y])])
    await rest(page)
  }
  const edge = Math.max(0, (await seen(page)).x)
  await play(page, go([x, y], [x + 100, y]))
  expect((await seen(page)).x - edge).toBeCloseTo(30, 0)
  await play(page, lift([x + 100, y]))
  await rest(page)
  expect((await seen(page)).x).toBeCloseTo(edge, 0)
})

test('the mouse moves it as well', async ({ page, isMobile }) => {
  test.skip(isMobile, 'there is no mouse')
  const { photo } = await openClose(page)
  const [x, y] = centerOf(page)
  const before = await seen(page)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 40, y + 30, { steps: 4 })
  const during = await seen(page)
  expect(during.x - before.x).toBeCloseTo(-40, 0)
  expect(during.y - before.y).toBeCloseTo(30, 0)
  await page.waitForTimeout(150)
  await page.mouse.up()
  await rest(page)
  await shows(page, photo)
})

test('the finger that is left of two goes on moving it', async ({ page }) => {
  const { photos, at } = await openOf(page, 'image/jpeg')
  const [x, y] = centerOf(page)
  await play(page, [...spread([x, y], 60, 200), { finger: 1, at: [x - 100, y], does: 'up' }])
  const before = await seen(page)
  await play(page, [
    { finger: 2, at: [x + 90, y], does: 'move' },
    { finger: 2, at: [x + 60, y], does: 'move' },
  ])
  expect((await seen(page)).x - before.x).toBeCloseTo(-40, 0)
  await play(page, [
    { finger: 2, at: [x + 60, y], does: 'move', after: 200 },
    { finger: 2, at: [x + 60, y], does: 'up' },
  ])
  await rest(page)
  const after = await seen(page)
  expect(after.x - before.x).toBeCloseTo(-40, 0)
  expect(after.scale).toBeCloseTo(before.scale)
  await shows(page, photos[at])
})

test('the finger that is left of two throws it, though the end of the pinch is told after that', async ({ page }) => {
  await openOf(page, 'image/jpeg')
  const [x, y] = centerOf(page)
  await play(page, [...spread([x, y], 60, 200), { finger: 1, at: [x - 100, y], does: 'up' }])
  const before = await seen(page)
  await play(page, [
    { finger: 2, at: [x + 80, y], does: 'move' },
    { finger: 2, at: [x + 60, y], does: 'move' },
    { finger: 2, at: [x + 60, y], does: 'up', after: 1 },
  ])
  await rest(page)
  // The finger itself went 40
  expect(before.x - (await seen(page)).x).toBeGreaterThan(60)
})

test('a finger that stops it does not show the buttons', async ({ page }) => {
  await openClose(page)
  const [x, y] = centerOf(page)
  const flick: Act[] = [
    { finger: 1, at: [x, y], does: 'down', after: 600 },
    { finger: 1, at: [x - 20, y], does: 'move' },
    { finger: 1, at: [x - 60, y], does: 'move' },
    { finger: 1, at: [x - 60, y], does: 'up', after: 1 },
  ]
  // All at once: it is still on its way then
  await play(page, [...flick, ...press([x, y], 500)])
  await rest(page)
  expect(await isBare(page)).toBe(true)
  await play(page, press([x, y]))
  await expect.poll(() => isBare(page)).toBe(false)
})

for (const [what, zoom] of [
  ['a wheel', async (page: Page, x: number, y: number) => {
    for (let i = 0; i < 6; i++) await send(page, 'dialog > div', 'wheel', { ctrlKey: true, deltaY: -20, deltaMode: 0, clientX: x, clientY: y })
  }],
  ['the events of Safari', async (page: Page, x: number, y: number) => {
    const about = { clientX: x, clientY: y }
    await send(page, 'dialog > div', 'gesturestart', { scale: 1, ...about })
    await send(page, 'dialog > div', 'gesturechange', { scale: 3.3, ...about })
    await send(page, 'dialog > div', 'gestureend', { scale: 3.3, ...about })
  }],
] as const) {
  test(`a trackpad zooms it by ${what}, and scrolls it then`, async ({ page }) => {
    const { photos, at } = await openOf(page, 'image/jpeg')
    const [x, y] = centerOf(page)
    const before = await pointAt(page, [x, y])
    await zoom(page, x, y)
    // The limit is the same in both, and there is nothing past it
    expect((await seen(page)).scale).toBeGreaterThan(2.9)
    near(await pointAt(page, [x, y]), before)
    const from = await seen(page)
    const scroll = (deltaX: number, deltaY: number) => send(page, 'dialog > div', 'wheel', { ctrlKey: false, deltaX, deltaY, deltaMode: 0 })
    expect(await scroll(60, 20)).toBe(true)
    const to = await seen(page)
    expect(from.x - to.x).toBeCloseTo(60, 0)
    for (let i = 0; i < 40; i++) await scroll(200, 0)
    await rest(page)
    await shows(page, photos[at])
    // Its edge is at that of the screen
    const { width } = page.viewportSize() ?? { width: 0 }
    const box = await seen(page)
    expect(box.x + box.width).toBeCloseTo(width, 0)
  })
}

for (const [what, byPresses] of [['a pinch', false], ['two presses during a scroll', true]] as const) {
  test(`what a trackpad still turns after ${what} had all of it seen goes on to no other photo`, async ({ page }) => {
    const { photo } = await openClose(page)
    const [x, y] = centerOf(page)
    await viewer(page).evaluate(
      (e, [left, top, presses]) => {
        const ground = e.firstElementChild
        const time = performance.now()
        const tell = (event: Event, after: number) => ground?.dispatchEvent(Object.defineProperty(event, 'timeStamp', { value: time + after }))
        const wheel = (does: object, after: number) =>
          tell(Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), { deltaMode: 0, deltaX: 0, deltaY: 0, ctrlKey: false, clientX: left, clientY: top }, does), after)
        if (presses) {
          wheel({ deltaX: 60 }, 0)
          for (const [i, type] of ['pointerdown', 'pointerup', 'pointerdown', 'pointerup'].entries()) {
            tell(new PointerEvent(type, { bubbles: true, pointerId: 5, pointerType: 'touch', clientX: left, clientY: top, button: 0 }), 4 + i)
          }
        } else wheel({ ctrlKey: true, deltaY: 400 }, 0)
        for (let i = 0; i < 60; i++) wheel({ deltaX: 60 * 0.95 ** i }, 16 + i * 16)
      },
      [x, y, byPresses] as const,
    )
    await rest(page)
    expect((await seen(page)).scale).toBeCloseTo(1)
    await shows(page, photo)
  })
}

test('a key goes on to the next photo, all of it, with the buttons as they were', async ({ page }) => {
  const { photo, next } = await openClose(page)
  await page.keyboard.press('ArrowRight')
  await rest(page)
  await shows(page, next)
  expect((await seen(page)).scale).toBeCloseTo(1)
  expect(await isBare(page)).toBe(false)
  await page.keyboard.press('ArrowLeft')
  await rest(page)
  await shows(page, photo)
  expect((await seen(page)).scale).toBeCloseTo(1)
  // Nothing of it is left on any of them
  expect(await viewer(page).evaluate((e) => [...e.querySelectorAll<HTMLElement>('[style*="--n"]')].filter((s) => s.style.overflow || (s.firstElementChild as HTMLElement).style.transform).length)).toBe(0)
})

test('on its way out it stays as it is, and lies over no other one', async ({ page }) => {
  await openClose(page)
  const found = await viewer(page).evaluate((e) => {
    e.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    for (const one of e.getAnimations({ subtree: true })) one.pause()
    const old = [...e.querySelectorAll<HTMLElement>('[style*="--n"]')].find((s) => (s.firstElementChild as HTMLElement).style.transform)
    const frame = old?.firstElementChild as HTMLElement
    return { scale: frame.getBoundingClientRect().width / frame.offsetWidth, overflow: old && getComputedStyle(old).overflow }
  })
  expect(found.scale).toBeGreaterThan(2)
  expect(found.overflow).toBe('hidden')
})

for (const [what, close] of [
  ['Escape', (page: Page) => page.keyboard.press('Escape')],
  ['the back of the browser', (page: Page) => page.goBack()],
] as const) {
  test(`${what} closes it as it is, and it is whole the next time`, async ({ page }) => {
    const { photo, at } = await openClose(page)
    await close(page)
    await isClosed(page)
    expect(await focused(page)).toBe(photo?.name)
    await openPhoto(page, at)
    expect((await seen(page)).scale).toBeCloseTo(1)
    expect(await isBare(page)).toBe(false)
  })
}

test('on its way back into the list it begins where it was seen', async ({ page }) => {
  await openClose(page)
  const before = await seen(page)
  const after = await viewer(page).evaluate((e) => {
    e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    for (const one of e.getAnimations({ subtree: true })) if (!(one instanceof CSSTransition)) {
      one.pause()
      one.currentTime = 0
    }
    const { width } = [...e.querySelectorAll('[style*="--ratio"]')].find((f) => f.getAnimations().length > 0)?.getBoundingClientRect() ?? { width: 0 }
    return width
  })
  expect(after).toBeCloseTo(before.width, 0)
})

test('on a screen of another size it stays zoomed, with the same point in the middle', async ({ page }) => {
  await openOf(page, 'image/jpeg')
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }
  // Far from its middle, where it shows whether the way there has grown with it
  await zoomBy(page, [width * 0.2, height / 2], 40, 200)
  const before = await pointAt(page, [width / 2, height / 2])
  await page.setViewportSize({ width: height, height: width })
  // The page is told of its size with the next frame
  await expect(async () => near(await pointAt(page, [height / 2, width / 2]), before, 0.02)).toPass({ timeout: 5000 })
  expect((await seen(page)).scale).toBeGreaterThan(2)
  expect(await isBare(page)).toBe(true)
})

test('when the list changes under it, it stays zoomed', async ({ page, words }) => {
  const { photo, next } = await openClose(page)
  const before = await seen(page)
  await add(page, 2)
  await comeBack(page)
  await expect(page.locator('[role=region]')).toHaveAttribute('aria-label', words.photoCount(422))
  await shows(page, photo)
  expect(await seen(page)).toEqual(before)
  expect(await isBare(page)).toBe(true)
  await page.keyboard.press('ArrowRight')
  await rest(page)
  await shows(page, next)
})

test('a video stays as large as it is, and none of it reaches the list', async ({ page }) => {
  const { photos, at } = await openOf(page, 'video/webm')
  await settled(page)
  const inRow = await columns(page)
  const point = centerOf(page)
  await zoomBy(page, point, 60, 200)
  expect((await seen(page)).scale).toBeCloseTo(1)
  expect(await isBare(page)).toBe(false)
  // Each press counts by itself
  await play(page, press(point))
  expect(await isBare(page)).toBe(true)
  await play(page, press(point, 100))
  expect(await isBare(page)).toBe(false)
  await shows(page, photos[at])
  expect(await columns(page)).toBe(inRow)
})

test('pinched while it still goes back up, it stays zoomed', async ({ page }) => {
  const { photos, at } = await openOf(page, 'image/jpeg')
  const [x, y] = centerOf(page)
  // Let go of, the photo is on its way back while a trackpad zooms it, which no finger tells of
  await viewer(page).evaluate((e, [left, top]) => {
    const ground = e.firstElementChild
    const time = performance.now()
    const finger = (type: string, clientY: number, after: number) =>
      ground?.dispatchEvent(
        Object.defineProperty(new PointerEvent(type, { bubbles: true, pointerId: 5, pointerType: 'touch', clientX: left, clientY, button: type === 'pointermove' ? -1 : 0 }), 'timeStamp', { value: time + after }),
      )
    finger('pointerdown', top, 0)
    finger('pointermove', top + 60, 20)
    finger('pointermove', top + 60, 220)
    finger('pointerup', top + 60, 230)
    ground?.dispatchEvent(Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), { ctrlKey: true, deltaY: -90, deltaMode: 0, clientX: left, clientY: top }))
  }, [x, y] as const)
  await rest(page)
  await isOpen(page)
  expect((await seen(page)).scale).toBeGreaterThan(1.5)
  await shows(page, photos[at])
})

test('keys zoom it around the middle of the screen, and move it with Shift', async ({ page }) => {
  const { photos, at } = await openOf(page, 'image/jpeg')
  const all = await seen(page)
  const { width } = page.viewportSize() ?? { width: 0 }
  // There is nothing to move yet, and it is none of the keys that go on
  await page.keyboard.press('Shift+ArrowRight')
  await rest(page)
  expect(await seen(page)).toEqual(all)
  const before = await pointAt(page, centerOf(page))
  for (const key of ['+', '=', '+']) await page.keyboard.press(key)
  await rest(page)
  expect((await seen(page)).scale).toBeCloseTo(Math.min(1.5 ** 3, Math.max(3, 4000 / all.width)), 1)
  near(await pointAt(page, centerOf(page)), before)
  expect(await isBare(page)).toBe(true)

  const from = await seen(page)
  await page.keyboard.press('Shift+ArrowRight')
  await rest(page)
  expect(from.x - (await seen(page)).x).toBeCloseTo(width / 4, 0)
  for (let i = 0; i < 12; i++) await page.keyboard.press('Shift+ArrowLeft')
  await rest(page)
  expect((await seen(page)).x).toBeCloseTo(0, 0)
  await shows(page, photos[at])

  for (let i = 0; i < 4; i++) await page.keyboard.press('-')
  await rest(page)
  expect(await seen(page)).toEqual(all)
  expect(await isBare(page)).toBe(false)
})

test('no key zooms a video, and its slider keeps those it has', async ({ page, words }) => {
  await openVideo(page, words)
  await goesOn(page)
  const slider = viewer(page).getByRole('slider')
  for (const where of [viewer(page), slider]) {
    await where.focus()
    const isTaken = await where.evaluate((e) =>
      [['+', false], ['=', false], ['-', false], ['ArrowUp', true], ['ArrowDown', true], ['ArrowLeft', true], ['ArrowRight', true]].map(([key, shiftKey]) => {
        const event = new KeyboardEvent('keydown', { key: String(key), shiftKey: shiftKey === true, bubbles: true, cancelable: true })
        e.dispatchEvent(event)
        return event.defaultPrevented
      }),
    )
    expect(isTaken).not.toContain(true)
  }
  await page.keyboard.press('+')
  await rest(page)
  expect((await seen(page)).scale).toBeCloseTo(1)
  expect(await isBare(page)).toBe(false)
  await goesOn(page)
})

test('the zoom of the browser keeps its keys', async ({ page }) => {
  await openOf(page, 'image/jpeg')
  const isTaken = await viewer(page).evaluate((e) =>
    ['ctrlKey', 'metaKey', 'altKey'].flatMap((held) =>
      ['+', '=', '-'].map((key) => {
        const event = new KeyboardEvent('keydown', { key, [held]: true, bubbles: true, cancelable: true })
        e.dispatchEvent(event)
        return event.defaultPrevented
      }),
    ),
  )
  expect(isTaken).not.toContain(true)
  await rest(page)
  expect((await seen(page)).scale).toBeCloseTo(1)
})

test('zoomed and moved before it has come to its place, it comes there all the same', async ({ page }) => {
  await openOf(page, 'image/jpeg')
  await settled(page)
  await page.keyboard.press('ArrowLeft')
  await rest(page)
  await slowRow(page, true)
  await page.keyboard.press('ArrowRight')
  await stopRow(page)
  await page.keyboard.press('+')
  await stopRow(page)
  // It is as large as it gets by then, or the finger would stop that as well
  await viewer(page).evaluate(async (e) => {
    for (const one of e.getAnimations({ subtree: true })) if (one.playState === 'running') one.finish()
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame)
  })
  await slowRow(page, false)
  const [x, y] = centerOf(page)
  await play(page, [...go([x, y], [x + 20, y]), ...lift([x + 20, y])])
  await rest(page)
  expect((await seen(page)).scale).toBeGreaterThan(1.4)
  const lefts = await viewer(page).evaluate((e) => [...e.querySelectorAll('[style*="--n"]')].map((one) => Math.abs(one.getBoundingClientRect().left)))
  expect(Math.min(...lefts)).toBeLessThan(0.5)
})

test('buttons that are brought back while a press waits for a second one stay', async ({ page }) => {
  await openOf(page, 'image/jpeg')
  await settled(page)
  await play(page, press(centerOf(page)))
  await expect.poll(() => isBare(page)).toBe(true)
  // In the same moment as the press, which would bring them back by itself later on
  await viewer(page).evaluate((e) => {
    addEventListener('pointerup', () => e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })), { once: true })
  })
  await play(page, press(centerOf(page)))
  expect(await isBare(page)).toBe(false)
  await settled(page)
  expect(await isBare(page)).toBe(false)
})

test.describe('with less motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } })
  test('it goes where it rests at once, and no further than the finger', async ({ page }) => {
    await openOf(page, 'image/jpeg')
    const [x, y] = centerOf(page)
    const moving = () => viewer(page).evaluate((e) => e.getAnimations({ subtree: true }).length)
    await play(page, twoPresses([x, y]))
    expect(await moving()).toBe(0)
    const before = await seen(page)
    expect(before.scale).toBeGreaterThan(2.45)
    await play(page, [
      { finger: 1, at: [x, y], does: 'down', after: 600 },
      { finger: 1, at: [x - 20, y], does: 'move' },
      { finger: 1, at: [x - 50, y], does: 'move' },
      { finger: 1, at: [x - 50, y], does: 'up', after: 1 },
    ])
    expect(await moving()).toBe(0)
    expect((await seen(page)).x - before.x).toBeCloseTo(-50, 0)
    await play(page, twoPresses([x, y]))
    expect(await moving()).toBe(0)
    expect((await seen(page)).scale).toBeCloseTo(1)
  })
})
