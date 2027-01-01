import { applyToPoint, type Matrix } from '../../../object/transform'
import { anchorCount, segmentAt, segmentCount, type PathGeometry } from '../geometry/path'

/**
 * A path as the drawing commands every vector format speaks (26.12): move,
 * line, cubic, close — through a matrix. A segment whose handles both sit on
 * their anchors is a line, written as one.
 */

export type PathCmd =
  | { k: 'M'; x: number; y: number }
  | { k: 'L'; x: number; y: number }
  | { k: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { k: 'Z' }

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

export function pathCommands(geometry: PathGeometry, m: Matrix = IDENTITY): PathCmd[] {
  const out: PathCmd[] = []
  for (const sp of geometry.subpaths) {
    const n = anchorCount(sp)
    if (n === 0) continue
    const start = applyToPoint(m, { x: sp.pts[0], y: sp.pts[1] })
    out.push({ k: 'M', x: start.x, y: start.y })
    const count = segmentCount(sp)
    for (let i = 0; i < count; i++) {
      const s = segmentAt(sp, i)
      const line = s.x1 === s.x0 && s.y1 === s.y0 && s.x2 === s.x3 && s.y2 === s.y3
      const end = applyToPoint(m, { x: s.x3, y: s.y3 })
      if (line) {
        // a closing line back to the start is the close itself
        if (sp.closed && i === count - 1) continue
        out.push({ k: 'L', x: end.x, y: end.y })
      } else {
        const c1 = applyToPoint(m, { x: s.x1, y: s.y1 })
        const c2 = applyToPoint(m, { x: s.x2, y: s.y2 })
        out.push({ k: 'C', x1: c1.x, y1: c1.y, x2: c2.x, y2: c2.y, x: end.x, y: end.y })
      }
    }
    if (sp.closed) out.push({ k: 'Z' })
  }
  return out
}

/** A number for a text format: no exponent, at most four decimals. */
export function fmt(v: number): string {
  if (!Number.isFinite(v)) return '0'
  const r = Math.round(v * 10000) / 10000
  if (r === 0) return '0'
  return String(r)
}

/** SVG path data. */
export function svgPathData(cmds: readonly PathCmd[]): string {
  let d = ''
  for (const c of cmds) {
    if (c.k === 'M') d += `M${fmt(c.x)} ${fmt(c.y)}`
    else if (c.k === 'L') d += `L${fmt(c.x)} ${fmt(c.y)}`
    else if (c.k === 'C') d += `C${fmt(c.x1)} ${fmt(c.y1)} ${fmt(c.x2)} ${fmt(c.y2)} ${fmt(c.x)} ${fmt(c.y)}`
    else d += 'Z'
  }
  return d
}
