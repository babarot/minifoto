import type { Month } from './layout'

// Lists for the tests of this folder. No photo stands behind them.

/** The byte of the skeleton for a width divided by a height. */
export const byteOf = (ratio: number) => Math.round(64 * Math.log2(ratio)) + 128

const shapes = [3 / 2, 2 / 3, 4 / 3, 3 / 4, 16 / 9, 9 / 16].map(byteOf)

/** The same numbers from 0 to 1 every time. */
export function numbers(seed = 7) {
  let now = seed
  return () => (now = (now * 1103515245 + 12345) & 0x7fffffff) / 0x80000000
}

/** A month with these days, all of its photos in one shape or in those given in turn. */
export function month(name: string, days: [day: number, count: number][], bytes: number[] = [128], version = name): Month {
  const count = days.reduce((sum, [, n]) => sum + n, 0)
  return { month: name, version, days, ratios: Uint8Array.from({ length: count }, (_, i) => bytes[i % bytes.length] ?? 128) }
}

/** The months as in a list that does not say which day a photo is of. */
export const withoutDays = (months: readonly Month[]): Month[] => months.map((m) => ({ ...m, days: [] }))

/**
 * About count photos over a number of days, the latest first. Many of the
 * days have no photos, and a few have very many.
 */
export function madeUp(count: number, days: number, bytes: number[] = shapes): Month[] {
  const random = numbers()
  const weights = Array.from({ length: days }, () => (random() < 0.45 ? 0 : random() ** 5 * 300 + 1))
  const sum = weights.reduce((a, b) => a + b, 0)
  const found = new Map<string, [number, number][]>()
  let left = count
  weights.forEach((weight, i) => {
    const n = i === days - 1 ? left : Math.min(left, Math.round((weight / sum) * count))
    if (n === 0) return
    left -= n
    const date = new Date(Date.UTC(2041, 5, 20) - i * 86_400_000).toISOString()
    const name = date.slice(0, 7)
    const list = found.get(name) ?? []
    found.set(name, [...list, [Number(date.slice(8, 10)), n]])
  })
  return [...found].map(([name, list]) => {
    const m = month(name, list)
    return { ...m, ratios: m.ratios.map(() => bytes[Math.floor(random() * bytes.length)] ?? 128) }
  })
}
