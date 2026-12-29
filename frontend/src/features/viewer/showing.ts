import type { Photo } from './photo'

// Stands between the photos, which move without React, and what React draws
// over them.

export type Showing = {
  photo: Photo | undefined
  /** Why there is none. */
  message: 'loading' | 'trouble' | 'missing' | undefined
  hasBefore: boolean
  hasAfter: boolean
  /** Whether it is another one than was opened. */
  hasMoved: boolean
  /** Whether the strip runs through the photos: it is one of many, and may be another one by now. */
  isRunning: boolean
}

export const nothing: Showing = { photo: undefined, message: undefined, hasBefore: false, hasAfter: false, hasMoved: false, isRunning: false }

export function createShowing() {
  let now = nothing
  const listeners = new Set<() => void>()
  return {
    state: () => now,
    watch(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    set(next: Showing) {
      const isAnother = (Object.keys(next) as (keyof Showing)[]).some((key) => next[key] !== now[key])
      if (!isAnother) return
      now = next
      for (const listener of listeners) listener()
    },
  }
}
