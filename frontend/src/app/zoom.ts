import './zoom.css'

const keep = (event: Event) => {
  if (event.cancelable) event.preventDefault()
}

/**
 * Keeps the browser from zooming the page with fingers or a trackpad. The
 * styles do so where they are enough. This is the last to be told of an event,
 * so that a photo or the map can still have it. The keys and the menu of the
 * browser zoom as ever.
 */
export function keepSize() {
  const how = { passive: false }
  for (const name of ['touchstart', 'touchmove'] as const) {
    window.addEventListener(name, (event) => event.touches.length > 1 && keep(event), how)
  }
  for (const name of ['gesturestart', 'gesturechange', 'gestureend']) window.addEventListener(name, keep, how)
  window.addEventListener('wheel', (event) => event.ctrlKey && keep(event), how)
}
