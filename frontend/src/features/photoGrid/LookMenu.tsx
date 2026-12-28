import { words } from '@/messages'
import { changeLooks, useLooks, type Looks } from '@/stores/looks'
import { Menu } from '@/ui/Menu'

/** Lets the reader choose how the photos are laid out. */
export function LookMenu() {
  const { shape, dates } = useLooks()
  const shapes: [Looks['shape'], string][] = [
    ['square', words.square],
    ['ratio', words.ownShape],
  ]
  const ways: [Looks['dates'], string][] = [
    ['float', words.floating],
    ['split', words.byDay],
  ]
  return (
    <Menu
      name={words.viewOptions}
      icon="options"
      choices={[
        { name: words.shape, items: shapes.map(([to, name]) => ({ name, isChosen: to === shape, choose: () => changeLooks({ shape: to }) })) },
        { name: words.dates, items: ways.map(([to, name]) => ({ name, isChosen: to === dates, choose: () => changeLooks({ dates: to }) })) },
      ]}
    />
  )
}
