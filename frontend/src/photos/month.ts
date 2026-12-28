import type { Month } from '@/api/gen/server'

const isLoved = 1
const isVideo = 2

/**
 * The photos of a month. A photo is asked for by its place in the month.
 *
 * There can be 200,000 photos in memory, so they are not objects, nor the
 * lists of the answer: texts are one long string each, and the rest is in
 * typed arrays. That takes two thirds of the memory, and leaves the garbage
 * collector a few things to look at instead of hundreds of thousands. IDs and
 * thumbhashes as bytes would take less still, but making them takes many
 * times as long, between the frames of a scroll.
 */
export class MonthPhotos {
  readonly count: number
  readonly #ids: Texts
  readonly #thumbhashes: Texts
  readonly #taken: Float64Array
  readonly #ratios: Float32Array
  readonly #lengths: Uint32Array
  readonly #flags: Uint8Array
  /** Few names, and which of them each photo has. */
  readonly #cities: string[] = []
  readonly #city: Uint16Array

  constructor(month: Month) {
    const count = month.ids.length
    this.count = count
    this.#ids = new Texts(month.ids)
    this.#thumbhashes = new Texts(month.thumbhashes)
    this.#taken = Float64Array.from(month.taken)
    this.#ratios = Float32Array.from(month.ratios)
    this.#lengths = Uint32Array.from(month.lengths)
    this.#flags = new Uint8Array(count)
    this.#city = new Uint16Array(count)
    const known = new Map<string, number>()
    for (let i = 0; i < count; i++) {
      this.#flags[i] = (month.loved[i] ? isLoved : 0) | (month.videos[i] ? isVideo : 0)
      const name = month.cities[i] ?? ''
      let city = known.get(name)
      if (city === undefined) {
        city = this.#cities.push(name) - 1
        known.set(name, city)
      }
      this.#city[i] = city
    }
  }

  id(offset: number): string {
    return this.#ids.at(offset)
  }

  /** Where in the month the photo with an ID is. */
  find(id: string): number | undefined {
    return this.#ids.find(id)
  }

  /** What a clock on the wall showed, as Month explains it. */
  taken(offset: number): number {
    return this.#taken[offset] ?? 0
  }

  /** The exact one, for a photo shown by itself. The list is laid out by those of the Bone. */
  ratio(offset: number): number {
    return this.#ratios[offset] ?? 1
  }

  /** In base64, and empty until the pictures are made. */
  thumbhash(offset: number): string {
    return this.#thumbhashes.at(offset)
  }

  loved(offset: number): boolean {
    return ((this.#flags[offset] ?? 0) & isLoved) !== 0
  }

  video(offset: number): boolean {
    return ((this.#flags[offset] ?? 0) & isVideo) !== 0
  }

  /** That of a video in milliseconds, or 0 when not known. */
  length(offset: number): number {
    return this.#lengths[offset] ?? 0
  }

  /** As Immich names it, and empty where there is none. */
  city(offset: number): string {
    return this.#cities[this.#city[offset] ?? 0] ?? ''
  }
}

/** Many short texts in one long one. */
class Texts {
  readonly #all: string
  /** Where each text ends, after a 0. */
  readonly #ends: Uint32Array

  constructor(texts: readonly string[]) {
    this.#all = texts.join('')
    this.#ends = new Uint32Array(texts.length + 1)
    let end = 0
    texts.forEach((text, i) => {
      end += text.length
      this.#ends[i + 1] = end
    })
  }

  at(i: number): string {
    return this.#all.slice(this.#ends[i] ?? 0, this.#ends[i + 1] ?? 0)
  }

  find(text: string): number | undefined {
    for (let i = 0; i + 1 < this.#ends.length; i++) {
      const start = this.#ends[i] ?? 0
      if ((this.#ends[i + 1] ?? 0) - start === text.length && this.#all.startsWith(text, start)) return i
    }
    return undefined
  }
}
