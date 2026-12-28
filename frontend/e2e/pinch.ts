import type { CDPSession, Page } from '@playwright/test'
import { test as base } from './fixture'
import { named } from './named'
import { openQuiet, putInto, scriptOf, type Script } from './script'

type Grid = typeof import('../src/grid/grid')
type Pinching = typeof import('../src/grid/pinch')

declare global {
  interface Window {
    pinching: Pinching
    /** What the grid under test told of, and what it is asked for. */
    pinched: { wanted: number; chosen: number[]; looks: number; starts: number; opened: string[]; /** What the grid has yet to do later. */ waiting: Set<number> }
  }
}

/** The grid by itself, in a page that keeps the number of columns for it. */
export const test = base.extend<{ grid: Page }, { scripts: [Script, Script, Script] }>({
  scripts: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright wants the pattern
    async ({}, provide) => provide([await scriptOf('photos/index.ts'), await scriptOf('grid/grid.ts'), await scriptOf('grid/pinch.ts')]),
    { scope: 'worker' },
  ],
  grid: async ({ page, scripts: [store, drawing, pinching], server }, provide) => {
    await openQuiet(page)
    await putInto(page, server, 'store', store)
    await putInto(page, server, 'drawing', drawing)
    await putInto(page, server, 'pinching', pinching)
    await provide(page)
  },
})

export const size = { width: 360, height: 600 }

type Opening = { columns: number; top?: number; dates?: 'float' | 'split'; /** How long photos move, as in the CSS. */ time?: string; /** Whether to wait for what the months say. */ named?: boolean }

/** Opens the grid, scrolled to where the test begins. */
export async function open(page: Page, { columns, top = 0, dates = 'float', time = '0s', named: waits = true }: Opening) {
  await page.evaluate(
    ({ size: { width, height }, columns: wanted, dates: as, time: lasts }) => {
      const place = document.createElement('div')
      place.id = 'place'
      place.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;background:#fff;scrollbar-width:none`
      place.style.setProperty('--time-move', lasts)
      document.body.append(place)
      window.place = place
      const told = { wanted, chosen: [] as number[], looks: 0, starts: 0, opened: [] as string[], waiting: new Set<number>() }
      window.pinched = told
      const clock = {
        now: () => performance.now(),
        after(ms: number, run: () => void) {
          const timer = window.setTimeout(() => {
            told.waiting.delete(timer)
            run()
          }, ms)
          told.waiting.add(timer)
          return () => {
            clearTimeout(timer)
            told.waiting.delete(timer)
          }
        },
      }
      const options: Parameters<Grid['createGrid']>[2] = {
        columns: () => told.wanted,
        choose: (n) => {
          told.wanted = n
          told.chosen.push(n)
        },
        look: () => void told.looks++,
        start: () => void told.starts++,
        open: (index) => {
          // The photo of that number, by where it has to be in rows of squares
          const [column, row] = [index % told.wanted, Math.floor(index / told.wanted)]
          const found = [...place.querySelectorAll('button')].find((e) => {
            const side = e.offsetHeight + 2
            const down = e.offsetTop - row * side
            return Math.round(e.offsetLeft / side) === column && down >= 0 && down < side
          })
          told.opened.push(found?.ariaLabel ?? `no photo ${index}`)
        },
        shape: 'square',
        dates: as,
        covered: 0,
        bottom: 0,
      }
      window.grid = (window.drawing as Grid).createGrid(place, window.store.photos.view('library'), options, clock)
    },
    { size, columns, dates, time },
  )
  if (!waits) return void (await page.waitForFunction(() => window.place.querySelector('button')))
  await page.waitForFunction(() => window.place.querySelector('button[aria-label]'))
  await scrollTo(page, top)
}

/** Scrolls, and waits until the grid has drawn it and the photos there have their names. */
export async function scrollTo(page: Page, top: number) {
  await page.evaluate(async (y) => {
    const { place } = window
    const before = place.scrollTop
    const isTold = new Promise((done) => place.addEventListener('scroll', done, { once: true }))
    place.scrollTop = y
    if (place.scrollTop !== before) await isTold
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame)
  }, top)
  await named(page.locator('#place'))
}

/** Waits until a scroll is over for the grid as well, which has nothing left to do later then. A finger before that only stops it. */
export async function rest(page: Page) {
  // A scroll is told of with the next frame
  await page.evaluate(async () => {
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame)
  })
  await page.waitForFunction(() => window.pinched.waiting.size === 0)
}

export const told = (page: Page) => page.evaluate(() => window.pinched)
export const topOf = (page: Page) => page.evaluate(() => window.place.scrollTop)

/** The number of columns, and how many photos are on their way. */
export const moving = (page: Page) =>
  page.evaluate(() => window.place.getAnimations({ subtree: true }).filter((a) => !(a instanceof CSSTransition)).length)

export type Spot = { name: string; x: number; y: number; width: number; height: number }

/** Where photos and headings are seen, on their way as well. Those of the same name are left out. */
export const spots = (page: Page): Promise<Spot[]> =>
  page.evaluate(() => {
    const all = [...window.place.querySelectorAll<HTMLElement>('button[aria-label], h2')].map((e) => {
      const { x, y, width, height } = e.getBoundingClientRect()
      return { name: e.getAttribute('aria-label') ?? e.textContent, x, y, width, height }
    })
    return all.filter((one) => all.filter((other) => other.name === one.name).length === 1)
  })

/** The name of the photo at a point of the screen. */
export const photoAt = (page: Page, x: number, y: number) =>
  page.evaluate(([left, top]) => document.elementFromPoint(left, top)?.closest('button[aria-label]')?.getAttribute('aria-label'), [x, y] as const)

/** Whether a photo is at a height of the screen. Sideways it goes where its number has it. */
export const isAt = (page: Page, name: string | null | undefined, y: number) =>
  page.evaluate(
    ([label, at]) =>
      [...window.place.querySelectorAll('button[aria-label]')].some((e) => {
        const { top, bottom } = e.getBoundingClientRect()
        return e.getAttribute('aria-label') === label && top - 2 <= at && at <= bottom + 2
      }),
    [name, y] as const,
  )

/** Sends an event as browsers do for a pinch, and tells whether the browser would be kept from what it does. */
export const send = (page: Page, on: string, type: string, more: { [name: string]: unknown }) =>
  page.evaluate(
    ([selector, name, values]) => {
      const { touches = [], ...others } = values as { touches?: { x: number; y: number }[] }
      const target = document.querySelector(selector)
      if (!target) throw new Error(`no ${selector}`)
      const event = new Event(name, { bubbles: true, cancelable: true })
      const list = touches.map(({ x, y }, identifier) => ({ identifier, clientX: x, clientY: y, target }))
      Object.assign(event, name.startsWith('touch') ? { touches: list } : {}, others)
      target.dispatchEvent(event)
      return event.defaultPrevented
    },
    [on, type, more] as const,
  )

/** Turns a wheel as a trackpad does for a pinch. */
export const wheel = (page: Page, deltaY: number, on = 'button[aria-label]') =>
  send(page, on, 'wheel', { ctrlKey: true, deltaY, deltaMode: 0, clientX: 180, clientY: 300 })

type Point = [x: number, y: number]

/** Fingers that Chromium takes for real ones: it scrolls and zooms with them. */
export class Fingers {
  #down: Point[] = []
  readonly #session: CDPSession
  private constructor(session: CDPSession) {
    this.#session = session
  }

  static async of(page: Page) {
    return new Fingers(await page.context().newCDPSession(page))
  }

  #send(type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number; id: number }[]) {
    return this.#session.send('Input.dispatchTouchEvent', { type, touchPoints: points })
  }

  #all = () => this.#down.map(([x, y], id) => ({ x, y, id }))

  /** Puts down one more finger, or several at once. */
  async down(...points: Point[]) {
    this.#down.push(...points)
    await this.#send('touchStart', this.#all())
  }

  /**
   * Moves every finger to a place of its own, on a straight way. A slow
   * machine takes a frame for each of the steps, so there are not many.
   */
  async to(points: Point[], steps = 16) {
    const from = this.#down
    for (let i = 1; i <= steps; i++) {
      const on = (a: number, b: number) => a + ((b - a) * i) / steps
      this.#down = from.map(([x, y], n) => [on(x, points[n]?.[0] ?? x), on(y, points[n]?.[1] ?? y)])
      await this.#send('touchMove', this.#all())
    }
  }

  /** Lifts the last finger that came. */
  async upOne() {
    const last = this.#all().at(-1)
    this.#down.pop()
    await this.#send('touchEnd', last ? [last] : [])
  }

  async up() {
    this.#down = []
    await this.#send('touchEnd', [])
  }
}
