import type { PhotoInfo } from '@/api/gen/server'
import type { Clock } from '@/grid/queue'
import type { Photo } from './photo'

// The file of the photo that is looked at, which has more pixels than what is
// shown of it at first.

export type Known = Pick<PhotoInfo, 'type' | 'width' | 'height'>

/** How it reads. */
export type Reads = { info(id: string, signal: AbortSignal): Promise<Known> }

/** How long a photo is looked at before it is asked what is known of its file, in milliseconds. */
const staying = 250
/** How long an answer may take to begin, in milliseconds. */
const patience = 10_000

export function createOriginal(reads: Reads, clock: Clock) {
  let photo: Photo | undefined
  let known: Known | undefined
  let asking: AbortController | undefined
  let stopStaying: (() => void) | undefined

  function ask() {
    if (!photo || photo.isVideo || known || asking) return
    stopStaying?.()
    const now = new AbortController()
    asking = now
    const over = () => {
      stopWaiting()
      if (asking === now) asking = undefined
    }
    const stopWaiting = clock.after(patience, () => {
      now.abort()
      over()
    })
    now.signal.addEventListener('abort', stopWaiting)
    reads.info(photo.id, now.signal).then(
      (found) => {
        if (now.signal.aborted) return
        over()
        known = found
      },
      // It is asked again when it is wanted the next time
      over,
    )
  }

  return {
    /** Says which photo is looked at now, also when it is the same one. */
    look(next: Photo | undefined) {
      // One that was edited is another file, under the same ID
      if (photo?.id === next?.id && photo?.preview === next?.preview) return
      photo = next
      known = undefined
      asking?.abort()
      asking = undefined
      stopStaying?.()
      stopStaying = photo && clock.after(staying, ask)
    },
    /** Asks what is known of its file, unless that is known. */
    ask,
    /** How many pixels its file has on the long side, or 0 when that is not known. */
    pixels: () => Math.max(known?.width ?? 0, known?.height ?? 0),
  }
}
