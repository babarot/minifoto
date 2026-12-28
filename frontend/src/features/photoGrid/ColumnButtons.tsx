import { words } from '@/messages'
import { Button, Buttons } from '@/ui/Button'
import type { Shown } from './shown'
import { useSizes } from './size'

/** Makes the photos smaller and larger. */
export function ColumnButtons({ shown }: { shown: Shown }) {
  const { smaller, larger } = useSizes(shown)
  return (
    <Buttons>
      <Button name={words.smallerPhotos} icon="smaller" isOff={!smaller} onPress={() => smaller?.()} />
      <Button name={words.largerPhotos} icon="larger" isOff={!larger} onPress={() => larger?.()} />
    </Buttons>
  )
}
