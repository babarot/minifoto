import { averageColor, blurOf } from '@/lib/thumbhash'
import type { Photo } from './photo'
import styles from './Viewer.module.css'

type Size = 'thumb' | 'preview'

/**
 * One photo as large as the screen. Its blur, its small picture and its large
 * one lie over each other, and each comes once it can be drawn at once.
 */
export class Slide {
  /** As large as the screen, at its place in the row. */
  readonly element = document.createElement('div')
  /** As large as the photo, with all that is seen of it. */
  readonly frame = document.createElement('div')
  photo: Photo | undefined
  /** By the URL of what is shown. */
  readonly #shown: Partial<Record<Size, { url: string; element: HTMLElement }>> = {}
  #blur: HTMLElement | undefined

  /** n is its number in the row. */
  constructor(n: number) {
    this.element.className = styles['slide'] ?? ''
    this.renumber(n)
    this.frame.className = styles['frame'] ?? ''
    this.element.append(this.frame)
  }

  /** Has it at another place in the row. */
  renumber(n: number) {
    this.element.style.setProperty('--n', String(n))
  }

  /** Takes it out of the page for good. Safari keeps the memory of a canvas for a while, and has an end to all of it. */
  drop() {
    this.element.remove()
    for (const canvas of this.frame.querySelectorAll('canvas')) canvas.width = canvas.height = 0
  }

  /** Says which photo it is, or what is known of it by now. small is a picture that is on the screen already. */
  fill(photo: Photo, small?: HTMLImageElement) {
    const old = this.photo
    this.photo = photo
    this.shape(photo.ratio)
    if (old?.thumbhash !== photo.thumbhash) this.#drawBlur(photo.thumbhash)
    if (small && this.missing.thumb) {
      // Drawn anew, so that it is there in this frame: a second <img> might not be
      const copy = canvasOf(small.naturalWidth, small.naturalHeight)
      copy.getContext('2d')?.drawImage(small, 0, 0)
      this.#put('thumb', photo.thumb, copy)
    }
  }

  /** Has it as wide for its height as the photo is. */
  shape(ratio: number) {
    this.frame.style.setProperty('--ratio', String(ratio))
  }

  /** The URLs of the pictures it does not show yet. Under a large one no small one is needed. */
  get missing(): Partial<Record<Size, string>> {
    const { photo } = this
    if (!photo || this.#shown.preview?.url === photo.preview) return {}
    const hasSmall = this.#shown.preview !== undefined || this.#shown.thumb?.url === photo.thumb
    return { ...(hasSmall ? {} : { thumb: photo.thumb }), preview: photo.preview }
  }

  get isSharp() {
    return this.#shown.preview !== undefined
  }

  /** Shows a picture that was read, and tells whether it is one. It gives what takes it back until then. */
  show(url: string, picture: Blob, end: (ok: boolean) => void): () => void {
    const image = new Image()
    const from = URL.createObjectURL(picture)
    let isBack = false
    const done = (ok: boolean) => {
      URL.revokeObjectURL(from)
      if (isBack) return
      const size = url === this.photo?.preview ? 'preview' : url === this.photo?.thumb ? 'thumb' : undefined
      if (ok && size) this.#put(size, url, image)
      end(ok)
    }
    image.alt = ''
    image.draggable = false
    image.src = from
    // Not before all of it can be drawn: it would come from the top down
    image.decode().then(
      () => done(true),
      () => done(false),
    )
    return () => {
      isBack = true
    }
  }

  #put(size: Size, url: string, element: HTMLElement) {
    const old = this.#shown[size]
    this.#shown[size] = { url, element }
    const large = this.#shown.preview?.element
    if (size === 'thumb' && large?.isConnected) large.before(element)
    else this.frame.append(element)
    old?.element.remove()
  }

  #drawBlur(thumbhash: string) {
    this.#blur?.remove()
    this.#blur = undefined
    this.frame.style.backgroundColor = averageColor(thumbhash) ?? ''
    const blur = blurOf(thumbhash)
    if (!blur) return
    const canvas = canvasOf(blur.width, blur.height)
    canvas.getContext('2d')?.putImageData(new ImageData(blur.pixels, blur.width, blur.height), 0, 0)
    this.#blur = canvas
    this.frame.prepend(canvas)
  }
}

function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}
