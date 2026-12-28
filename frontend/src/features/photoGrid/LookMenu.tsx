import { words } from '@/messages'
import { changeLooks, useLooks, type Looks } from '@/stores/looks'
import { Action, Choice, Group, Menu } from '@/ui/Menu'
import type { Shown } from './shown'
import { useSizes } from './size'

const shapes: [Looks['shape'], string][] = [
  ['square', words.square],
  ['ratio', words.ownShape],
]
const ways: [Looks['dates'], string][] = [
  ['float', words.floating],
  ['split', words.byDay],
]

/** Lets the reader choose how the photos are laid out, and how large they are where there are no buttons for that. */
export function LookMenu({ shown, hasSizes }: { shown: Shown; hasSizes: boolean }) {
  const { shape, dates } = useLooks()
  return (
    <Menu name={words.viewOptions} icon="options">
      {hasSizes && <Sizes shown={shown} />}
      <Group name={words.shape}>
        {shapes.map(([to, name]) => (
          <Choice key={to} name={name} isChosen={to === shape} choose={() => changeLooks({ shape: to })} />
        ))}
      </Group>
      <Group name={words.dates}>
        {ways.map(([to, name]) => (
          <Choice key={to} name={name} isChosen={to === dates} choose={() => changeLooks({ dates: to })} />
        ))}
      </Group>
    </Menu>
  )
}

/** For those who cannot pinch. */
function Sizes({ shown }: { shown: Shown }) {
  const { smaller, larger } = useSizes(shown)
  return (
    <Group name={words.photoSize}>
      <Action name={words.smaller} icon="smaller" isOff={!smaller} act={() => smaller?.()} />
      <Action name={words.larger} icon="larger" isOff={!larger} act={() => larger?.()} />
    </Group>
  )
}
