import { picture } from '@/api/client'
import { monthAt, type List, type ListChange, type PhotoView } from '@/photos'
import { DayCell, PhotoCell } from './cells'
import { isNarrow } from './columns'
import { visible } from './find'
import { holdTop, moved, scrollFor, type Anchor, type View } from './hold'
import { layout, type Layout, type Options } from './layout'
import { createQueue, type Clock } from './queue'
import styles from './Grid.module.css'

// Draws a list of photos into an element that scrolls. It works without
// React, which must not run on every scroll. Only what is near the screen is
// in the page.

/** How much is in the page above and below the screen, in heights of the screen. */
const above = 1
const below = 1.2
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
}

export type Grid = {
  /** Lays the photos out in another way. What is being read stays where it is. */
  set(options: Partial<GridOptions>): void
  /** Takes everything out of the element, and stops all that goes on. */
  close(): void
}

const clock: Clock = {
  now: () => performance.now(),
  after(ms, run) {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  },
}

/** Whether there are marks on photos that are this small. */
const isSmall = (width: number, columns: number) => columns > (isNarrow(width) ? 5 : 12)

/** Draws the photos of a view into place, which has to have a height of its own. */
export function createGrid(place: HTMLElement, view: PhotoView, first: GridOptions): Grid {
  let options = first
  const all = document.createElement('div')
  all.className = styles['list'] ?? ''
  place.classList.add(styles['place'] ?? '')
  place.append(all)

  /** What is laid out, and how. */
  let list: List | undefined
  let l: Layout | undefined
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

  let frame: number | undefined
  let blurFrame: number | undefined
  let stopRest: (() => void) | undefined
  /** When and where the last frame of a scroll was, and whether it was a fast one. */
  let last = { at: 0, top: 0 }
  let isRushing = false

  /** The width last told of, which is 0 while it is hidden. */
  let width = 0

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

  /** Lays the list out as it is now, and goes to where what was being read is. */
  function arrange(change?: ListChange, heading?: 'show') {
    const now = view.state().list
    const before = l
    // While it is hidden there is no width. The one before does until it is
    // shown: a change of the list is told only once
    const space = place.clientWidth || before?.width
    if (!now || !space) return
    if (before) anchor ??= holdTop(before, isHidden() ? seen : viewNow())
    else anchor = options.start?.(now)
    const { columns, covered, ...others } = options
    const after = layout(now.bones, { ...others, width: space, columns: columns(space), top: covered })
    if (!before && anchor && !(anchor.index >= 0 && anchor.index < after.count)) anchor = undefined
    if (before && change) {
      if (anchor) {
        const index = change.place(anchor.index) ?? moved(before, after, anchor.index)
        anchor = index === undefined ? undefined : { ...anchor, index }
      }
      renumber(change)
    }
    list = now
    l = after
    all.style.height = `${after.height}px`
    all.classList.toggle(styles['small'] ?? '', isSmall(space, after.columns))
    // A day has another number of photos, or is of other photos
    for (const day of days.values()) day.element.remove()
    days.clear()
    if (before || anchor) goBack(heading)
    draw()
  }

  const viewNow = (): View => ({ scrollTop: place.scrollTop, height: place.clientHeight, covered: options.covered })

  /** Scrolls to where what is held is where it was. */
  function goBack(heading?: 'show') {
    if (!l || isHidden()) return
    place.scrollTop = scrollFor(l, anchor, viewNow(), heading)
    own = place.scrollTop
    last = { at: performance.now(), top: own }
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
    const found = visible(l, top - above * height, top + (1 + below) * height)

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

    if (newest >= 0) view.look(newest, oldest)
    readPictures()
    // Not before the queue knows what is wanted now: each lets another start
    for (const url of gone) queue.drop(url)
    gone = []
    if (!stopRest) drawBlurs()
    // Nothing is looked for unless someone wants to know
    options.look?.(l, found.photos.find((box) => box.y + box.height > top + options.covered && box.y < top + height)?.index)
  }

  function readPictures() {
    const missing = (some: PhotoCell[]) => some.flatMap((cell) => (cell.url !== undefined && !cell.hasPicture ? [cell.url] : []))
    if (document.visibilityState === 'visible' && !isHidden()) queue.want(missing(onScreen), missing(offScreen), !isRushing)
  }

  /** Draws the blurs that are missing, a few with each frame, until the reader scrolls. */
  function drawBlurs() {
    if (blurFrame !== undefined) return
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
  const stops = [
    view.watch((change) => {
      if (view.state().list !== list) arrange(change)
    }),
    // When the list is another, the one above has seen to it
    view.watchMonths((month) => {
      if (month === undefined || !list) return
      for (const [index, cell] of cells) if (monthAt(list, index) === month) fill(cell, index, list)
      if (isHidden()) return
      readPictures()
      if (!stopRest) drawBlurs()
    }),
  ]

  return {
    set(more) {
      const heading = more.dates === 'split' && options.dates !== 'split' ? 'show' : undefined
      options = { ...options, ...more }
      arrange(undefined, heading)
    },
    close() {
      for (const stop of stops) stop()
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
