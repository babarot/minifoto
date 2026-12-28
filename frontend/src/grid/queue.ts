// Decides which pictures are read, and when. A browser has six connections
// to a server, and the list needs them too. When Immich does not answer, every
// picture holds one until it is given up, so there are only a few at once.

/** How much is read at once, and how long things take. The times are in milliseconds. */
export const limits = {
  /** Leaves two connections to the list, which photos/ reads by two requests at most. */
  atOnce: 4,
  /**
   * How long the first word of an answer may take. The server says none
   * before Immich does. It is twice as long after every failure of a
   * picture, up to the last.
   */
  firstWord: 4000,
  lastFirstWord: 32_000,
  /** How long an answer may take once it has begun, which is up to the connection. */
  wholeAnswer: 30_000,
  /** The wait after a failure, twice as long each time, up to the last. */
  firstPause: 2000,
  lastPause: 60_000,
}

/**
 * Starts to read the picture at a URL, and gives what stops it. It says when
 * an answer has begun, and at the end whether there is a picture.
 */
export type Load = (url: string, on: { begun(): void; end(ok: boolean): void }) => () => void

export type Clock = {
  now(): number
  /** Runs something later, and gives what stops it. */
  after(ms: number, run: () => void): () => void
}

export type Queue = {
  /**
   * Says which pictures are missing: those on the screen, and those near it,
   * each the most wanted first. Nothing is started while start is false.
   */
  want(onScreen: readonly string[], offScreen: readonly string[], start?: boolean): void
  /** Gives a picture up, whose photo is gone from the page. */
  drop(url: string): void
  /** Gives everything up, and forgets what failed. */
  stop(): void
}

export function createQueue(load: Load, clock: Clock): Queue {
  let onScreen: readonly string[] = []
  let offScreen: readonly string[] = []
  let mayStart = false
  /** What gives each one up that is being read. */
  const going = new Map<string, () => void>()
  const failures = new Map<string, { times: number; until: number }>()
  let stopWake: (() => void) | undefined

  function begin(url: string) {
    const times = failures.get(url)?.times ?? 0
    let isOver = false
    let stopLoad = () => {}
    const finish = () => {
      isOver = true
      stopWait()
      going.delete(url)
    }
    const giveUp = () => {
      finish()
      stopLoad()
    }
    const failed = () => {
      failures.set(url, { times: times + 1, until: clock.now() + Math.min(limits.firstPause * 2 ** times, limits.lastPause) })
      next()
    }
    const late = () => {
      giveUp()
      failed()
    }
    let stopWait = clock.after(Math.min(limits.firstWord * 2 ** times, limits.lastFirstWord), late)
    going.set(url, giveUp)
    stopLoad = load(url, {
      begun() {
        if (isOver) return
        stopWait()
        stopWait = clock.after(limits.wholeAnswer, late)
      },
      end(ok) {
        if (isOver) return
        finish()
        if (!ok) return failed()
        failures.delete(url)
        onScreen = onScreen.filter((other) => other !== url)
        offScreen = offScreen.filter((other) => other !== url)
        next()
      },
    })
  }

  /** Starts as many as may be started now. */
  function next() {
    stopWake?.()
    stopWake = undefined
    if (!mayStart) return
    const now = clock.now()
    let wake = Infinity
    const timesOf = (url: string) => failures.get(url)?.times ?? 0
    // Those that failed the least come first, or a few that always fail
    // would hold up all others. The sort keeps the order of equals
    const ready = (urls: readonly string[]) =>
      urls
        .filter((url) => {
          if (going.has(url)) return false
          const until = failures.get(url)?.until ?? 0
          if (until > now) wake = Math.min(wake, until)
          return until <= now
        })
        .toSorted((a, b) => timesOf(a) - timesOf(b))

    const needed = new Set(onScreen)
    for (const url of ready(onScreen)) {
      if (going.size >= limits.atOnce) {
        const other = [...going].find(([name]) => !needed.has(name))
        if (!other) break
        other[1]()
      }
      begin(url)
    }
    for (const url of ready(offScreen)) {
      if (going.size >= limits.atOnce) break
      begin(url)
    }
    // When there is no room, the next one to end looks again
    if (wake < Infinity) stopWake = clock.after(wake - now, next)
  }

  return {
    want(on, off, start = true) {
      onScreen = on
      offScreen = off
      mayStart = start
      next()
    },
    drop(url) {
      const giveUp = going.get(url)
      onScreen = onScreen.filter((other) => other !== url)
      offScreen = offScreen.filter((other) => other !== url)
      if (!giveUp) return
      giveUp()
      next()
    },
    stop() {
      mayStart = false
      stopWake?.()
      stopWake = undefined
      for (const giveUp of [...going.values()]) giveUp()
      failures.clear()
      onScreen = offScreen = []
    },
  }
}
