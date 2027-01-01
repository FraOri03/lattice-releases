/**
 * A monotone curve through control points (28.5, used again by 28.8's
 * Curves): Fritsch–Carlson cubic Hermite interpolation.
 *
 * Monotone on purpose. A natural cubic spline through points that rise
 * overshoots between them — dips below a point before the next, or rises past
 * it — and on a tone curve or a pressure curve that is a visible artefact: a
 * band of pixels darker than both neighbours, a stroke that thins as pressure
 * grows. Fritsch–Carlson limits each segment's tangents so the curve never
 * leaves the range of its two end points, which is what #166 asks for
 * ("Curves interpolation produces no overshoot artefacts").
 */

export interface CurvePoint {
  x: number
  y: number
}

export const IDENTITY_CURVE: readonly CurvePoint[] = [
  { x: 0, y: 0 },
  { x: 1, y: 1 },
]

/** Points sorted by x, duplicates of an x dropped (the later one kept), clamped to 0..1. */
export function normalizeCurve(points: readonly CurvePoint[]): CurvePoint[] {
  const sorted = [...points]
    .map((p) => ({ x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) }))
    .sort((a, b) => a.x - b.x)
  const out: CurvePoint[] = []
  for (const p of sorted) {
    if (out.length && Math.abs(out[out.length - 1].x - p.x) < 1e-6) out[out.length - 1] = p
    else out.push(p)
  }
  return out.length ? out : [...IDENTITY_CURVE]
}

/** The curve as a function of x. Outside the first and last points it is flat. */
export function monotoneCurve(points: readonly CurvePoint[]): (x: number) => number {
  const p = normalizeCurve(points)
  const n = p.length
  if (n === 1) return () => p[0].y
  const dx: number[] = []
  const slope: number[] = []
  for (let i = 0; i < n - 1; i++) {
    dx.push(p[i + 1].x - p[i].x)
    slope.push((p[i + 1].y - p[i].y) / (p[i + 1].x - p[i].x))
  }
  // initial tangents: the mean of the neighbouring slopes, zero at a local extremum
  const m: number[] = new Array(n)
  m[0] = slope[0]
  m[n - 1] = slope[n - 2]
  for (let i = 1; i < n - 1; i++) m[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2
  // Fritsch–Carlson: keep each segment's tangents inside the circle of radius 3
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      m[i] = 0
      m[i + 1] = 0
      continue
    }
    const a = m[i] / slope[i]
    const b = m[i + 1] / slope[i]
    const h = a * a + b * b
    if (h > 9) {
      const t = 3 / Math.sqrt(h)
      m[i] = t * a * slope[i]
      m[i + 1] = t * b * slope[i]
    }
  }
  return (x: number) => {
    if (x <= p[0].x) return p[0].y
    if (x >= p[n - 1].x) return p[n - 1].y
    let i = 0
    while (i < n - 2 && x > p[i + 1].x) i++
    const h = dx[i]
    const t = (x - p[i].x) / h
    const t2 = t * t
    const t3 = t2 * t
    const h00 = 2 * t3 - 3 * t2 + 1
    const h10 = t3 - 2 * t2 + t
    const h01 = -2 * t3 + 3 * t2
    const h11 = t3 - t2
    return h00 * p[i].y + h10 * h * m[i] + h01 * p[i + 1].y + h11 * h * m[i + 1]
  }
}

/** The curve sampled into a table of `size` entries over 0..1 — what a shader or a hot loop reads. */
export function curveTable(points: readonly CurvePoint[], size = 1024): Float32Array {
  const f = monotoneCurve(points)
  const out = new Float32Array(size)
  for (let i = 0; i < size; i++) out[i] = Math.min(1, Math.max(0, f(i / (size - 1))))
  return out
}

/** Read a table at x in 0..1, linearly. */
export function lookup(table: Float32Array, x: number): number {
  const f = Math.min(1, Math.max(0, x)) * (table.length - 1)
  const i = Math.floor(f)
  const j = Math.min(table.length - 1, i + 1)
  return table[i] + (table[j] - table[i]) * (f - i)
}
