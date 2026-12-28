import type { Clock } from '@/grid/queue'

// What one finger or the mouse does to a photo that fills the screen: it
// presses, or it drags in a direction. What follows from it is up to whoever
// listens.

export type Point = { x: number; y: number }

/** Whoever has taken a finger that began to move. by is how far it is from where it came down. */
export type Drag = {
  move(by: Point): void
  /** The finger is up. speed is that of its last moment, in pixels a millisecond. */
  end(by: Point, speed: Point): void
  /** It does not count: a second finger is there, or the browser has taken it. */
  cancel(): void
}

export type Way = 'across' | 'down' | 'up'

export type Hand = {
  /** A finger is there, which stops what moves. */
  touch(): void
  /**
   * It has moved far enough to say which way. Without an answer nothing comes
   * of it until it is up. isLeft is when there were two, and this is the one
   * that is still down.
   */
  drag(way: Way, from: Point, isLeft: boolean): Drag | undefined
  /**
   * It went up where it came down. It gives what is to be done only once it is
   * known that no second press follows, or false when it is no press.
   */
  tap(at: Point): (() => void) | false | undefined | void
  /** It did so a second time, right after and near the first. */
  twice(at: Point): void
  /** Nothing comes of it, and nobody had taken it. */
  nothing(): void
}

/** How far a finger goes before its way counts, in pixels. */
const enough = 7
/** The last moment of a finger, which its speed is of, in milliseconds. */
const moment = 100
/** How long after a press, in milliseconds, and how near to it, in pixels, another one is the second of two. */
const soon = 280
const near = 40

type Spot = Point & { time: number }

/** Makes presses and drags out of where the fingers are. time is in milliseconds, from any start. */
export function createHand(on: Hand, clock: Clock) {
  /** All that are down, and where. */
  const down = new Map<number, Spot>()
  /** The one that counts, until it is up or another one came. */
  let one: { id: number; from: Point; trail: Spot[]; isSecond: boolean; isLeft: boolean; way?: Way; drag?: Drag | undefined } | undefined
  /** The last press, for as long as a second one may follow, and what is done when none does. */
  let last: Spot | undefined
  let later: { stop(): void; run(): void } | undefined

  const byOf = ({ from }: { from: Point }, { x, y }: Point) => ({ x: x - from.x, y: y - from.y })

  function doLater() {
    const it = later
    later = undefined
    it?.stop()
    it?.run()
  }

  /** Nothing more comes of the fingers that are down. */
  function giveUp() {
    const it = one
    one = undefined
    doLater()
    if (it?.drag) it.drag.cancel()
    else if (it) on.nothing()
  }

  function speedOf(trail: Spot[], end: Spot): Point {
    const first = trail.find(({ time }) => end.time - time <= moment)
    const time = first ? end.time - first.time : 0
    return first && time > 0 ? { x: (end.x - first.x) / time, y: (end.y - first.y) / time } : { x: 0, y: 0 }
  }

  return {
    down(id: number, at: Spot) {
      down.set(id, at)
      if (down.size > 1) return giveUp()
      const isSecond = last !== undefined && at.time - last.time <= soon && Math.hypot(at.x - last.x, at.y - last.y) <= near
      last = undefined
      // It is decided when this one is up, or moves
      if (isSecond) later?.stop()
      else doLater()
      one = { id, from: at, trail: [at], isSecond, isLeft: false }
      on.touch()
    },
    move(id: number, at: Spot) {
      if (down.has(id)) down.set(id, at)
      if (one?.id !== id) return
      const by = byOf(one, at)
      one.trail = [...one.trail.filter(({ time }) => at.time - time <= moment), at]
      if (!one.way) {
        if (Math.hypot(by.x, by.y) < enough) return
        one.way = Math.abs(by.x) > Math.abs(by.y) ? 'across' : by.y > 0 ? 'down' : 'up'
        doLater()
        one.drag = on.drag(one.way, one.from, one.isLeft)
        if (!one.drag) return giveUp()
      }
      one.drag?.move(by)
    },
    up(id: number, at: Spot) {
      down.delete(id)
      if (one?.id !== id) {
        const [left] = down
        if (!one && down.size === 1 && left) one = { id: left[0], from: left[1], trail: [left[1]], isSecond: false, isLeft: true }
        return
      }
      const { trail, drag, isSecond, isLeft } = one
      const by = byOf(one, at)
      one = undefined
      if (drag) return drag.end(by, speedOf(trail, at))
      // Two fingers never go up at once: the last one has pressed nothing
      if (isLeft) return on.nothing()
      const { x, y } = at
      if (isSecond) {
        later = undefined
        return on.twice({ x, y })
      }
      last = at
      const run = on.tap({ x, y })
      if (run === false) last = undefined
      if (run) later = { run, stop: clock.after(soon, doLater) }
    },
    /** The browser has taken it for something of its own. */
    lost(id: number) {
      down.delete(id)
      if (one?.id === id) giveUp()
    },
    stop() {
      later?.stop()
      later = undefined
    },
  }
}

/** Has the fingers and the mouse on an element told, for as long as it is not stopped. */
export function watchHand(element: HTMLElement, on: Hand, clock: Clock): () => void {
  const hand = createHand(on, clock)
  const all = new AbortController()
  const spot = ({ clientX: x, clientY: y, timeStamp: time }: PointerEvent) => ({ x, y, time })
  const listen = (name: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', run: (event: PointerEvent) => void) =>
    element.addEventListener(name, run, { signal: all.signal })
  listen('pointerdown', (event) => {
    if (event.button !== 0) return
    // A finger is followed out of the element by itself, a mouse is not
    if (event.pointerType === 'mouse') element.setPointerCapture(event.pointerId)
    hand.down(event.pointerId, spot(event))
  })
  listen('pointermove', (event) => hand.move(event.pointerId, spot(event)))
  listen('pointerup', (event) => hand.up(event.pointerId, spot(event)))
  listen('pointercancel', (event) => hand.lost(event.pointerId))
  return () => {
    hand.stop()
    all.abort()
  }
}
