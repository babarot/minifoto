import type { FailureCode, Month, Skeleton } from '@/api/gen/server'
import { Failed, pictureURL, type ViewKey } from '@/api/client'
import { backoff, limits } from './limits'
import { keyOf, makeList, monthAt, sameList, type Bone, type List, type ListChange } from './list'
import { MonthPhotos } from './month'
import { comesInSight, inSight, orderOf, type Sight } from './order'

type Code = FailureCode | 'no_answer'

/** What a view needs from outside. */
export type Options = {
  /** How to ask the server, as api/client does. */
  read: {
    skeleton(key: ViewKey, signal: AbortSignal): Promise<Skeleton | undefined>
    month(key: ViewKey, name: string, version: string, signal: AbortSignal): Promise<Month>
  }
  clock: {
    now(): number
    /** Runs something later, and gives what stops it. */
    after(ms: number, run: () => void): () => void
  }
  page: {
    /** Whether the page is in the foreground. */
    shown(): boolean
    onChange(listener: () => void): () => void
  }
}

/** What there is to know of a view besides its months. It does not change: there is another one instead. */
export type ViewState = {
  /** Undefined until the server gave it, which is not the same as a list without photos. */
  readonly list: List | undefined
  /** The server is there, but it never read the list so far. It is asked again every few seconds. */
  readonly waiting: boolean
  /** Why what is in sight cannot be read, once that has gone on for a while. */
  readonly trouble: Code | undefined
}

/**
 * The photos of a view. They are read from the server while someone watches
 * and the page is shown.
 *
 * Listeners are called at once, but never from within look. The first one to
 * watch a view again may be called before watch returns. The functions can
 * be passed on by themselves: useSyncExternalStore(view.watch, view.state).
 */
export interface PhotoView {
  readonly key: ViewKey
  /** The same object for as long as nothing in it changed. */
  readonly state: () => ViewState
  /** Tells when state changed, and with which change when the list is another. A month that came in is no change. */
  readonly watch: (listener: (change?: ListChange) => void) => () => void
  /** Tells where in the list a month came in, or nothing when the list is another: a place then has another month. */
  readonly watchMonths: (listener: (month?: number) => void) => () => void
  /** The photos of the month at a place in the list, once they are there. */
  readonly photos: (month: number) => MonthPhotos | undefined
  /** The URL of a picture of the photo with an index, once its month is there. */
  readonly picture: (size: 'thumb' | 'preview', index: number) => string | undefined
  /**
   * Says which photos are in sight, by the first and the last index in the
   * list of state(). It may be called with every frame of a scroll.
   */
  readonly look: (first: number, last: number) => void
}

/** What came of a request. */
type Answer<T> = { value: T } | { code: Code; late: boolean }

/** The failures of a month. */
type Failures = { times: number; until: number; late: boolean }

/** Tells whoever keeps the views when one is opened and closed. */
export type Keeper = { opened(view: PhotoView): void; closed(view: PhotoView): void }

export function createView(key: ViewKey, { read, clock, page }: Options, keeper: Keeper): PhotoView {
  /** What is shown, and what came after it but waits for the months in sight. */
  let shown: List | undefined
  let next: List | undefined
  /** The months of both, by keyOf. */
  let contents = new Map<string, MonthPhotos>()
  let state: ViewState = { list: undefined, waiting: false, trouble: undefined }

  const watchers = new Set<{ tell: (change?: ListChange) => void }>()
  const monthWatchers = new Set<{ tell: (month?: number) => void }>()
  /** Whether it is watched, and whether the page is shown as well. */
  let open = false
  let working = false
  let leavePage = () => {}

  let sight: Sight | undefined
  let lookedAt = -Infinity
  let stopLook: (() => void) | undefined

  /** Gives up the request for the skeleton, while there is one. */
  let stopSkeleton: (() => void) | undefined
  let nextSkeleton: { at: number; stop: () => void } | undefined
  let skeletonFailures = 0
  let skeletonTrouble: Code | undefined
  /** The server said that it has not read the list, or that there is no such view. */
  let unread = false
  let missing = false

  /** Gives up the request for a month, by keyOf. */
  const requests = new Map<string, () => void>()
  let stopWake: (() => void) | undefined
  /** By the name of the month, whose version may change meanwhile. */
  const failures = new Map<string, Failures>()
  /** The failures since a month was read, of which months, and the last reason. */
  let failed = { times: 0, months: new Set<string>(), until: 0, code: 'no_answer' as Code }

  /** How often in a row a month was refused for its version, and any was. */
  const refusals = new Map<string, number>()
  let refusedInRow = 0
  /** Months not to ask for before there is another skeleton. */
  const held = new Set<string>()
  let allHeld = false

  const latest = () => next ?? shown

  function ask<T>(run: (signal: AbortSignal) => Promise<T>, done: (answer: Answer<T>) => void): () => void {
    const giveUp = new AbortController()
    let over = false
    // An answer can be on its way when the request is given up, so that is
    // looked at here and not left to the signal
    const end = (answer: Answer<T>) => {
      if (over) return
      over = true
      stopWaiting()
      done(answer)
    }
    const stopWaiting = clock.after(limits.patience, () => {
      end({ code: 'no_answer', late: true })
      giveUp.abort()
    })
    run(giveUp.signal).then(
      (value) => end({ value }),
      (error: unknown) => end({ code: error instanceof Failed ? error.code : 'no_answer', late: false }),
    )
    return () => {
      over = true
      stopWaiting()
      giveUp.abort()
    }
  }

  // The skeleton

  function readSkeleton() {
    nextSkeleton?.stop()
    nextSkeleton = undefined
    if (stopSkeleton) return
    stopSkeleton = ask((signal) => read.skeleton(key, signal), gotSkeleton)
  }

  /** Reads the skeleton after a while, or when that was to be done anyway, whichever is sooner. */
  function readSkeletonIn(ms: number) {
    if (stopSkeleton) return
    const at = clock.now() + ms
    if (nextSkeleton && nextSkeleton.at <= at) return
    nextSkeleton?.stop()
    nextSkeleton = { at, stop: clock.after(ms, readSkeleton) }
  }

  function gotSkeleton(answer: Answer<Skeleton | undefined>) {
    stopSkeleton = undefined
    if ('code' in answer) {
      skeletonFailures++
      missing = answer.code === 'no_such_view'
      if (missing || answer.late || skeletonFailures >= limits.failures) skeletonTrouble = answer.code
      // Asking again does not make a view of a name that means none
      if (!missing) readSkeletonIn(backoff(skeletonFailures))
    } else {
      skeletonFailures = 0
      skeletonTrouble = undefined
      missing = false
      unread = answer.value === undefined
      if (answer.value) take(answer.value)
      else readSkeletonIn(limits.poll)
    }
    update()
    readMonths()
  }

  function take(found: Skeleton) {
    // Also when nothing changed: a month that was refused is to be asked for
    // again, or it would never be read
    held.clear()
    allHeld = false
    if (shown && sameList(shown, found)) next = undefined
    else if (!next || !sameList(next, found)) next = makeList(found, [...(shown?.bones ?? []), ...(next?.bones ?? [])])
    const wanted = keysOf(latest())
    for (const [name, stop] of requests) {
      if (wanted.has(name)) continue
      stop()
      requests.delete(name)
    }
    keep()
  }

  const keysOf = (...lists: (List | undefined)[]) => new Set(lists.flatMap((list) => list?.bones.map(keyOf) ?? []))

  /** Lets go of the months that are in no list any more. The old map stays as it is. */
  function keep() {
    const wanted = keysOf(shown, next)
    contents = new Map([...contents].filter(([name]) => wanted.has(name)))
  }

  /**
   * Shows the next list if what is in sight is there. Until then the one
   * before is still whole, and a month that changed would be empty for a
   * moment. It also takes the IDs of both to find a photo again.
   */
  function swap(): ListChange | undefined {
    if (!next || !awaited(next).every((bone) => contents.has(keyOf(bone)))) return undefined
    const from = shown
    const to = next
    const before = contents
    shown = to
    next = undefined
    keep()
    return from && { from, to, place: (index) => place(from, to, before, index) }
  }

  /**
   * The months to wait for: those in sight that are still there, and at the
   * top the latest one. Others that are new are not waited for. There can be
   * many while the photos are first taken in.
   */
  function awaited(list: List): Bone[] {
    const look = sight
    if (!shown || !look) return []
    const known = new Set(shown.bones.map((bone) => bone.month))
    return list.bones.filter((bone, i) => comesInSight(look, bone, i) && (i === 0 || known.has(bone.month)))
  }

  // The months

  /** Asks for as many months as may be asked for now. */
  function readMonths() {
    stopWake?.()
    stopWake = undefined
    const list = latest()
    // The skeleton goes first: it may say that a month has another version
    if (!working || !list || stopSkeleton || unread || missing || allHeld) return
    const now = clock.now()
    if (failed.until > now) {
      stopWake = clock.after(failed.until - now, readMonths)
      return
    }
    let wake = Infinity
    const canRead = (bone: Bone) => {
      if (held.has(bone.month) || contents.has(keyOf(bone)) || requests.has(keyOf(bone))) return false
      const until = failures.get(bone.month)?.until ?? 0
      if (until > now) wake = Math.min(wake, until)
      return until <= now
    }
    // A month that is refused whatever the skeleton says comes last. Every
    // skeleton lets it be asked for again, and first in line it would hold
    // up all others
    const stubborn = (bone: Bone) => (refusals.get(bone.month) ?? 0) > limits.refusals
    const order = orderOf(list.bones, sight)
    const bonesAt = (places: number[]) => places.flatMap((i) => list.bones[i] ?? [])
    const near = bonesAt(order.near).filter((bone) => !stubborn(bone))
    const rest = [...bonesAt(order.rest).filter((bone) => !stubborn(bone)), ...list.bones.filter(stubborn)]

    /** Whether there is room for one more near the sight, for which another may have to go. */
    const makeRoom = () => {
      if (requests.size < limits.requests) return true
      const nearKeys = new Set(near.map(keyOf))
      const other = [...requests].find(([name]) => !nearKeys.has(name))
      if (!other) return false
      other[1]()
      return requests.delete(other[0])
    }

    if (failed.times > 1) {
      // One at a time, to see whether the server is back. It is a month that
      // failed the least: a few that always fail would hold up all others
      const times = (bone: Bone) => failures.get(bone.month)?.times ?? 0
      const [first] = [...near, ...rest].filter(canRead).sort((a, b) => times(a) - times(b))
      if (first && (near.includes(first) ? makeRoom() : requests.size < limits.requests)) readMonth(first)
      else if (wake < Infinity) stopWake = clock.after(wake - now, readMonths)
      return
    }
    for (const bone of near.filter(canRead)) {
      if (!makeRoom()) break
      readMonth(bone)
    }
    const [other] = rest.filter(canRead)
    if (requests.size === 0 && other) readMonth(other)
    if (wake < Infinity) stopWake = clock.after(wake - now, readMonths)
  }

  function readMonth(bone: Bone) {
    const stop = ask(
      (signal) => read.month(key, bone.month, bone.version, signal),
      (answer) => gotMonth(bone, answer),
    )
    requests.set(keyOf(bone), stop)
  }

  function gotMonth(bone: Bone, answer: Answer<Month>) {
    requests.delete(keyOf(bone))
    if ('code' in answer) {
      if (answer.code === 'old_version') refused(bone.month)
      else failedMonth(bone.month, answer.code, answer.late)
    } else if (answer.value.ids.length !== bone.ratios.length) {
      // Rather none than the wrong ones
      failedMonth(bone.month, 'no_answer', false)
    } else {
      succeeded(bone.month)
      contents.set(keyOf(bone), new MonthPhotos(answer.value))
      const at = shown?.bones.findIndex((other) => keyOf(other) === keyOf(bone)) ?? -1
      if (at >= 0) for (const { tell } of [...monthWatchers]) tell(at)
    }
    update()
    readMonths()
  }

  function succeeded(month: string) {
    failures.delete(month)
    refusals.delete(month)
    refusedInRow = 0
    // The server was away and is back, so what is in sight need not wait. One
    // month that fails among others that do not is no sign of that
    if (failed.times >= limits.failuresOfAny && failed.months.size > 1) {
      for (const other of failures.values()) other.until = 0
    }
    failed = { ...failed, times: 0, months: new Set(), until: 0 }
  }

  function failedMonth(month: string, code: Code, late: boolean) {
    const now = clock.now()
    const times = (failures.get(month)?.times ?? 0) + 1
    failures.set(month, { times, until: now + backoff(times), late })
    const all = failed.times + 1
    // From the second on nothing is asked for, or a server that is away would
    // be asked for every month there is
    failed = { times: all, months: failed.months.add(month), until: now + backoff(all - 1), code }
  }

  function refused(month: string) {
    const times = (refusals.get(month) ?? 0) + 1
    refusals.set(month, times)
    refusedInRow++
    held.add(month)
    if (refusedInRow > 1) allHeld = true
    const again = Math.max(times, refusedInRow) - 1
    if (again === 0) readSkeleton()
    else readSkeletonIn(backoff(again))
  }

  // What is told

  function trouble(): Code | undefined {
    if (missing || !shown) return skeletonTrouble
    const look = sight
    if (!look) return undefined
    const fails = shown.bones.some((bone) => {
      if (!inSight(look, bone.month) || contents.has(keyOf(bone))) return false
      const own = failures.get(bone.month)
      return failed.times >= limits.failuresOfAny || (own !== undefined && (own.late || own.times >= limits.failures))
    })
    return fails ? failed.code : undefined
  }

  /** Shows the next list if it can be, and tells what changed. */
  function update() {
    const change = swap()
    const now: ViewState = { list: shown, waiting: unread && !shown, trouble: trouble() }
    if (now.list === state.list && now.waiting === state.waiting && now.trouble === state.trouble) return
    state = now
    for (const { tell } of [...watchers]) tell(change)
    if (change) for (const { tell } of [...monthWatchers]) tell()
  }

  // When it works

  function work() {
    const should = open && page.shown()
    if (should === working) return
    working = should
    if (should) {
      skeletonFailures = 0
      skeletonTrouble = undefined
      missing = false
      failures.clear()
      failed = { ...failed, times: 0, months: new Set(), until: 0 }
      refusals.clear()
      refusedInRow = 0
      readSkeleton()
      update()
      return
    }
    // A phone stops the requests of a page in the background, so they are
    // sent anew later rather than waited for
    stopSkeleton?.()
    stopSkeleton = undefined
    nextSkeleton?.stop()
    nextSkeleton = undefined
    for (const stop of requests.values()) stop()
    requests.clear()
    stopWake?.()
    stopWake = undefined
    stopLook?.()
    stopLook = undefined
  }

  function subscribe<L>(listeners: Set<{ tell: L }>, tell: L): () => void {
    // The same function may be passed twice, and each has to be taken off by itself
    const listener = { tell }
    listeners.add(listener)
    if (!open) {
      open = true
      leavePage = page.onChange(work)
      keeper.opened(view)
      work()
    }
    return () => {
      // React takes a listener off and puts another on at once
      if (listeners.delete(listener) && !watched()) clock.after(0, close)
    }
  }

  const watched = () => watchers.size + monthWatchers.size > 0

  function close() {
    if (!open || watched()) return
    open = false
    leavePage()
    work()
    sight = undefined
    keeper.closed(view)
  }

  const view: PhotoView = {
    key,
    state: () => state,
    watch: (listener) => subscribe(watchers, listener),
    watchMonths: (listener) => subscribe(monthWatchers, listener),
    photos(month) {
      const bone = shown?.bones[month]
      return bone && contents.get(keyOf(bone))
    },
    picture(size, index) {
      if (!shown || index < 0 || index >= shown.count) return undefined
      const month = monthAt(shown, index)
      const offset = index - (shown.starts[month] ?? 0)
      const photos = view.photos(month)
      return photos && pictureURL(size, photos.id(offset), shown.pictures, photos.thumbhash(offset))
    },
    look(first, last) {
      if (!shown) return
      const newest = shown.bones[monthAt(shown, first)]?.month
      const oldest = shown.bones[monthAt(shown, last)]?.month
      if (newest === undefined || oldest === undefined) return
      const top = first <= 0
      if (sight?.newest === newest && sight.oldest === oldest && sight.top === top) return
      sight = { newest, oldest, top }
      if (!working || stopLook) return
      stopLook = clock.after(Math.max(0, lookedAt + limits.sight - clock.now()), () => {
        stopLook = undefined
        lookedAt = clock.now()
        update()
        readMonths()
      })
    },
  }
  return view
}

function place(from: List, to: List, contents: Map<string, MonthPhotos>, index: number): number | undefined {
  if (index < 0 || index >= from.count) return undefined
  const month = monthAt(from, index)
  const bone = from.bones[month]
  const at = to.bones.findIndex((other) => other.month === bone?.month)
  const other = to.bones[at]
  if (!bone || !other) return undefined
  const offset = index - (from.starts[month] ?? 0)
  const start = to.starts[at] ?? 0
  if (bone.version === other.version) return start + offset
  const id = contents.get(keyOf(bone))?.id(offset)
  const found = id === undefined ? undefined : contents.get(keyOf(other))?.find(id)
  return found === undefined ? undefined : start + found
}
