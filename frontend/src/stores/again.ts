// The tab of the page that is open was pressed. It is an event and not a
// value: a page that is opened later must not hear of it.

const listeners = new Set<() => void>()

export function onAgain(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function again() {
  for (const listener of listeners) listener()
}
