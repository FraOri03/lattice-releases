import { sorted, type Ease, type Key } from './animate.js'
import { MOST_POINTS, type Mask, type MaskPoint } from './look.js'
import { keysOf, POINT, settled, withKeys } from './properties.js'
import type { ClipDomain } from './types.js'

/**
 * Masks drawn point by point (30.8). Each number of each point is a property of
 * the clip like any other (`mask.p3.x`), so an outline moves by the same keys as
 * a place does. Adding a point or taking one away changes the names of the ones
 * after it: `repointed` writes them all again, at every key there is.
 */

export const pointNames = (count: number, only?: number): string[] =>
  Array.from({ length: count }, (_, i) => i).filter((i) => only === undefined || i === only).flatMap((i) => POINT.map((what) => `mask.p${i}.${what}`))

type Pt = readonly [number, number]
const mid = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
/** The four points of the stretch from a point to the next. */
const curveOf = (points: readonly MaskPoint[], i: number): [Pt, Pt, Pt, Pt] => {
  const [a, b] = [points[i], points[(i + 1) % points.length]]
  return [[a.x, a.y], [a.x + a.outX, a.y + a.outY], [b.x + b.inX, b.y + b.inY], [b.x, b.y]]
}

/** With a point more, part of the way along the stretch after the `i`-th: the outline stays as it was. */
export function withPoint(points: readonly MaskPoint[], i: number, t: number): MaskPoint[] {
  if (points.length >= MOST_POINTS) return [...points]
  const [a, b, c, d] = curveOf(points, i)
  const [ab, bc, cd] = [mid(a, b, t), mid(b, c, t), mid(c, d, t)]
  const [abc, bcd] = [mid(ab, bc, t), mid(bc, cd, t)]
  const p = mid(abc, bcd, t)
  const next = (i + 1) % points.length
  const out = points.map((q, j) => ({ ...q, ...(j === i ? { outX: ab[0] - a[0], outY: ab[1] - a[1] } : {}), ...(j === next ? { inX: cd[0] - d[0], inY: cd[1] - d[1] } : {}) }))
  out.splice(i + 1, 0, { x: p[0], y: p[1], inX: abc[0] - p[0], inY: abc[1] - p[1], outX: bcd[0] - p[0], outY: bcd[1] - p[1] })
  return out
}

/** The stretch of an outline nearest a place, how far along it and how far away. */
export function nearestOn(points: readonly MaskPoint[], x: number, y: number): { i: number; t: number; far: number } | null {
  let best: { i: number; t: number; far: number } | null = null
  points.forEach((_, i) => {
    const [a, b, c, d] = curveOf(points, i)
    for (let s = 1; s < 40; s++) {
      const t = s / 40
      const [ab, bc, cd] = [mid(a, b, t), mid(b, c, t), mid(c, d, t)]
      const p = mid(mid(ab, bc, t), mid(bc, cd, t), t)
      const far = Math.hypot(p[0] - x, p[1] - y)
      if (!best || far < best.far) best = { i, t, far }
    }
  })
  return best
}

/** Handles that make the outline round at a point, along the line between the ones beside it; or none, for a corner. */
export function roundedAt(points: readonly MaskPoint[], i: number, round: boolean): MaskPoint[] {
  const [a, b] = [points[(i + points.length - 1) % points.length], points[(i + 1) % points.length]]
  const [dx, dy] = round ? [(b.x - a.x) / 6, (b.y - a.y) / 6] : [0, 0]
  return points.map((p, j) => (j === i ? { ...p, inX: -dx || 0, inY: -dy || 0, outX: dx, outY: dy } : p))
}
export const isCorner = (p: MaskPoint): boolean => !p.inX && !p.inY && !p.outX && !p.outY

/** A clip with other points in its mask, whatever they do over time. */
export function repointed(d: ClipDomain, change: (points: readonly MaskPoint[]) => readonly MaskPoint[]): ClipDomain {
  const mask = d.mask
  if (!mask?.points) return d
  const points = change(mask.points)
  if (points.length < 3 || points === mask.points) return d
  const moments = new Map<number, Ease>()
  const before = pointNames(mask.points.length)
  for (const name of before) for (const k of keysOf(d, name)) moments.set(k.at, k.ease)
  let out: ClipDomain = before.reduce((o, name) => withKeys(o, name, []), d)
  out = { ...out, mask: { ...mask, points } }
  if (!moments.size) return out
  const at = [...moments].map(([k, ease]) => ({ k, ease, points: change(settled(d, k).mask!.points!) }))
  points.forEach((_, i) => {
    for (const what of POINT) {
      const keys: Key[] = at.map((m) => ({ at: m.k, v: m.points[i][what], ease: m.ease }))
      out = withKeys(out, `mask.p${i}.${what}`, sorted(keys))
    }
  })
  return out
}

/** The outline of a mask that is a shape by name, as points: to go on from. */
export function pointsOf(m: Mask): MaskPoint[] {
  if (m.points?.length) return [...m.points]
  const [w, h] = [m.width / 2, m.height / 2]
  const at = (x: number, y: number, dx = 0, dy = 0): MaskPoint => ({ x, y, inX: -dx || 0, inY: -dy || 0, outX: dx, outY: dy })
  if (m.shape === 'ellipse') {
    // as near a circle as four curves come
    const [a, b] = [w * 0.5523, h * 0.5523]
    return [at(0, -h, a, 0), at(w, 0, 0, b), at(0, h, -a, 0), at(-w, 0, 0, -b)]
  }
  return [at(-w, -h), at(w, -h), at(w, h), at(-w, h)]
}

