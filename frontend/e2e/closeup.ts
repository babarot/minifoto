import type { Page } from '@playwright/test'
import { expect } from './fixture'
import { region } from './library'
import { isOpen, middle, openList, rest, viewer } from './viewer'

// What the tests of a zoomed photo share.

type Point = [x: number, y: number]

/** What a finger does. Fingers have numbers of their own, and time is in milliseconds after the last event. */
export type Act = { finger: number; at: Point; does: 'down' | 'move' | 'up'; after?: number }

/**
 * Tells the page of fingers as browsers do: each has its pointer event first,
 * and then the touches of all. All of it happens in one go with times of its
 * own, so that nothing depends on how fast the machine is.
 */
export const play = (page: Page, acts: Act[]) =>
  page.evaluate((all) => {
    const state = window as unknown as { fingers?: Map<number, { at: [number, number]; target: Element }>; time?: number }
    const fingers = (state.fingers ??= new Map())
    let time = Math.max(state.time ?? 0, performance.now())
    for (const { finger, at, does, after = 16 } of all) {
      time += after
      const target = fingers.get(finger)?.target ?? document.elementFromPoint(...at)
      if (!target) throw new Error(`nothing at ${at}`)
      const tell = (event: Event) => {
        Object.defineProperty(event, 'timeStamp', { value: time })
        target.dispatchEvent(event)
      }
      if (does === 'up') fingers.delete(finger)
      else fingers.set(finger, { at, target })
      const [name, touch] = { down: ['pointerdown', 'touchstart'], move: ['pointermove', 'touchmove'], up: ['pointerup', 'touchend'] }[does] as [string, string]
      tell(new PointerEvent(name, { bubbles: true, pointerId: 100 + finger, pointerType: 'touch', clientX: at[0], clientY: at[1], button: does === 'move' ? -1 : 0 }))
      const touches = [...fingers].map(([identifier, one]) => ({ identifier, clientX: one.at[0], clientY: one.at[1], target: one.target }))
      tell(Object.assign(new Event(touch, { bubbles: true, cancelable: true }), { touches }))
    }
    state.time = time
  }, acts)

/** Two fingers on a line across the screen, that go apart or together, and stay down. */
export function spread([x, y]: Point, from: number, to: number, steps = 4): Act[] {
  const on = (side: number, by: number): Point => [x + (side * by) / 2, y]
  const acts: Act[] = [-1, 1].map((side, i) => ({ finger: i + 1, at: on(side, from), does: 'down' }))
  for (let i = 1; i <= steps; i++) {
    for (const [n, side] of [-1, 1].entries()) acts.push({ finger: n + 1, at: on(side, from + ((to - from) * i) / steps), does: 'move' })
  }
  return acts
}

export const lift = (...at: Point[]): Act[] => at.map((point, i) => ({ finger: i + 1, at: point, does: 'up' }))

/** Spreads two fingers around a point and lifts them. */
export async function zoomBy(page: Page, at: Point, from: number, to: number) {
  await play(page, [...spread(at, from, to), ...lift([at[0] - to / 2, at[1]], [at[0] + to / 2, at[1]])])
  await rest(page)
}

/** One finger that goes somewhere, and rests there before it is lifted. */
export const go = (from: Point, to: Point, finger = 1): Act[] => [
  { finger, at: from, does: 'down' },
  ...[1, 2, 3, 4].map((i): Act => ({ finger, at: [from[0] + ((to[0] - from[0]) * i) / 4, from[1] + ((to[1] - from[1]) * i) / 4], does: 'move' })),
  { finger, at: to, does: 'move', after: 200 },
]

/** Presses at a point, so long after the last event. */
export const press = (at: Point, after = 600): Act[] => [
  { finger: 1, at, does: 'down', after },
  { finger: 1, at, does: 'up', after: 30 },
]
export const twoPresses = (at: Point): Act[] => [...press(at), ...press(at, 100)]

/** Where the photo is that is looked at, on its way as well, and how much larger than all of it on the screen. */
export const seen = (page: Page) =>
  viewer(page).evaluate((e) => {
    const slides = [...e.querySelectorAll<HTMLElement>('[style*="--n"]')]
    const slide = slides.find((one) => {
      const { left, right } = one.getBoundingClientRect()
      return left <= innerWidth / 2 && innerWidth / 2 < right
    })
    const frame = slide?.firstElementChild as HTMLElement
    const { x, y, width, height } = frame.getBoundingClientRect()
    return { x, y, width, height, scale: width / frame.offsetWidth, n: slide?.style.getPropertyValue('--n') }
  })

/** Which point of the photo is at one of the screen, from 0 to 1 across and down. */
export async function pointAt(page: Page, [x, y]: Point) {
  const box = await seen(page)
  return [(x - box.x) / box.width, (y - box.y) / box.height] as const
}

export function near(a: readonly number[], b: readonly number[], by = 0.01) {
  for (const [i, value] of a.entries()) expect(Math.abs(value - (b[i] ?? NaN)), `${a} is not ${b}`).toBeLessThan(by)
}

export const centerOf = (page: Page): Point => {
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }
  return [width / 2, height / 2]
}

export const isBare = (page: Page) => viewer(page).evaluate((e) => e.dataset['bare'] === 'true')

/** What the server knows of the file of a photo that is open. */
export const infoOf = (page: Page) =>
  page.evaluate(async () => {
    const id = location.pathname.split('/').at(-1)
    return (await (await fetch(`api/photo/${id}/info`)).json()) as { type: string; width: number; height: number }
  })

/**
 * Has the page note what it has taken in: the answers it has read as JSON, by
 * the photo and what was asked of it, and each picture it has drawn or could not draw. A
 * test hears of an answer when it is there, which a slow page has not read yet.
 */
const noteTaken = (page: Page) =>
  page.addInitScript(() => {
    const taken: string[] = []
    Object.assign(window, { taken })
    const { json } = Response.prototype
    Response.prototype.json = async function (this: Response) {
      const found: unknown = await json.call(this)
      taken.push(this.url.split('/').slice(-2).join('/'))
      return found
    }
    const { decode } = HTMLImageElement.prototype
    HTMLImageElement.prototype.decode = async function (this: HTMLImageElement) {
      try {
        await decode.call(this)
        taken.push('drawn')
      } catch (error) {
        taken.push('not drawn')
        throw error
      }
    }
  })

/** Waits until the page has taken that in of the photo that is open, since openOf opened it. */
export const taken = (page: Page, what: 'info' | 'original' | 'not drawn') =>
  expect
    .poll(() =>
      page.evaluate((one) => {
        const { taken: all } = window as unknown as { taken: string[] }
        return all.includes(one === 'not drawn' ? one : `${location.pathname.split('/').at(-1)}/${one}`)
      }, what),
    )
    .toBe(true)

/** The index of the first photo in the list whose file is of a type. A JPEG is 4000 pixels wide, and wider than high. */
const find = (page: Page, type: string) =>
  page.evaluate(async (wanted) => {
    const read = async (url: string) => (await fetch(url)).json() as Promise<unknown>
    const { months } = (await read('api/view/library')) as { months: { month: string; version: string }[] }
    let n = 0
    for (const { month, version } of months) {
      const { ids } = (await read(`api/view/library/${month}?v=${version}`)) as { ids: string[] }
      const all = (await Promise.all(ids.map((id) => read(`api/photo/${id}/info`)))) as { type: string; width: number }[]
      const at = all.findIndex((one) => one.type === wanted && (wanted !== 'image/jpeg' || one.width === 4000))
      if (at >= 0) return n + at
      n += ids.length
    }
    throw new Error(`no ${wanted}`)
  }, type)

/** Waits until the photo has a picture. While there is only its blur it is not zoomed, and a pinch or two presses are lost. */
export const drawn = (page: Page) => expect.poll(async () => (await middle(page)).long).toBeGreaterThan(0)

/** Opens the first photo whose file is of a type, once it can be zoomed and the page knows its size. It asks that for no video. */
export async function openOf(page: Page, type: string) {
  await noteTaken(page)
  const photos = await openList(page)
  const at = await find(page, type)
  // It was read there as well
  await page.evaluate(() => {
    ;(window as unknown as { taken: string[] }).taken.length = 0
  })
  await region(page).getByRole('button').nth(Math.min(at, photos.length - 1)).click()
  await isOpen(page)
  for (let i = photos.length - 1; i < at; i++) await page.keyboard.press('ArrowRight')
  await isOpen(page)
  if (!type.startsWith('video/')) {
    await drawn(page)
    await taken(page, 'info')
  }
  return { photos, at }
}

/** Waits until a press is no longer taken for the second one of two that opened the photo. Longer does no harm. */
export const settled = (page: Page) => page.evaluate(() => new Promise((done) => setTimeout(done, 500)))
