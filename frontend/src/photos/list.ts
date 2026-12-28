import type { DayCount, Skeleton } from '@/api/gen/server'

/** What the skeleton says of a month: enough to know where its photos go. */
export type Bone = {
  month: string
  version: string
  /** Each day with its number of photos. The recently added have none. */
  days: DayCount[]
  /** One byte for each photo, as SkeletonMonth explains it. */
  ratios: Uint8Array
}

/**
 * What a view has. It does not change: when the view does, there is another
 * List, in which the months that stayed the same are the same objects.
 */
export type List = {
  /** The latest month first. */
  readonly bones: readonly Bone[]
  /** The index of the first photo of each month, and at the end the count. */
  readonly starts: Uint32Array
  readonly count: number
  /** Goes into the URL of every picture. */
  readonly pictures: string
}

/** What is told when a view has another List. */
export type ListChange = {
  readonly from: List
  readonly to: List
  /**
   * The index in to of the photo that has this index in from. It is undefined
   * when that is not certain: the photo is gone, or its month changed and was
   * not read before and after.
   */
  place(index: number): number | undefined
}

/** Makes a List of a skeleton. The months that are in known as well are taken from there. */
export function makeList(found: Skeleton, known: readonly Bone[] = []): List {
  const same = new Map(known.map((bone) => [keyOf(bone), bone]))
  const bones = found.months.map(
    (m): Bone => same.get(keyOf(m)) ?? { month: m.month, version: m.version, days: m.days, ratios: bytes(m.ratios) },
  )
  const starts = new Uint32Array(bones.length + 1)
  let count = 0
  bones.forEach((bone, i) => {
    count += bone.ratios.length
    starts[i + 1] = count
  })
  return { bones, starts, count, pictures: found.pictures }
}

/** Whether a skeleton says nothing that the list does not. A version stands for all there is to a month. */
export function sameList(list: List, found: Skeleton): boolean {
  return (
    list.pictures === found.pictures &&
    list.bones.length === found.months.length &&
    list.bones.every((bone, i) => {
      const other = found.months[i]
      return other !== undefined && keyOf(bone) === keyOf(other)
    })
  )
}

/** Which month the photo with an index is in. In the month, it is at index - list.starts[month]. */
export function monthAt(list: List, index: number): number {
  let low = 0
  let high = list.bones.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if ((list.starts[middle] ?? 0) <= index) low = middle
    else high = middle - 1
  }
  return low
}

/** Names the content of a month: the same key has the same photos. */
export const keyOf = (of: { month: string; version: string }) => `${of.month}/${of.version}`

function bytes(base64: string): Uint8Array {
  const text = atob(base64)
  const found = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) found[i] = text.charCodeAt(i)
  return found
}
