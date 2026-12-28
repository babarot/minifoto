import { useMemo, useSyncExternalStore } from 'react'
import { isNarrow } from '@/grid/columns'
import { stepFrom } from '@/grid/step'
import { words } from '@/messages'
import { chooseColumns } from '@/stores/looks'
import { Button, Buttons } from '@/ui/Button'
import type { Shown } from './shown'

/** Keeps how many columns are wanted in a list of a width. */
export const keepColumns = (columns: number, width: number) => chooseColumns(isNarrow(width) ? 'narrow' : 'wide', columns)

/** Makes the photos smaller and larger, as far as that goes. */
export function ColumnButtons({ shown }: { shown: Shown }) {
  const l = useSyncExternalStore(shown.watch, shown.layout)
  // It lays the list out again, so only when it is another
  const [more, fewer] = useMemo(() => (l ? [stepFrom(l, 1), stepFrom(l, -1)] : []), [l])
  const choose = (columns: number | undefined) => {
    if (l && columns !== undefined) keepColumns(columns, l.options.width)
  }
  return (
    <Buttons>
      <Button name={words.smallerPhotos} icon="smaller" isOff={more === undefined} onPress={() => choose(more)} />
      <Button name={words.largerPhotos} icon="larger" isOff={fewer === undefined} onPress={() => choose(fewer)} />
    </Buttons>
  )
}
