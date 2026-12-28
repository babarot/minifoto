import { thumbHashToAverageRGBA, thumbHashToRGBA } from 'thumbhash'

// A thumbhash is a few bytes that stand for a blurred picture. The server
// sends it in base64, and empty until there is a picture.

/** The bytes the header can take, which hold the average color. No thumbhash has less. */
const header = 6

function bytesOf(base64: string): Uint8Array | undefined {
  try {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    return bytes.length < header ? undefined : bytes
  } catch {
    return undefined
  }
}

/** The average color of a picture, for CSS. It is cheap enough for every frame of a scroll. */
export function averageColor(thumbhash: string): string | undefined {
  // Four letters of base64 are three bytes
  const bytes = bytesOf(thumbhash.slice(0, (header / 3) * 4))
  if (!bytes) return undefined
  const { r, g, b } = thumbHashToAverageRGBA(bytes)
  return `rgb(${[r, g, b].map((v) => Math.round(v * 255)).join(' ')})`
}

export type Blur = { width: number; height: number; pixels: Uint8ClampedArray<ArrayBuffer> }

/** The blurred picture, up to 32 pixels on its long side. */
export function blurOf(thumbhash: string): Blur | undefined {
  const bytes = bytesOf(thumbhash)
  if (!bytes) return undefined
  const { w, h, rgba } = thumbHashToRGBA(bytes)
  return { width: w, height: h, pixels: Uint8ClampedArray.from(rgba) }
}
