const once = (target: EventTarget, type: string) => new Promise((done) => target.addEventListener(type, done, { once: true }))

/**
 * Waits until the styles of the page are there. Safari runs the script before
 * that when they come late, wherever they are in index.html, and what is
 * measured then is wrong. It does not wait for ever: the page is loaded as
 * well when they could not be.
 */
export async function untilStyled() {
  const late = [...document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')].filter((link) => !link.sheet)
  if (document.readyState === 'complete' || late.length === 0) return
  const all = Promise.all(late.map((link) => Promise.race([once(link, 'load'), once(link, 'error')])))
  // One that failed before this says nothing any more
  await Promise.race([all, once(window, 'load')])
}
