import { nextColumns } from './columns'
import { layout, type Layout } from './layout'

/**
 * The number of columns one step from those there are: 1 for more, -1 for
 * fewer. There is none at the ends, and none to fewer when the list would be
 * too high. That is known only by laying it out, so do not ask on every scroll.
 * Whoever wants that layout afterwards passes in what keeps it.
 */
export function stepFrom(l: Layout, by: 1 | -1, lay = layout): number | undefined {
  const next = nextColumns(l.options.width, l.columns, by)
  if (next === l.columns) return undefined
  if (by === 1) return next
  const after = lay(l.months, { ...l.options, columns: next })
  return after.columns < l.columns ? next : undefined
}
