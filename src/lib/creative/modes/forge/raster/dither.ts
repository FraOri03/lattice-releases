import { TILE } from './tiles'

/**
 * Bit-depth conversion with dither (28.10).
 *
 * Rounding 16 bits to 8 turns a smooth ramp into steps: a gradient that rises
 * by a hundredth over a thousand pixels becomes ten flat bands, each a hundred
 * pixels wide, and the eye reads the edges. A **dither** adds a threshold that
 * varies from pixel to pixel before the value is cut, so a value between two
 * levels is the lower one at some pixels and the upper at others, in the
 * proportion that makes the *average* over a few pixels the true value. The
 * bands become a fine pattern whose mean is the ramp.
 *
 * The threshold is an 8 × 8 **ordered** (Bayer) matrix indexed by position in
 * the tile. A tile is 256 pixels, a multiple of eight, so the pattern is the
 * same in every tile and continues across their edges; and it is the same
 * pattern for the same pixels every time, so converting twice gives the same
 * bytes (an error-diffusion dither would give a smoother look, and would have
 * to carry its error from one tile to the next, in an order). Only colour is
 * dithered: alpha is rounded, as an edge's alpha is not a gradient anyone
 * looks at for banding, and a dithered alpha would speckle the edge of every
 * shape.
 */

/** The 8 × 8 Bayer matrix, values 0..63, built from the recursive definition. */
export const BAYER_8: Uint8Array = (() => {
  let m = [[0]]
  for (let size = 1; size < 8; size *= 2) {
    const next: number[][] = Array.from({ length: size * 2 }, () => new Array<number>(size * 2).fill(0))
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const v = m[y][x] * 4
        next[y][x] = v
        next[y][x + size] = v + 2
        next[y + size][x] = v + 3
        next[y + size][x + size] = v + 1
      }
    }
    m = next
  }
  const out = new Uint8Array(64)
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) out[y * 8 + x] = m[y][x]
  return out
})()

/**
 * 16 → 8 bits of one tile's pixels, dithered. `channels` is 4 (RGBA: alpha
 * rounded) or 1 (a mask or a channel: dithered, since a graduated mask bands
 * like a picture does).
 */
export function to8Dithered(px: Uint16Array, channels: 1 | 4): Uint8ClampedArray {
  const out = new Uint8ClampedArray(px.length)
  const pixels = px.length / channels
  for (let i = 0; i < pixels; i++) {
    const x = i % TILE
    const y = ((i / TILE) | 0) % TILE
    const threshold = (BAYER_8[(y & 7) * 8 + (x & 7)] + 0.5) / 64
    const o = i * channels
    for (let c = 0; c < channels; c++) {
      const v = px[o + c]
      out[o + c] = channels === 4 && c === 3 ? v / 257 : Math.min(255, Math.floor(v / 257 + threshold))
    }
  }
  return out
}
