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
  smallerPhotos: '写真を小さく',
  largerPhotos: '写真を大きく',
  viewOptions: '表示オプション',
  photoSize: '写真の大きさ',
  smaller: '小さく',
  larger: '大きく',
  shape: '写真の並べ方',
  square: '正方形',
  ownShape: 'アスペクト比',
  dates: '日付の見せ方',
  floating: '浮かせる',
  byDay: '日ごとに区切る',
  close: '閉じる',
  previous: '前へ',
  next: '次へ',
  dateAndWeekday: (date, weekday) => `${date} ${weekday}`,
  timeAndPlace: (time, place) => (place ? `${time}　${place}` : time),
  noSuchPhoto: 'この写真は見つかりません',
  noPhotos: '写真がありません',
  loadingPhotos: '写真を読み込んでいます',
  cannotLoadPhotos: '写真を読み込めません。つながりしだい表示します',
}
