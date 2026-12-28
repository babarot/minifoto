import type { Clock } from '@/grid/queue'

/** How long after one URL the next one may be written, in milliseconds. */
const pause = 250

/**
 * Writes the first of many values at once, the others so often and no more,
 * and always the last. Safari refuses to have the URL changed more than a
 * hundred times in ten seconds, which a held key would do.
 */
export function createWriter<T>(write: (value: T) => void, clock: Clock) {
  let next: { value: T } | undefined
  let stopPause: (() => void) | undefined
  const rest = () => {
    stopPause = clock.after(pause, () => {
      stopPause = undefined
      if (!next) return
      const { value } = next
      next = undefined
      rest()
      write(value)
    })
  }
  return {
    put(value: T) {
      if (stopPause) next = { value }
      else {
        rest()
        write(value)
      }
    },
    /** Forgets what is still to be written. */
    drop() {
      next = undefined
    },
    stop() {
      next = undefined
      stopPause?.()
      stopPause = undefined
    },
  }
}
