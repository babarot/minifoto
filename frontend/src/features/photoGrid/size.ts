import { useMemo, useSyncExternalStore } from 'react'
import { isNarrow } from '@/grid/columns'
import { stepFrom } from '@/grid/step'
import { chooseColumns } from '@/stores/looks'
import type { Shown } from './shown'

/** Keeps how many columns are wanted in a list of a width. */
export const keepColumns = (columns: number, width: number) => chooseColumns(isNarrow(width) ? 'narrow' : 'wide', columns)

/**
 * What makes the photos smaller and larger, each as far as that goes. Whoever
 * uses it has the list laid out once more each time it is another, so only
 * what is on the screen does.
 */
export function useSizes(shown: Shown): { smaller: (() => void) | undefined; larger: (() => void) | undefined } {
  const l = useSyncExternalStore(shown.watch, shown.layout)
  return useMemo(() => {
    if (!l) return { smaller: undefined, larger: undefined }
    const to = (by: 1 | -1) => {
      const columns = stepFrom(l, by)
      return columns === undefined ? undefined : () => keepColumns(columns, l.options.width)
    }
    return { smaller: to(1), larger: to(-1) }
  }, [l])
}
