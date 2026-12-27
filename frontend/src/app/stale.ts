import { useEffect, type ComponentType } from 'react'
import { pageBuild } from '@/api/build'
import { onAnotherBuild, serverBuild } from '@/api/client'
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
 * Loads the page again when the server has another UI by the time the page is
 * shown, or an answer of the API says so. A phone keeps a page for days, and
 * it would ask a new server in the way of an old one.
 */
export function watchBuild() {
  const page = pageBuild()
  if (!page) return
  onAnotherBuild((server) => {
    if (mayReload(server)) location.reload()
  })
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return
    const server = await serverBuild()
    if (server && server !== page && mayReload(server)) location.reload()
  })
}

/** Stands in for a page that could not be loaded, until the whole UI is loaded again. */
function Reload() {
  useEffect(() => location.reload(), [])
  return null
}

/**
 * Loads a page of the UI that is in a file of its own. When that fails, the
 * file may be gone since an update, so everything is loaded again: at the URL
 * of that page, which the router has gone to by the time it draws Reload.
 *
 * The server is asked first even though its build may be the same. When it
 * cannot be reached, loading again would lose the page that is still there.
 */
export async function orReload(load: () => Promise<{ Component: ComponentType }>): Promise<{ Component: ComponentType }> {
  try {
    return await load()
  } catch (error) {
    const server = pageBuild() && (await serverBuild())
    if (server && mayReload(server)) return { Component: Reload }
    throw error
  }
}
