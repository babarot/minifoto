import { photoInfo, picture } from '@/api/client'
import type { Grid } from '@/grid/grid'
import { ratioAt } from '@/grid/layout'
import { milliseconds } from '@/grid/move'
import { watchPinches, type Middle } from '@/grid/pinch'
import type { Clock } from '@/grid/queue'
import type { PhotoView } from '@/photos'
import { monthAt } from '@/photos/list'
import { createCloseup, seenIn } from './closeup'
import { between, fitted, followed, isPulledOut, pulled, shownIn, stepOf } from './fit'
import { watchHand, type Drag } from './hand'
import { createOriginal, draw } from './original'
import { besideOf, find, photoAt, placeAfter, type Photo, type Place } from './photo'
import { createPictures } from './pictures'
import { nothing, type Showing } from './showing'
import { Slide } from './slide'
import { createStrip } from './strip'
import { isSame, type Address, type Urls } from './url'
import { createWheel } from './wheel'
import { createWriter } from './writer'

// One photo as large as the screen, with those beside it in a row. It works
// without React, like the grid it lies over: a finger moves it with every
// frame.

/** How many photos are ready on each side. An open picture takes about 6 MB of memory. */
const ready = 2
/** Of a line, when a wheel counts in those. */
const lineHeight = 16
/** How long the browser may take to go back, in milliseconds. */
const patience = 1000
/** How long after a press on the list another one may be the second of the two, in milliseconds. */
const twice = 500
/** How often the words change while the strip runs through the photos, in milliseconds. */
const sayings = 250

/** How many times as large a key has the photo, and which part of the screen another one moves it by. */
const byKey = 1.5
const partByKey = 0.25
const sizes: Partial<Record<string, number>> = { '+': byKey, '=': byKey, '-': 1 / byKey }
const ways: Partial<Record<string, { x: number; y: number }>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
}

export type Parts = {
  dialog: HTMLDialogElement
  /** The color behind the photo. It has the fingers: photos come and go. */
  ground: HTMLElement
  row: HTMLElement
  /** The buttons and words over the photo. */
  chrome: HTMLElement
  /** The small photos, among the buttons. */
  strip: HTMLElement
}

/** What it needs of the list below it. */
export type Below = Pick<Grid, 'cover' | 'bring' | 'spotOf' | 'pictureOf' | 'lift' | 'focus'>

export type Track = {
  /** Opens a photo of the list. */
  open(index: number): void
  /** Goes on to the next photo, or to the one before. */
  step(by: 1 | -1): void
  close(): void
  /** Leaves the photo by itself on black, or brings the buttons back. */
  bare(isBare: boolean): void
  /** The browser has closed the dialog by itself, which it does not always let itself be kept from. */
  closed(): void
  /** Says which photo the URL is of. isShown is whether the browser has shown the way there already. */
  arrive(to: Address | undefined, isShown: boolean): void
  /** What is shown now, for whatever is to be put into it. */
  current(): Slide | undefined
  /** Has something run whenever that is another one, or none. It gives what ends this. */
  watch(listener: () => void): () => void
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

export function createTrack({ dialog, ground, row, chrome, strip: small }: Parts, view: PhotoView, below: Below, urls: Urls, clock: Clock, tell: (showing: Showing) => void): Track {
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
  /** Whether the photo is pulled out of its place, or on its way back there, with the list behind it. */
  let isPulled = false
  let isBare = false
  /** When it was opened, and whether the finger that is down is the second one of two that opened it. */
  let openedAt = -Infinity
  let isSecond = false
  /** Whether the finger that is down has stopped the photo on its way. */
  let isStopping = false
  /** Whether a finger was on the strip as well. Nothing comes of the others then, until all are up. */
  let isSpoiled = false
  /** Whether the strip runs through the photos, under a finger or thrown by it. Until it has arrived this is one of many. */
  let isRunning = false
  /** What is to be said of the photo it is at, a while after the last. */
  let sayLater: (() => void) | undefined
  /** Whether the photo was by itself before it was pressed, and the number of that press: what is left to do for it may come too late. */
  let wasBare = false
  let press = 0
  /** Lets go of the finger that moves something. */
  let letGo: (() => void) | undefined
  /** Those who are told what is shown, and what they were told of last. */
  const listeners = new Set<() => void>()
  let told: { slide: Slide; id: string } | undefined
  let leaving: { needsUrl: boolean; isMoving: boolean; /** Whether there is a place in the list to go to. */ hasPlace: boolean; stopWaiting(): void } | undefined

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
        const slide = [...slides.values()].find(({ missing }) => missing.thumb === url || missing.preview === url)
        if (!slide) {
          takeBack = strip.show(url, found, end)
          return
        }
        // Both may have waited for it
        const takeBackSmall = strip.wants(url) ? strip.show(url, found, () => {}) : () => {}
        const takeBackLarge = slide.show(url, found, (ok) => {
          end(ok)
          read()
          if (slide !== current()) return
          // The one of before it was edited, which this one lies over now
          if (!sliding) original.dropGone()
          sharpen()
        })
        takeBack = () => {
          takeBackSmall()
          takeBackLarge()
        }
      },
      () => end(false),
    )
    return () => {
      stop.abort()
      takeBack()
    }
  }, clock)

  const countNow = () => view.state().list?.count ?? 0
  /** From one photo to the next. The width may be no whole number of pixels, and what is left out adds up with every photo. */
  const strideNow = () => row.getBoundingClientRect().width + between
  const timeOf = (name: string) => (stillness.matches ? 0 : milliseconds(getComputedStyle(dialog).getPropertyValue(name)))
  const easing = () => getComputedStyle(dialog).getPropertyValue('--ease') || 'ease'

  const original = createOriginal({ info: photoInfo, file: picture, draw }, clock, { known: () => sharpen(), busy: () => read() })
  const closeup = createCloseup(dialog, {
    isBare: () => isBare,
    setBare,
    pixels: original.pixels,
    ask: original.ask,
    changed: () => sharpen(),
    motion() {
      const duration = timeOf('--time-slide')
      return duration > 0 ? { duration, easing: easing() } : undefined
    },
  })

  // The strip

  /** Where in the list the middle of it is: between two photos when the one that is looked at is gone. */
  const middleOf = ({ index, isGone }: Place) => (isGone ? index - 0.5 : index)

  const strip = createStrip(
    small,
    dialog,
    view,
    below,
    {
      take() {
        if (phase === 'opening') opened()
        isSecond = clock.now() - openedAt < twice
        return phase === 'open' && !isBare && !isPulled && !letGo && !closeup.isZoomed() && !closeup.isPinched()
      },
      press: jump,
      pass,
      run(isRushing, isOther) {
        if (isRunning) pictures.run(isRushing, isOther)
      },
      arrive,
      changed: () => read(),
    },
    clock,
  )

  /** Has the strip as the list is by now. */
  function refreshStrip() {
    strip.refresh(phase !== 'closed' && target === undefined)
  }

  /** The list is another, or more is known of it. */
  function replace(next: Place) {
    if (middleOf(next) !== middleOf(place)) strip.shift(middleOf(next))
    place = next
  }

  // What is drawn

  /**
   * Has the photo and those beside it in the row, and nothing else. moved is
   * the way it was gone to. While the strip runs none is made that is only
   * beside it.
   */
  function arrange(moved?: 1 | -1) {
    const { list } = view.state()
    const wanted = new Set<number>()
    for (let by = -ready; by <= ready; by++) {
      const index = besideOf(place, by, countNow())
      if (by !== 0 && (index === undefined || (isRunning && !slides.has(n + by)))) continue
      const now = by === 0 ? photo : index === undefined ? undefined : photoAt(view, index)
      let slide = slides.get(n + by)
      if (slide?.photo && slide.photo.id !== now?.id) {
        slide.drop()
        slides.delete(n + by)
        if (isRunning && by !== 0) continue
        slide = undefined
      }
      wanted.add(n + by)
      if (!slide) {
        slide = new Slide(n + by)
        slides.set(n + by, slide)
        row.append(slide.element)
      }
      if (now) slide.fill(now, index === undefined ? undefined : (below.pictureOf(index) ?? strip.pictureOf(index)))
      else if (list && index !== undefined) {
        const month = monthAt(list, index)
        const ratios = list.bones[month]?.ratios
        if (ratios) slide.shape(ratioAt(ratios, index - (list.starts[month] ?? 0)))
      }
    }
    for (const [at, slide] of slides) {
      if (wanted.has(at)) continue
      slide.drop()
      slides.delete(at)
    }
    read(moved)
  }

  function read(moved?: 1 | -1) {
    if (phase === 'closed' || phase === 'closing' || document.visibilityState !== 'visible') return
    // A file can be a hundred times as large as those, and has the connection for itself
    const wanted = [...slides].filter(([at]) => at === n || !(isRunning || original.isReading()))
    pictures.need(
      wanted.map(([at, slide]) => ({ by: at - n, ...slide.missing })),
      moved,
      original.isReading() ? [] : strip.missing(),
    )
  }

  /** Has the file read of a photo that is zoomed further than its preview has pixels for, and shown for as long. */
  function sharpen() {
    const slide = current()
    if (!slide || document.visibilityState !== 'visible') return
    if (closeup.isWhole()) original.hide()
    else original.show()
    // Not while fingers are at it: it may be let go of at any size
    if (closeup.isPinched()) return
    if (!closeup.isZoomed()) return original.rest()
    if (slide.missing.preview) return
    const preview = [...slide.frame.querySelectorAll('img')].at(-1)
    if (!preview) return
    original.want({ frame: slide.frame, needed: closeup.long() * devicePixelRatio, shown: Math.max(preview.naturalWidth, preview.naturalHeight) })
  }

  /** What was looked at before cannot be seen any more. */
  function dropGone() {
    closeup.dropGone()
    original.dropGone()
  }

  /** Has the months read that are around it. */
  function look() {
    const count = countNow()
    if (count === 0) return
    const index = Math.min(place.index, count - 1)
    view.look(index, index)
  }

  const current = () => (phase === 'open' && !isRunning ? slides.get(n) : undefined)

  function tellCurrent() {
    const slide = current()
    original.look(slide?.photo)
    closeup.look(slide)
    // Before its month is there it is not known which photo it is
    const now = slide?.photo && { slide, id: slide.photo.id }
    if (now?.slide === told?.slide && now?.id === told?.id) return
    told = now
    for (const listener of listeners) listener()
  }

  function say() {
    sayLater?.()
    sayLater = undefined
    tellCurrent()
    const { trouble } = view.state()
    if (phase === 'closed') return tell(nothing)
    // Gone on to one that cannot be read. While the strip runs it is only passed
    const isUnread = phase === 'open' && !photo && !isRunning
    const message = !target ? (isUnread && trouble ? 'trouble' : undefined) : find(view, target) === 'missing' ? 'missing' : trouble ? 'trouble' : 'loading'
    const has = (by: number) => target === undefined && besideOf(place, by, countNow()) !== undefined
    tell({ photo, message, hasBefore: has(-1), hasAfter: has(1), hasMoved, isRunning })
  }

  // The row

  const rowAt = (by: number) => `translateX(calc(${-n} * (100% + ${between}px) + ${by}px))`

  /** Stops the row where it is seen. */
  function halt() {
    // The browser tells of the end of a motion a little after it, and by then the row is where it belongs
    if (sliding && sliding.playState !== 'finished') {
      offset = new DOMMatrix(getComputedStyle(row).transform).m41 + n * strideNow()
    }
    sliding?.cancel()
    sliding = undefined
    row.style.transform = rowAt(offset)
  }

  /** Has the row go to where it belongs. */
  function settle() {
    halt()
    const from = offset
    offset = 0
    row.style.transform = rowAt(0)
    const duration = timeOf('--time-slide')
    if (from === 0 || duration === 0) return dropGone()
    const now = row.animate([{ transform: rowAt(from) }, { transform: rowAt(0) }], { duration, easing: easing() })
    sliding = now
    now.onfinish = () => {
      if (sliding !== now) return
      sliding = undefined
      dropGone()
    }
  }

  function step(by: 1 | -1) {
    if (phase === 'opening') opened()
    if (phase !== 'open') return
    endRun()
    letGo?.()
    if (isPulled) putBack()
    const index = besideOf(place, by, countNow())
    if (index === undefined) {
      closeup.settle()
      return settle()
    }
    press++
    closeup.leave()
    halt()
    n += by
    offset += by * strideNow()
    place = { index, isGone: false }
    photo = photoAt(view, index)
    original.look(photo)
    hasMoved = true
    strip.go(index, true)
    arrange(by)
    settle()
    look()
    if (photo) writer.put(photo)
    say()
  }

  /** Goes to a photo that may be far away. It takes the place of this one at once: those between them are not seen. */
  function jump(index: number) {
    // The second press on the list may be told of here, when the first has opened the photo
    if (phase !== 'open' || isSecond) return
    endRun()
    const by = index - middleOf(place)
    if (by === 0) return
    press++
    replaceBy(index)
    original.look(photo)
    strip.go(index, true)
    arrange(by > 0 ? 1 : -1)
    settle()
    look()
    if (photo) writer.put(photo)
    say()
  }

  /** Has another photo at the place of this one. What is drawn follows. */
  function replaceBy(index: number) {
    const by = index - middleOf(place)
    closeup.leave()
    halt()
    offset = 0
    // Those that are near it in the list stay, with their pictures. The row does not get longer
    const on = by > 0 ? Math.ceil(by) : Math.floor(by)
    const near = [...slides]
    slides.clear()
    for (const [at, slide] of near) {
      slide.renumber(at - on)
      slides.set(at - on, slide)
    }
    place = { index, isGone: false }
    photo = photoAt(view, index)
    hasMoved = true
  }

  /** The strip has another photo in the middle, and does not stay there. */
  function pass(index: number) {
    if (phase !== 'open') return
    const isFirst = !isRunning
    isRunning = true
    if (isFirst) {
      press++
      pictures.run(false, true)
    }
    replaceBy(index)
    arrange()
    settle()
    look()
    // React is not to run with every photo
    if (isFirst) say()
    else sayLater ??= clock.after(sayings, say)
  }

  /** The strip has come to the photo it stays at. */
  function arrive() {
    if (!isRunning) return
    isRunning = false
    pictures.arrive()
    original.look(photo)
    arrange()
    settle()
    look()
    if (photo) writer.put(photo)
    say()
  }

  /** Something else is done with the photo that is there: neither a finger on the strip nor a throw goes on. */
  function endRun() {
    strip.letGo()
    arrive()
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
  function fly(frames: Keyframe[], time: string, { from: first, to }: { from?: 0; to: 0 | 1 }, done: () => void) {
    const from = [ground, chrome].map((one) => first ?? getComputedStyle(one).opacity)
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

  /** Has the list seen again, at the photo, whose own place in it is empty. */
  function showBelow() {
    hideBelow(false)
    below.cover(false)
    if (place.isGone) return
    below.bring(place.index)
    below.lift(place.index)
  }

  /** How a photo looks now, also when it is on its way. */
  function seenAs({ frame }: Slide) {
    const { transform, clipPath } = getComputedStyle(frame)
    return { transform: transform === 'none' ? 'translate(0px)' : transform, clipPath: clipPath === 'none' ? 'inset(0px 0px)' : clipPath }
  }

  // Pulled down

  function pull(): Drag {
    const slide = slides.get(n)
    settle()
    closeup.halt()
    isPulled = true
    showBelow()
    return follow({
      move({ x, y }) {
        const { scale, ground: color, chrome: buttons } = pulled(y, dialog.clientHeight)
        if (slide) slide.frame.style.transform = `translate(${x}px, ${y}px) scale(${scale})`
        ground.style.opacity = String(color)
        chrome.style.opacity = String(buttons)
      },
      end(by, speed) {
        if (isPulledOut(by.y, speed.y)) leave({ isAsked: true, isShown: false })
        else flyUp()
      },
      cancel: flyUp,
    })
  }

  /** Back to its place on the screen. */
  function flyUp() {
    const slide = slides.get(n)
    if (!slide) return putBack()
    fly([seenAs(slide), { transform: 'translate(0px)', clipPath: 'inset(0px 0px)' }], '--time-close-photo', { to: 1 }, putBack)
  }

  /** The photo is in its place, and hides the list. */
  function putBack() {
    land()
    unpull()
    if (phase !== 'open') return
    hideBelow(true)
    below.cover(true)
    below.lift(undefined)
  }

  function unpull() {
    isPulled = false
    for (const one of [slides.get(n)?.frame, ground, chrome]) {
      one?.style.removeProperty('transform')
      one?.style.removeProperty('opacity')
    }
  }

  /** Says in the page what is to be hidden. */
  function mark() {
    for (const [name, is] of [['bare', isBare], ['zoomed', closeup.isZoomed()]] as const) {
      if (is) dialog.dataset[name] = 'true'
      else delete dialog.dataset[name]
    }
  }

  function setBare(is: boolean) {
    isBare = is
    // What is hidden cannot keep it
    if (is && chrome.contains(document.activeElement)) dialog.focus({ preventScroll: true })
    mark()
  }

  function open(index: number) {
    if (phase !== 'closed' || here) return
    photo = photoAt(view, index)
    if (!photo) return
    phase = 'opening'
    openedAt = clock.now()
    place = { index, isGone: false }
    const spot = below.spotOf(index)
    show()
    strip.go(index, false)
    // Its pictures come after those of the photo
    arrange()
    refreshStrip()
    settle()
    look()
    const { month, id } = photo
    written.push({ month, id })
    urls.push({ month, id })
    say()
    if (!spot) return opened()
    below.lift(index)
    fly([shownIn(spot, wholeNow()), { transform: 'none', clipPath: 'inset(0px 0px)' }], '--time-open-photo', { from: 0, to: 1 }, opened)
  }

  function opened() {
    if (phase !== 'opening') return
    phase = 'open'
    land()
    hideBelow(true)
    below.lift(undefined)
    tellCurrent()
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
      strip.go(found.index, false)
      arrange()
      refreshStrip()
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
    const hasPlace = phase !== 'waiting'
    strip.letGo()
    isRunning = false
    phase = 'closing'
    press++
    target = undefined
    letGo?.()
    letGo = undefined
    writer.drop()
    pictures.stop()
    leaving = {
      needsUrl: isAsked,
      isMoving: true,
      hasPlace,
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
    if (hasPlace && photo && !isShown && timeOf('--time-close-photo') > 0) flyBack(landed)
    else landed()
    tellCurrent()
  }

  /** From where it is now to its place in the list, or out of sight when it has none. */
  function flyBack(done: () => void) {
    const slide = slides.get(n)
    if (!slide) return done()
    halt()
    const { transform, clipPath } = seenAs(slide)
    const from = { transform: `translateX(${offset}px) ${transform}`, clipPath }
    offset = 0
    row.style.transform = rowAt(0)
    for (const [at, other] of slides) if (at !== n) other.element.style.visibility = 'hidden'
    showBelow()
    const spot = place.isGone ? undefined : below.spotOf(place.index)
    const to = spot ? shownIn(spot, wholeNow()) : { opacity: 0 }
    fly([from, to], '--time-close-photo', { to: 0 }, done)
  }

  function arrived() {
    if (!leaving) return
    leaving.needsUrl = false
    leaving.stopWaiting()
    left()
  }

  /** The end of the way back, once there is nothing more to wait for. */
  function left() {
    if (!leaving || leaving.needsUrl || leaving.isMoving) return
    const { hasPlace } = leaving
    leaving = undefined
    const { index } = place
    clear()
    phase = 'closed'
    below.lift(undefined)
    // Someone may have gone forward again meanwhile
    if (here) return seek(here)
    hideBelow(false)
    below.cover(false)
    if (dialog.open) dialog.close()
    if (hasPlace && countNow() > 0) {
      const last = Math.min(index, countNow() - 1)
      below.bring(last)
      below.focus(last)
    }
    say()
  }

  function clear() {
    press++
    // While there is still a photo that a finger on it can be at
    strip.letGo()
    closeup.look(undefined)
    closeup.dropGone()
    original.look(undefined)
    land()
    unpull()
    isBare = false
    isRunning = false
    sayLater?.()
    sayLater = undefined
    mark()
    pictures.stop()
    writer.drop()
    written = []
    for (const slide of slides.values()) slide.drop()
    slides.clear()
    sliding?.cancel()
    sliding = undefined
    offset = 0
    n = 0
    photo = undefined
    place = { index: 0, isGone: false }
    hasMoved = false
    strip.refresh(false)
  }

  // What happens

  function onList(change: Parameters<Parameters<PhotoView['watch']>[0]>[0]) {
    if (phase === 'closed') return
    if (phase === 'waiting') return seekOn()
    if (change) {
      replace(placeAfter(place, photo, change, view))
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
      if (typeof found === 'object') replace({ index: found.index, isGone: false })
    }
    refresh()
    say()
  }

  /** Takes in what is known of the photos by now. */
  function refresh() {
    const known = photo
    if (!place.isGone) photo = photoAt(view, place.index) ?? photo
    if (phase === 'open' && !isRunning) original.look(photo)
    refreshStrip()
    arrange()
    if (!known && photo && phase === 'open' && !isRunning) writer.put(photo)
  }

  function onPage() {
    if (document.visibilityState === 'visible') {
      read()
      return sharpen()
    }
    endRun()
    // A phone stops them anyway, and they are asked for anew
    pictures.stop()
    // It throws away a page that takes much memory, and sooner one that nobody sees
    original.drop()
  }

  /** Has a finger do something until it is let go of here. */
  function follow(does: Drag): Drag {
    let isOver = false
    const over = () => {
      isOver = true
      letGo = undefined
    }
    letGo = over
    return {
      move(by) {
        if (!isOver) does.move(by)
      },
      end(by, speed) {
        if (isOver) return
        over()
        does.end(by, speed)
      },
      cancel() {
        if (isOver) return
        over()
        does.cancel()
      },
    }
  }

  function across(): Drag {
    const start = offset
    return follow({
      move(by) {
        const has = (on: number) => besideOf(place, on, countNow()) !== undefined
        offset = followed(start + by.x, { before: has(-1), after: has(1) })
        row.style.transform = rowAt(offset)
      },
      end(by, speed) {
        const to = stepOf({ by: offset, moved: by.x, speed: speed.x }, dialog.clientWidth)
        if (to === 0) settle()
        else step(to)
      },
      cancel: settle,
    })
  }

  /**
   * Two fingers are there, or a trackpad tells of them. The hand may not know:
   * one of them can be on a button. They take the photo from where it is
   * seen, whatever it was about to do.
   */
  function pinched({ byTouch, ...middle }: Middle) {
    if (phase === 'opening') opened()
    if (phase !== 'open') return
    endRun()
    const slide = slides.get(n)
    if (!slide) return
    if (byTouch ? isSpoiled || strip.isHeld() : !closeup.isZoomed() && !isBare && strip.has(middle)) {
      isSpoiled = byTouch
      letGo?.()
      if (isPulled) putBack()
      return settle()
    }
    const from = seenIn(slide)
    letGo?.()
    if (isPulled) putBack()
    halt()
    if (closeup.bareAfterTwo() === undefined) return settle()
    from.x += offset
    offset = 0
    settle()
    closeup.begin(middle, byTouch, from)
  }

  const wheel = createWheel(step)
  function onWheel(event: WheelEvent) {
    // With the key it is a pinch, which is seen to by itself
    if (event.ctrlKey) return
    // The browser would go back to the page before
    event.preventDefault()
    if (phase !== 'open' || strip.isHeld()) return
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? lineHeight : 1
    const by = { x: event.deltaX * unit, y: event.deltaY * unit }
    if (!closeup.isZoomed()) return wheel.turn(by, event.timeStamp)
    closeup.turn(by)
    wheel.rest(event.timeStamp)
  }

  /** The arrows alone go on to other photos, so they move it with Shift. */
  function onKey(event: KeyboardEvent) {
    // The browser has a zoom of its own
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const times = sizes[event.key]
    const way = event.shiftKey ? ways[event.key] : undefined
    if (!times && !way) return
    // A video is not zoomed, and its slider has keys of its own
    if (slides.get(n)?.photo?.isVideo) return
    event.preventDefault()
    if (phase === 'opening') opened()
    if (phase !== 'open') return
    press++
    endRun()
    letGo?.()
    if (isPulled) putBack()
    settle()
    if (times) closeup.by(times)
    else if (way) closeup.shift(way, partByKey)
  }

  const resized = new ResizeObserver(() => {
    if (closeup.isZoomed()) letGo?.()
    closeup.resize()
  })
  resized.observe(dialog)

  const stops = [
    view.watch(onList),
    view.watchMonths(onMonth),
    // Whatever is done with it, a pinch here is none of the list below
    watchPinches(
      dialog,
      {
        begin(middle) {
          pinched(middle)
          return true
        },
        move: closeup.move,
        hold: () => {},
        end() {
          closeup.end()
          isSpoiled = false
          wheel.rest(clock.now())
        },
      },
      clock,
    ),
    watchHand(
      ground,
      {
        touch() {
          isSecond = clock.now() - openedAt < twice
          isStopping = false
          if (phase === 'opening') opened()
          if (phase !== 'open') return
          isSpoiled = strip.isHeld()
          if (isSpoiled) return
          endRun()
          if (isPulled) putBack()
          halt()
          isStopping = closeup.touch()
        },
        drag(way, _, isLeft) {
          if (phase !== 'open' || isSpoiled || (closeup.isPinched() && !isLeft)) return undefined
          if (closeup.isZoomed()) {
            // The finger may have stopped the row on its way
            settle()
            return follow(closeup.drag())
          }
          if (isLeft || way === 'up') return undefined
          return way === 'across' ? across() : pull()
        },
        tap() {
          if (phase !== 'open' || isSpoiled || closeup.isPinched()) return false
          // A press on what moves only stops it
          const isOnlyStop = offset !== 0 || isStopping || isSecond
          settle()
          closeup.settle()
          wasBare = isBare
          if (isOnlyStop) return undefined
          // What a second press would bring as well need not wait for it
          const after = closeup.bareAfterTwo()
          if (after === undefined || after !== isBare) return setBare(!isBare)
          const mine = ++press
          return () => mine === press && phase === 'open' && setBare(!isBare)
        },
        twice({ x, y }) {
          if (phase !== 'open' || isSpoiled || closeup.isPinched()) return
          const by = offset
          settle()
          if (!closeup.twice({ x: x - by, y }, wasBare)) setBare(!isBare)
        },
        nothing() {
          if (phase !== 'open') return
          settle()
          closeup.settle()
        },
      },
      clock,
    ),
  ]
  document.addEventListener('visibilitychange', onPage)
  dialog.addEventListener('wheel', onWheel, { passive: false })
  dialog.addEventListener('keydown', onKey)

  return {
    open,
    step,
    close() {
      if (phase === 'closed' || phase === 'closing') return
      leave({ isAsked: true, isShown: false })
    },
    bare(is) {
      if (phase !== 'open') return
      // A press that still waits for a second one would turn it around again
      press++
      setBare(is)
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
    current,
    watch(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    stop() {
      for (const stop of stops) stop()
      resized.disconnect()
      document.removeEventListener('visibilitychange', onPage)
      dialog.removeEventListener('wheel', onWheel)
      dialog.removeEventListener('keydown', onKey)
      leaving?.stopWaiting()
      leaving = undefined
      phase = 'closed'
      clear()
      strip.stop()
      tellCurrent()
      writer.stop()
      hideBelow(false)
      // The list may be gone already
      if (dialog.open) dialog.close()
    },
  }
}
