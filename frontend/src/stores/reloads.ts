const key = 'minifoto.reloads'

/**
 * Notes that this tab loads itself again for a build of the server. It says
 * no when it did so before, or when the note cannot be kept: a page that
 * forgets could go on loading itself for ever.
 *
 * Every build is kept and not only the last one, or two that take turns would
 * go on for ever as well. The note is the tab's own, since each tab has a page
 * of its own to replace.
 */
export function noteReload(build: string): boolean {
  try {
    const before = JSON.parse(sessionStorage.getItem(key) ?? '[]') as string[]
    if (before.includes(build)) return false
    const after = JSON.stringify([...before, build])
    sessionStorage.setItem(key, after)
    return sessionStorage.getItem(key) === after
  } catch {
    return false
  }
}
