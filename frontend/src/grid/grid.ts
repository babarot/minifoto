import { picture } from '@/api/client'
import { monthAt, type List, type ListChange, type PhotoView } from '@/photos'
import { DayCell, PhotoCell } from './cells'
import { isNarrow, stepOf } from './columns'
import { beside, boxOf, headingOf, visible, type Way } from './find'
import { holdAt, holdTop, moved, scrollFor, type Anchor, type View } from './hold'
import { layout, type Layout, type Options } from './layout'
import { isSeen, milliseconds, move, type Rect } from './move'
import { watchPinches, type Middle } from './pinch'
import { createQueue, type Clock } from './queue'
import { stepFrom } from './step'
import styles from './Grid.module.css'

// Draws a list of photos into an element that scrolls. It works without
// React, which must not run on every scroll. Only what is near the screen is
// in the page.

/** How much is in the page above and below the screen, in heights of the screen. */
const above = 1
const below = 1.2
/** The same on both sides while photos move: the first frame of it has to come soon. */
const near = 0.25
/** How long after the last scroll the list is at rest, in milliseconds. */
const rest = 90
/** From how many screens a second on photos rush by: they would be gone before their pictures are there. */
const rush = 2
/** How much of a frame may go into blurs, in milliseconds. */
const blurring = 4

/** How the photos are laid out. */
export type GridOptions = Pick<Options, 'shape' | 'dates' | 'bottom'> & {
  /** How many columns are wanted in a list of this width. */
  columns(width: number): number
  /** How much of the top a header hides, which is also left free above the first row. */
  covered: number
  /**
   * Is told with every frame drawn how the list is laid out, and which photo
   * is the first in sight below the header, if there is one. This is on every
   * scroll, so no more may follow from it than what really changed.
   */
  look?(l: Layout, first: number | undefined): void
  /**
   * Is told how many columns the reader has chosen in a list of this width.
   * From then on columns() answers with them. It is not told of more columns
   * that are there only because the list would be too high.
   */
  choose?(columns: number, width: number): void
  /**
   * Is asked once by each grid, when a list is laid out for the first time,
   * for what to hold in it. Without an answer, or with a photo that is not in
   * the list, it starts at the top.
   */
  start?(list: List): Anchor | undefined
  /** Is told which photo was pressed, or chosen with the keys. */
  open?(index: number): void
}

export type Grid = {
  /** Lays the photos out in another way. What is being read stays where it is. */
  set(options: Partial<GridOptions>): void
  // The numbers of photos are those of the list the grid was told of last. Whoever
  // watches the view as well does so after the grid is made, and is told after it

  /**
   * Whether something lies over all of the list. As long as it does, the list
   * reads no pictures and does not say what is in sight, so that whatever is
   * over it comes first, and it takes no pinches.
   */
  cover(isCovered: boolean): void
  /** Scrolls until a photo is in sight, and not at all when it is. */
  bring(index: number): void
  /** Where a photo is on the screen, or would be if it went on that far. */
  spotOf(index: number): Rect | undefined
  /** The picture of a photo, if it is in the page and has come. */
  pictureOf(index: number): HTMLImageElement | undefined
  /** Leaves the place of one photo empty, for when it is shown somewhere else. Undefined puts it back. */
  lift(index: number | undefined): void
  /** Gives a photo the focus, and brings it into sight. Without such a photo the list has it. */
  focus(index: number): void
  /** Takes everything out of the element, and stops all that goes on. */
  close(): void
}

const realClock: Clock = {
  now: () => performance.now(),
  after(ms, run) {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  },
}

/** Whether two ways to lay out a list are one. The number of columns can be left out. */
const isSame = (a: Options, b: Options, but?: 'columns') =>
  a.width === b.width &&
  (but === 'columns' || a.columns === b.columns) &&
  a.shape === b.shape &&
  a.dates === b.dates &&
  a.top === b.top &&
  a.bottom === b.bottom

/** Whether there are marks on photos that are this small. */
const isSmall = (width: number, columns: number) => columns > (isNarrow(width) ? 5 : 12)

/** Draws the photos of a view into place, which has to have a height of its own. */
export function createGrid(place: HTMLElement, view: PhotoView, first: GridOptions, clock: Clock = realClock): Grid {
  let options = first
  const all = document.createElement('div')
  all.className = styles['list'] ?? ''
  place.classList.add(styles['place'] ?? '')
  place.append(all)

  /** What is laid out, and how. */
  let list: List | undefined
  let l: Layout | undefined
  /** What was laid out last to see how it would be. */
  let tried: Layout | undefined
  /** By the number of the photo, and by that of the first photo of the day. */
  let cells = new Map<number, PhotoCell>()
  const days = new Map<number, DayCell>()
  /** The cells on the screen, and the others, from the top. */
  let onScreen: PhotoCell[] = []
  let offScreen: PhotoCell[] = []
  /** The pictures that were missing in cells that were removed. */
  let gone: string[] = []

  /** The part of the list that was last drawn. It is all there is to go by while the element is hidden. */
  let seen: View = { scrollTop: 0, height: 0, covered: 0 }
  /** What is held in its place until the reader scrolls, and where this scrolled to for it. */
  let anchor: Anchor | undefined
  let own: number | undefined
  /** The first photo in sight below the header. */
  let firstInSight: number | undefined

  let frame: number | undefined
  let blurFrame: number | undefined
  let stopRest: (() => void) | undefined
  /** When and where the last frame of a scroll was, and whether it was a fast one. */
  let last = { at: 0, top: 0 }
  let isRushing = false

  /** The photo that last had the focus, and the one the Tab key stops at. */
  let chosen: number | undefined
  let tabbed: PhotoCell | undefined
  let isCovered = false
  /** The photo whose place is left empty, and what is hidden for it. */
  let lifted: number | undefined
  let hidden: PhotoCell | undefined
  /** Whether the finger that is down has stopped a scroll. */
  let hasStopped = false

  /** Between two fingers, for as long as there are any. */
  let pinch: Middle | undefined
  /** Whether photos are on their way to new places, and what shows them there. */
  let isMoving = false
  const moves = new Map<HTMLElement, Animation>()
  /** What was on the screen before, and may be too far from it now to be in the page. */
  let leaving = { photos: new Set<number>(), days: new Set<number>() }
  const stillness = matchMedia('(prefers-reduced-motion: reduce)')

  /** The width last told of, which is 0 while it is hidden. */
  let width = place.clientWidth

  const isHidden = () => place.clientWidth === 0

  const queue = createQueue((url, { begun, end }) => {
    const asked = performance.now()
    const stop = new AbortController()
    let takeBack = () => {}
    picture(url, begun, stop.signal).then(
      (found) => {
        if (stop.signal.aborted) return
        const cell = [...cells.values()].find((c) => c.url === url)
        if (cell) takeBack = cell.show(found, asked, end)
        else end(false)
      },
      () => end(false),
    )
    return () => {
      stop.abort()
      takeBack()
    }
  }, clock)

  // Where things are

  const howFor = (space: number, columns: number): Options => {
    const { shape, dates, bottom, covered } = options
    return { width: space, columns, shape, dates, bottom, top: covered }
  }

  /** Lays out a list, but for what was tried just before. */
  function layOut(bones: Layout['months'], as: Options): Layout {
    if (tried?.months !== bones || !isSame(tried.options, as)) tried = layout(bones, as)
    return tried
  }

  /** Lays the list out as it is now, and goes to where what was being read is. */
  function arrange(change?: ListChange, heading?: 'show') {
    const now = view.state().list
    const before = l
    // While it is hidden there is no width. The one before does until it is
    // shown: a change of the list is told only once
    const space = place.clientWidth || before?.width
    if (!now || !space) return
    const next = howFor(space, options.columns(space))
    // Told again of what it has, it does not stop what is moving
    if (!change && before && now === list && isSame(before.options, next)) return tell()
    // Only another number of columns has every photo go to a place that can be followed
    const wasAt = !change && before && now === list && !isHidden() && isSame(before.options, next, 'columns') ? whereAll(before) : undefined
    if (before) anchor ??= holdTop(before, isHidden() ? seen : viewNow())
    else anchor = options.start?.(now)
    const after = layOut(now.bones, next)
    let hadFocus = false
    if (!before && anchor && !(anchor.index >= 0 && anchor.index < after.count)) anchor = undefined
    if (before && change) {
      if (anchor) {
        const index = change.place(anchor.index) ?? moved(before, after, anchor.index)
        anchor = index === undefined ? undefined : { ...anchor, index }
      }
      hadFocus = focused() !== undefined
      renumber(change)
      if (chosen !== undefined) chosen = change.place(chosen)
      if (lifted !== undefined) lifted = change.place(lifted)
    }
    list = now
    l = after
    stopMoving()
    all.style.height = `${after.height}px`
    all.classList.toggle(styles['small'] ?? '', isSmall(space, after.columns))
    if (change) {
      // A day has another number of photos, or is of other photos
      for (const day of days.values()) day.element.remove()
      days.clear()
    }
    if (heading && anchor) anchor = { ...anchor, heading }
    if (before || anchor) goBack()
    if (wasAt) startMoving(wasAt)
    else draw()
    // The photo may be gone, or have come into the page anew
    if (hadFocus && focused() === undefined) giveFocus(chosen)
  }

  const viewNow = (): View => ({ scrollTop: place.scrollTop, height: place.clientHeight, covered: options.covered })

  /** Scrolls to where what is held is where it was. */
  function goBack() {
    if (!l || isHidden()) return
    place.scrollTop = scrollFor(l, anchor, viewNow())
    own = place.scrollTop
    last = { at: performance.now(), top: own }
  }

  // What moves

  type Before = { photo(index: number): Rect; day(at: number): Rect; seen: typeof leaving }

  /** Where everything is on the screen, also what is on its way, and what is not in the page. */
  function whereAll(before: Layout): Before {
    const { scrollTop, clientHeight } = place
    const from = place.getBoundingClientRect()
    const onScreenAt = ({ x, y, width: w, height }: Rect): Rect => ({ x, y: y - scrollTop, width: w, height })
    const now = <Cell extends { element: HTMLElement; box: Rect }>(some: Map<number, Cell>) => {
      const found = new Map<number, Rect>()
      for (const [index, { element, box }] of some) {
        const { x, y, width: w, height } = moves.has(element) ? element.getBoundingClientRect() : { ...box, x: box.x + from.x, y: box.y - scrollTop + from.y }
        found.set(index, { x: x - from.x, y: y - from.y, width: w, height })
      }
      return found
    }
    const seenOf = (some: Map<number, Rect>) => new Set([...some].flatMap(([index, rect]) => (isSeen(rect, clientHeight) ? [index] : [])))
    const [photos, headings] = [now(cells), now(days)]
    return {
      photo: (index) => photos.get(index) ?? onScreenAt(boxOf(before, index)),
      // They only move up and down
      day: (at) => ({ ...(headings.get(at) ?? onScreenAt({ ...headingOf(before, at), x: 0, width: 1 })), x: 0, width: 1 }),
      seen: { photos: seenOf(photos), days: seenOf(headings) },
    }
  }

  /** Draws everything in its new place, and shows what is on the screen on its way there. */
  function startMoving({ photo, day, seen: wasSeen }: Before) {
    const css = getComputedStyle(place)
    const duration = stillness.matches ? 0 : milliseconds(css.getPropertyValue('--time-move'))
    const easing = css.getPropertyValue('--ease') || 'ease'
    if (duration === 0) return draw()
    isMoving = true
    leaving = wasSeen
    if (blurFrame !== undefined) cancelAnimationFrame(blurFrame)
    blurFrame = undefined
    draw()
    const { scrollTop, height } = seen
    const start = (element: HTMLElement, box: Rect, from: Rect) => {
      const to = { ...box, y: box.y - scrollTop }
      if (!isSeen(from, height) && !isSeen(to, height)) return
      const moving = move(element, from, to, { duration, easing })
      if (moving) moves.set(element, moving)
    }
    for (const [index, { element, box }] of cells) start(element, box, photo(index))
    for (const [at, { element, box }] of days) start(element, box, day(at))
    const done = () => {
      stopMoving()
      draw()
    }
    // They all began in this frame, and end in one
    const [one] = moves.values()
    if (one) one.onfinish = done
    else done()
  }

  /** Has everything in its place at once. */
  function stopMoving() {
    isMoving = false
    leaving = { photos: new Set(), days: new Set() }
    for (const moving of moves.values()) moving.cancel()
    moves.clear()
  }

  // What two fingers do

  /** Takes a step to more columns or to fewer, if there is one, and says so. */
  function turn(by: 1 | -1) {
    if (!l || !list || !pinch) return
    const before = l
    const wanted = stepFrom(l, by, layOut)
    if (wanted === undefined) return
    // A scroll that was still going on when the fingers came has let go of it
    anchor ??= holdAt(l, viewNow(), pinch.x, pinch.y)
    options.choose?.(wanted, l.width)
    // Whoever was told may have set it already
    if (l === before) arrange()
  }

  let scaleAtStep = 1
  const stopPinches = watchPinches(
    document,
    {
      begin({ x, y, byTouch }) {
        if (!l || !options.choose || isCovered || isHidden()) return false
        const { left, top } = place.getBoundingClientRect()
        const { height, covered } = viewNow()
        // From above the list, such as from a title, it is the first photo in sight
        pinch = { x: x - left, y: Math.min(Math.max(y - top, covered), height), byTouch }
        anchor = holdAt(l, viewNow(), pinch.x, pinch.y)
        scaleAtStep = 1
        return true
      },
      move(scale) {
        const by = stepOf(scale / scaleAtStep)
        if (by === 0) return
        // Also when there is no such step: to turn back works at once
        scaleAtStep = scale
        if (!isCovered) turn(by)
      },
      hold,
      end() {
        pinch = undefined
        place.classList.remove(styles['held'] ?? '')
        // At the top it stays at the top, where new photos come in
        if (place.scrollTop === 0) anchor = undefined
      },
    },
    clock,
  )

  /** Stops a scroll of the browser until the fingers are up. */
  function hold() {
    place.classList.add(styles['held'] ?? '')
  }

  /** Gives the cells the numbers of their photos in another list. A photo that is there already does not load its picture again. */
  function renumber(change: ListChange) {
    const old = cells
    cells = new Map()
    for (const [index, cell] of old) {
      const to = change.place(index)
      if (to === undefined || (cell.url !== undefined && cell.url !== view.picture('thumb', to))) remove(cell)
      else cells.set(to, cell)
    }
    // What is known of a photo may be something else, such as whether it is a favorite
    const { to } = change
    for (const [index, cell] of cells) fill(cell, index, to)
  }

  function remove(cell: PhotoCell) {
    cell.element.remove()
    if (cell.url !== undefined && !cell.hasPicture) gone.push(cell.url)
  }

  // What is drawn

  function fill(cell: PhotoCell, index: number, of: List) {
    const month = monthAt(of, index)
    const photos = view.photos(month)
    const url = view.picture('thumb', index)
    if (photos && url !== undefined) cell.fill(photos, index - (of.starts[month] ?? 0), url)
  }

  /** Has in the page what is near the screen, and nothing else. */
  function draw() {
    if (!l || !list || isHidden()) {
      // The queue was stopped, and may be asked for these again
      gone = []
      return
    }
    seen = viewNow()
    const { scrollTop: top, height } = seen
    const found = visible(l, top - (isMoving ? near : above) * height, top + (1 + (isMoving ? near : below)) * height)
    // Without what has the focus, the keys would have nowhere to go on from
    withOthers(l, found, focused())

    const wanted = new Set(found.photos.map((box) => box.index))
    for (const [index, cell] of cells) {
      if (wanted.has(index)) continue
      remove(cell)
      cells.delete(index)
    }
    const wantedDays = new Set(found.headings.map((heading) => heading.first))
    for (const [index, day] of days) {
      if (wantedDays.has(index)) continue
      day.element.remove()
      days.delete(index)
    }

    // They are in the page in the order of the list, for those who hear it
    let next = all.firstChild
    const put = (element: HTMLElement) => {
      if (element === next) next = next.nextSibling
      else all.insertBefore(element, next)
    }
    const headings = found.headings.values()
    let heading = headings.next().value
    const putDays = (upTo: number) => {
      for (; heading && heading.first <= upTo; heading = headings.next().value) {
        const day = days.get(heading.first) ?? new DayCell(heading)
        days.set(heading.first, day)
        day.place(heading)
        put(day.element)
      }
    }
    onScreen = []
    offScreen = []
    let [newest, oldest] = [-1, -1]
    for (const box of found.photos) {
      putDays(box.index)
      let cell = cells.get(box.index)
      if (!cell) {
        cell = new PhotoCell()
        cells.set(box.index, cell)
        fill(cell, box.index, list)
      }
      cell.place(box)
      put(cell.element)
      const isOn = box.y < top + height && box.y + box.height > top
      ;(isOn ? onScreen : offScreen).push(cell)
      if (!isOn) continue
      if (newest < 0) newest = box.index
      oldest = box.index
    }
    putDays(Infinity)

    if (newest >= 0 && !isCovered) view.look(newest, oldest)
    hideLifted()
    readPictures()
    // Not before the queue knows what is wanted now: each lets another start
    for (const url of gone) queue.drop(url)
    gone = []
    if (!stopRest) drawBlurs()
    firstInSight = found.photos.find((box) => box.y + box.height > top + options.covered && box.y < top + height)?.index
    stopTab()
    tell()
  }

  // Which photo is chosen

  /** The photo that has the focus. */
  const focused = () => (chosen !== undefined && cells.get(chosen)?.element === document.activeElement ? chosen : undefined)

  const cellOf = (target: EventTarget | null) =>
    [...cells].find(([, { element }]) => target instanceof Node && element.contains(target))

  /** Has the Tab key stop at one photo: the one chosen last, or the first in sight once that is off the screen. */
  function stopTab() {
    const latest = chosen === undefined ? undefined : cells.get(chosen)
    const isNear = latest && (focused() !== undefined || onScreen.includes(latest))
    const next = isNear ? latest : firstInSight === undefined ? undefined : cells.get(firstInSight)
    // Nothing is known of it yet
    const now = next?.url === undefined ? undefined : next
    if (now === tabbed) return
    if (tabbed) tabbed.element.tabIndex = -1
    if (now) now.element.tabIndex = 0
    tabbed = now
  }

  function hideLifted() {
    const now = lifted === undefined ? undefined : cells.get(lifted)
    if (now === hidden) return
    if (hidden) hidden.element.style.visibility = ''
    if (now) now.element.style.visibility = 'hidden'
    hidden = now
  }

  /** Scrolls until a photo is between what covers the list above and below, and no further. */
  function bring(index: number) {
    if (!l || isHidden() || index < 0 || index >= l.count) return
    const { y, height } = boxOf(l, index)
    const [top, bottom] = [y - options.covered, y + height + options.bottom - place.clientHeight]
    if (place.scrollTop > top || bottom > top) place.scrollTop = top
    else if (place.scrollTop < bottom) place.scrollTop = bottom
    else return
    anchor = undefined
    draw()
  }

  /** Gives a photo the focus, or the list when there is none. */
  function giveFocus(index: number | undefined) {
    const cell = index === undefined ? undefined : cells.get(index)
    if (cell) cell.focus()
    else place.focus({ preventScroll: true })
  }

  function onFocus({ target }: Event) {
    const found = cellOf(target)
    if (!found) return
    ;[chosen] = found
    // What has the focus must not be hidden from those who hear the page
    found[1].element.ariaHidden = null
    stopTab()
  }

  function onDown({ pointerType }: PointerEvent) {
    hasStopped = pointerType !== 'mouse' && stopRest !== undefined
  }

  function onClick({ target, detail, clientY }: MouseEvent) {
    const found = cellOf(target)
    if (!found) return
    const [index, cell] = found
    // With the keys there is no place, and nothing to take it for by mistake
    const isPress = detail > 0
    // The header lets through what is pressed beside its buttons
    const isScroll = isPress && hasStopped
    hasStopped = false
    if (isScroll || (isPress && clientY - place.getBoundingClientRect().top < options.covered)) return
    if (cell.url === undefined) return
    // Safari does not give a button the focus when it is pressed
    chosen = index
    stopTab()
    options.open?.(index)
  }

  const isWay = (key: string): key is Way => key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown'

  function onKey(event: KeyboardEvent) {
    const from = focused()
    if (!l || from === undefined || !isWay(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const to = beside(l, from, event.key)
    // Past the ends the key scrolls, as it does without a photo
    if (to === undefined) return
    event.preventDefault()
    bring(to)
    giveFocus(to)
  }

  function tell() {
    if (l && !isHidden()) options.look?.(l, firstInSight)
  }

  /** Adds what has left the screen, for as long as it is on its way, and one more photo. */
  function withOthers(of: Layout, found: ReturnType<typeof visible>, one: number | undefined) {
    const photos = new Set(found.photos.map((box) => box.index))
    const headings = new Set(found.headings.map((heading) => heading.first))
    const others = new Set(leaving.photos)
    if (one !== undefined) others.add(one)
    const gonePhotos = [...others].filter((index) => !photos.has(index))
    const goneDays = [...leaving.days].filter((at) => !headings.has(at))
    if (gonePhotos.length > 0) found.photos = [...found.photos, ...gonePhotos.map((index) => boxOf(of, index))].toSorted((a, b) => a.index - b.index)
    if (goneDays.length > 0) found.headings = [...found.headings, ...goneDays.map((at) => headingOf(of, at))].toSorted((a, b) => a.first - b.first)
  }

  function readPictures() {
    if (isCovered) return
    const missing = (some: PhotoCell[]) => some.flatMap((cell) => (cell.url !== undefined && !cell.hasPicture ? [cell.url] : []))
    if (document.visibilityState === 'visible' && !isHidden()) queue.want(missing(onScreen), missing(offScreen), !isRushing && !isMoving)
  }

  /** Draws the blurs that are missing, a few with each frame, until the reader scrolls or something moves. */
  function drawBlurs() {
    if (blurFrame !== undefined || isMoving) return
    const some = () => {
      blurFrame = undefined
      const start = performance.now()
      for (const cell of [...onScreen, ...offScreen]) {
        if (!cell.wantsBlur) continue
        if (performance.now() - start > blurring) {
          blurFrame = requestAnimationFrame(some)
          return
        }
        cell.drawBlur()
      }
    }
    blurFrame = requestAnimationFrame(some)
  }

  // What happens

  function onScroll() {
    // Shown again, the browser scrolls it back to where it was, and tells of
    // that before its size. It is not the reader who scrolls
    if (width === 0 || isHidden()) return
    // This may also be told of a scroll of its own
    if (own !== undefined && Math.abs(place.scrollTop - own) <= 1) return
    own = undefined
    anchor = undefined
    if (pinch?.byTouch) hold()
    if (blurFrame !== undefined) cancelAnimationFrame(blurFrame)
    blurFrame = undefined
    stopRest?.()
    stopRest = clock.after(rest, () => {
      stopRest = undefined
      isRushing = false
      readPictures()
      drawBlurs()
    })
    frame ??= requestAnimationFrame((at) => {
      frame = undefined
      const top = place.scrollTop
      const seconds = Math.max(at - last.at, 1) / 1000
      isRushing = Math.abs(top - last.top) > rush * place.clientHeight * seconds
      last = { at, top }
      draw()
    })
  }

  const sizes = new ResizeObserver(() => {
    const before = width
    width = place.clientWidth
    if (width === 0) {
      // It is hidden, and forgets where it was
      if (l) anchor ??= holdTop(l, seen)
      queue.stop()
    } else if (width !== l?.width) arrange()
    else {
      if (before === 0) goBack()
      draw()
    }
  })

  function onPage() {
    if (document.visibilityState === 'visible') readPictures()
    // A phone stops them anyway, and they are asked for anew
    else queue.stop()
  }

  sizes.observe(place)
  place.addEventListener('scroll', onScroll, { passive: true })
  document.addEventListener('visibilitychange', onPage)
  all.addEventListener('focusin', onFocus)
  all.addEventListener('pointerdown', onDown)
  all.addEventListener('click', onClick)
  all.addEventListener('keydown', onKey)
  const stops = [
    view.watch((change) => {
      if (view.state().list !== list) arrange(change)
    }),
    // When the list is another, the one above has seen to it
    view.watchMonths((month) => {
      if (month === undefined || !list) return
      for (const [index, cell] of cells) if (monthAt(list, index) === month) fill(cell, index, list)
      if (isHidden()) return
      stopTab()
      readPictures()
      if (!stopRest) drawBlurs()
    }),
  ]

  return {
    set(more) {
      const heading = more.dates === 'split' && options.dates !== 'split' ? 'show' : undefined
      // What is read is what is below the header, and goes down and up with it
      const by = (more.covered ?? options.covered) - options.covered
      if (l && by !== 0) {
        anchor ??= holdTop(l, isHidden() ? seen : viewNow())
        if (anchor) anchor = { ...anchor, y: anchor.y + by }
      }
      options = { ...options, ...more }
      arrange(undefined, heading)
    },
    cover(is) {
      if (is === isCovered) return
      isCovered = is
      if (is) queue.stop()
      else draw()
    },
    bring,
    spotOf(index) {
      if (!l || isHidden() || index < 0 || index >= l.count) return undefined
      const { x, y, width: w, height } = boxOf(l, index)
      const { left, top } = place.getBoundingClientRect()
      return { x: left + x, y: top + y - place.scrollTop, width: w, height }
    },
    pictureOf: (index) => cells.get(index)?.picture,
    lift(index) {
      lifted = index
      hideLifted()
    },
    focus(index) {
      bring(index)
      giveFocus(index)
    },
    close() {
      for (const stop of stops) stop()
      stopPinches()
      stopMoving()
      sizes.disconnect()
      place.removeEventListener('scroll', onScroll)
      document.removeEventListener('visibilitychange', onPage)
      if (frame !== undefined) cancelAnimationFrame(frame)
      if (blurFrame !== undefined) cancelAnimationFrame(blurFrame)
      stopRest?.()
      queue.stop()
      all.remove()
      place.classList.remove(styles['place'] ?? '')
    },
  }
}
