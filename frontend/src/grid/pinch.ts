import type { Clock } from './queue'

// What two fingers on a screen or on a trackpad do, whichever events the
// browser has for it. What follows from it is up to whoever watches.

/** A finger on the screen, and the number the browser has for it. */
export type Finger = { id: number; x: number; y: number }

type Point = { x: number; y: number }

/** The middle between the fingers, on the screen. */
export type Middle = Point & { byTouch: boolean }

export type Pinch = {
  /** Two fingers are there. In one pinch this comes again when they are others. False leaves them to someone else. */
  begin(middle: Middle): boolean
  /** How many times as far apart they are as when they began, and where their middle is now. */
  move(scale: number, middle: Point): void
  /** The browser scrolls already, and does not let itself be kept from it. */
  hold(): void
  /** All fingers are up. */
  end(): void
}

/** Fingers nearer than this count as this far apart, in pixels: the least move would be a large one. */
const nearest = 30
/** A wheel does not tell of its end. This long after the last event it is there, in milliseconds. */
const rest = 250
/** By how much a wheel has to turn to be e times as far, in pixels. */
const turn = 100

type Where = { x: number; y: number; /** Someone nearer to the fingers has taken the event. */ isTaken: boolean }

export type Pinches = ReturnType<typeof createPinches>

/**
 * Makes one pinch out of the events. Each function tells whether the browser
 * has to be kept from what it would do.
 */
export function createPinches(on: Pinch, clock: Clock) {
  /** Whether the fingers that are down make a pinch. It is decided when there are two, for as long as one is down. */
  let touch: 'open' | 'ours' | 'not ours' = 'open'
  let hasFingers = false
  /** The two fingers that are measured, and how far apart they were. */
  let pair = ''
  let first = 0

  let isGesture = false
  let stopWheel: (() => void) | undefined
  let turned = 1

  function endTouch() {
    const wasOurs = touch === 'ours'
    touch = 'open'
    hasFingers = false
    pair = ''
    if (wasOurs) on.end()
    return wasOurs
  }

  function endWheel() {
    if (!stopWheel) return
    stopWheel()
    stopWheel = undefined
    on.end()
  }

  function endGesture() {
    if (!isGesture) return
    isGesture = false
    on.end()
  }

  return {
    /** All the fingers that are down after an event. */
    touch(fingers: readonly Finger[], { isStart, isTaken }: { isStart: boolean; isTaken: boolean }): boolean {
      // The end of the last ones was not told
      if (isStart && fingers.length === 1) endTouch()
      if (fingers.length === 0) return endTouch()
      hasFingers = true
      const [a, b] = fingers
      if (!a || !b || fingers.length > 2) {
        pair = ''
        return touch === 'ours'
      }
      const now = Math.max(Math.hypot(a.x - b.x, a.y - b.y), nearest)
      const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      const name = [a.id, b.id].toSorted((one, other) => one - other).join()
      if (name === pair) {
        if (touch === 'ours') on.move(now / first, middle)
        return touch === 'ours'
      }
      pair = name
      first = now
      if (touch === 'open' && isTaken) touch = 'not ours'
      if (touch === 'not ours') return false
      endWheel()
      endGesture()
      const isWanted = on.begin({ ...middle, byTouch: true })
      if (touch === 'open') touch = isWanted ? 'ours' : 'not ours'
      return touch === 'ours'
    },

    /** Safari's own event, the only one it has for a trackpad. On a phone it comes along with the fingers, which are enough. */
    gesture(what: 'start' | 'change' | 'end', scale: number, { x, y, isTaken }: Where): boolean {
      if (hasFingers) return false
      if (what === 'start') {
        endWheel()
        isGesture = !isTaken && on.begin({ x, y, byTouch: false })
        return isGesture
      }
      if (!isGesture) return false
      if (what === 'change') on.move(scale, { x, y })
      else endGesture()
      return true
    },

    /** A wheel turned with the control key, which is how the other browsers tell of a trackpad. */
    wheel(by: number, { x, y, isTaken }: Where): boolean {
      if (hasFingers || isGesture) return false
      if (!stopWheel) {
        if (isTaken || !on.begin({ x, y, byTouch: false })) return false
        turned = 1
      }
      stopWheel?.()
      stopWheel = clock.after(rest, endWheel)
      turned *= Math.exp(-by / turn)
      on.move(turned, { x, y })
      return true
    },

    /** A wheel turned without the key: that is a scroll, and the pinch is over. */
    scroll: endWheel,

    stop() {
      endTouch()
      endWheel()
      endGesture()
    },
  }
}

/** Safari's, which TypeScript does not know. */
type GestureEvent = MouseEvent & { scale: number }

const gestures = { gesturestart: 'start', gesturechange: 'change', gestureend: 'end' } as const
/** Of a line, when a wheel counts in those. */
const lineHeight = 16

/**
 * Watches for pinches that begin in an element, or anywhere in the document.
 * What is around it does not get those it takes, and it takes none that
 * something in it has taken: to take one is to prevent its default.
 */
export function watchPinches(where: Document | HTMLElement, on: Pinch, clock: Clock): () => void {
  const pinches = createPinches(on, clock)
  const all = new AbortController()
  const how = { passive: false, signal: all.signal }
  let touched = new AbortController()
  let last: Event | undefined

  const keep = (event: Event, isOurs: boolean) => {
    if (isOurs && event.cancelable) event.preventDefault()
  }

  function onTouch(event: Event) {
    // It may come by way of what is touched and by way of where
    if (event === last) return
    last = event
    const { type, touches, defaultPrevented } = event as TouchEvent
    const fingers = Array.from(touches, ({ identifier, clientX, clientY }) => ({ id: identifier, x: clientX, y: clientY }))
    const isStart = type === 'touchstart'
    const isOurs = pinches.touch(fingers, { isStart, isTaken: defaultPrevented })
    keep(event, isOurs)
    if (isOurs && fingers.length > 0 && !event.cancelable) on.hold()
    if (fingers.length === 0) touched.abort()
    else if (isStart) {
      // The events of a finger go to what it touched first, for as long as it
      // is down. Once that is taken out of the page, they get no further
      touched.abort()
      touched = new AbortController()
      for (const { target } of touches) {
        for (const name of ['touchmove', 'touchend', 'touchcancel']) {
          target.addEventListener(name, onTouch, { passive: false, signal: touched.signal })
        }
      }
    }
  }
  for (const name of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) where.addEventListener(name, onTouch, how)

  for (const [name, what] of Object.entries(gestures)) {
    where.addEventListener(
      name,
      (event) => {
        const { scale, clientX: x, clientY: y, defaultPrevented: isTaken } = event as GestureEvent
        keep(event, pinches.gesture(what, scale, { x, y, isTaken }))
      },
      how,
    )
  }

  where.addEventListener(
    'wheel',
    (event) => {
      const { ctrlKey, deltaY, deltaMode, clientX: x, clientY: y, defaultPrevented: isTaken } = event as WheelEvent
      if (!ctrlKey) return pinches.scroll()
      keep(event, pinches.wheel(deltaMode === WheelEvent.DOM_DELTA_LINE ? deltaY * lineHeight : deltaY, { x, y, isTaken }))
    },
    how,
  )

  return () => {
    pinches.stop()
    all.abort()
    touched.abort()
  }
}
