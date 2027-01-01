import type { Pt } from '../construction/geom.js'
import { movedPoints, Nearby, type Outline } from './outline.js'
import { mirrorOver, SAME, turnAbout, type Iso } from './primitives.js'

/**
 * How a drawing comes back on itself: by turning round its middle, by being
 * seen in a mirror, or both. Found on all of its outlines at once, then on
 * each alone, and made exact: one part is solved and the others are its
 * images.
 */
export interface Symmetry {
  centre: Pt
  /** It comes back every `turns`-th of a turn; 1 when it does not. */
  turns: number
  /** The axes it mirrors over, as angles; none when it does not. */
  axes: number[]
  /** How far it is from doing so exactly, over the diagonal. */
  miss: number
}

/** Past this many axes a shape is round, not symmetric. */
const ROUND = 40

export function symmetryOf(outlines: readonly Outline[], tol: number): Symmetry {
  let L = 0
  let cx = 0
  let cy = 0
  for (const o of outlines) {
    for (let i = 0; i < o.n; i++) {
      cx += o.x[i] * o.w[i]
      cy += o.y[i] * o.w[i]
    }
    L += o.length
  }
  const centre: Pt = [cx / L, cy / L]
  const none: Symmetry = { centre, turns: 1, axes: [], miss: 0 }
  const cell = Math.max(0.03, tol * 2)
  const near = new Nearby(outlines, cell)
  // enough points to know by, evenly over the whole drawing
  const pts: Pt[] = []
  const every = Math.max(1, Math.floor(outlines.reduce((n, o) => n + o.n, 0) / 220))
  let k = 0
  for (const o of outlines) for (let i = 0; i < o.n; i++) if (k++ % every === 0) pts.push([o.x[i], o.y[i]])

  const miss = (g: Iso): { mean: number; most: number } => {
    const c = Math.cos(g.angle)
    const s = Math.sin(g.angle)
    let sum = 0
    let most = 0
    for (const [x, y] of pts) {
      const px = (g.mirror ? c * x + s * y : c * x - s * y) + g.tx
      const py = (g.mirror ? s * x - c * y : s * x + c * y) + g.ty
      const d = near.nearest(px, py)?.distance ?? cell
      sum += d
      if (d > most) most = d
      if (sum > pts.length * tol * 1.5) return { mean: cell, most: cell }
    }
    return { mean: sum / pts.length, most }
  }
  const holds = (m: { mean: number; most: number }) => m.most <= tol * 1.5 && m.mean <= tol * 0.6

  let turns = 1
  let off = 0
  for (let n = 12; n >= 2; n--) {
    const m = miss(turnAbout(centre, (2 * Math.PI) / n))
    if (holds(m)) {
      turns = n
      off = m.mean
      break
    }
  }
  const STEPS = 90
  const at = (i: number) => (i * Math.PI) / STEPS
  const rough = Array.from({ length: STEPS }, (_, i) => miss(mirrorOver(centre, at(i))).mean)
  let axis: { angle: number; mean: number } | null = null
  let count = 0
  for (let i = 0; i < STEPS; i++) {
    if (rough[i] >= cell) continue
    if (rough[i] > rough[(i + 1) % STEPS] || rough[i] > rough[(i + STEPS - 1) % STEPS]) continue
    let lo = at(i - 1)
    let hi = at(i + 1)
    for (let r = 0; r < 14; r++) {
      const a = lo + (hi - lo) * 0.382
      const b = lo + (hi - lo) * 0.618
      if (miss(mirrorOver(centre, a)).mean < miss(mirrorOver(centre, b)).mean) hi = b
      else lo = a
    }
    let angle = squared((lo + hi) / 2)
    let m = miss(mirrorOver(centre, angle))
    if (!holds(m)) m = miss(mirrorOver(centre, (angle = (lo + hi) / 2)))
    if (!holds(m)) continue
    count++
    // upright first, when two are as good: it is the one somebody meant
    const upright = Math.abs(Math.cos(angle)) < 1e-9 ? 0.8 : 1
    if (!axis || m.mean * upright < axis.mean) axis = { angle, mean: m.mean * upright }
  }
  if (rough.filter((m) => m < tol * 0.6).length > ROUND) return { centre, turns: 2, axes: [Math.PI / 2, 0], miss: axis?.mean ?? off }
  if (!axis) return turns > 1 ? { ...none, turns, miss: off } : none
  // two axes make a turn between them
  if (turns === 1 && count > 1 && holds(miss(turnAbout(centre, Math.PI)))) turns = 2
  return { centre, turns, axes: Array.from({ length: turns }, (_, i) => axis.angle + (i * Math.PI) / turns), miss: axis.mean }
}

/** An axis almost upright, level or at 45° is that. */
function squared(a: number): number {
  const step = Math.PI / 4
  const near = Math.round(a / step) * step
  return Math.abs(a - near) < (2 * Math.PI) / 180 ? near : a
}

/** Every move that brings the drawing back on itself, itself first. */
export function movesOf(s: Symmetry): Iso[] {
  return [
    SAME,
    ...Array.from({ length: s.turns - 1 }, (_, k) => turnAbout(s.centre, (2 * Math.PI * (k + 1)) / s.turns)),
    ...s.axes.map((a) => mirrorOver(s.centre, a)),
  ]
}

/** Which outline each one becomes under a move; −1 where none matches. */
export function imagesUnder(outlines: readonly Outline[], g: Iso, tols: readonly number[]): number[] {
  const near = new Nearby(outlines, Math.max(0.03, Math.max(...tols) * 2))
  return outlines.map((o, me) => {
    const tol = tols[me]
    const pts = movedPoints(o, g)
    const votes = new Map<number, number>()
    for (const [x, y] of pts) {
      const n = near.nearest(x, y)
      if (n) votes.set(n.which, (votes.get(n.which) ?? 0) + 1)
    }
    const likely = [...votes].sort((a, b) => b[1] - a[1] || Number(b[0] === me) - Number(a[0] === me))
    for (const [which] of likely.slice(0, 3)) {
      if (outlines[which].closed !== o.closed || Math.abs(outlines[which].length - o.length) > o.length * 0.12 + tol * 4) continue
      if (pts.every(([x, y]) => (near.nearest(x, y, which)?.distance ?? Infinity) <= tol * 1.5)) return which
    }
    return -1
  })
}
