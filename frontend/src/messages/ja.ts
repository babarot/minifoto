import type { Messages } from './en'

const number = new Intl.NumberFormat('ja')

export const ja: Messages = {
  library: 'ライブラリ',
  collections: 'コレクション',
  map: '地図',
  photoCount: (count) => `${number.format(count)}枚の写真`,
  inDay: (count) => `${number.format(count)}枚`,
  photo: '写真',
  video: 'ビデオ',
  favorite: 'お気に入り',
  together: (parts) => parts.join('、'),
  noPhotos: '写真がありません',
  loadingPhotos: '写真を読み込んでいます',
  cannotLoadPhotos: '写真を読み込めません。つながりしだい表示します',
}
