import { createContext, use, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Button } from './Button'
import { Icon, type IconName } from './icons'
import styles from './Menu.module.css'

/** Where the menu is, from the top and from the right of the screen. */
type Place = { top: number; right: number }

/** Closes the menu that an item is in. */
const Close = createContext(() => {})

/** What the keys move the focus to, from the item at a place among so many. */
const moves: Record<string, (at: number, count: number) => number> = {
  ArrowDown: (at, count) => (at + 1) % count,
  ArrowUp: (at, count) => (at - 1 + count) % count,
  Home: () => 0,
  End: (_, count) => count - 1,
}

/**
 * A button with a menu below it. A veil over the whole screen takes the first
 * click outside, which only closes it. Both are in the top layer of the
 * browser, over the tabs as well. The groups in it are drawn only while it is
 * open.
 */
export function Menu({ name, icon, children }: { name: string; icon: IconName; children: ReactNode }) {
  const [place, setPlace] = useState<Place>()
  const button = useRef<HTMLButtonElement>(null)
  const close = () => {
    setPlace(undefined)
    button.current?.focus({ preventScroll: true })
  }
  const open = () => {
    const { bottom, right } = button.current?.getBoundingClientRect() ?? { bottom: 0, right: 0 }
    setPlace({ top: bottom, right: document.documentElement.clientWidth - right })
  }
  return (
    <>
      <Button ref={button} name={name} icon={icon} aria-haspopup="menu" aria-expanded={place !== undefined} onPress={open} />
      {place && (
        <OpenMenu name={name} place={place} close={close}>
          {children}
        </OpenMenu>
      )}
    </>
  )
}

function OpenMenu({ name, place, close, children }: { name: string; place: Place; close: () => void; children: ReactNode }) {
  const veil = useRef<HTMLDivElement>(null)
  const items = () => [...(veil.current?.querySelectorAll<HTMLElement>('[role^=menuitem]') ?? [])]

  useLayoutEffect(() => {
    const over = veil.current
    if (!over) return undefined
    if (!over.matches(':popover-open')) over.showPopover()
    over.querySelector<HTMLElement>('[role^=menuitem]')?.focus({ preventScroll: true })
    // A pinch is not for the photos behind it. React listens in a way that
    // cannot stop these
    const stop = (event: Event) => {
      const isZoom = event instanceof WheelEvent ? event.ctrlKey : event.type !== 'touchstart' || (event as TouchEvent).touches.length > 1
      if (isZoom) event.preventDefault()
    }
    const zooms = ['wheel', 'touchstart', 'gesturestart']
    for (const type of zooms) over.addEventListener(type, stop, { passive: false })
    return () => {
      for (const type of zooms) over.removeEventListener(type, stop)
    }
  }, [])

  // The button may be somewhere else then
  useEffect(() => {
    addEventListener('resize', close)
    return () => removeEventListener('resize', close)
  }, [close])

  const onKeyDown = (event: KeyboardEvent) => {
    // The focus is on the button again before the browser moves it on
    if (event.key === 'Tab') return close()
    const move = moves[event.key]
    if (!move && event.key !== 'Escape') return
    event.preventDefault()
    if (!move) return close()
    const all = items()
    all[move(all.indexOf(document.activeElement as HTMLElement), all.length)]?.focus()
  }

  return (
    <div
      ref={veil}
      popover="manual"
      className={styles.veil}
      onKeyDown={onKeyDown}
      // The focus stays on an item, or the keys would go nowhere
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div role="menu" aria-label={name} className={styles.menu} style={{ top: place.top, right: place.right }}>
        <Close value={close}>{children}</Close>
      </div>
    </div>
  )
}

/** Items of a menu that belong together. */
export function Group({ name, children }: { name: string; children: ReactNode }) {
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} className={styles.group}>
      <p id={id} role="presentation" className={styles.name}>
        {name}
      </p>
      {children}
    </div>
  )
}

/** One of several things, of which one is chosen. It closes the menu. */
export function Choice({ name, isChosen, choose }: { name: string; isChosen: boolean; choose(): void }) {
  const close = use(Close)
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={isChosen}
      tabIndex={-1}
      className={styles.item}
      onClick={() => {
        close()
        choose()
      }}
    >
      <Icon name="check" />
      {name}
    </button>
  )
}

/** Something to do, maybe several times: the menu stays open. While it is off it keeps the focus, as a Button does. */
export function Action({ name, icon, isOff, act }: { name: string; icon: IconName; isOff: boolean; act(): void }) {
  return (
    <button
      type="button"
      role="menuitem"
      aria-disabled={isOff}
      tabIndex={-1}
      className={styles.item}
      onClick={(event) => {
        // The veil keeps a click from moving it, and the next key is for this item
        event.currentTarget.focus({ preventScroll: true })
        if (!isOff) act()
      }}
    >
      <Icon name={icon} />
      {name}
    </button>
  )
}
