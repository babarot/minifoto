import type { Messages } from './en'

const number = new Intl.NumberFormat('ja')
const count = (n: number) => `${number.format(n)}枚`

export const ja: Messages = {
  library: 'ライブラリ',
  collections: 'コレクション',
  map: '地図',
  photoCount: (n) => `${count(n)}の写真`,
  inDay: count,
  howMany: count,
  yearAndWeekday: (year, weekday) => `${year}　${weekday}`,
  photo: '写真',
  video: 'ビデオ',
  favorite: 'お気に入り',
  together: (parts) => parts.join('、'),
  noPhotos: '写真がありません',
  loadingPhotos: '写真を読み込んでいます',
  cannotLoadPhotos: '写真を読み込めません。つながりしだい表示します',
}
