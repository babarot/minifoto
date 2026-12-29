import { videoURL } from '@/api/client'
import { milliseconds } from '@/grid/move'
import type { Clock } from '@/grid/queue'
import type { Ask, Why } from './ask'
import type { Slide } from './slide'
import type { Track } from './track'

// Plays the video that is looked at, over its picture. There is a <video>
// only for as long as it is needed: one that is merely paused, or taken out of
// the page, keeps a connection to the server.

/** How long a video has to stay before it is read, when it may be only passed, in milliseconds. */
const staying = 150
/** At its very end it would begin anew, in seconds. */
const beforeEnd = 0.1

export type Playing = {
  /** It goes on, or will as soon as it can. */
  isOn: boolean
  /** It has kept someone waiting for so long that this is to be said. */
  isLate: boolean
  /** Why it does not play. unplayable is when the file is there, and this browser can do nothing with it. */
  trouble: Why | 'unplayable' | undefined
  isMuted: boolean
  /** Where it is and how long it is, in seconds. The length is that of the file, once it is known. */
  at: number
  length: number | undefined
}

export type Video = {
  /** What the video does, or nothing when none was looked at yet. */
  state(): Playing | undefined
  watch(listener: () => void): () => void
  /** Plays the videos of a track. It gives what ends this. */
  follow(track: Pick<Track, 'current' | 'watch'>): () => void
  /** Pauses it, or plays it, also after it has failed. */
  toggle(): void
  /** Turns the sound on or off. */
  sound(): void
  /** Goes to a place, in seconds. */
  seek(to: number): void
  /** Keeps it still while a finger looks for a place. It gives what lets it go on. */
  hold(): () => void
  /** Forgets what was chosen: the photos are closed. */
  forget(): void
}

/** How long a video may take to be where it was taken to, in milliseconds. After that it is wherever it says. */
const arrival = 1000

/** The one that plays. gone ends all that is still to come of it. */
type One = { element: HTMLVideoElement; gone: AbortController }

export function createVideo(ask: Ask, clock: Clock): Video {
  let now: Playing | undefined
  /** Where it goes, and which one it is. */
  let slide: Slide | undefined
  let id: string | undefined
  let one: One | undefined
  /** Someone who has turned the sound on wants it for the next one as well. */
  let isMuted = true
  let isHeld = false
  /** The place to go to once the way to the last one is over. */
  let wanted: number | undefined
  /** The place it was taken to last, until it is there, and when that no longer counts. */
  let going: { to: number; until: number } | undefined
  let stopStaying: (() => void) | undefined
  let stopWaiting: (() => void) | undefined
  let asking: AbortController | undefined
  /** What takes those away at once that are still fading. */
  const fading = new Set<() => void>()
  const listeners = new Set<() => void>()
  const stillness = matchMedia('(prefers-reduced-motion: reduce)')

  const timeOf = (name: string) => (slide ? milliseconds(getComputedStyle(slide.element).getPropertyValue(name)) : 0)

  function set(next: Playing | undefined) {
    now = next
    for (const listener of listeners) listener()
  }
  function tell(part: Partial<Playing>) {
    if (now && (Object.keys(part) as (keyof Playing)[]).some((key) => part[key] !== now?.[key])) set({ ...now, ...part })
  }

  /** From here on it may be late. */
  function wait() {
    if (stopWaiting || now?.isLate) return
    stopWaiting = clock.after(timeOf('--time-patience'), () => {
      stopWaiting = undefined
      tell({ isLate: true })
    })
  }
  function waitNoMore() {
    stopWaiting?.()
    stopWaiting = undefined
    tell({ isLate: false })
  }

  /** The one place where a video begins to be read. */
  function begin() {
    if (!slide || !id || !now?.isOn || one || stopStaying || document.visibilityState !== 'visible') return
    const element = document.createElement('video')
    // As attributes too, before it is read: an iPhone would fill the screen
    // with it, or not play it by itself
    element.muted = element.defaultMuted = isMuted
    element.playsInline = true
    element.loop = true
    element.preload = 'auto'
    element.src = videoURL(id)
    const it = { element, gone: new AbortController() }
    one = it
    listen(it)
    slide.frame.append(element)
    start(it)
  }

  function start(it: One) {
    wait()
    it.element.play().catch((error: unknown) => {
      // Being stopped is no refusal, and a failure is told of by its event
      if (it.gone.signal.aborted || !(error instanceof DOMException) || error.name !== 'NotAllowedError') return
      if (it.element.muted) {
        waitNoMore()
        return tell({ isOn: false })
      }
      // The browser may want a press for each video that is to be heard
      mute(true)
      start(it)
    })
  }

  function go(element: HTMLVideoElement, to: number) {
    going = { to, until: clock.now() + arrival }
    element.currentTime = to
  }

  /**
   * Where it is, or nothing while it is on its way. A browser may still tell of
   * the old place then, also once it says that it is no longer seeking.
   */
  function placeOf(element: HTMLVideoElement): number | undefined {
    if (element.seeking || element.readyState === 0) return undefined
    const at = element.currentTime
    if (going && clock.now() < going.until && (at < going.to - 0.1 || at > going.to + arrival / 1000)) return undefined
    going = undefined
    return at
  }

  function listen(it: One) {
    const { element, gone } = it
    const on = (name: keyof HTMLMediaElementEventMap, run: () => void) => element.addEventListener(name, run, { signal: gone.signal })
    on('loadedmetadata', () => {
      if (now && now.at > 0) go(element, now.at)
    })
    on('durationchange', () => {
      if (Number.isFinite(element.duration) && element.duration > 0) tell({ length: element.duration })
    })
    on('playing', () => {
      // Before this there may be nothing in it but black
      element.dataset['seen'] = 'true'
      waitNoMore()
    })
    on('waiting', () => {
      if (!isHeld) wait()
    })
    on('timeupdate', () => {
      const at = isHeld ? undefined : placeOf(element)
      if (at === undefined) return
      if (!element.paused && at !== now?.at) waitNoMore()
      tell({ at })
    })
    on('seeked', () => {
      going = undefined
      if (wanted === undefined) return
      go(element, wanted)
      wanted = undefined
    })
    // The phone or the headphones may stop it too. These are told of late, so
    // what counts is how it is by now
    on('pause', () => {
      if (!element.paused || isHeld) return
      waitNoMore()
      tell({ isOn: false })
    })
    on('play', () => {
      if (!element.paused && !isHeld) tell({ isOn: true })
    })
    on('error', () => void fail(element.error?.code))
  }

  /** Every failure to begin looks the same from here, whatever the server said. */
  async function fail(code: number | undefined) {
    if (!id) return
    const url = videoURL(id)
    drop(false)
    wait()
    const asked = new AbortController()
    asking = asked
    const why = await ask(url, asked.signal)
    if (asked.signal.aborted) return
    asking = undefined
    waitNoMore()
    tell({ isOn: false, trouble: why ?? (code === MediaError.MEDIA_ERR_NETWORK ? 'no_answer' : 'unplayable') })
  }

  /** Stops it and takes it away, with its connection. Where it was stays known. */
  function drop(isSeen: boolean) {
    stopStaying?.()
    stopStaying = undefined
    asking?.abort()
    asking = undefined
    waitNoMore()
    isHeld = false
    wanted = undefined
    going = undefined
    if (!one) return
    const { element, gone } = one
    one = undefined
    gone.abort()
    element.pause()
    const end = () => {
      stop()
      fading.delete(end)
      // Without load the browser goes on reading
      element.removeAttribute('src')
      element.load()
      element.remove()
    }
    const duration = isSeen && element.dataset['seen'] && !stillness.matches ? timeOf('--time-close-photo') : 0
    // Its picture is that of its beginning, and would be there all of a sudden
    if (duration > 0) element.animate([{ opacity: 1 }, { opacity: 0 }], { duration, fill: 'forwards' })
    // The clock, as nothing tells of the end of what is no longer in the page
    const stop = duration > 0 ? clock.after(duration, end) : () => {}
    if (duration > 0) fading.add(end)
    else end()
  }

  function dropAll() {
    drop(false)
    for (const end of fading) end()
  }

  function mute(is: boolean) {
    isMuted = is
    if (one) one.element.muted = is
    tell({ isMuted })
  }

  function look(next: Slide | undefined) {
    if (next === slide && next?.photo?.id === id) return
    const isPassing = id !== undefined
    drop(true)
    slide = next
    id = next?.photo?.id
    // While it is closed, its buttons go as they were
    if (!next) return
    if (!next.photo?.isVideo) return set(undefined)
    // Someone who wants less motion has not asked for that of a whole screen
    set({ isOn: !stillness.matches, isLate: false, trouble: undefined, isMuted, at: 0, length: undefined })
    if (isPassing) {
      stopStaying = clock.after(staying, () => {
        stopStaying = undefined
        begin()
      })
    }
    begin()
  }

  function onPage() {
    if (document.visibilityState === 'visible') return begin()
    dropAll()
    // Whoever comes back may be somewhere else
    mute(true)
  }

  function forget() {
    isMuted = true
    set(undefined)
  }

  return {
    state: () => now,
    watch(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    follow(track) {
      const stop = track.watch(() => look(track.current()))
      document.addEventListener('visibilitychange', onPage)
      return () => {
        stop()
        document.removeEventListener('visibilitychange', onPage)
        dropAll()
        slide = id = undefined
        forget()
      }
    },
    toggle() {
      if (!slide || !now || isHeld) return
      if (now.isOn) {
        asking?.abort()
        asking = undefined
        waitNoMore()
        tell({ isOn: false })
        if (!one) return
        const { element } = one
        element.pause()
        // The browser tells of the time later, and a key may move the slider before.
        // One that has not begun may not have been taken to its place yet
        const at = element.dataset['seen'] && placeOf(element)
        if (typeof at === 'number') tell({ at })
        return
      }
      tell({ isOn: true, trouble: undefined })
      if (one) start(one)
      else begin()
    },
    sound: () => mute(!isMuted),
    seek(to) {
      if (!slide || !now?.length) return
      const at = Math.max(0, Math.min(to, now.length - beforeEnd))
      tell({ at })
      // One that is not read yet begins there
      if (!one || one.element.readyState === 0) return
      // Not every place a finger passes is read
      if (one.element.seeking) wanted = at
      else go(one.element, at)
    },
    hold() {
      const it = one
      if (!it || !now || isHeld) return () => {}
      isHeld = true
      it.element.pause()
      return () => {
        if (one !== it || !isHeld) return
        isHeld = false
        if (now?.isOn) start(it)
      }
    },
    forget,
  }
}
