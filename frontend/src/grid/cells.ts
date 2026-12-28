import { averageColor, blurOf } from '@/lib/thumbhash'
import { formats, words } from '@/messages'
import type { MonthPhotos } from '@/photos'
import type { Box, Heading } from './find'
import styles from './Grid.module.css'

// What is in the page for a photo and for a day. They know nothing of the
// list around them.

/** A picture that took longer than this to come fades in, in milliseconds. */
const late = 60

function put(element: HTMLElement, { x, y, width, height }: Omit<Box, 'index'>) {
  // Not a transform, which is there to show it on its way (move.ts). Beyond
  // 16,777,216 px browsers have no odd numbers of pixels for either
  element.style.left = `${x}px`
  element.style.top = `${y}px`
  element.style.width = `${width}px`
  element.style.height = `${height}px`
}

const heart = 'M12 20S3.5 15 3.5 9A4.6 4.6 0 0 1 12 6.6 4.6 4.6 0 0 1 20.5 9C20.5 15 12 20 12 20z'

function makeHeart(): SVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.classList.add(styles['favorite'] ?? '')
  svg.append(document.createElementNS(ns, 'path'))
  svg.firstElementChild?.setAttribute('d', heart)
  return svg
}

const nowhere = { x: 0, y: 0, width: 0, height: 0 }

/**
 * A photo. Its place is known from the start. Then come, each over the one
 * before, its average color, its blur and its picture.
 *
 * It is a button, with a name of its own: what is in it is not read out. Until
 * it is known what the photo is, there is nothing to press and nothing to hear.
 */
export class PhotoCell {
  readonly element = document.createElement('button')
  /** Where its picture is, once its month is there. */
  url: string | undefined
  /** Whether its picture is on the screen. */
  hasPicture = false
  #box: Omit<Box, 'index'> = nowhere
  #thumbhash = ''
  #hasBlur = false
  #marks: Element[] = []

  constructor() {
    this.element.className = styles['cell'] ?? ''
    this.element.ariaHidden = 'true'
    // The Tab key stops at one photo only, which the grid chooses
    this.element.tabIndex = -1
  }

  /** Where it is in the list. */
  get box() {
    return this.#box
  }

  place(box: Box) {
    const old = this.#box
    if (old.x === box.x && old.y === box.y && old.width === box.width && old.height === box.height) return
    this.#box = box
    put(this.element, box)
  }

  /** Shows what the month says of the photo. It may say something else later, but for the picture. */
  fill(photos: MonthPhotos, at: number, url: string) {
    this.url = url
    this.#thumbhash = photos.thumbhash(at)
    this.element.style.backgroundColor = averageColor(this.#thumbhash) ?? ''
    for (const mark of this.#marks) mark.remove()
    this.#marks = []
    const name = [photos.video(at) ? words.video : words.photo]
    if (photos.video(at) && photos.length(at) > 0) {
      const mark = document.createElement('span')
      mark.className = styles['length'] ?? ''
      mark.textContent = formats.length(photos.length(at))
      name.push(mark.textContent)
      this.#marks.push(mark)
    }
    name.push(formats.moment(photos.taken(at)))
    if (photos.loved(at)) {
      name.push(words.favorite)
      this.#marks.push(makeHeart())
    }
    this.element.append(...this.#marks)
    this.element.ariaHidden = null
    this.element.setAttribute('aria-label', words.together(name))
  }

  /** Its picture, once that is on the screen. */
  get picture() {
    return this.hasPicture ? (this.element.querySelector('img') ?? undefined) : undefined
  }

  /** Gives it the focus. It is not scrolled to. */
  focus() {
    this.element.focus({ preventScroll: true })
  }

  get wantsBlur() {
    return this.url !== undefined && !this.#hasBlur && !this.hasPicture
  }

  /** Draws the blur, which takes too long for a frame of a fast scroll. */
  drawBlur() {
    this.#hasBlur = true
    const blur = blurOf(this.#thumbhash)
    if (!blur) return
    const canvas = document.createElement('canvas')
    canvas.width = blur.width
    canvas.height = blur.height
    canvas.getContext('2d')?.putImageData(new ImageData(blur.pixels, blur.width, blur.height), 0, 0)
    this.element.prepend(canvas)
  }

  /** Shows the picture, and tells whether it is one. asked is when it was asked for. It gives what takes it back until then. */
  show(picture: Blob, asked: number, end: (ok: boolean) => void): () => void {
    const image = document.createElement('img')
    const url = URL.createObjectURL(picture)
    let isBack = false
    const takeBack = () => {
      if (this.hasPicture) return
      isBack = true
      image.remove()
    }
    // The URL is let go of only here, also when the image was taken back:
    // Safari says on the console that it cannot find one that is still loading
    image.onload = () => {
      URL.revokeObjectURL(url)
      if (isBack) return
      if (performance.now() - asked > late) image.classList.add(styles['late'] ?? '')
      image.classList.add(styles['here'] ?? '')
      this.hasPicture = true
      end(true)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      if (isBack) return
      takeBack()
      end(false)
    }
    image.alt = ''
    image.decoding = 'async'
    image.draggable = false
    image.src = url
    // Under the marks, and over the blur also when that is drawn later
    const [mark] = this.#marks
    if (mark) mark.before(image)
    else this.element.append(image)
    return takeBack
  }
}

/** The heading of a day. */
export class DayCell {
  readonly element = document.createElement('h2')
  /** Where it is in the list. It is as wide as that, which makes no difference to its way. */
  box = nowhere

  constructor({ month, day, count }: Heading) {
    this.element.className = styles['day'] ?? ''
    const { date, weekday } = formats.day(month, day)
    const [name, photos] = [document.createElement('span'), document.createElement('span')]
    name.textContent = weekday
    photos.textContent = words.inDay(count)
    // The spaces are for those who hear it
    this.element.append(date, ' ', name, ' ', photos)
  }

  place({ y, height }: Heading) {
    this.box = { x: 0, y, width: 1, height }
    this.element.style.top = `${y}px`
    this.element.style.height = `${height}px`
  }
}
