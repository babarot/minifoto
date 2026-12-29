import { createQueue, type Clock, type Load } from '@/grid/queue'

// Which pictures are read for the photo that is looked at and those beside
// it, and in which order.

/** How soon after the last one a photo is taken for one that is only passed, in milliseconds. */
const passing = 250
/** How long it, or the strip, has to stay before its pictures are read then. */
const staying = 150

/** What a photo still needs. by is how far it is from the one that is looked at. */
export type Needs = { by: number; thumb?: string | undefined; preview?: string | undefined }

/**
 * The URLs to read, the most wanted first: those of the photo that is looked
 * at, and the others. The large pictures of the others would take the
 * connection from its own, so they wait until that has come, or has failed.
 * Those of the strip come after all of these.
 */
export function orderOf(needs: readonly Needs[], way: 1 | -1, hasFailed: (url: string) => boolean, strip: readonly string[] = []): { first: string[]; then: string[] } {
  const near = needs.toSorted((a, b) => Math.abs(a.by) - Math.abs(b.by) || (b.by - a.by) * way)
  const own = near.filter(({ by }) => by === 0)
  const others = near.filter(({ by }) => by !== 0)
  const thumbs = (some: Needs[]) => some.flatMap(({ thumb }) => thumb ?? [])
  const previews = (some: Needs[]) => some.flatMap(({ preview }) => preview ?? [])
  const mayFollow = previews(own).every(hasFailed)
  const first = [...thumbs(own), ...previews(own)]
  // The strip has the same photos in it, so it may want the same pictures
  const then = new Set([...thumbs(others), ...(mayFollow ? [...previews(others), ...strip] : [])])
  return { first, then: [...then].filter((url) => !first.includes(url)) }
}

export type Pictures = {
  /**
   * Says what is needed now. moved is when another photo is looked at, and
   * which way it was gone to. strip has the small pictures that are missing in
   * the strip, the most wanted first.
   */
  need(needs: readonly Needs[], moved?: 1 | -1, strip?: readonly string[]): void
  /**
   * The strip runs through the photos, and has moved. Until it stays where it
   * is for a while no large picture is read, and nothing is begun while it
   * rushes. Once it has stayed, it takes another photo in the middle to have
   * that count again: a finger that rests is never quite still.
   */
  run(isRushing: boolean, isOther: boolean): void
  /** It has come to a photo. What is needed there is said next. */
  arrive(): void
  /** Gives everything up, until something is needed again. */
  stop(): void
}

export function createPictures(load: Load, clock: Clock): Pictures {
  const failed = new Set<string>()
  let needs: readonly Needs[] = []
  let strip: readonly string[] = []
  /** When the strip moved last, for as long as it runs and has not stayed since. */
  let running: { movedAt: number; isRushing: boolean; stop(): void } | undefined
  let way: 1 | -1 = 1
  let wanted = new Set<string>()
  /** Those of the photo that is looked at. */
  let first = new Set<string>()
  let movedAt = -Infinity
  let stopStaying: (() => void) | undefined
  let stopLater: (() => void) | undefined

  const queue = createQueue((url, { begun, end }) => {
    const done = (ok: boolean) => {
      if (ok) failed.delete(url)
      else failed.add(url)
      end(ok)
      // Now the others may follow
      if (!ok) ask()
    }
    const stop = load(url, { begun, end: done })
    return () => {
      stop()
      // It took too long, or was given up for one more wanted, which its own never are
      if (!first.has(url)) return
      failed.add(url)
      // Not from within: the queue has not noted yet that it failed
      stopLater?.()
      stopLater = clock.after(0, ask)
    }
  }, clock)

  function ask() {
    const some: readonly Needs[] = running ? needs.map(({ by, thumb }) => ({ by, thumb })) : needs
    const order = orderOf(some, way, (url) => failed.has(url), strip)
    first = new Set(order.first)
    queue.want(order.first, order.then, !stopStaying && !running?.isRushing)
    const now = new Set([...some.flatMap(({ thumb, preview }) => [thumb ?? [], preview ?? []].flat()), ...strip])
    // Not before the queue knows what is wanted now: each lets another start
    for (const url of wanted) {
      if (now.has(url)) continue
      queue.drop(url)
      failed.delete(url)
    }
    wanted = now
  }

  /** Looks again once the strip may have stayed long enough. */
  const watchStrip = (ms: number) =>
    clock.after(ms, () => {
      if (!running) return
      const left = running.movedAt + staying - clock.now()
      if (left > 0) {
        running.stop = watchStrip(left)
        return
      }
      running = undefined
      ask()
    })

  function arrive() {
    running?.stop()
    running = undefined
  }

  return {
    need(some, moved, small = []) {
      needs = some
      strip = small
      if (moved) {
        way = moved
        const now = clock.now()
        const isPassing = now - movedAt < passing
        movedAt = now
        stopStaying?.()
        stopStaying = isPassing
          ? clock.after(staying, () => {
              stopStaying = undefined
              ask()
            })
          : undefined
      }
      ask()
    },
    run(isRushing, isOther) {
      if (!running && !isOther) return
      const isChange = running?.isRushing !== isRushing
      running = { movedAt: clock.now(), isRushing, stop: running?.stop ?? watchStrip(staying) }
      if (isChange) ask()
    },
    arrive,
    stop() {
      arrive()
      stopStaying?.()
      stopStaying = undefined
      movedAt = -Infinity
      needs = []
      strip = []
      wanted = new Set()
      first = new Set()
      queue.stop()
      stopLater?.()
      stopLater = undefined
      failed.clear()
    },
  }
}
