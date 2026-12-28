import { dayOf } from '@/grid/find'
import type { Layout } from '@/grid/layout'

// Stands between the grid, which tells of every frame of a scroll, and React,
// which is told only when something it draws is another.

export type Day = { month: string; day: number }

export type Shown = {
  /** Takes what the grid tells. */
  look(l: Layout, first: number | undefined): void
  /** Tells when the day or the layout is another. */
  watch(listener: () => void): () => void
  /** The day of the first photo in sight, if it is known. The same object for as long as the day is. */
  day(): Day | undefined
  /** How the list is laid out, once it is. */
  layout(): Layout | undefined
  /** Forgets both, for another grid. */
  clear(): void
}

export function createShown(): Shown {
  let layout: Layout | undefined
  let index: number | undefined
  let day: Day | undefined
  const listeners = new Set<() => void>()
  const tell = () => {
    for (const listener of listeners) listener()
  }
  return {
    look(l, first) {
      if (l === layout && first === index) return
      const isOther = l !== layout
      layout = l
      index = first
      const found = first === undefined ? undefined : dayOf(l, first)
      const next = found?.day === undefined ? undefined : { month: found.month, day: found.day }
      const isSameDay = next?.day === day?.day && next?.month === day?.month
      if (!isSameDay) day = next
      if (isOther || !isSameDay) tell()
    },
    watch(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    day: () => day,
    layout: () => layout,
    clear() {
      layout = index = day = undefined
      tell()
    },
  }
}
