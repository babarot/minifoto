import { boxOf, visible } from '@/grid/find'
import type { Layout } from '@/grid/layout'
import { blurOf } from '@/lib/thumbhash'
import { monthAt, type PhotoView } from '@/photos'
import type { Shown } from './shown'
import styles from './PhotoGrid.module.css'

/**
 * Carries the colors of the first row on under the header, which at the top
 * of the list would have nothing to let through: the blur of each photo,
 * upside down above it. They scroll away with the list.
 */
export function createCaps(place: HTMLElement, view: PhotoView, shown: Shown): () => void {
  const all = document.createElement('div')
  all.className = styles['caps'] ?? ''
  all.ariaHidden = 'true'
  place.append(all)
  let drawn: Layout | undefined
  /** The month of the last photo of the row. */
  let until = 0

  function draw(l: Layout | undefined) {
    drawn = l
    all.replaceChildren()
    const { list } = view.state()
    if (!l || !list || l.count === 0) return
    const { y } = boxOf(l, 0)
    // With a heading above them there are no photos to carry on
    const { photos, headings } = visible(l, 0, y + 1)
    if (headings.length > 0) return
    until = monthAt(list, photos.at(-1)?.index ?? 0)
    for (const box of photos) {
      const month = monthAt(list, box.index)
      const blur = blurOf(view.photos(month)?.thumbhash(box.index - (list.starts[month] ?? 0)) ?? '')
      if (!blur) continue
      const canvas = document.createElement('canvas')
      canvas.width = blur.width
      canvas.height = blur.height
      canvas.getContext('2d')?.putImageData(new ImageData(blur.pixels, blur.width, blur.height), 0, 0)
      canvas.style.left = `${box.x}px`
      canvas.style.width = `${box.width}px`
      canvas.style.height = `${y}px`
      all.append(canvas)
    }
  }

  const stops = [
    shown.watch(() => {
      if (shown.layout() !== drawn) draw(shown.layout())
    }),
    view.watchMonths((month) => {
      if (month === undefined || month <= until) draw(shown.layout())
    }),
  ]
  draw(shown.layout())
  return () => {
    for (const stop of stops) stop()
    all.remove()
  }
}
