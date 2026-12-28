import type { ViewKey } from '@/api/client'
import { limits } from './limits'
import { createView, type Options, type PhotoView } from './view'

export type Photos = {
  /** The view with a key. Nothing is read before it is watched. */
  view(key: ViewKey): PhotoView
}

/** Keeps the views, and those that were closed for a while: the one before is back at once. */
export function createPhotos(options: Options): Photos {
  const views = new Map<ViewKey, PhotoView>()
  /** The last closed is the last. The library is not among them: it always stays. */
  let closed: PhotoView[] = []
  const keeper = {
    opened(view: PhotoView) {
      closed = closed.filter((other) => other !== view)
      // It may have been let go of while someone still had it
      if (!views.has(view.key)) views.set(view.key, view)
    },
    closed(view: PhotoView) {
      if (view.key === 'library') return
      closed.push(view)
      // Every move of the map is a view of its own, so they would pile up
      for (const old of closed.splice(0, closed.length - limits.closedViews)) {
        if (views.get(old.key) === old) views.delete(old.key)
      }
    },
  }
  return {
    view(key) {
      const view = views.get(key) ?? createView(key, options, keeper)
      views.set(key, view)
      return view
    },
  }
}
