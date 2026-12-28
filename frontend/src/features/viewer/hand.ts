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
  /** It has moved far enough to say which way. Without an answer nothing comes of it until it is up. */
  drag(way: Way, from: Point): Drag | undefined
  /** It went up where it came down. */
  tap(at: Point): void
  /** Nothing comes of it, and nobody had taken it. */
  nothing(): void
}

/** How far a finger goes before its way counts, in pixels. */
const enough = 7
/** The last moment of a finger, which its speed is of, in milliseconds. */
const moment = 100

type Spot = Point & { time: number }

/** Makes presses and drags out of where the fingers are. time is in milliseconds, from any start. */
export function createHand(on: Hand) {
  const down = new Set<number>()
  /** The one that counts, until it is up or another one came. */
  let one: { id: number; from: Point; trail: Spot[]; way?: Way; drag?: Drag | undefined } | undefined

  const byOf = ({ from }: { from: Point }, { x, y }: Point) => ({ x: x - from.x, y: y - from.y })

  /** Nothing more comes of the fingers that are down. */
  function giveUp() {
    const it = one
    one = undefined
    if (it?.drag) it.drag.cancel()
    else if (it) on.nothing()
  }

  function speedOf(trail: Spot[], last: Spot): Point {
    const first = trail.find(({ time }) => last.time - time <= moment)
    const time = first ? last.time - first.time : 0
    return first && time > 0 ? { x: (last.x - first.x) / time, y: (last.y - first.y) / time } : { x: 0, y: 0 }
  }

  return {
    down(id: number, at: Spot) {
      down.add(id)
      if (down.size > 1) return giveUp()
      one = { id, from: at, trail: [at] }
      on.touch()
    },
    move(id: number, at: Spot) {
      if (one?.id !== id) return
      const by = byOf(one, at)
      one.trail = [...one.trail.filter(({ time }) => at.time - time <= moment), at]
      if (!one.way) {
        if (Math.hypot(by.x, by.y) < enough) return
        one.way = Math.abs(by.x) > Math.abs(by.y) ? 'across' : by.y > 0 ? 'down' : 'up'
        one.drag = on.drag(one.way, one.from)
        if (!one.drag) return giveUp()
      }
      one.drag?.move(by)
    },
    up(id: number, at: Spot) {
      down.delete(id)
      if (one?.id !== id) return
      const { trail, drag } = one
      const by = byOf(one, at)
      one = undefined
      if (drag) drag.end(by, speedOf(trail, at))
      else on.tap({ x: at.x, y: at.y })
    },
    /** The browser has taken it for something of its own. */
    lost(id: number) {
      down.delete(id)
      if (one?.id === id) giveUp()
    },
  }
}

/** Has the fingers and the mouse on an element told, for as long as it is not stopped. */
export function watchHand(element: HTMLElement, on: Hand): () => void {
  const hand = createHand(on)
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
  return () => all.abort()
}
