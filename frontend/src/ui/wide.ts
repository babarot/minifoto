import { useSyncExternalStore } from 'react'

/** From where on a page has the layout of a wide screen. The CSS of the header and of the tabs says it as well. */
const wide = matchMedia('(min-width: 900px)')

const watch = (listener: () => void) => {
  wide.addEventListener('change', listener)
  return () => wide.removeEventListener('change', listener)
}

/** Whether the screen is a wide one. */
export const useWide = () => useSyncExternalStore(watch, () => wide.matches)
