import type { Outline } from './outline.js'
import type { Symmetry } from './symmetry.js'

/**
 * How far from level a drawing stands that was meant to be level: a scan put
 * down a little crooked, a mark turned by a hair. Its long straight sides say
 * so, or, when it has none, its axis of symmetry.
 *
 * A drawing that leans on purpose leans by more than this looks for, and has
 * level sides besides.
 */

const QUARTER = Math.PI / 2
const DEG = Math.PI / 180
/** How near in direction sides are the same direction. */
const ALIKE = 0.8 * DEG

export function tiltOf(outlines: readonly Outline[], sym: Symmetry, most: number): number {
  const sides: { at: number; w: number }[] = []
  let length = 0
  for (const o of outlines) {
    length += o.length
    const k = o.n > 60 ? 2 : 1
    for (let i = 0; i < (o.closed ? o.n : o.n - k); i++) {
      const j = (i + k) % o.n
      const dx = o.x[j] - o.x[i]
      const dy = o.y[j] - o.y[i]
      const w = Math.hypot(dx, dy) / k
      if (w > 0) sides.push({ at: fold(Math.atan2(dy, dx)), w })
    }
  }
  const along = (at: number) => sides.reduce((s, e) => s + e.w * Math.max(0, 1 - Math.abs(fold(e.at - at)) / ALIKE), 0) / length
  let best = { at: 0, share: along(0) }
  for (let at = -most; at <= most; at += 0.1 * DEG) {
    const share = along(at)
    if (share > best.share + 0.02) best = { at, share }
  }
  if (best.share > 0.14) {
    // the middle of the directions that agree
    const near = sides.filter((e) => Math.abs(fold(e.at - best.at)) < ALIKE)
    const w = near.reduce((s, e) => s + e.w, 0)
    const at = best.at + near.reduce((s, e) => s + e.w * fold(e.at - best.at), 0) / Math.max(w, 1e-12)
    return Math.abs(at) <= most ? at : 0
  }
  const axis = sym.axes.map(fold).sort((a, b) => Math.abs(a) - Math.abs(b))[0]
  return axis !== undefined && Math.abs(axis) <= most ? axis : 0
}

/** A direction's distance from the nearest level or upright one. */
function fold(a: number): number {
  const t = ((a % QUARTER) + QUARTER) % QUARTER
  return t > QUARTER / 2 ? t - QUARTER : t
}
