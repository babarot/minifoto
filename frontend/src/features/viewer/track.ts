import { picture } from '@/api/client'
import type { Grid } from '@/grid/grid'
import { ratioAt } from '@/grid/layout'
import { milliseconds } from '@/grid/move'
import { watchPinches } from '@/grid/pinch'
import type { Clock } from '@/grid/queue'
import type { PhotoView } from '@/photos'
import { monthAt } from '@/photos/list'
import { between, fitted, followed, shownIn, stepOf } from './fit'
import { watchHand } from './hand'
import { besideOf, find, photoAt, placeAfter, type Photo, type Place } from './photo'
import { createPictures } from './pictures'
import { nothing, type Showing } from './showing'
import { Slide } from './slide'
import { isSame, type Address, type Urls } from './url'
import { createWriter } from './writer'

// One photo as large as the screen, with those beside it in a row. It works
// without React, like the grid it lies over: a finger moves it with every
// frame.

/** How many photos are ready on each side. An open picture takes about 6 MB of memory. */
const ready = 2
/** How long the browser may take to go back, in milliseconds. */
const patience = 1000

export type Parts = {
  dialog: HTMLDialogElement
  /** The color behind the photo. It has the fingers: photos come and go. */
  ground: HTMLElement
  row: HTMLElement
  /** The buttons and words over the photo. */
  chrome: HTMLElement
}

/** What it needs of the list below it. */
export type Below = Pick<Grid, 'cover' | 'bring' | 'spotOf' | 'pictureOf' | 'lift' | 'focus'>

export type Track = {
  /** Opens a photo of the list. */
  open(index: number): void
  /** Goes on to the next photo, or to the one before. */
  step(by: 1 | -1): void
  close(): void
  /** The browser has closed the dialog by itself, which it does not always let itself be kept from. */
  closed(): void
  /** Says which photo the URL is of. isShown is whether the browser has shown the way there already. */
  arrive(to: Address | undefined, isShown: boolean): void
  /** What is shown now, for whatever is to be put into it. */
  current(): Slide | undefined
  stop(): void
}

/**
 * - closed: nothing is there
 * - waiting: the URL has a photo that is not there, or not yet
 * - opening: it comes out of the list
 * - open
 * - closing: from the moment it is asked for, until nothing moves and the URL
 *   is that of the list. Nothing is taken meanwhile: one more step back
 *   would leave the list
 */
type Phase = 'closed' | 'waiting' | 'opening' | 'open' | 'closing'

export function createTrack({ dialog, ground, row, chrome }: Parts, view: PhotoView, below: Below, urls: Urls, clock: Clock, tell: (showing: Showing) => void): Track {
  let phase: Phase = 'closed'
  /** The photo of the URL, for as long as it is waited for. */
  let target: Address | undefined
  /** What the URL has, and what was written into it but not told of yet. */
  let here: Address | undefined
  let written: Address[] = []

  /** The photo that is looked at. It is unknown until its month is there. */
  let photo: Photo | undefined
  let place: Place = { index: 0, isGone: false }
  let hasMoved = false
  /**
   * The photos have numbers of their own in the row: those of the list are
   * others when it changes, and nothing here is to move for that.
   */
  let n = 0
  const slides = new Map<number, Slide>()

  /** How far the row is from where it belongs, and what brings it there. */
  let offset = 0
  let sliding: Animation | undefined
  /** The way out of the list or back into it. */
  let flight: Animation[] = []
  /** Lets go of the finger that moves something. */
  let letGo: (() => void) | undefined
  let leaving: { needsUrl: boolean; isMoving: boolean; stopWaiting(): void } | undefined

  const stillness = matchMedia('(prefers-reduced-motion: reduce)')
  row.style.setProperty('--between', `${between}px`)

  const writer = createWriter((to: Address) => {
    written.push(to)
    urls.replace(to)
  }, clock)

  const pictures = createPictures((url, { begun, end }) => {
    const stop = new AbortController()
    let takeBack = () => {}
    picture(url, begun, stop.signal).then(
      (found) => {
        if (stop.signal.aborted) return
        const slide = [...slides.values()].find((one) => one.photo?.thumb === url || one.photo?.preview === url)
        if (!slide) return end(false)
        takeBack = slide.show(url, found, (ok) => {
          end(ok)
          read()
        })
      },
      () => end(false),
    )
    return () => {
      stop.abort()
      takeBack()
    }
  }, clock)

  const countNow = () => view.state().list?.count ?? 0
  const widthNow = () => dialog.clientWidth
  const timeOf = (name: string) => (stillness.matches ? 0 : milliseconds(getComputedStyle(dialog).getPropertyValue(name)))
  const easing = () => getComputedStyle(dialog).getPropertyValue('--ease') || 'ease'

  // What is drawn

  /** Has the photo and those beside it in the row, and nothing else. moved is the way it was gone to. */
  function arrange(moved?: 1 | -1) {
    const { list } = view.state()
    const wanted = new Set<number>()
    for (let by = -ready; by <= ready; by++) {
      const index = besideOf(place, by, countNow())
      if (by !== 0 && index === undefined) continue
      wanted.add(n + by)
      const now = by === 0 ? photo : index === undefined ? undefined : photoAt(view, index)
      let slide = slides.get(n + by)
      if (slide?.photo && slide.photo.id !== now?.id) {
        slide.element.remove()
        slide = undefined
      }
      if (!slide) {
        slide = new Slide(n + by)
        slides.set(n + by, slide)
        row.append(slide.element)
      }
      if (now) slide.fill(now, index === undefined ? undefined : below.pictureOf(index))
      else if (list && index !== undefined) {
        const month = monthAt(list, index)
        const ratios = list.bones[month]?.ratios
        if (ratios) slide.shape(ratioAt(ratios, index - (list.starts[month] ?? 0)))
      }
    }
    for (const [at, slide] of slides) {
      if (wanted.has(at)) continue
      slide.element.remove()
      slides.delete(at)
    }
    read(moved)
  }

  function read(moved?: 1 | -1) {
    if (phase === 'closed' || phase === 'closing' || document.visibilityState !== 'visible') return
    pictures.need(
      [...slides].map(([at, slide]) => ({ by: at - n, ...slide.missing })),
      moved,
    )
  }

  /** Has the months read that are around it. */
  function look() {
    const count = countNow()
    if (count === 0) return
    const index = Math.min(place.index, count - 1)
    view.look(index, index)
  }

  function say() {
    const { trouble } = view.state()
    if (phase === 'closed') return tell(nothing)
    const message = !target ? undefined : find(view, target) === 'missing' ? 'missing' : trouble ? 'trouble' : 'loading'
    const has = (by: number) => target === undefined && besideOf(place, by, countNow()) !== undefined
    tell({ photo, message, hasBefore: has(-1), hasAfter: has(1), hasMoved })
  }

  // The row

  const rowAt = (by: number) => `translateX(calc(${-n} * (100% + ${between}px) + ${by}px))`

  /** Stops the row where it is seen. */
  function halt() {
    if (sliding) {
      offset = new DOMMatrix(getComputedStyle(row).transform).m41 + n * (widthNow() + between)
      sliding.cancel()
      sliding = undefined
    }
    row.style.transform = rowAt(offset)
  }

  /** Has the row go to where it belongs. */
  function settle() {
    halt()
    const from = offset
    offset = 0
    row.style.transform = rowAt(0)
    const duration = timeOf('--time-slide')
    if (from === 0 || duration === 0) return
    const now = row.animate([{ transform: rowAt(from) }, { transform: rowAt(0) }], { duration, easing: easing() })
    sliding = now
    now.onfinish = () => {
      if (sliding === now) sliding = undefined
    }
  }

  function step(by: 1 | -1) {
    if (phase === 'opening') opened()
    if (phase !== 'open') return
    const index = besideOf(place, by, countNow())
    if (index === undefined) return settle()
    halt()
    n += by
    offset += by * (widthNow() + between)
    place = { index, isGone: false }
    photo = photoAt(view, index)
    hasMoved = true
    arrange(by)
    settle()
    look()
    if (photo) writer.put(photo)
    say()
  }

  // Out of the list, and back

  const land = () => {
    for (const one of flight) {
      one.onfinish = one.oncancel = null
      one.cancel()
    }
    flight = []
  }

  /** Moves the photo, and has the color and the buttons come or go along with it. */
  function fly(frames: Keyframe[], time: string, to: 0 | 1, done: () => void) {
    const from = [ground, chrome].map((one) => (to === 1 && flight.length === 0 ? '0' : getComputedStyle(one).opacity))
    land()
    const slide = slides.get(n)
    const how = { duration: timeOf(time), easing: easing(), fill: 'forwards' as const }
    if (!slide || how.duration === 0) return done()
    const own = slide.frame.animate(frames, how)
    own.onfinish = own.oncancel = done
    flight = [own, ...[ground, chrome].map((one, i) => one.animate([{ opacity: from[i] ?? 1 }, { opacity: to }], how))]
  }

  const wholeNow = () => fitted(photo?.ratio ?? 1, { width: dialog.clientWidth, height: dialog.clientHeight })

  function show() {
    if (!dialog.open) dialog.showModal()
    // Not one of the buttons, which the browser would choose
    dialog.focus({ preventScroll: true })
    below.cover(true)
  }

  /** The list is hidden altogether: Safari may let it be seen around the page, such as behind the clock. */
  const hideBelow = (isHidden: boolean) => {
    if (isHidden) dialog.dataset['solid'] = 'true'
    else delete dialog.dataset['solid']
  }

  function open(index: number) {
    if (phase !== 'closed' || here) return
    photo = photoAt(view, index)
    if (!photo) return
    phase = 'opening'
    place = { index, isGone: false }
    const spot = below.spotOf(index)
    show()
    arrange()
    settle()
    look()
    const { month, id } = photo
    written.push({ month, id })
    urls.push({ month, id })
    say()
    if (!spot) return opened()
    below.lift(index)
    fly([shownIn(spot, wholeNow()), { transform: 'none', clipPath: 'inset(0px 0px)' }], '--time-open-photo', 1, opened)
  }

  function opened() {
    if (phase !== 'opening') return
    phase = 'open'
    land()
    hideBelow(true)
    below.lift(undefined)
  }

  /** Shows the photo of a URL, or says why it cannot be shown. */
  function seek(to: Address) {
    clear()
    phase = 'waiting'
    target = to
    show()
    hideBelow(true)
    seekOn()
  }

  function seekOn() {
    const { list } = view.state()
    if (phase !== 'waiting' || !target) return
    const found = find(view, target)
    if (typeof found === 'object') {
      phase = 'open'
      target = undefined
      place = { index: found.index, isGone: false }
      photo = photoAt(view, found.index)
      arrange()
      settle()
      look()
    } else if (found === 'unread' && list) {
      // Its month is to be read before the others
      const { month } = target
      const start = list.starts[list.bones.findIndex((bone) => bone.month === month)] ?? 0
      view.look(start, start)
    }
    say()
  }

  /** isAsked is when it was asked for here, and not by the URL. isShown is when nothing is to move. */
  function leave({ isAsked, isShown }: { isAsked: boolean; isShown: boolean }) {
    const hasPhoto = phase !== 'waiting' && photo !== undefined
    phase = 'closing'
    target = undefined
    letGo?.()
    letGo = undefined
    writer.drop()
    pictures.stop()
    leaving = {
      needsUrl: isAsked,
      isMoving: true,
      // The browser may never go back. Nothing is taken here until it did
      stopWaiting: isAsked
        ? clock.after(patience, () => {
            urls.home()
            here = undefined
            arrived()
          })
        : () => {},
    }
    if (isAsked) urls.leave()
    const landed = () => {
      if (leaving) leaving.isMoving = false
      left()
    }
    if (hasPhoto && !isShown && timeOf('--time-close-photo') > 0) flyBack(landed)
    else landed()
  }

  /** From where it is now to its place in the list, or out of sight when it has none. */
  function flyBack(done: () => void) {
    const slide = slides.get(n)
    if (!slide) return done()
    halt()
    const { transform, clipPath } = getComputedStyle(slide.frame)
    const from = {
      transform: `translateX(${offset}px) ${transform === 'none' ? '' : transform}`,
      clipPath: clipPath === 'none' ? 'inset(0px 0px)' : clipPath,
    }
    offset = 0
    row.style.transform = rowAt(0)
    for (const [at, other] of slides) if (at !== n) other.element.style.visibility = 'hidden'
    hideBelow(false)
    below.cover(false)
    let to: Keyframe = { opacity: 0 }
    if (!place.isGone) {
      below.bring(place.index)
      const spot = below.spotOf(place.index)
      if (spot) to = shownIn(spot, wholeNow())
      below.lift(place.index)
    }
    fly([from, to], '--time-close-photo', 0, done)
  }

  function arrived() {
    if (leaving) leaving.needsUrl = false
    left()
  }

  /** The end of the way back, once there is nothing more to wait for. */
  function left() {
    if (!leaving || leaving.needsUrl || leaving.isMoving) return
    leaving.stopWaiting()
    leaving = undefined
    const { index } = place
    const hadPhoto = photo !== undefined
    clear()
    phase = 'closed'
    below.lift(undefined)
    // Someone may have gone forward again meanwhile
    if (here) return seek(here)
    hideBelow(false)
    below.cover(false)
    if (dialog.open) dialog.close()
    if (hadPhoto && countNow() > 0) {
      const last = Math.min(index, countNow() - 1)
      below.bring(last)
      below.focus(last)
    }
    say()
  }

  function clear() {
    land()
    pictures.stop()
    writer.drop()
    written = []
    for (const slide of slides.values()) slide.element.remove()
    slides.clear()
    sliding?.cancel()
    sliding = undefined
    offset = 0
    n = 0
    photo = undefined
    place = { index: 0, isGone: false }
    hasMoved = false
  }

  // What happens

  function onList(change: Parameters<Parameters<PhotoView['watch']>[0]>[0]) {
    if (phase === 'closed') return
    if (phase === 'waiting') return seekOn()
    if (change) {
      place = placeAfter(place, photo, change, view)
      refresh()
      if (phase !== 'closing') look()
    }
    say()
  }

  function onMonth() {
    if (phase === 'waiting') return seekOn()
    if (phase === 'closed') return
    if (place.isGone && photo) {
      const found = find(view, photo)
      if (typeof found === 'object') place = { index: found.index, isGone: false }
    }
    refresh()
    say()
  }

  /** Takes in what is known of the photos by now. */
  function refresh() {
    const known = photo
    if (!place.isGone) photo = photoAt(view, place.index) ?? photo
    arrange()
    if (!known && photo && phase === 'open') writer.put(photo)
  }

  function onPage() {
    if (document.visibilityState === 'visible') read()
    // A phone stops them anyway, and they are asked for anew
    else pictures.stop()
  }

  const stops = [
    view.watch(onList),
    view.watchMonths(onMonth),
    // Whatever is done with it, a pinch here is none of the list below
    watchPinches(dialog, { begin: () => true, move: () => {}, hold: () => {}, end: () => {} }, clock),
    watchHand(ground, {
      touch() {
        if (phase === 'opening') opened()
        if (phase === 'open') halt()
      },
      drag(way) {
        if (phase !== 'open' || way !== 'across') return undefined
        const start = offset
        let isOver = false
        const end = () => {
          isOver = true
          letGo = undefined
        }
        letGo = end
        return {
          move(by) {
            if (isOver) return
            const has = (on: number) => besideOf(place, on, countNow()) !== undefined
            offset = followed(start + by.x, { before: has(-1), after: has(1) })
            row.style.transform = rowAt(offset)
          },
          end(by, speed) {
            if (isOver) return
            end()
            const to = stepOf({ by: offset, moved: by.x, speed: speed.x }, widthNow())
            if (to === 0) settle()
            else step(to)
          },
          cancel() {
            if (isOver) return
            end()
            settle()
          },
        }
      },
      tap: () => phase === 'open' && settle(),
      nothing: () => phase === 'open' && settle(),
    }),
  ]
  document.addEventListener('visibilitychange', onPage)

  return {
    open,
    step,
    close() {
      if (phase === 'closed' || phase === 'closing') return
      leave({ isAsked: true, isShown: false })
    },
    closed() {
      // It may be told of late, when a photo is open again
      if (dialog.open || phase === 'closed' || phase === 'closing') return
      leave({ isAsked: true, isShown: true })
    },
    arrive(to, isShown) {
      const mine = to ? written.findLastIndex((one) => isSame(one, to)) : -1
      if (mine >= 0) {
        written.splice(0, mine + 1)
        // One that was still on its way when it was closed
        if (phase !== 'closing') here = to
        return
      }
      here = to
      if (phase === 'closing') return arrived()
      if (!to) {
        if (phase !== 'closed') leave({ isAsked: false, isShown })
        return
      }
      if (photo && isSame(photo, to)) return
      if (target && isSame(target, to)) return
      seek(to)
    },
    current: () => (phase === 'open' ? slides.get(n) : undefined),
    stop() {
      for (const stop of stops) stop()
      document.removeEventListener('visibilitychange', onPage)
      leaving?.stopWaiting()
      leaving = undefined
      phase = 'closed'
      clear()
      writer.stop()
      hideBelow(false)
      // The list may be gone already
      if (dialog.open) dialog.close()
    },
  }
}
