import { fitted } from './fit'
import type { Drag, Point } from './hand'
import type { Slide } from './slide'
import { closeOf, edgesOf, isWhole, kept, limitOf, loosened, placed, resisted, tightened, under, unresisted, whole, type At } from './zoom'

// The photo that is looked at, larger than the screen: fingers, a trackpad or
// the keys have it larger and move it. It moves the frame of the photo within
// its place in the row.

type Around = {
  /** Whether the photo is by itself, without the buttons. */
  isBare(): boolean
  setBare(is: boolean): void
  /** How many pixels its file has on the long side, or 0 when that is not known. */
  pixels(): number
  /** Asks for that, as it is about to be needed. */
  ask(): void
  /** It has another size, or has come to rest. */
  changed(): void
  /** How a photo moves by itself, or nothing when it is not to. */
  motion(): { duration: number; easing: string } | undefined
}

/** How far a photo goes on that is let go of, in milliseconds at the speed of the finger. The curve of the motion begins at about that speed. */
const thrown = 90
/** From this size on it is a zoomed photo. */
const zoomed = 1.01

const textOf = ({ scale, x, y }: At) => `translate(${x}px, ${y}px) scale(${scale})`
/** The browser rounds what it is told. */
const isThere = (one: At, other: At) =>
  Math.abs(one.scale - other.scale) < 0.001 && Math.abs(one.x - other.x) < 0.1 && Math.abs(one.y - other.y) < 0.1
const isAll = ({ scale, x, y }: At) => scale === 1 && x === 0 && y === 0

/** How a photo is seen now, also on its way. */
export function seenIn({ frame }: Slide): At {
  const { a, e, f } = new DOMMatrix(getComputedStyle(frame).transform)
  return { scale: a, x: e, y: f }
}

export type Closeup = ReturnType<typeof createCloseup>

export function createCloseup(dialog: HTMLElement, around: Around) {
  let slide: Slide | undefined
  /** Where it is, or goes. */
  let at = whole
  let moving: Animation | undefined
  let screen = { width: 0, height: 0 }
  let fit = { width: 1, height: 1 }
  /** The largest it gets. It stays the same during a pinch, or the photo would jump. */
  let limit = limitOf(0, fit)
  /** Whether the photo was by itself before it was zoomed, for as long as it is. */
  let before: boolean | undefined
  /** The pinch: what the fingers asked for when it began, which point is under them, and where they are. */
  let pinch: { scale: number; point: Point; on: Point; byTouch: boolean } | undefined
  /** The photo that was gone on from while it was zoomed. It stays so until it is out of sight. */
  let gone: { slide: Slide; moving: Animation | undefined } | undefined

  const isZoomed = () => before !== undefined
  /** There is nothing to look at closely while there is only its blur, and a video is to be played. */
  const canZoom = () => !!slide?.photo && !slide.photo.isVideo && slide.missing.thumb === undefined
  const fromMiddle = ({ x, y }: Point): Point => ({ x: x - screen.width / 2, y: y - screen.height / 2 })

  function measure() {
    around.ask()
    screen = { width: dialog.clientWidth, height: dialog.clientHeight }
    fit = fitted(slide?.photo?.ratio ?? 1, screen)
    limit = limitOf(around.pixels(), fit)
  }

  function clean(one: Slide) {
    one.frame.style.removeProperty('transform')
    one.element.style.removeProperty('overflow')
  }

  function put(to: At, isMoving = false) {
    if (!slide) return
    const { frame, element } = slide
    const how = isMoving ? around.motion() : undefined
    const from = how && seenIn(slide)
    moving?.cancel()
    moving = undefined
    at = to
    frame.style.transform = textOf(to)
    // Beside it, other photos come in when it is gone on from
    element.style.overflow = 'hidden'
    // Where it is already it does not move, or the next finger would seem to stop it
    if (!from || isThere(from, to)) {
      if (isAll(to)) clean(slide)
      return around.changed()
    }
    const [one, now] = [slide, frame.animate([{ transform: textOf(from) }, { transform: textOf(to) }], how)]
    moving = now
    now.onfinish = () => {
      if (moving !== now) return
      moving = undefined
      if (isAll(to)) clean(one)
      around.changed()
    }
    around.changed()
  }

  function hide(wasBare = around.isBare()) {
    if (isZoomed()) return
    before = wasBare
    around.setBare(true)
  }

  /** The buttons as they were before. */
  function show() {
    const was = before
    before = undefined
    if (was !== undefined) around.setBare(was)
  }

  /** Back to where all of it is seen. */
  function home() {
    show()
    if (isAll(at)) around.changed()
    else put(whole, true)
  }

  /** Has it go where it can rest. on is the point that stays when it was too large, and by is how far it was thrown. */
  function settle(on: Point = { x: 0, y: 0 }, by: Point = { x: 0, y: 0 }) {
    if (pinch) return
    if (isWhole(at.scale)) return home()
    const size = Math.min(at.scale, limit)
    const { x, y } = size === at.scale ? at : placed(size, under(at, on), on)
    put(kept({ scale: size, x: x + by.x, y: y + by.y }, fit, screen, limit), true)
  }

  /** What it was before no longer counts, and nothing in the page is changed. */
  function forget() {
    slide = undefined
    at = whole
    before = undefined
    pinch = undefined
    moving?.cancel()
    moving = undefined
  }

  function dropGone() {
    if (!gone) return
    gone.moving?.cancel()
    clean(gone.slide)
    gone = undefined
  }

  /** Another photo is gone to. This one goes away as it is seen. */
  function leave() {
    dropGone()
    if (slide && (moving || !isAll(at))) {
      gone = { slide, moving }
      moving = undefined
    }
    show()
    forget()
  }

  return {
    isZoomed,
    isPinched: () => pinch !== undefined,
    /** Whether all of it is seen, and it does not move. */
    isWhole: () => !moving && isAll(at),
    /** How long its long side is, or will be when it rests, in pixels of the page. */
    long: () => Math.max(fit.width, fit.height) * at.scale,
    /** Whether two presses would leave the buttons hidden, or nothing when they would not zoom. */
    bareAfterTwo: () => (canZoom() ? before ?? true : undefined),

    /** Says which photo is looked at now, also when it is the same one. On the way back into the list it is none. */
    look(next: Slide | undefined) {
      if (next === slide) {
        // It was edited, and is of another shape now
        if (next?.photo && isZoomed() && Math.abs(next.photo.ratio - fit.width / fit.height) > 0.01) {
          pinch = undefined
          show()
          put(whole)
        }
        return
      }
      if (!next) return forget()
      if (slide) leave()
      slide = next
    },
    leave,
    /** The photo that was gone on from is out of sight. */
    dropGone,

    /** Two fingers are there. from is how the photo is seen. */
    begin(middle: Point, byTouch: boolean, from: At) {
      if (!canZoom()) return
      measure()
      const on = fromMiddle(middle)
      pinch = { scale: unresisted(from.scale, limit), point: under(from, on), on, byTouch }
      put(from)
    },
    move(by: number, middle: Point) {
      if (!pinch) return
      const { scale, point, byTouch } = pinch
      const wanted = scale * by
      const on = (pinch.on = fromMiddle(middle))
      // A wheel does not tell when it is let go of, so nothing would bring it back in time
      const to = byTouch ? placed(resisted(wanted, limit), point, on) : kept(placed(Math.min(limit, Math.max(1, wanted)), point, on), fit, screen, limit)
      if (to.scale > zoomed) hide()
      put(to)
    },
    end() {
      const it = pinch
      pinch = undefined
      if (it) settle(it.on)
    },

    /** One finger moves it. */
    drag(): Drag {
      // It may be the one that is left of two. The end of those is told after its own, and would take it from where this one throws it
      pinch = undefined
      const edges = edgesOf(at.scale, fit, screen)
      const start = tightened(at, edges)
      return {
        move: (by) => put({ scale: at.scale, ...loosened({ x: start.x + by.x, y: start.y + by.y }, edges) }),
        end: (_, speed) => settle(undefined, around.motion() && { x: speed.x * thrown, y: speed.y * thrown }),
        cancel: () => settle(),
      }
    },
    /** A finger is there. It tells whether that has stopped it on its way. */
    touch(): boolean {
      // The browser tells of the end of a motion a little after it, and nothing is stopped by then
      if (!moving || moving.playState === 'finished' || !isZoomed() || !slide) return false
      put(seenIn(slide))
      return true
    },
    settle: () => settle(),
    /** Nothing moves it any more. */
    halt() {
      if (moving) put(at)
    },

    /** Two presses at a point, before which the photo was by itself or not. It tells whether they did something. */
    twice(on: Point, wasBare: boolean): boolean {
      if (!slide || !canZoom()) return false
      if (isZoomed()) {
        home()
        return true
      }
      measure()
      hide(wasBare)
      const there = fromMiddle(on)
      put(kept(placed(closeOf(fit, screen, limit), under(seenIn(slide), there), there), fit, screen, limit), true)
      return true
    },
    /** Scrolls it, by a wheel that has no end. */
    turn(by: Point) {
      if (!pinch && isZoomed()) put(kept({ scale: at.scale, x: at.x - by.x, y: at.y - by.y }, fit, screen, limit))
    },
    /** Keys have it so many times as large, around the middle of the screen. */
    by(times: number) {
      if (pinch || !canZoom()) return
      measure()
      const size = Math.min(at.scale * times, limit)
      if (isWhole(size)) return home()
      hide()
      const middle = { x: 0, y: 0 }
      put(kept(placed(size, under(at, middle), middle), fit, screen, limit), true)
    },
    /** Keys have more of it seen that way, by a part of the screen. */
    shift(way: Point, part: number) {
      if (pinch || !isZoomed()) return
      put(kept({ scale: at.scale, x: at.x - way.x * part * screen.width, y: at.y - way.y * part * screen.height }, fit, screen, limit), true)
    },
    /** The screen has another size. What was in the middle of it stays there. */
    resize() {
      const old = fit.width
      measure()
      if (isAll(at)) return
      pinch = undefined
      const by = fit.width / old
      put(kept({ scale: at.scale, x: at.x * by, y: at.y * by }, fit, screen, limit))
      if (isWhole(at.scale)) home()
    },
  }
}
