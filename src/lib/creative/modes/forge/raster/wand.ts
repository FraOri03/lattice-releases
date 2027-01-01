import { blur, newMask, trim, type MaskRegion } from './mask'
import type { PixelSource } from './pixelSource'

/**
 * Selecting by colour (28.2): the magic wand, colour range, and quick
 * selection.
 *
 * Tolerance is in 8-bit levels (0..255) whatever the document's depth, as
 * the reference editors state it, and a pixel matches when **every** channel
 * — alpha included — is within it of the sampled colour: transparent pixels
 * are not a colour, and a wand on an empty area selects the empty area.
 */

export interface WandOptions {
  /** 0..255. */
  tolerance: number
  /** Only pixels connected to the seed (a flood fill), or every matching pixel in the picture. */
  contiguous: boolean
  antialias: boolean
}

export const DEFAULT_WAND: WandOptions = { tolerance: 32, contiguous: true, antialias: true }

function matches(px: Float32Array, seed: Float32Array, tol: number): boolean {
  return Math.abs(px[0] - seed[0]) <= tol && Math.abs(px[1] - seed[1]) <= tol && Math.abs(px[2] - seed[2]) <= tol && Math.abs(px[3] - seed[3]) <= tol
}

/** Spans of selected pixels, row by row, and their bounds — what a fill produces before it is a mask. */
interface Spans {
  rows: Map<number, number[]>
  x0: number
  y0: number
  x1: number
  y1: number
}

function spansToMask(spans: Spans, antialias: boolean): MaskRegion {
  if (!Number.isFinite(spans.x0)) return newMask({ x: 0, y: 0, width: 0, height: 0 })
  const rect = { x: spans.x0, y: spans.y0, width: spans.x1 - spans.x0 + 1, height: spans.y1 - spans.y0 + 1 }
  const m = newMask(rect)
  for (const [y, list] of spans.rows) {
    for (let i = 0; i < list.length; i += 2) {
      const row = (y - rect.y) * rect.width
      for (let x = list[i]; x <= list[i + 1]; x++) m.data[row + x - rect.x] = 1
    }
  }
  if (!antialias) return m
  // a soft step at the edge rather than a stair: half a pixel of blur, the inside kept whole
  const soft = blur(m, 0.5)
  const out = newMask(soft.rect)
  for (let y = 0; y < soft.rect.height; y++) {
    for (let x = 0; x < soft.rect.width; x++) {
      const gx = soft.rect.x + x
      const gy = soft.rect.y + y
      const inner = gx >= rect.x && gy >= rect.y && gx < rect.x + rect.width && gy < rect.y + rect.height ? m.data[(gy - rect.y) * rect.width + gx - rect.x] : 0
      out.data[y * soft.rect.width + x] = Math.max(inner, Math.min(1, soft.data[y * soft.rect.width + x] * 1.5))
    }
  }
  return trim(out)
}

/**
 * A flood fill from seed pixels, by spans: each row segment of matching
 * pixels is filled at once and the rows above and below are scanned for the
 * segments that touch it. A visited bitmap keeps every pixel to one test.
 */
function floodFrom(src: PixelSource, seeds: readonly { x: number; y: number }[], accept: (px: Float32Array) => boolean): Spans {
  const w = src.width
  const h = src.height
  const visited = new Uint8Array(Math.ceil((w * h) / 8))
  const seen = (x: number, y: number) => (visited[(y * w + x) >> 3] >> ((y * w + x) & 7)) & 1
  const mark = (x: number, y: number) => {
    visited[(y * w + x) >> 3] |= 1 << ((y * w + x) & 7)
  }
  const px = new Float32Array(4)
  const ok = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h || seen(x, y)) return false
    if (!src.get(x, y, px)) return false
    return accept(px)
  }
  const spans: Spans = { rows: new Map(), x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  const stack: number[] = []
  for (const s of seeds) stack.push(Math.round(s.x), Math.round(s.y))
  while (stack.length) {
    const y = stack.pop() as number
    const x = stack.pop() as number
    if (!ok(x, y)) continue
    let l = x
    let r = x
    while (ok(l - 1, y)) l--
    while (ok(r + 1, y)) r++
    for (let i = l; i <= r; i++) mark(i, y)
    let row = spans.rows.get(y)
    if (!row) spans.rows.set(y, (row = []))
    row.push(l, r)
    if (l < spans.x0) spans.x0 = l
    if (r > spans.x1) spans.x1 = r
    if (y < spans.y0) spans.y0 = y
    if (y > spans.y1) spans.y1 = y
    for (const ny of [y - 1, y + 1]) {
      if (ny < 0 || ny >= h) continue
      let i = l
      while (i <= r) {
        if (ok(i, ny)) {
          stack.push(i, ny)
          // skip the rest of this run: the fill from `i` covers it
          while (i <= r && ok(i, ny)) i++
        }
        i++
      }
    }
  }
  return spans
}

/** The magic wand: pixels like the one clicked, connected to it or anywhere. */
export function magicWand(src: PixelSource, x: number, y: number, options: WandOptions = DEFAULT_WAND): MaskRegion {
  const seed = new Float32Array(4)
  if (!src.get(Math.floor(x), Math.floor(y), seed)) return newMask({ x: 0, y: 0, width: 0, height: 0 })
  const tol = Math.max(0, options.tolerance) / 255 + 1e-6
  const accept = (px: Float32Array) => matches(px, seed, tol)
  if (options.contiguous) return spansToMask(floodFrom(src, [{ x: Math.floor(x), y: Math.floor(y) }], accept), options.antialias)
  const spans: Spans = { rows: new Map(), x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  const px = new Float32Array(4)
  for (let yy = 0; yy < src.height; yy++) {
    let start = -1
    for (let xx = 0; xx <= src.width; xx++) {
      const hit = xx < src.width && src.get(xx, yy, px) && accept(px)
      if (hit && start < 0) start = xx
      if (!hit && start >= 0) {
        let row = spans.rows.get(yy)
        if (!row) spans.rows.set(yy, (row = []))
        row.push(start, xx - 1)
        spans.x0 = Math.min(spans.x0, start)
        spans.x1 = Math.max(spans.x1, xx - 1)
        spans.y0 = Math.min(spans.y0, yy)
        spans.y1 = Math.max(spans.y1, yy)
        start = -1
      }
    }
  }
  return spansToMask(spans, options.antialias)
}

/**
 * Colour range: every pixel by how close it is to a colour, softly — 1 at the
 * colour, falling to 0 at `fuzziness` levels away (by the largest channel
 * difference) — over the whole picture or `within` a rectangle.
 */
export function colorRange(src: PixelSource, color: readonly number[], fuzziness: number, within?: { x: number; y: number; width: number; height: number }): MaskRegion {
  const rect = within ?? { x: 0, y: 0, width: src.width, height: src.height }
  const m = newMask(rect)
  const fuzz = Math.max(1, fuzziness) / 255
  const px = new Float32Array(4)
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      if (!src.get(rect.x + x, rect.y + y, px) || px[3] <= 0) continue
      const d = Math.max(Math.abs(px[0] - color[0]), Math.abs(px[1] - color[1]), Math.abs(px[2] - color[2]))
      const v = 1 - d / fuzz
      if (v > 0) m.data[y * rect.width + x] = v * px[3]
    }
  }
  return trim(m)
}

/**
 * Quick selection: the region a brush stroke paints over, grown to the
 * pixels connected to it whose colour lies within the brushed colours'
 * spread. It is region growing from what the brush taught it — not the
 * learned edge segmentation of the reference editors' tool, which this
 * phase does not attempt, and docs/architecture/forge.md says so.
 */
export function quickSelect(src: PixelSource, points: readonly { x: number; y: number }[], radius: number): MaskRegion {
  const samples: number[][] = []
  const px = new Float32Array(4)
  const r = Math.max(1, Math.round(radius))
  for (const p of points) {
    for (let dy = -r; dy <= r; dy += Math.max(1, r >> 2)) {
      for (let dx = -r; dx <= r; dx += Math.max(1, r >> 2)) {
        if (dx * dx + dy * dy > r * r) continue
        if (src.get(Math.round(p.x + dx), Math.round(p.y + dy), px)) samples.push([px[0], px[1], px[2], px[3]])
      }
    }
  }
  if (!samples.length) return newMask({ x: 0, y: 0, width: 0, height: 0 })
  const mean = [0, 0, 0, 0]
  for (const s of samples) for (let c = 0; c < 4; c++) mean[c] += s[c] / samples.length
  const spread = [0, 0, 0, 0]
  for (const s of samples) for (let c = 0; c < 4; c++) spread[c] = Math.max(spread[c], Math.abs(s[c] - mean[c]))
  const tol = spread.map((v) => v + 12 / 255)
  const accept = (p: Float32Array) => Math.abs(p[0] - mean[0]) <= tol[0] && Math.abs(p[1] - mean[1]) <= tol[1] && Math.abs(p[2] - mean[2]) <= tol[2] && Math.abs(p[3] - mean[3]) <= tol[3]
  return spansToMask(floodFrom(src, points, accept), true)
}
