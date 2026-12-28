const number = new Intl.NumberFormat('en')
const plural = new Intl.PluralRules('en')
const photos = (count: number) => `${number.format(count)} ${plural.select(count) === 'one' ? 'photo' : 'photos'}`

/**
 * The words on the screen. Every language has what is here and nothing else.
 * Words around a number or a name are a function that takes it.
 */
export const en = {
  library: 'Library',
  collections: 'Collections',
  map: 'Map',
  /** Names the list for those who hear it: only a part of it is in the page. */
  photoCount: photos,
  /** Beside the date of a day. */
  inDay: photos,
  /** Below the title of a list. */
  howMany: photos,
  /** Below a date without its year. */
  yearAndWeekday: (year: string, weekday: string) => `${weekday}, ${year}`,
  photo: 'Photo',
  video: 'Video',
  favorite: 'Favorite',
  /** Puts what is known of a photo into one name. */
  together: (parts: string[]) => parts.join(', '),
  smallerPhotos: 'Smaller photos',
  largerPhotos: 'Larger photos',
  viewOptions: 'View options',
  /** In the menu, for the two below it. */
  photoSize: 'Photo size',
  smaller: 'Smaller',
  larger: 'Larger',
  /** Whether photos are cut. */
  shape: 'Photo layout',
  square: 'Square',
  ownShape: 'Aspect ratio',
  /** Where the dates of the photos are. */
  dates: 'Dates',
  floating: 'Floating',
  byDay: 'By day',
  noPhotos: 'No photos',
  loadingPhotos: 'Loading your photos',
  cannotLoadPhotos: "Can't load your photos. They will appear once the connection is back",
}

export type Messages = typeof en
