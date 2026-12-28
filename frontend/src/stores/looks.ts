import { create } from 'zustand'

/** How the reader wants to see the photos. */
export type Looks = {
  /** Photos cut to squares, or in their own shape. */
  shape: 'square' | 'ratio'
  /** Dates that float over the photos, or a heading for each day. */
  dates: 'float' | 'split'
  /**
   * How many columns were chosen on a narrow screen and on a wide one, which
   * have other steps. Without a number none were. It is what was wanted, also
   * while there have to be more because the list would be too high.
   */
  columns: { narrow?: number; wide?: number }
}

const key = 'minifoto.looks'

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0

/** Takes of what was kept all that makes sense: one value that does not is no reason to forget the others. */
function looksOf(kept: unknown): Looks {
  const { shape, dates, columns } = Object(kept) as Record<keyof Looks, unknown>
  const { narrow, wide } = Object(columns) as Record<string, unknown>
  return {
    shape: shape === 'ratio' ? shape : 'square',
    dates: dates === 'split' ? dates : 'float',
    columns: { ...(isCount(narrow) && { narrow }), ...(isCount(wide) && { wide }) },
  }
}

/**
 * Keeps the looks in a storage, which it is given as a function because some
 * browsers throw as soon as it is named. Where nothing can be kept, they last
 * as long as the page.
 */
export function createLooks(storage: () => Pick<Storage, 'getItem' | 'setItem'>) {
  const read = () => {
    try {
      return looksOf(JSON.parse(storage().getItem(key) ?? 'null'))
    } catch {
      return looksOf(undefined)
    }
  }
  const use = create<Looks>()(read)
  /** Changes what is on the screen, and what is kept by itself: another tab may have changed the rest of it. */
  const change = (make: (before: Looks) => Looks) => {
    const kept = make(read())
    use.setState(make(use.getState()))
    try {
      storage().setItem(key, JSON.stringify(kept))
    } catch {
      // There is no room, or no storage
    }
  }
  return {
    use,
    change: (to: Partial<Pick<Looks, 'shape' | 'dates'>>) => change((before) => ({ ...before, ...to })),
    chooseColumns: (on: keyof Looks['columns'], columns: number) =>
      change((before) => ({ ...before, columns: { ...before.columns, [on]: columns } })),
  }
}

export const { use: useLooks, change: changeLooks, chooseColumns } = createLooks(() => localStorage)
