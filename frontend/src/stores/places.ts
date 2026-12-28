/**
 * Where a list was being read. It is told by the month and not by the number
 * of the photo in the list, which is another one as soon as photos are added.
 */
export type Place = {
  month: string
  /** The version of the month: in another one the photo may be elsewhere. */
  version: string
  /** Which photo of the month it is, from 0. */
  at: number
  /** Which part of the photo, from 0 at its upper edge to 1 at the lower one. */
  within: number
  /** How far below the header that part is. The header may be of another height by then. */
  y: number
}

const places = new Map<string, Place>()

/** Keeps the place in a list for as long as the page is open. Without one, it is the top. */
export function keepPlace(list: string, place: Place | undefined) {
  if (place) places.set(list, place)
  else places.delete(list)
}

export const placeOfList = (list: string) => places.get(list)
