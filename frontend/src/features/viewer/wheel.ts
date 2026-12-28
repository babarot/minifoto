// A trackpad tells of two fingers that go across by a wheel, which turns on
// for a while after they are gone.

/** How far a wheel turns before it goes on, in pixels. */
const enough = 50
/** For how long it does nothing after that, in milliseconds, and how much longer with everything that still comes. */
const pause = 350
const more = 60
/** Less than this is no turn any more. */
const least = 4

/** Goes on by one photo for one swipe across. by is how far the wheel turned, and time is that of the event. */
export function createWheel(step: (by: 1 | -1) => void) {
  let turned = 0
  let until = -Infinity
  /** Does nothing until the wheel is still, which was turned for something else. */
  function rest(time: number) {
    turned = 0
    until = Math.max(until, time + pause)
  }
  function turn({ x, y }: { x: number; y: number }, time: number) {
    if (time < until) {
      if (Math.abs(x) > least) until = Math.max(until, time + more)
      return
    }
    // Fingers that go up or down are never quite straight
    if (Math.abs(y) > Math.abs(x)) return
    turned += x
    if (Math.abs(turned) <= enough) return
    step(turned > 0 ? 1 : -1)
    rest(time)
  }
  return { turn, rest }
}
