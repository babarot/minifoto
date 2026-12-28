import { Failed, originalURL } from '@/api/client'
import type { PhotoInfo } from '@/api/gen/server'
import { NoPicture } from '@/api/gen/server'
import type { Clock } from '@/grid/queue'
import type { Photo } from './photo'

// The file of the photo that is looked at, which has more pixels than what is
// shown of it at first. It is read when a photo is zoomed so far that this
// can be seen. One takes up to some 256 MB of memory once it is drawn, and a
// phone throws away a page that takes too much: never are there two.

export type Known = Pick<PhotoInfo, 'type' | 'width' | 'height'>

/** A picture that is made of a file. */
export type Drawing = {
  /** Until all of it can be drawn at once. It cannot be given up before that. */
  ready: Promise<void>
  /** Lays it over what is in the frame. */
  put(frame: HTMLElement): void
  show(is: boolean): void
  /** Takes it out of the page and of the memory. */
  drop(): void
}

/** How it reads, and what it makes of that. */
export type Reads = {
  info(id: string, signal: AbortSignal): Promise<Known>
  /** begun is told when the answer has begun. */
  file(url: string, begun: () => void, signal: AbortSignal): Promise<Blob>
  draw(file: Blob): Drawing
}

/** Who is told. */
type On = {
  /** What is known of the file has come. */
  known(): void
  /** The file is being read now, or no longer, unless that is for another photo or for nobody. */
  busy(): void
}

/** What is seen of a photo. Both are of its long side, in pixels of the screen and of the preview. */
type Seen = { frame: HTMLElement; needed: number; shown: number }

/** How long a photo is looked at before it is asked what is known of its file, in milliseconds. */
const staying = 250
/** How long an answer may take to begin, in milliseconds. The file itself may take as long as it does. */
const patience = 10_000
/** The most pixels of a file that is read: those of the cameras of today, at 4 bytes each. */
const most = 64_000_000

/** What every browser shows. */
const sure = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'])
/** What some do. */
const unsure = new Set(['image/heic', 'image/heif', 'image/tiff', 'image/jxl'])

const keyOf = ({ id, preview }: Photo) => `${id} ${preview}`

export function createOriginal(reads: Reads, clock: Clock, on: On) {
  let photo: Photo | undefined
  let known: Known | undefined
  let asking: AbortController | undefined
  let reading: AbortController | undefined
  let stopStaying: (() => void) | undefined

  /** The picture of the photo that is looked at, and that of the last one, until that is out of sight. */
  let held: { drawing: Drawing; isSeen: boolean } | undefined
  let gone: Drawing | undefined
  /** What was drawn last, whether it is still wanted or not. */
  let drawn: Promise<unknown> = Promise.resolve()

  /** The photos whose file is of no use, and the types this browser does not show. */
  const useless = new Set<string>()
  const unread = new Set<string>()

  /** Aborts when no answer begins. It gives what is to be called once one has, or none is waited for. */
  function hurry(now: AbortController) {
    const stop = clock.after(patience, () => now.abort())
    now.signal.addEventListener('abort', stop)
    return stop
  }

  function ask() {
    if (!photo || photo.isVideo || known || asking) return
    stopStaying?.()
    const now = new AbortController()
    asking = now
    const stopHurry = hurry(now)
    const over = () => {
      stopHurry()
      if (asking === now) asking = undefined
    }
    now.signal.addEventListener('abort', over)
    reads.info(photo.id, now.signal).then(
      (found) => {
        if (now.signal.aborted) return
        over()
        known = found
        on.known()
      },
      // It is asked again when it is wanted the next time
      over,
    )
  }

  async function read(of: Photo, type: string, frame: HTMLElement) {
    const now = new AbortController()
    reading = now
    const stopHurry = hurry(now)
    const over = () => {
      stopHurry()
      if (reading !== now) return
      reading = undefined
      on.busy()
    }
    now.signal.addEventListener('abort', over)
    on.busy()
    try {
      const file = await reads.file(originalURL(of.id), stopHurry, now.signal)
      await drawn
      if (now.signal.aborted) return
      dropGone()
      const drawing = reads.draw(file)
      // Whatever becomes of it
      drawn = drawing.ready.then(
        () => {
          if (now.signal.aborted) return drawing.drop()
          drawing.put(frame)
          held = { drawing, isSeen: true }
        },
        () => {
          drawing.drop()
          useless.add(keyOf(of))
          if (unsure.has(type)) unread.add(type)
        },
      )
      await drawn
    } catch (error) {
      if (error instanceof Failed && error.code === NoPicture) useless.add(keyOf(of))
    }
    over()
  }

  const canRead = (of: Photo, { type, width, height }: Known) =>
    (sure.has(type) || (unsure.has(type) && !unread.has(type))) && width * height > 0 && width * height <= most && !useless.has(keyOf(of))

  const pixels = () => Math.max(known?.width ?? 0, known?.height ?? 0)

  function dropGone() {
    gone?.drop()
    gone = undefined
  }

  /** All of the photo is seen again, or is about to be. */
  function rest() {
    reading?.abort()
  }

  /** Nobody looks. What is known of the file stays. */
  function drop() {
    asking?.abort()
    const last = reading
    // Whoever looks away sees to what is read next by himself
    reading = undefined
    last?.abort()
    dropGone()
    held?.drawing.drop()
    held = undefined
  }

  function show(is: boolean) {
    if (!held || held.isSeen === is) return
    held.isSeen = is
    held.drawing.show(is)
  }

  return {
    /** Says which photo is looked at now, also when it is the same one. */
    look(next: Photo | undefined) {
      // One that was edited is another file, under the same ID
      if (photo?.id === next?.id && photo?.preview === next?.preview) return
      photo = next
      known = undefined
      stopStaying?.()
      const last = next && held?.isSeen ? held.drawing : undefined
      if (last) held = undefined
      drop()
      gone = last
      stopStaying = photo && clock.after(staying, ask)
    },
    /** Asks what is known of its file, unless that is known. */
    ask,
    /** How many pixels its file has on the long side, or 0 when that is not known. */
    pixels,
    isReading: () => reading !== undefined,

    /** The photo is zoomed, and rests. Its file is read when what is shown has too few pixels for that. */
    want({ frame, needed, shown }: Seen) {
      if (held) return show(true)
      if (!known) return ask()
      if (!photo || reading || needed <= shown || pixels() <= shown || !canRead(photo, known)) return
      void read(photo, known.type, frame)
    },
    rest,
    /** All of the photo is seen, for which the preview does. The picture stays, for when it is zoomed again. */
    hide: () => show(false),
    show: () => show(true),
    /** The photo that was looked at before is out of sight. */
    dropGone,
    drop,
  }
}

/** Makes a picture of a file. */
export function draw(file: Blob): Drawing {
  const image = new Image()
  const from = URL.createObjectURL(file)
  image.alt = ''
  image.draggable = false
  image.src = from
  return {
    ready: image.decode().finally(() => URL.revokeObjectURL(from)),
    put: (frame) => frame.append(image),
    show: (is) => {
      image.style.visibility = is ? '' : 'hidden'
    },
    drop() {
      image.remove()
      image.removeAttribute('src')
    },
  }
}
