import { useSyncExternalStore } from 'react'
import { formats, words } from '@/messages'
import { Title } from '@/ui/Header'
import type { Shown } from './shown'

type Props = {
  shown: Shown
  title: string
  /** Undefined until there is a list. */
  count: number | undefined
  /** Whether the header has the date of what is in sight, or the days have headings of their own. */
  floats: boolean
}

/** What the header says of the list. It alone is drawn again while the list scrolls, when the day is another. */
export function Heading({ shown, title, count, floats }: Props) {
  const day = useSyncExternalStore(shown.watch, () => (floats ? shown.day() : undefined))
  if (day) {
    const { date, year, weekday } = formats.day(day.month, day.day)
    return <Title title={title} instead={date} more={words.yearAndWeekday(year, weekday)} />
  }
  return <Title title={title} more={count && !floats ? words.howMany(count) : ''} />
}
