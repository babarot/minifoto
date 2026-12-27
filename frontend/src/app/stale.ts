import { pageBuild, serverBuild } from '@/api/build'
import { noteReload } from '@/stores/reloads'

/**
 * Whether the page may load itself again for this build of the server, which
 * it may once.
 */
function mayReload(build: string): boolean {
  // Once there is something a reload would lose, such as a selection or a
  // change being sent, look for it here and say no before the note is made:
  // the page is then asked again the next time it is shown
  return noteReload(build)
}

/**
 * Loads the page again when it is shown and the server has another UI by
 * then. A phone keeps a page for days, and it would ask a new server in the
 * way of an old one.
 */
export function watchBuild() {
  const page = pageBuild()
  if (!page) return
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return
    const server = await serverBuild()
    if (server && server !== page && mayReload(server)) location.reload()
  })
}
