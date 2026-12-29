import type { Grid } from '@/grid/grid'
import type { Clock } from '@/grid/queue'
import { averageColor } from '@/lib/thumbhash'
import { monthAt, type PhotoView } from '@/photos'
import { watchHand, type Point } from './hand'
import { indexAt, nearer, paces, pitch, placeOf, sizes } from './pitch'
import styles from './Viewer.module.css'

// The photos before and after the one that is looked at, small, in a strip
// below it. It knows where in the list it is, and nothing of the large photos.
// Only what is seen of it is in the page, so that it takes the same however
// many photos there are.

/** How many photos are ready past each end. */
const beyond = 3
/** The photos lie at places counted from one that is no further than this: far from it, browsers have no parts of a pixel. */
const far = 200
/** How much of a frame may go into pictures that are drawn anew, in milliseconds. */
const drawing = 4

type On = {
  /** A finger came down on it. It tells whether that counts. */
  take(): boolean
  /** A photo was pressed, which is not the one in the middle. */
  press(index: number): void
  /** Other photos are in it, whose pictures may be missing. */
  changed(): void
}

export type Strip = {
  /** Says where the middle is: at a photo, or between two when the one that is looked at is gone. */
  go(to: number, isMoving: boolean): void
  /** The list is another, and what was in the middle has another place there. */
  shift(to: number): void
  /** Takes in what is known by now, and whether there is a photo it belongs to. */
  refresh(isThere: boolean): void
  /** The pictures that are missing, those near the middle first. */
  missing(): string[]
  wants(url: string): boolean
  /** Shows a picture that was read, and tells whether it is one. It gives what takes it back until then. */
  show(url: string, picture: Blob, end: (ok: boolean) => void): () => void
  /** The picture of a photo, if it was read for the strip. */
  pictureOf(index: number): HTMLImageElement | undefined
  /** Whether a finger is on it, or was when it came down. */
  isHeld(): boolean
  /** Whether a point of the screen is on it. */
  has(at: Point): boolean
  stop(): void
}

/** One small photo. All are as wide as the one in the middle, and cut: another width would have the page laid out anew. */
class Small {
  readonly element = document.createElement('div')
  readonly url: string | undefined
  /** Its picture in the list, until it is drawn from there. */
  source: HTMLImageElement | undefined
  image: HTMLImageElement | undefined
  #hasCopy = false
  #x = NaN
  #width = NaN

  constructor(about: { url: string; color: string } | undefined, source: HTMLImageElement | undefined) {
    this.element.className = styles['small'] ?? ''
    this.element.style.width = `${sizes.current}px`
    this.element.style.height = `${sizes.height}px`
    this.url = about?.url
    this.source = about && source
    if (about?.color) this.element.style.backgroundColor = about.color
  }

  /** x is that of its middle. */
  put(x: number, width: number) {
    if (x !== this.#x) this.element.style.transform = `translateX(${x - sizes.current / 2}px)`
    if (width !== this.#width) this.element.style.clipPath = `inset(0 ${(sizes.current - width) / 2}px round ${sizes.round}px)`
    this.#x = x
    this.#width = width
  }

  get isMissing() {
    return this.url !== undefined && !this.source && !this.image && !this.#hasCopy
  }

  /** Draws the picture of the list, as large as it is here. */
  copy() {
    const from = this.source
    this.source = undefined
    if (!from) return
    const [width, height] = [sizes.current * devicePixelRatio, sizes.height * devicePixelRatio]
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(width)
    canvas.height = Math.round(height)
    const scale = Math.max(width / from.naturalWidth, height / from.naturalHeight)
    const [w, h] = [from.naturalWidth * scale, from.naturalHeight * scale]
    canvas.getContext('2d')?.drawImage(from, (width - w) / 2, (height - h) / 2, w, h)
    this.element.append(canvas)
    this.#hasCopy = true
  }

  show(picture: Blob, end: (ok: boolean) => void): () => void {
    const image = new Image()
    const from = URL.createObjectURL(picture)
    let isBack = false
    const done = (ok: boolean) => {
      URL.revokeObjectURL(from)
      if (isBack) return
      if (ok) {
        this.element.append(image)
        this.image = image
      }
      end(ok)
    }
    image.alt = ''
    image.draggable = false
    image.src = from
    image.decode().then(
      () => done(true),
      () => done(false),
    )
    return () => {
      isBack = true
    }
  }
}

export function createStrip(element: HTMLElement, dialog: HTMLElement, view: PhotoView, below: Pick<Grid, 'pictureOf'>, on: On, clock: Clock): Strip {
  const all = document.createElement('div')
  element.append(all)
  element.style.width = `min(100% - ${2 * sizes.beside}px, ${sizes.widest}px)`

  let isThere = false
  let width = 0
  /** What is in the middle, and where that goes. */
  let at = 0
  let to = 0
  /** The photo that places are counted from. */
  let base = 0
  let photos = new Map<number, Small>()
  let frame: number | undefined
  let last = 0
  let copyFrame: number | undefined
  let isTaken = false
  /** The fingers that are down on it, also those that no longer count. */
  const fingers = new Set<number>()
  const stillness = matchMedia('(prefers-reduced-motion: reduce)')

  const countNow = () => view.state().list?.count ?? 0

  /** What is known of a photo, once its month is there. */
  function aboutOf(index: number) {
    const { list } = view.state()
    const url = view.picture('thumb', index)
    if (!list || url === undefined) return undefined
    const month = monthAt(list, index)
    return { url, color: averageColor(view.photos(month)?.thumbhash(index - (list.starts[month] ?? 0)) ?? '') ?? '' }
  }

  // What is drawn

  /** The first and the last photo that are to be in the page. */
  function seen(): [number, number] {
    const reach = width / 2 / pitch + beyond
    return [Math.max(0, Math.ceil(at - reach)), Math.min(countNow() - 1, Math.floor(at + reach))]
  }

  /** Has in the page what is seen, and nothing else. */
  function draw() {
    if (width === 0) return
    const [first, end] = seen()
    let isOther = false
    for (const [index, photo] of photos) {
      if (index >= first && index <= end) continue
      photo.element.remove()
      photos.delete(index)
      isOther = true
    }
    if (Math.abs(at - base) > far) base = Math.round(at)
    all.style.transform = `translateX(${(base - at) * pitch}px)`
    for (let index = first; index <= end; index++) {
      let photo = photos.get(index)
      if (!photo) {
        photo = new Small(aboutOf(index), below.pictureOf(index))
        photos.set(index, photo)
        all.append(photo.element)
        isOther = true
      }
      const place = placeOf(index - at)
      // What the whole strip has moved by is no matter of its own
      photo.put(round(place.x - (base - at) * pitch), round(place.width))
    }
    if (!isOther) return
    copyFrame ??= requestAnimationFrame(copy)
    on.changed()
  }

  /** The same place comes out as the same number, whatever it was counted from. */
  const round = (value: number) => Math.round(value * 100) / 100

  const fromMiddle = () => [...photos].toSorted(([a], [b]) => Math.abs(a - at) - Math.abs(b - at))

  /** Draws the pictures of the list, a few with each frame: a photo that opens has many at once. */
  function copy() {
    copyFrame = undefined
    const began = performance.now()
    for (const [, photo] of fromMiddle()) {
      if (!photo.source) continue
      if (performance.now() - began > drawing) {
        copyFrame = requestAnimationFrame(copy)
        return
      }
      photo.copy()
    }
  }

  // What moves

  function move(time: number) {
    frame = undefined
    at = nearer(at, to, Math.max(0, time - last), paces.step)
    last = time
    draw()
    if (at !== to) frame = requestAnimationFrame(move)
  }

  function setOff() {
    if (frame !== undefined) return
    last = performance.now()
    frame = requestAnimationFrame(move)
  }

  function halt() {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
  }

  /** Whether it is seen, and how wide it is. */
  function measure() {
    const isHidden = !isThere || countNow() < 2 || dialog.clientHeight <= sizes.lowest
    // The browser takes the same again for a change as well
    if (element.hidden !== isHidden) element.hidden = isHidden
    width = element.clientWidth
    if (width > 0) return draw()
    halt()
    at = to
    for (const photo of photos.values()) photo.element.remove()
    photos.clear()
  }

  const middle = () => {
    const { left, width: w } = element.getBoundingClientRect()
    return left + w / 2
  }

  const resized = new ResizeObserver(measure)
  resized.observe(dialog)

  // The fingers

  const listening = new AbortController()
  const listen = (name: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', run: (event: PointerEvent) => void) =>
    element.addEventListener(name, run, { signal: listening.signal })
  listen('pointerdown', ({ isPrimary, button, pointerId }) => {
    // The first of them: one from before is up, though nobody was told
    if (isPrimary) fingers.clear()
    if (button === 0) fingers.add(pointerId)
  })
  listen('pointermove', ({ pointerType, buttons }) => {
    if (pointerType === 'mouse' && buttons === 0) fingers.clear()
  })
  for (const name of ['pointerup', 'pointercancel'] as const) listen(name, ({ pointerId }) => fingers.delete(pointerId))

  const stopHand = watchHand(
    element,
    {
      touch() {
        isTaken = on.take()
      },
      drag: () => undefined,
      tap({ x }) {
        const index = isTaken ? indexAt(x - middle(), at, countNow()) : undefined
        if (index !== undefined && index !== to) on.press(index)
        // The next press is one of its own, however soon it comes
        return false
      },
      twice: () => {},
      nothing: () => {},
    },
    clock,
  )

  return {
    go(next, isMoving) {
      to = next
      if (isMoving && width > 0 && !stillness.matches) return setOff()
      halt()
      at = to
      draw()
    },
    shift(next) {
      at += next - to
      to = next
    },
    refresh(is) {
      isThere = is
      // A photo that is there already keeps its picture
      const known = new Map([...photos.values()].flatMap((photo) => (photo.url === undefined ? [] : [[photo.url, photo] as const])))
      const old = photos
      photos = new Map()
      const [first, end] = is ? seen() : [0, -1]
      for (let index = first; index <= end; index++) {
        const photo = known.get(view.picture('thumb', index) ?? '')
        if (photo) photos.set(index, photo)
      }
      const kept = new Set(photos.values())
      for (const photo of old.values()) if (!kept.has(photo)) photo.element.remove()
      measure()
    },
    missing: () => fromMiddle().flatMap(([, photo]) => (photo.isMissing && photo.url !== undefined ? [photo.url] : [])),
    wants: (url) => [...photos.values()].some((photo) => photo.isMissing && photo.url === url),
    show(url, picture, end) {
      const photo = [...photos.values()].find((one) => one.isMissing && one.url === url)
      if (photo) return photo.show(picture, end)
      end(false)
      return () => {}
    },
    pictureOf: (index) => photos.get(index)?.image,
    isHeld: () => fingers.size > 0,
    has({ x, y }) {
      const { left, right, top, bottom } = element.getBoundingClientRect()
      return x >= left && x < right && y >= top && y < bottom
    },
    stop() {
      halt()
      if (copyFrame !== undefined) cancelAnimationFrame(copyFrame)
      resized.disconnect()
      listening.abort()
      stopHand()
      all.remove()
      element.hidden = true
    },
  }
}
