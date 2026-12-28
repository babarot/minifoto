import { change, comeBack } from './change'
import { expect, leaveOut } from './fixture'
import { Fingers, isAt, moving, open, photoAt, scrollTo, send, spots, test, told, topOf, wheel, type Spot } from './pinch'

const middle = [170, 300] as const

/** Two fingers, one above the other, so far from the middle. */
const around = (far: number): [number, number][] => [
  [180, 300 - far],
  [180, 300 + far],
]

const overflow = () => getComputedStyle(window.place).overflowY

test.describe('with fingers', () => {
  test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || !isMobile, 'only Chromium can be given real fingers')

  test('one pinch goes all the way and back, also when the photos under the fingers are gone', async ({ grid }) => {
    await open(grid, { columns: 9, top: 700 })
    const fingers = await Fingers.of(grid)
    const photo = await photoAt(grid, ...middle)
    expect(photo).toBeTruthy()
    await fingers.down(...around(45))
    const touched = await grid.evaluateHandle(() => document.elementFromPoint(180, 255)?.closest('button[aria-label]'))
    await fingers.to(around(290))
    expect((await told(grid)).chosen).toEqual([7, 5, 3, 2, 1])
    expect(await touched.evaluate((e) => e?.isConnected)).toBe(false)
    expect(await isAt(grid, photo, 300)).toBe(true)
    await fingers.to(around(30))
    expect((await told(grid)).chosen).toEqual([7, 5, 3, 2, 1, 2, 3, 5, 7, 9])
    // Exactly there again: it was held once, and not anew with each step
    expect(await isAt(grid, photo, 300)).toBe(true)
    expect(await topOf(grid)).toBe(700)
    await fingers.up()
    expect(await grid.evaluate(() => visualViewport?.scale)).toBe(1)
  })

  test('at an end of the list there and back is where it was', async ({ grid }) => {
    await open(grid, { columns: 2, top: 1_000_000 })
    const end = await topOf(grid)
    const fingers = await Fingers.of(grid)
    await fingers.down([60, 100], [300, 100])
    await fingers.to([
      [150, 100],
      [210, 100],
    ])
    expect((await told(grid)).wanted).toBe(9)
    await fingers.to([
      [0, 100],
      [355, 100],
    ])
    expect((await told(grid)).wanted).toBe(1)
    await fingers.to([
      [60, 100],
      [260, 100],
    ])
    expect((await told(grid)).wanted).toBe(2)
    expect(await topOf(grid)).toBe(end)
    await fingers.up()
  })

  test('fingers lifted one by one neither scroll nor change anything', async ({ grid }) => {
    await open(grid, { columns: 3, top: 3000 })
    const lifted = await grid.evaluateHandle(() => {
      const left: number[] = []
      window.addEventListener('touchend', (e) => left.push(e.touches.length), true)
      return left
    })
    const fingers = await Fingers.of(grid)
    await fingers.down(...around(60))
    await fingers.to(around(90))
    expect((await told(grid)).chosen).toEqual([2])
    const top = await topOf(grid)
    await fingers.upOne()
    await fingers.to([[180, 500]])
    await expect.poll(() => lifted.jsonValue()).toEqual([1])
    expect(await topOf(grid)).toBe(top)
    // A second finger once more goes on from where it is
    await fingers.down([180, 440])
    await fingers.to([
      [180, 500],
      [180, 460],
    ])
    expect((await told(grid)).chosen).toEqual([2, 3])
    await fingers.up()
    // The next finger scrolls as ever
    const from = await topOf(grid)
    await fingers.down([180, 500])
    await fingers.to([[180, 300]])
    await fingers.up()
    await expect.poll(() => topOf(grid)).toBeGreaterThan(from + 50)
    expect((await told(grid)).chosen).toEqual([2, 3])
  })

  test('a second finger in the middle of a scroll stops it, and then changes the columns', async ({ grid }) => {
    await open(grid, { columns: 3, top: 3000 })
    const fingers = await Fingers.of(grid)
    await fingers.down([150, 560])
    await fingers.to([[150, 460]])
    await expect.poll(() => topOf(grid)).toBeGreaterThan(3020)
    await fingers.down([210, 460])
    const together = (y: number): [number, number][] => [
      [150, y],
      [210, y],
    ]
    await fingers.to(together(440), 5)
    await expect.poll(() => grid.evaluate(overflow)).toBe('hidden')
    await grid.evaluate(async () => {
      for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame)
    })
    const top = await topOf(grid)
    await fingers.to(together(200))
    expect(await topOf(grid)).toBe(top)
    expect((await told(grid)).chosen).toEqual([])
    const photo = await photoAt(grid, 170, 460)
    await fingers.to([
      [140, 200],
      [220, 200],
    ])
    expect((await told(grid)).chosen).toEqual([2])
    expect(await isAt(grid, photo, 460)).toBe(true)
    await fingers.up()
    await expect.poll(() => grid.evaluate(overflow)).toBe('auto')
    const from = await topOf(grid)
    await fingers.down([180, 500])
    await fingers.to([[180, 300]])
    await fingers.up()
    await expect.poll(() => topOf(grid)).toBeGreaterThan(from + 50)
  })
})

const touches = (far: number) => ({ touches: around(far).map(([x, y]) => ({ x, y })) })
const gesture = (scale: number) => ({ scale, clientX: 180, clientY: 300 })

// Events that the test makes up, for browsers it cannot give real fingers

test('touch events change the columns, and are kept from the browser', async ({ grid }) => {
  await open(grid, { columns: 3, top: 3000 })
  const photo = await photoAt(grid, ...middle)
  expect(await send(grid, 'button[aria-label]', 'touchstart', touches(50))).toBe(true)
  expect(await send(grid, 'button[aria-label]', 'touchmove', touches(70))).toBe(true)
  expect(await send(grid, 'button[aria-label]', 'touchmove', touches(95))).toBe(true)
  await send(grid, 'button[aria-label]', 'touchend', { touches: [] })
  expect((await told(grid)).chosen).toEqual([2, 1])
  expect(await isAt(grid, photo, 300)).toBe(true)
  expect(await send(grid, 'button[aria-label]', 'touchstart', { touches: [{ x: 10, y: 10 }] })).toBe(false)
})

test('a wheel with the control key changes the columns, and one without scrolls', async ({ grid }) => {
  await open(grid, { columns: 3, top: 3000 })
  const photo = await photoAt(grid, ...middle)
  // A trackpad tells of it little by little. All in one go: a pause is an end
  const kept = await grid.evaluate(() =>
    Array.from({ length: 6 }, () => {
      const turn = new WheelEvent('wheel', { ctrlKey: true, deltaY: -5, clientX: 180, clientY: 300, bubbles: true, cancelable: true })
      window.place.querySelector('button[aria-label]')?.dispatchEvent(turn)
      return turn.defaultPrevented
    }),
  )
  expect(kept).toEqual(Array(6).fill(true))
  expect((await told(grid)).chosen).toEqual([2])
  expect(await isAt(grid, photo, 300)).toBe(true)
  await wheel(grid, 100)
  expect((await told(grid)).chosen).toEqual([2, 3])
  expect(await send(grid, 'button[aria-label]', 'wheel', { ctrlKey: false, deltaY: 100, deltaMode: 0 })).toBe(false)
  expect((await told(grid)).chosen).toEqual([2, 3])
})

test('a trackpad pinches again after a finger whose photo has scrolled away', async ({ grid }) => {
  await open(grid, { columns: 3, top: 3000 })
  const photo = await grid.evaluateHandle(() => window.place.querySelector('button[aria-label]'))
  const finger = (type: string, isDown: boolean) =>
    photo.evaluate(
      (target, [name, down]) => {
        const list = down ? [{ identifier: 0, clientX: 100, clientY: 100, target }] : []
        target?.dispatchEvent(Object.assign(new Event(name, { bubbles: true, cancelable: true }), { touches: list }))
      },
      [type, isDown] as const,
    )
  await finger('touchstart', true)
  await scrollTo(grid, 0)
  expect(await photo.evaluate((e) => e?.isConnected)).toBe(false)
  await finger('touchend', false)
  await wheel(grid, -30)
  expect((await told(grid)).chosen).toEqual([2])
})

test('gesture events change the columns', async ({ grid }) => {
  await open(grid, { columns: 3, top: 3000 })
  expect(await send(grid, 'button[aria-label]', 'gesturestart', gesture(1))).toBe(true)
  for (const scale of [1.2, 1.4, 1.9, 0.9]) expect(await send(grid, 'button[aria-label]', 'gesturechange', gesture(scale))).toBe(true)
  await send(grid, 'button[aria-label]', 'gestureend', gesture(0.9))
  expect((await told(grid)).chosen).toEqual([2, 1, 2])
})

test('what something else has taken changes nothing', async ({ grid }) => {
  await open(grid, { columns: 3, top: 3000 })
  await grid.evaluate(() => {
    for (const name of ['touchstart', 'wheel', 'gesturestart']) {
      window.place.addEventListener(name, (e) => e.preventDefault(), { passive: false })
    }
  })
  await send(grid, 'button[aria-label]', 'touchstart', touches(50))
  await send(grid, 'button[aria-label]', 'touchmove', touches(200))
  await send(grid, 'button[aria-label]', 'touchend', { touches: [] })
  await wheel(grid, -100)
  await send(grid, 'button[aria-label]', 'gesturestart', gesture(1))
  await send(grid, 'button[aria-label]', 'gesturechange', gesture(3))
  expect((await told(grid)).chosen).toEqual([])
})

test('something over the photos can have a pinch of its own', async ({ grid }) => {
  await open(grid, { columns: 3, top: 3000 })
  await grid.evaluate(() => {
    const over = document.createElement('div')
    over.id = 'over'
    document.body.append(over)
    const scales: number[] = []
    Object.assign(window, { scales })
    const clock = { now: () => 0, after: () => () => {} }
    const on = { begin: () => true, move: (scale: number) => void scales.push(scale), hold: () => {}, end: () => {} }
    window.pinching.watchPinches(over, on, clock)
  })
  await send(grid, '#over', 'touchstart', touches(50))
  await send(grid, '#over', 'touchmove', touches(100))
  await send(grid, '#over', 'touchend', { touches: [] })
  await wheel(grid, -100, '#over')
  await send(grid, '#over', 'gesturestart', gesture(1))
  await send(grid, '#over', 'gesturechange', gesture(3))
  const scales = await grid.evaluate(() => (window as unknown as { scales: number[] }).scales.map((s) => Math.round(s * 10) / 10))
  // The gesture ends the pinch of the wheel
  expect(scales).toEqual([2, 2.7, 3])
  expect((await told(grid)).chosen).toEqual([])
})

/** Stops everything that moves at a part of its way. */
const holdAt = (page: Parameters<typeof told>[0], part: number) =>
  page.evaluate((at) => {
    for (const a of window.place.getAnimations({ subtree: true })) {
      if (a instanceof CSSTransition) continue
      a.pause()
      a.currentTime = at * 1_000_000
    }
  }, part)

function same(some: Spot[], others: Spot[]) {
  const there = new Map(others.map((spot) => [spot.name, spot]))
  const both = some.flatMap((spot) => {
    const other = there.get(spot.name)
    return other ? [[spot, other] as const] : []
  })
  for (const [one, other] of both) {
    for (const side of ['x', 'y', 'width', 'height'] as const) {
      expect(Math.abs(one[side] - other[side]), `${side} of ${one.name}`).toBeLessThan(1.5)
    }
  }
  return both.length
}

const onScreen = (all: Spot[]) => all.filter((s) => s.y < 600 && s.y + s.height > 0)

for (const [from, to, by, dates] of [
  [3, 5, 30, 'float'],
  [5, 3, -30, 'float'],
  [2, 1, -30, 'float'],
  [3, 2, -30, 'split'],
] as const) {
  test(`from ${from} to ${to} columns, photos move from where they were (${dates})`, async ({ grid }) => {
    await open(grid, { columns: from, top: 3000, dates, time: '1000s' })
    const before = onScreen(await spots(grid))
    expect(before.length).toBeGreaterThan(from)
    await wheel(grid, by)
    await holdAt(grid, 0)
    // All that was on the screen is still there, also what goes off it
    expect(same(before, await spots(grid))).toBe(before.length)
    await holdAt(grid, 0.999_999)
    const end = onScreen(await spots(grid))
    await grid.evaluate(() => {
      for (const a of window.place.getAnimations({ subtree: true })) a.finish()
    })
    await expect.poll(() => moving(grid)).toBe(0)
    expect(same(end, await spots(grid))).toBe(end.length)
    expect((await told(grid)).wanted).toBe(to)
  })
}

test('another step on the way goes on from there', async ({ grid }) => {
  await open(grid, { columns: 3, top: 3000, time: '1000s' })
  await wheel(grid, 30)
  await holdAt(grid, 0.2)
  const before = onScreen(await spots(grid))
  await wheel(grid, 30)
  await holdAt(grid, 0)
  expect((await told(grid)).chosen).toEqual([5, 7])
  expect(same(before, await spots(grid))).toBe(before.length)
})

test('told of the same again, the grid lets photos move on', async ({ grid }) => {
  await open(grid, { columns: 3, top: 3000, time: '1000s' })
  await wheel(grid, 30)
  const way = await grid.evaluateHandle(() => window.place.getAnimations({ subtree: true }).filter((a) => !(a instanceof CSSTransition)))
  const looks = await grid.evaluate(() => {
    let fresh = 0
    window.grid.set({})
    window.grid.set({ columns: () => 5, look: (l, first) => void (first !== undefined && l.columns === 5 && fresh++) })
    return fresh
  })
  // The same movements, and not new ones from where they were
  const kept = await way.evaluate((all) => [all.length > 0, all.every((a) => a.playState === 'running')])
  expect(kept).toEqual([true, true])
  // Who looks from now on is told at once
  expect(looks).toBe(1)
  expect((await told(grid)).starts).toBe(1)
})

test('columns that are set from outside move the photos as well, also while the grid tells of them', async ({ grid }) => {
  await open(grid, { columns: 3, top: 3000, time: '1000s' })
  await grid.evaluate(() => window.grid.set({ columns: () => 5 }))
  expect(await moving(grid)).toBeGreaterThan(0)
  await grid.evaluate(() => window.grid.set({ choose: (n) => window.grid.set({ columns: () => n }) }))
  await holdAt(grid, 0.999_999)
  const photo = await photoAt(grid, ...middle)
  await wheel(grid, 30)
  expect(await moving(grid)).toBeGreaterThan(0)
  await holdAt(grid, 0.999_999)
  expect(await isAt(grid, photo, 300)).toBe(true)
})

test('the list changes in the middle of a pinch, and the photo between the fingers stays there', async ({ grid, problems }) => {
  await open(grid, { columns: 3, top: 500, time: '1000s' })
  const photo = await photoAt(grid, ...middle)
  expect(photo).toBeTruthy()
  await send(grid, 'button[aria-label]', 'touchstart', touches(50))
  await send(grid, 'button[aria-label]', 'touchmove', touches(70))
  expect(await moving(grid)).toBeGreaterThan(0)
  await change(grid, 3)
  await comeBack(grid)
  await expect.poll(() => grid.evaluate(() => window.store.photos.view('library').state().list?.count)).toBe(423)
  // No photo is on its way any more: the numbers they went by are others now
  expect(await moving(grid)).toBe(0)
  expect(await isAt(grid, photo, 300)).toBe(true)
  // The same pinch goes on from there
  for (const [far, columns] of [
    [95, 1],
    [70, 2],
    [50, 3],
  ] as const) {
    await send(grid, 'button[aria-label]', 'touchmove', touches(far))
    await holdAt(grid, 0.999_999)
    expect((await told(grid)).wanted).toBe(columns)
    expect(await isAt(grid, photo, 300)).toBe(true)
  }
  leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 404 (Not Found)')
})

test('nothing moves for those who want it still', async ({ grid }) => {
  await grid.emulateMedia({ reducedMotion: 'reduce' })
  await open(grid, { columns: 3, top: 3000, time: '1000s' })
  await wheel(grid, 30)
  expect((await told(grid)).chosen).toEqual([5])
  expect(await moving(grid)).toBe(0)
  await expect.poll(async () => new Set((await spots(grid)).map((s) => s.x)).size).toBe(5)
})

test('photos move for as long as the styles say', async ({ grid }) => {
  await open(grid, { columns: 3 })
  const times = await grid.evaluate(() => {
    window.place.style.removeProperty('--time-move')
    window.grid.set({ columns: () => 5 })
    return window.place.getAnimations({ subtree: true }).flatMap((a) => (a instanceof CSSTransition ? [] : [a.effect?.getTiming().duration]))
  })
  expect([...new Set(times)]).toEqual([320])
})

test('closed, it takes no more pinches, not even of a photo that is gone', async ({ grid }) => {
  await open(grid, { columns: 9, top: 700 })
  const kept = await grid.evaluate(() => {
    const target = window.place.querySelector('button[aria-label]')
    if (!target) throw new Error('no photo')
    const event = (name: string, far: number) => {
      const touching = [300 - far, 300 + far].map((clientY, identifier) => ({ identifier, clientX: 180, clientY, target }))
      const made = Object.assign(new Event(name, { bubbles: true, cancelable: true }), { touches: touching })
      target.dispatchEvent(made)
      return made.defaultPrevented
    }
    const during = [event('touchstart', 45), event('touchmove', 70), event('touchmove', 100), event('touchmove', 160), event('touchmove', 250)]
    const isGone = !target.isConnected
    window.grid.close()
    return { during, isGone, after: event('touchmove', 50) }
  })
  expect(kept).toEqual({ during: [true, true, true, true, true], isGone: true, after: false })
  const { chosen } = await told(grid)
  await send(grid, 'body', 'wheel', { ctrlKey: true, deltaY: 100, deltaMode: 0, clientX: 180, clientY: 300 })
  expect((await told(grid)).chosen).toEqual(chosen)
  expect(await grid.evaluate(() => [window.place.childNodes.length, window.place.className])).toEqual([0, ''])
})
