import type { Pt } from '../construction/geom.js'
import type { VectorPath } from '../construction/items.js'
import { ellipseOffset, farthest, type EllipseShape } from './fit.js'
import type { Job } from './job.js'
import type { Outline } from './outline.js'
import { applyIso, movePrim, type ArcPrim, type Iso } from './primitives.js'
import type { Kept } from './types.js'
import type { Whole } from './work.js'

/**
 * One outline of a drawing while it is being geometrized: solved itself, a
 * whole circle or ellipse, or the image of another one.
 */

export const HALF = Math.PI / 2
export const DEG = Math.PI / 180

export interface Round {
  kind: 'circle' | 'ellipse'
  shape: EllipseShape
  s: 1 | -1
  limit: number
  kept: Set<Kept>
}

/** One outline: how it is rebuilt, or whose image it is. */
export interface Member {
  path: VectorPath
  outline: Outline | null
  /** The outline it is an image of, and how. */
  image: { of: number; move: Iso } | null
  job: Job | null
  round: Round | null
}

/** The whole circles and ellipses, images too, each where it stands. */
export function roundsOf(drawn: readonly Member[]): { i: number; shape: EllipseShape; w: number }[] {
  return drawn.flatMap((m, i) => {
    const r = (m.image ? drawn[m.image.of] : m).round
    if (!r) return []
    const [cx, cy] = m.image ? applyIso(m.image.move, r.shape.cx, r.shape.cy) : [r.shape.cx, r.shape.cy]
    return [{ i, shape: { ...r.shape, cx, cy }, w: Math.PI * (r.shape.rx + r.shape.ry) }]
  })
}

export const modulo = (v: number, m: number): number => ((v % m) + m) % m

/** A difference between two angles that repeat every `m`, the short way. */
export const halfTurn = (v: number, m: number): number => modulo(v + m / 2, m) - m / 2

export function wholeAt(drawn: readonly Member[], i: number): Whole | null {
  const m = drawn[i]
  if (!m.image) return m.job ? m.job.whole() : null
  const source = drawn[m.image.of].job
  return source ? movedWhole(source.whole(), m.image.move) : null
}

/** An outline's image, walked as the source is; a mirrored one the other way. */
export function movedWhole(w: Whole, g: Iso): Whole {
  const prims = w.prims.map((p) => movePrim(g, p))
  const joints = w.joints.map((j) => ({ smooth: j.smooth, at: applyIso(g, j.at[0], j.at[1]) }))
  const ends = w.ends ? (w.ends.map((e) => applyIso(g, e[0], e[1])) as [Pt, Pt]) : null
  if (!g.mirror) return { ...w, prims, joints, ends }
  const back = [...joints].reverse()
  return { closed: w.closed, prims: prims.reverse(), base: [...w.base].reverse(), joints: w.closed ? [...back.slice(1), back[0]] : back, ends: ends ? [ends[1], ends[0]] : null }
}

interface Family<T> {
  at: number
  members: T[]
}

/** Values that are one value drawn several times. `every`: they repeat, as angles do. */
export function clusters<T extends { at: number; w: number }>(list: readonly T[], tol: number | ((at: number) => number), every?: number): Family<T>[] {
  const out: (Family<T> & { w: number })[] = []
  for (const v of [...list].sort((a, b) => b.w - a.w)) {
    const apart = (f: Family<T>) => (every ? halfTurn(v.at - f.at, every) : v.at - f.at)
    const near = out.filter((f) => Math.abs(apart(f)) <= (typeof tol === 'number' ? tol : tol(f.at))).sort((a, b) => Math.abs(apart(a)) - Math.abs(apart(b)))[0]
    if (!near) out.push({ at: v.at, w: v.w, members: [v] })
    else {
      near.at += (apart(near) * v.w) / (near.w + v.w)
      near.w += v.w
      near.members.push(v)
    }
  }
  return out
}

export function roundOff(r: Round, shape: EllipseShape, o: Outline): number {
  if (r.kind === 'circle') return farthest(o, { kind: 'arc', cx: shape.cx, cy: shape.cy, r: shape.rx, s: 1 } satisfies ArcPrim, 0, o.n - 1)
  let most = 0
  for (let i = 0; i < o.n; i++) most = Math.max(most, ellipseOffset(shape, o.x[i], o.y[i]))
  return most
}

export function tryRound(r: Round, o: Outline, change: Partial<EllipseShape>, says: readonly Kept[]): boolean {
  const shape = { ...r.shape, ...change }
  // a dot is not nothing for being nearer to none of a module than to one
  if (!(shape.rx > 1e-6 && shape.ry > 1e-6) || !(roundOff(r, shape, o) <= r.limit)) return false
  r.shape = shape
  for (const s of says) r.kept.add(s)
  return true
}
