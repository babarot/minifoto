/**
 * How a language writes dates and times. What a photo has is the time a clock
 * on the wall showed, kept as if it were UTC, so everything is written in UTC.
 */
export function formatsOf(locale: string) {
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' })
  const moment = format({ dateStyle: 'long', timeStyle: 'short' })
  const date = format({ month: 'long', day: 'numeric' })
  const time = format({ timeStyle: 'short' })
  const year = format({ year: 'numeric' })
  const weekday = format({ weekday: 'long' })
  const clock = (seconds: number) => {
    const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60]
    const two = (n: number) => String(n).padStart(2, '0')
    return `${hours > 0 ? `${hours}:${two(minutes)}` : minutes}:${two(seconds % 60)}`
  }
  return {
    /** The date and the time a photo was taken. */
    moment: (taken: number) => moment.format(taken),
    /** The same in parts. */
    parts: (taken: number) => ({ date: date.format(taken), weekday: weekday.format(taken), time: time.format(taken) }),
    /** A day of a month such as 2041-06. */
    day(month: string, day: number) {
      const at = Date.parse(`${month}-01T00:00Z`) + (day - 1) * 86_400_000
      return { date: date.format(at), weekday: weekday.format(at), year: year.format(at) }
    },
    /** How long a video is, as 1:05 or 1:02:05. */
    length: (ms: number) => clock(Math.max(1, Math.round(ms / 1000))),
    /** How far into it a moment is, which begins with 0:00. */
    position: (ms: number) => clock(Math.floor(ms / 1000)),
  }
}
