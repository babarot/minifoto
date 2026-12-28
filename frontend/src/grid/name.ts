import { formats, words } from '@/messages'
import type { MonthPhotos } from '@/photos'

/** What a photo of a month is called by those who hear the page. */
export function nameOf(photos: MonthPhotos, at: number): string {
  const name = [photos.video(at) ? words.video : words.photo]
  if (photos.video(at) && photos.length(at) > 0) name.push(formats.length(photos.length(at)))
  name.push(formats.moment(photos.taken(at)))
  if (photos.loved(at)) name.push(words.favorite)
  return words.together(name)
}
