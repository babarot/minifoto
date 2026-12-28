import type { Page, Route } from '@playwright/test'
import type { Month, Skeleton } from '../src/api/gen/server'
import { expect, leaveOut, test as base } from './fixture'
import { openQuiet, putInto, scriptOf, type Script } from './script'

type Made = typeof import('../src/grid/grid')

declare global {
  interface Window {
    drawing: Made
    grid: ReturnType<Made['createGrid']>
    place: HTMLElement
    asked: number[]
    laid: { top: number | undefined; columns: number; times: number }
    count: { going: number; most: number; givenUp: number; silent: boolean }
  }
}

/** The grid by itself in a page, so that it can be laid out in every way. It shows no words but dates. */
const test = base.extend<{ grid: Page }, { scripts: [Script, Script] }>({
  scripts: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright wants the pattern
    async ({}, provide) => provide([await scriptOf('photos/index.ts'), await scriptOf('grid/grid.ts')]),
    { scope: 'worker' },
  ],
  grid: async ({ page, scripts: [store, drawing], server }, provide) => {
    await openQuiet(page)
    await putInto(page, server, 'store', store)
    await putInto(page, server, 'drawing', drawing)
    await provide(page)
  },
})

const size = { width: 360, height: 600 }

/** Opens the grid, and waits until the list is laid out and can be scrolled. */
async function open(page: Page) {
  await page.evaluate(({ width, height }) => {
    const place = document.createElement('div')
    // Without a scrollbar: one that takes room would lay the photos out in
    // another way, and there is one only on some machines
    place.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;background:#fff;scrollbar-width:none`
    document.body.append(place)
    window.place = place
    window.grid = window.drawing.createGrid(place, window.store.photos.view('library'), {
      columns: () => 3,
      shape: 'square',
      dates: 'float',
      covered: 0,
      bottom: 0,
    })
  }, size)
  await expect.poll(async () => (await seen(page)).length).toBeGreaterThan(9)
}

type Seen = { name: string | null; x: number; y: number; width: number; height: number; picture: boolean; blur: boolean; color: string }

/** The photos in the page, in its order, with where they are in the place. */
const seen = (page: Page): Promise<Seen[]> =>
  page.evaluate(() => {
    const from = window.place.getBoundingClientRect()
    return [...window.place.querySelectorAll<HTMLElement>('div > div > div')].map((e) => {
      const { x, y, width, height } = e.getBoundingClientRect()
      const image = e.querySelector('img')
      return {
        name: e.getAttribute('aria-label'),
        x: x - from.x,
        y: y - from.y,
        width,
        height,
        picture: image !== null && getComputedStyle(image).opacity === '1',
        blur: e.querySelector('canvas') !== null,
        color: e.style.backgroundColor,
      }
    })
  })

const onScreen = (all: Seen[]) => all.filter((p) => p.y < size.height && p.y + p.height > 0)

/** Waits until every photo on the screen has its picture, and gives those. */
async function settled(page: Page) {
  let found: Seen[] = []
  await expect(async () => {
    found = onScreen(await seen(page))
    expect(found.length).toBeGreaterThan(0)
    expect(found.filter((p) => !p.picture)).toEqual([])
  }).toPass()
  return found
}

/** Scrolls, and waits until the grid has drawn it: what is near is in the page before that. */
const scrollTo = (page: Page, top: number) =>
  page.evaluate(async (y) => {
    const { place } = window
    const before = place.scrollTop
    const told = new Promise((done) => place.addEventListener('scroll', done, { once: true }))
    place.scrollTop = y
    if (place.scrollTop !== before) await told
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame)
  }, top)

/** Hides the place or shows it again, and waits until the grid is told: it is not when there is no frame in between. */
const show = (page: Page, display: 'none' | 'block') =>
  page.evaluate(async (d) => {
    window.place.style.display = d
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame)
  }, display)

/** Waits until all that is known of the photos is there. Months that are not on the screen are read one after the other, which can take long. */
const everyMonth = (page: Page) =>
  expect
    .poll(
      () =>
        page.evaluate(() => {
          const view = window.store.photos.view('library')
          return view.state().list?.bones.every((_, i) => view.photos(i))
        }),
      { timeout: 20_000 },
    )
    .toBe(true)

/** Stops the clock of the page, which has to be Playwright's, once all that was put off is done. */
async function stopClock(page: Page) {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
}

/**
 * Scrolls on by so many frames, with the clock stopped. Each frame is 16 ms
 * for the page, however long the machine takes, so the scroll is as fast
 * everywhere.
 */
async function scrollOn(page: Page, frames: number, step: number) {
  for (let i = 0; i < frames; i++) {
    await page.evaluate(async (by) => {
      const { place } = window
      const told = new Promise((done) => place.addEventListener('scroll', done, { once: true }))
      place.scrollTop += by
      await told
    }, step)
    await page.clock.runFor(16)
  }
}

const topOf = (page: Page) => page.evaluate(() => window.place.scrollTop)

/** Lets time go by in the page: what it had put off until then is done, however busy the machine is. */
const pass = (page: Page, ms: number) => page.evaluate((time) => new Promise((done) => setTimeout(done, time)), ms)

/** Counts the requests for pictures. */
function countPictures(page: Page) {
  const asked: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/photo/')) asked.push(r.url())
  })
  return asked
}

/** Has the page told that it was hidden and shown again, which reads the list anew. */
const comeBack = (page: Page) =>
  page.evaluate(() => {
    for (const state of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    }
  })

test('photos have their places before anything else is known, and keep them', async ({ grid }) => {
  const months: Route[] = []
  let hold = true
  await grid.route('**/api/view/library/*', (route) => (hold ? void months.push(route) : route.continue()))
  await open(grid)
  const before = await seen(grid)
  expect(before.every((p) => p.name === null && !p.blur && !p.picture && p.color === '')).toBe(true)
  hold = false
  for (const route of months) await route.continue()
  await settled(grid)
  const place = ({ x, y, width, height }: Seen) => ({ x, y, width, height })
  expect((await seen(grid)).map(place)).toEqual(before.map(place))
})

test('the color is first, then the blur once it rests, and the picture over it', async ({ grid }) => {
  await grid.clock.install()
  const held: Route[] = []
  let hold = true
  await grid.route('**/api/photo/**', (route) => (hold ? void held.push(route) : route.continue()))
  await open(grid)
  await expect.poll(async () => onScreen(await seen(grid)).every((p) => p.blur)).toBe(true)
  const blurred = onScreen(await seen(grid))
  expect(blurred.every((p) => p.color.startsWith('rgb') && !p.picture)).toBe(true)
  // Colored in the frame it comes into the page, and not blurred in the middle
  // of a scroll. A photo has no color before its month is there
  await everyMonth(grid)
  await stopClock(grid)
  await grid.evaluate(() => {
    for (const e of window.place.querySelectorAll('[role=img]')) e.setAttribute('data-old', '')
  })
  await scrollOn(grid, 5, 300)
  const fresh = () =>
    grid.evaluate(() =>
      [...window.place.querySelectorAll<HTMLElement>('[role=img]:not([data-old])')].map((e) => ({
        color: e.style.backgroundColor,
        blur: e.querySelector('canvas') !== null,
      })),
    )
  const during = await fresh()
  expect(during.length).toBeGreaterThan(0)
  expect(during.filter((p) => p.color === '' || p.blur)).toEqual([])
  await grid.clock.resume()
  await expect.poll(async () => (await fresh()).every((p) => p.blur)).toBe(true)
  hold = false
  for (const route of held) await route.continue().catch(() => {})
  await settled(grid)
})

/**
 * Has no picture come, and counts how many are waited for. It counts in the
 * page: told from outside, an end can come after the start it made room for.
 */
async function holdPictures(grid: Page) {
  await grid.evaluate(() => {
    const real = window.fetch
    const count = { going: 0, most: 0, givenUp: 0, silent: true }
    window.count = count
    window.fetch = (url, init) => {
      if (!count.silent || !String(url).includes('api/photo/')) return real(url, init)
      count.most = Math.max(count.most, ++count.going)
      return new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => {
          count.going--
          count.givenUp++
          reject(new DOMException('given up', 'AbortError'))
        })
      })
    }
  })
}

test('pictures that do not come hold few connections, and are asked for again', async ({ grid }) => {
  await holdPictures(grid)
  await grid.clock.install()
  await open(grid)
  const count = () => grid.evaluate(() => window.count)
  await expect.poll(async () => (await count()).going).toBe(4)
  // Some may have made room already, for others that are on the screen
  const { givenUp } = await count()
  // The time of the page goes by faster than that of the test
  await grid.clock.fastForward(5000)
  await expect.poll(async () => (await count()).givenUp).toBeGreaterThanOrEqual(givenUp + 4)
  expect((await count()).most).toBe(4)
  await grid.evaluate(() => void (window.count.silent = false))
  await expect(async () => {
    await grid.clock.fastForward(5000)
    // A slow server has to have the time to answer
    await expect.poll(async () => onScreen(await seen(grid)).filter((p) => !p.picture), { timeout: 1000 }).toEqual([])
  }).toPass()
})

test('a picture that fails leaves the blur, and is asked for again', async ({ grid, problems }) => {
  let failing = true
  await grid.route('**/api/photo/**', (route) => (failing ? route.fulfill({ status: 502, json: { code: 'immich_failed' } }) : route.continue()))
  await open(grid)
  await expect.poll(async () => onScreen(await seen(grid)).every((p) => p.blur && !p.picture)).toBe(true)
  failing = false
  await settled(grid)
  leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 502 (Bad Gateway)')
})

test('what is no picture is taken away again', async ({ grid }) => {
  let failing = true
  await grid.route('**/api/photo/**', (route) => (failing ? route.fulfill({ contentType: 'image/jpeg', body: 'made up' }) : route.continue()))
  await open(grid)
  await expect.poll(async () => onScreen(await seen(grid)).every((p) => p.blur)).toBe(true)
  await expect(grid.locator('[role=img] img')).toHaveCount(0)
  failing = false
  await settled(grid)
})

test('pictures of photos that rush by are not read, and those left behind are given up', async ({ grid }) => {
  await grid.clock.install()
  await open(grid)
  await settled(grid)
  // A month that comes in would start pictures as well
  await everyMonth(grid)
  await grid.route('**/api/photo/**', () => {})
  const asked = countPictures(grid)
  const failed: string[] = []
  grid.on('requestfailed', (r) => failed.push(r.url()))
  await stopClock(grid)
  await scrollOn(grid, 20, 400)
  // Those of the first frame, before it was known to be fast. They are given up
  expect(asked.length).toBeLessThanOrEqual(4)
  await expect.poll(() => asked.every((url) => failed.includes(url))).toBe(true)
  const passed = asked.length

  // Where it stops they are read, and given up when it goes on
  await grid.clock.resume()
  await expect.poll(() => asked.length).toBeGreaterThanOrEqual(passed + 4)
  const there = asked.slice(passed)
  await scrollTo(grid, 0)
  await expect.poll(() => there.every((url) => failed.includes(url))).toBe(true)
})

test('the photo being read stays where it is when the width changes', async ({ grid }) => {
  await open(grid)
  await scrollTo(grid, 3000)
  const before = await settled(grid)
  const [first] = before.filter((p) => p.y >= 0)
  const resize = (width: number) => grid.evaluate((w) => void (window.place.style.width = `${w}px`), width)
  await resize(300)
  await expect.poll(async () => (await seen(grid))[0]?.width).toBeLessThan(first?.width ?? 0)
  const during = (await seen(grid)).find((p) => p.name === first?.name)
  expect(Math.abs((during?.y ?? Infinity) - (first?.y ?? 0))).toBeLessThan(first?.height ?? 0)
  // There and back again it is exactly where it was
  await resize(size.width)
  await expect.poll(async () => (await settled(grid)).find((p) => p.name === first?.name)).toEqual(first)
  expect(await topOf(grid)).toBe(3000)
})

test('what is read stays as far below the header when that is of another height', async ({ grid }) => {
  await open(grid)
  const cover = (covered: number) => grid.evaluate((height) => window.grid.set({ covered: height }), covered)
  await cover(50)
  for (const top of [1000, 1_000_000]) {
    await scrollTo(grid, top)
    const before = await topOf(grid)
    const [first] = (await settled(grid)).filter((p) => p.y >= 50)
    const below = async (covered: number) => ((await seen(grid)).find((p) => p.name === first?.name)?.y ?? Infinity) - covered
    const far = await below(50)
    await cover(110)
    expect(await below(110)).toBe(far)
    // Hidden, it is told only of the sum
    await show(grid, 'none')
    await cover(80)
    await cover(70)
    await show(grid, 'block')
    expect(await below(70)).toBe(far)
    await cover(50)
    expect(await topOf(grid)).toBe(before)
  }
  // At the top it stays at the top
  await scrollTo(grid, 0)
  await cover(110)
  expect(await topOf(grid)).toBe(0)
  expect(onScreen(await seen(grid))[0]?.y).toBe(110)
})

test('a grid that was hidden is where it was', async ({ grid }) => {
  await open(grid)
  await scrollTo(grid, 3000)
  const before = await settled(grid)
  await show(grid, 'none')
  await show(grid, 'block')
  expect(await settled(grid)).toEqual(before)
})

/** Has the server answer with a list in which the latest month has changed: its first photos are gone, or there twice. */
async function change(page: Page, by: number) {
  const version = '0'.repeat(32)
  let old: string | undefined
  await page.route('**/api/view/library', async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as Skeleton
    const [month] = body.months
    if (month) {
      old = month.version
      const bytes = Buffer.from(month.ratios, 'base64')
      const first = month.days[0]
      if (first) first[1] += by
      if (first && first[1] <= 0) throw new Error('the first day has too few photos for this test')
      month.version = version
      month.ratios = Buffer.concat([Buffer.alloc(Math.max(by, 0), 128), bytes.subarray(Math.max(-by, 0))]).toString('base64')
    }
    await route.fulfill({ response, json: body })
  })
  await page.route(`**/api/view/library/*?v=${version}`, async (route) => {
    const response = await route.fetch({ url: route.request().url().replace(version, old ?? '') })
    const body = (await response.json()) as Month
    const lists = Object.entries(body).map(([name, list]) => {
      const added = Array.from({ length: Math.max(by, 0) }, (_, i) => (name === 'ids' ? `ffffffff-0000-4000-8000-00000000000${i}` : list[0]))
      return [name, [...added, ...list.slice(Math.max(-by, 0))]]
    })
    await route.fulfill({ response, json: Object.fromEntries(lists) })
  })
}

for (const [what, hidden] of [
  ['on the screen', false],
  ['hidden', true],
] as const) {
  test(`the photo being read stays where it is when the list changes, ${what}`, async ({ grid, problems }) => {
    await open(grid)
    await scrollTo(grid, 500)
    const before = await settled(grid)
    const [first] = before.filter((p) => p.y >= 0)
    await change(grid, 3)
    // Those near the screen too, or they are read later and counted
    await expect.poll(async () => (await seen(grid)).every((p) => p.picture)).toBe(true)
    const asked = countPictures(grid)
    if (hidden) await show(grid, 'none')
    const all = () => grid.evaluate(() => window.store.photos.view('library').state().list?.count)
    await comeBack(grid)
    await expect.poll(all).toBe(423)
    if (hidden) await show(grid, 'block')
    // Three more are a row more. This comes first: until it is laid out anew,
    // everything is where it was
    await expect.poll(() => topOf(grid)).toBeGreaterThan(500)
    await expect.poll(async () => onScreen(await seen(grid)).find((p) => p.name === first?.name)).toEqual(first)
    await settled(grid)
    const kept = await settled(grid)
    expect(kept).toEqual(before)
    expect(asked.filter((url) => !url.includes('ffffffff')).length).toBeLessThan(before.length)
    leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 404 (Not Found)')
  })
}

test('at the top it stays at the top, where the new photos are', async ({ grid, problems }) => {
  await open(grid)
  const [first] = await settled(grid)
  await change(grid, 3)
  await comeBack(grid)
  await expect.poll(async () => (await seen(grid))[3]?.y).toBeGreaterThan(0)
  expect(await topOf(grid)).toBe(0)
  await expect.poll(async () => (await seen(grid))[3]?.name).toBe(first?.name)
  leaveOut(problems, 'console: Failed to load resource: the server responded with a status of 404 (Not Found)')
})

test('days have headings, photos their own shape, and what is read stays', async ({ grid }) => {
  await open(grid)
  await scrollTo(grid, 3000)
  const [first] = (await settled(grid)).filter((p) => p.y >= 0)
  await grid.evaluate(() => window.grid.set({ dates: 'split', shape: 'ratio' }))
  const all = await settled(grid)
  expect(all.map((p) => p.name)).toContain(first?.name)
  expect(new Set(all.map((p) => Math.round((p.width / p.height) * 10))).size).toBeGreaterThan(1)
  const headings = grid.getByRole('heading', { level: 2 })
  await expect(headings.first()).toHaveText(/\d+.*\d+ photos?$/)

  // Each heading has its number of photos after it, in the page as on the screen
  await scrollTo(grid, 0)
  await expect.poll(() => topOf(grid)).toBe(0)
  await settled(grid)
  const order = await grid.evaluate(() =>
    [...(window.place.firstElementChild?.children ?? [])].map((e) => ({ day: e.tagName === 'H2' ? e.textContent : null, y: e.getBoundingClientRect().y })),
  )
  expect(order.map((o) => o.y)).toEqual(order.map((o) => o.y).toSorted((a, b) => a - b))
  const days = order.flatMap((o, i) => (o.day === null ? [] : [{ at: i, count: Number(/(\d+) photos?$/.exec(o.day)?.[1]) }]))
  expect(days.length).toBeGreaterThan(1)
  for (const [i, day] of days.slice(0, -1).entries()) expect((days[i + 1]?.at ?? 0) - day.at - 1).toBe(day.count)
})

test('it tells which photo is the first below the header, and how the list is laid out', async ({ grid }) => {
  const covered = 50
  await open(grid)
  await grid.evaluate((height) => {
    window.laid = { top: undefined, columns: 0, times: 0 }
    window.grid.set({
      covered: height,
      look: (l, first) => {
        // Where the row of the photo is on the screen, if it is the first of a row
        const row = first === undefined ? -1 : l.rowFirst.indexOf(first)
        const top = l.rowTop[row]
        window.laid = { top: top === undefined ? undefined : top - window.place.scrollTop, columns: l.columns, times: window.laid.times + 1 }
      },
    })
  }, covered)
  const told = () => grid.evaluate(() => window.laid)
  const firstBelow = async () => (await seen(grid)).find((p) => p.y + p.height > covered)?.y

  // At the top, where the first row begins below the header
  expect(await told()).toMatchObject({ top: covered, columns: 3 })
  // The row that ends right at the header is hidden, and one pixel of it is enough to be seen
  const height = (await seen(grid))[0]?.height ?? 0
  for (const [top, y] of [
    [height, covered + 2],
    [height - 1, covered + 1 - height],
    [2345, undefined],
  ] as const) {
    await scrollTo(grid, top)
    const now = await told()
    expect(now.top).toBe(await firstBelow())
    if (y !== undefined) expect(now.top).toBe(y)
  }

  await grid.evaluate(() => window.grid.set({ columns: () => 5, dates: 'split' }))
  const after = await told()
  expect(after).toMatchObject({ top: await firstBelow(), columns: 5 })

  // Hidden, nothing is in sight, and nothing is told
  await show(grid, 'none')
  expect((await told()).times).toBe(after.times)
})

/** Makes a grid that starts with a photo, and notes the length of the list each time it is asked for one. */
const startWith = (page: Page, anchor: { index: number; within: number; y: number } | undefined, display = 'block') =>
  page.evaluate(
    ({ width, height, held, shown }) => {
      const place = document.createElement('div')
      place.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;background:#fff;scrollbar-width:none;display:${shown}`
      document.body.append(place)
      window.place = place
      window.asked = []
      window.grid = window.drawing.createGrid(place, window.store.photos.view('library'), {
        columns: () => 3,
        shape: 'square',
        dates: 'float',
        covered: 0,
        bottom: 0,
        start(list) {
          window.asked.push(list.count)
          return held
        },
      })
    },
    { ...size, held: anchor, shown: display },
  )

/** Where a photo of the list is on the screen, with rows of three squares. */
const rowAt = (page: Page, index: number) =>
  page.evaluate((i) => {
    const cell = window.place.querySelector<HTMLElement>(':scope > div > div')?.offsetHeight ?? 0
    return Math.floor(i / 3) * (cell + 2) - window.place.scrollTop
  }, index)

test('it starts with the photo it is given, when the list comes', async ({ grid }) => {
  let answer = () => {}
  const held = new Promise<void>((done) => (answer = done))
  await grid.route('**/api/view/library', async (route) => {
    await held
    await route.fallback()
  })
  const asked = countPictures(grid)
  await startWith(grid, { index: 90, within: 0, y: 70 })
  expect(await grid.evaluate(() => window.asked)).toEqual([])
  answer()
  await settled(grid)
  expect(await rowAt(grid, 90)).toBe(70)
  // Never at the top, whose pictures would have been asked for
  const newest = () => grid.evaluate(() => window.store.photos.view('library').picture('thumb', 0) ?? '')
  await expect.poll(newest).not.toBe('')
  const url = await newest()
  expect(asked.filter((other) => other.endsWith(url))).toEqual([])

  // Only once: what is read from then on is what stays
  await scrollTo(grid, 0)
  await grid.evaluate(() => window.grid.set({ shape: 'ratio' }))
  expect(await topOf(grid)).toBe(0)
  expect(await grid.evaluate(() => window.asked)).toEqual([420])
})

test('hidden to begin with, it starts there once it is shown', async ({ grid }) => {
  await open(grid)
  await grid.evaluate(() => window.grid.close())
  // The list is there already
  await startWith(grid, { index: 90, within: 0, y: 70 }, 'none')
  expect(await grid.evaluate(() => window.asked)).toEqual([])
  await show(grid, 'block')
  await settled(grid)
  expect(await rowAt(grid, 90)).toBe(70)
  expect(await grid.evaluate(() => window.asked)).toEqual([420])
})

test('it starts at the top without a photo, or with one that is not in the list', async ({ grid }) => {
  await open(grid)
  for (const index of [undefined, 420, -1]) {
    await grid.evaluate(() => window.grid.close())
    await startWith(grid, index === undefined ? undefined : { index, within: 0, y: 70 })
    await settled(grid)
    expect(await topOf(grid)).toBe(0)
    expect(await grid.evaluate(() => window.asked)).toEqual([420])
  }
})

test('a scroll before the first frame is not undone', async ({ grid }) => {
  await open(grid)
  const tops = await grid.evaluate(async () => {
    const { place } = window
    window.grid.close()
    // The list is there already, and the browser tells of the size only with a frame
    window.grid = window.drawing.createGrid(place, window.store.photos.view('library'), {
      columns: () => 3,
      shape: 'square',
      dates: 'float',
      covered: 0,
      bottom: 0,
    })
    window.grid.set({ dates: 'split' })
    place.scrollTop = 3000
    const before = place.scrollTop
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame)
    return [before, place.scrollTop]
  })
  expect(tops).toEqual([3000, 3000])
})

test('scrolled up, the photos in the page are still in their order', async ({ grid }) => {
  await open(grid)
  await scrollTo(grid, 4000)
  await settled(grid)
  await scrollTo(grid, 3200)
  await settled(grid)
  const places = (await seen(grid)).map((p) => p.y * 1000 + p.x)
  expect(places).toEqual(places.toSorted((a, b) => a - b))
})

test('closed, it leaves the element as it was, and asks for nothing more', async ({ grid }) => {
  await holdPictures(grid)
  await open(grid)
  const count = () => grid.evaluate(() => window.count)
  // Photos that are not on the screen may have been first, and made room
  await everyMonth(grid)
  await expect.poll(async () => (await count()).going).toBe(4)
  const { going, childNodes, className } = await grid.evaluate(() => {
    window.grid.close()
    return { going: window.count.going, childNodes: window.place.childNodes.length, className: window.place.className }
  })
  // It gave up those it waited for, or they would hold their connections
  expect({ going, childNodes, className }).toEqual({ going: 0, childNodes: 0, className: '' })
  await grid.evaluate(() => {
    window.count.most = 0
    window.place.dispatchEvent(new Event('scroll'))
  })
  await pass(grid, 300)
  expect(await count()).toMatchObject({ going: 0, most: 0 })
})
