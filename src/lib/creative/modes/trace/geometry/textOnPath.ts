import { compose, type Matrix } from '../../../object/transform'
import type { LayoutLine, PlacedGlyph, RichLayout } from '../../../services/richLayout'
import type { TextSpan } from '../../../services/richText'
import { flattenGeometry, type PathGeometry } from './path'

/**
 * Text set along a path (26.8), shared by every environment that sets type on
 * one: Trace's path text and, since 28.11, Forge's. A line the shared layout
 * laid out straight, its glyphs each placed on the path at the distance the
 * line put them.
 */

export interface PathTextOptions {
  /** The path, in the text's own space. */
  geometry: PathGeometry
  /** Where along the path the text may run, as fractions of its length. */
  start: number
  end: number
  /** Which part of the type touches the path. */
  align: 'baseline' | 'ascender' | 'descender' | 'center'
  /** On the other side of the path, running the other way. */
  flip: boolean
  /** Extra space between glyphs, in units — for tight curves. */
  spacing: number
  /** Distance of the type from the path, away from it positive. */
  offset: number
}

/** How a line maps onto a path, for carets and hit tests. */
export interface AlongPath {
  sampler: Sampler
  origin: number
  left: number
  lift: number
}

export interface Sampler {
  length: number
  at(s: number): { x: number; y: number; angle: number }
}

/** Arc length along a path's first subpath, flattened finely. */
export function pathSampler(geometry: PathGeometry, flip: boolean): Sampler | null {
  const lines = flattenGeometry({ subpaths: geometry.subpaths.slice(0, 1) }, 0.05)
  const line = lines[0]
  if (!line || line.pts.length < 4) return null
  let pts = line.pts.slice()
  if (line.closed) pts.push(pts[0], pts[1])
  if (flip) {
    const rev: number[] = []
    for (let i = pts.length - 2; i >= 0; i -= 2) rev.push(pts[i], pts[i + 1])
    pts = rev
  }
  const n = pts.length / 2
  const cum = new Float64Array(n)
  for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1])
  const length = cum[n - 1]
  return {
    length,
    at(s: number) {
      const t = Math.max(0, Math.min(length, s))
      let lo = 0
      let hi = n - 1
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1
        if (cum[mid] <= t) lo = mid
        else hi = mid
      }
      const seg = cum[hi] - cum[lo] || 1
      const f = (t - cum[lo]) / seg
      const x0 = pts[lo * 2]
      const y0 = pts[lo * 2 + 1]
      const x1 = pts[hi * 2]
      const y1 = pts[hi * 2 + 1]
      return { x: x0 + (x1 - x0) * f, y: y0 + (y1 - y0) * f, angle: Math.atan2(y1 - y0, x1 - x0) }
    },
  }
}

/** One line: a path text's paragraphs run on, as along any path. */
export function oneLine(content: readonly TextSpan[]): TextSpan[] {
  return content.map((s, i, all) => (s.insert === '\n' && i < all.length - 1 ? { ...s, insert: ' ' } : s))
}

export interface SetOnPath {
  /** Each glyph that fits, and font units (y up) to the text's space. */
  glyphs: { g: PlacedGlyph; m: Matrix }[]
  /** Where the line starts and which way it faces there. */
  frame: { line: LayoutLine; m: Matrix } | null
  overflow: boolean
  along?: AlongPath
}

/** A laid-out line (`mode: 'path'`) set along a path. */
export function setOnPath(layout: RichLayout, opts: PathTextOptions): SetOnPath {
  const sampler = pathSampler(opts.geometry, opts.flip)
  const line = layout.lines[0]
  const out: SetOnPath = { glyphs: [], frame: null, overflow: false }
  if (!sampler || !line) return out
  const from = opts.start * sampler.length
  const to = Math.max(from, opts.end * sampler.length)
  const span = to - from
  const width = line.width + opts.spacing * Math.max(0, line.glyphs.length - 1)
  // a paragraph's alignment places the line between the brackets
  const para = line.left < 0 ? (line.left === -line.width ? 'end' : 'center') : 'start'
  const origin = para === 'center' ? from + (span - width) / 2 : para === 'end' ? to - width : from
  const shift = opts.align === 'ascender' ? line.ascent : opts.align === 'descender' ? -line.descent : opts.align === 'center' ? (line.ascent - line.descent) / 2 : 0
  // up, off the path, is negative y in the layout's frame
  const lift = -opts.offset + shift
  let k = 0
  for (const g of line.glyphs) {
    const at = origin + (g.x - line.left) + g.advance / 2 + opts.spacing * k
    k++
    if (at < from - 1e-6 || at > to + 1e-6) {
      out.overflow = true
      continue
    }
    const p = sampler.at(at)
    // the glyph centred on its point of the path, its baseline lifted as aligned
    const local: Matrix = [g.sx, 0, 0, -g.sy, -g.advance / 2, g.y - line.baseline + lift]
    const onPath: Matrix = [Math.cos(p.angle), Math.sin(p.angle), -Math.sin(p.angle), Math.cos(p.angle), p.x, p.y]
    out.glyphs.push({ g, m: compose(onPath, local) })
  }
  const start = sampler.at(origin)
  out.frame = { line, m: [Math.cos(start.angle), Math.sin(start.angle), -Math.sin(start.angle), Math.cos(start.angle), start.x - line.left, start.y] }
  out.along = { sampler, origin, left: line.left, lift }
  return out
}

/** Where a caret x of the line falls on the path, and which way it faces. */
export function pointAlong(along: AlongPath, x: number): { x: number; y: number; angle: number } {
  return along.sampler.at(along.origin + (x - along.left))
}

/** The line's x nearest a point beside the path: what a click on path text means. */
export function alongAt(along: AlongPath, p: { x: number; y: number }): number {
  let best = 0
  let bestD = Infinity
  const steps = 400
  for (let k = 0; k <= steps; k++) {
    const at = (k / steps) * along.sampler.length
    const q = along.sampler.at(at)
    const d = Math.hypot(q.x - p.x, q.y - p.y)
    if (d < bestD) {
      bestD = d
      best = at
    }
  }
  return along.left + (best - along.origin)
}
