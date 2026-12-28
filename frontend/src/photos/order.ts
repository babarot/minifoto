import type { Bone } from './list'

/**
 * The months in sight, by name: the indexes of photos are others after the
 * list has changed.
 */
export type Sight = {
  readonly newest: string
  readonly oldest: string
  /** Whether the first photo of all is in sight. */
  readonly top: boolean
}

export const inSight = (sight: Sight, month: string) => sight.oldest <= month && month <= sight.newest

/** Whether the month at i is in sight, or will be: at the top, the latest month is, also when it is new. */
export const comesInSight = (sight: Sight, { month }: Bone, i: number) => inSight(sight, month) || (sight.top && i === 0)

/** The order to read months in, by where they are in the list. */
export type Order = {
  /** Those in sight from the latest, and then the older and the newer one beside them. */
  near: number[]
  /** The others, from the latest. */
  rest: number[]
}

export function orderOf(bones: readonly Bone[], sight: Sight | undefined): Order {
  const near: number[] = []
  const rest: number[] = []
  let newer: number | undefined
  let older: number | undefined
  bones.forEach((bone, i) => {
    if (!sight) rest.push(i)
    else if (comesInSight(sight, bone, i)) near.push(i)
    else if (bone.month > sight.newest) {
      if (newer !== undefined) rest.push(newer)
      newer = i
    } else if (older === undefined) older = i
    else rest.push(i)
  })
  if (older !== undefined) near.push(older)
  if (newer !== undefined) near.push(newer)
  return { near, rest }
}
