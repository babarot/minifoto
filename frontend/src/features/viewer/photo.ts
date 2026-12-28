import { nameOf } from '@/grid/name'
import type { ListChange, MonthPhotos, PhotoView } from '@/photos'
import { monthAt } from '@/photos/list'

// The photo that is looked at. It stays the same one while the list around it
// changes, also when it is no longer in the list.

/** What is shown of a photo. */
export type Photo = {
  /** Its month and its ID, which the URL of the page has. */
  month: string
  id: string
  name: string
  ratio: number
  taken: number
  city: string
  isVideo: boolean
  thumbhash: string
  /** Where its pictures are. */
  thumb: string
  preview: string
}

type View = Pick<PhotoView, 'state' | 'photos' | 'picture'>

/** The photo with an index, once its month is there. */
export function photoAt(view: View, index: number): Photo | undefined {
  const { list } = view.state()
  if (!list || index < 0 || index >= list.count) return undefined
  const month = monthAt(list, index)
  const photos = view.photos(month)
  const [thumb, preview] = [view.picture('thumb', index), view.picture('preview', index)]
  if (!photos || thumb === undefined || preview === undefined) return undefined
  return { ...factsOf(photos, index - (list.starts[month] ?? 0)), month: list.bones[month]?.month ?? '', thumb, preview }
}

const factsOf = (photos: MonthPhotos, at: number) => ({
  id: photos.id(at),
  name: nameOf(photos, at),
  ratio: photos.ratio(at),
  taken: photos.taken(at),
  city: photos.city(at),
  isVideo: photos.video(at),
  thumbhash: photos.thumbhash(at),
})

/** Where in the list a photo is, by its month and its ID. unread is when the month is in the list and not there yet. */
export function find(view: View, { month, id }: { month: string; id: string }): { index: number } | 'unread' | 'missing' {
  const { list } = view.state()
  if (!list) return 'unread'
  const at = list.bones.findIndex((bone) => bone.month === month)
  if (at < 0) return 'missing'
  const photos = view.photos(at)
  if (!photos) return 'unread'
  const offset = photos.find(id)
  return offset === undefined ? 'missing' : { index: (list.starts[at] ?? 0) + offset }
}

/** Where the photo is that is looked at. When it is gone, it was right before the one with this index. */
export type Place = { index: number; isGone: boolean }

/** The index of a photo beside it, by how many further on that is. */
export function besideOf({ index, isGone }: Place, by: number, count: number): number | undefined {
  if (isGone && by === 0) return undefined
  const at = isGone && by > 0 ? index + by - 1 : index + by
  return at >= 0 && at < count ? at : undefined
}

/**
 * Where it is in another list. A photo of which nothing is known yet cannot
 * be gone: nobody has seen which one it is, so it becomes one beside it.
 */
export function placeAfter(place: Place, photo: Photo | undefined, change: ListChange, view: View): Place {
  const { from, to } = change
  const same = place.isGone ? undefined : change.place(place.index)
  if (same !== undefined) return { index: same, isGone: false }
  const found = photo && find(view, photo)
  if (typeof found === 'object') return { index: found.index, isGone: false }
  // The nearest one that is still there tells where it was
  const following = place.isGone ? place.index : place.index + 1
  let index = Math.min(place.index, to.count)
  for (let by = 0; by <= from.count; by++) {
    const next = change.place(following + by)
    const last = change.place(place.index - 1 - by)
    if (next === undefined && last === undefined) continue
    index = next ?? (last ?? 0) + 1
    break
  }
  if (photo) return { index, isGone: true }
  return { index: Math.max(0, Math.min(index, to.count - 1)), isGone: to.count === 0 }
}
