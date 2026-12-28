import { Failed } from '@/api/client'
import type { Clock } from '@/grid/queue'

// Neither a <video> nor a link says why a file does not come, so the server
// is asked.

/** How long the answer may take, in milliseconds. */
const patience = 10_000

/** Why a file cannot be had: there is none, or nobody can tell now. */
export type Why = 'no_picture' | 'no_answer'

/** Tells why the file at a URL cannot be had, or nothing when it can. */
export type Ask = (url: string, signal?: AbortSignal) => Promise<Why | undefined>

export function createAsk(reach: (url: string, signal?: AbortSignal) => Promise<void>, clock: Clock): Ask {
  return async (url, signal) => {
    const stop = new AbortController()
    const giveUp = () => stop.abort()
    signal?.addEventListener('abort', giveUp, { once: true })
    const inTime = clock.after(patience, giveUp)
    try {
      await reach(url, stop.signal)
      return undefined
    } catch (error) {
      return error instanceof Failed && error.code === 'no_picture' ? 'no_picture' : 'no_answer'
    } finally {
      inTime()
      signal?.removeEventListener('abort', giveUp)
    }
  }
}
