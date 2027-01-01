/**
 * Real roots of low-degree polynomials (26.1).
 *
 * Every exact geometric question the Trace engine answers — tight bounds, the
 * winding of a point, where a curve crosses a line, where two curves meet —
 * reduces to "where is this cubic or quadratic zero". Getting that wrong does
 * not produce an error; it produces a hit test that misses at one zoom, a
 * bounding box that clips a stroke, a fill that leaks through a hole. So the
 * solvers are written for the cases that break the textbook formulas:
 *
 *  - **a vanishing leading coefficient.** A cubic Bézier whose control points
 *    make it a quadratic or a line is common (every straight segment is one),
 *    and dividing by a leading coefficient of 1e-17 gives roots at 1e16.
 *  - **catastrophic cancellation** in `-b ± √disc`, which the stable
 *    quadratic formula avoids by never subtracting two near-equal numbers.
 *  - **a cubic whose closed form loses digits**, which one or two Newton steps
 *    on the original polynomial recover.
 *
 * Roots are returned sorted and de-duplicated within a small tolerance, so a
 * double root arrives once — callers that care about tangency ask the
 * derivative, not the count.
 */

const EPS = 1e-12

/** Roots of `a·x + b`. */
export function solveLinear(a: number, b: number): number[] {
  if (Math.abs(a) < EPS) return []
  return [-b / a]
}

/**
 * Roots of `a·x² + b·x + c`, stable against cancellation.
 *
 * The leading coefficient is judged *relative* to the others: `1e-14·x² + x`
 * is a line for any purpose a curve has, and treating it as a quadratic puts
 * a second root somewhere near 1e14.
 */
export function solveQuadratic(a: number, b: number, c: number): number[] {
  const scaleRef = Math.max(Math.abs(a), Math.abs(b), Math.abs(c))
  if (scaleRef === 0) return []
  if (Math.abs(a) <= EPS * scaleRef) return solveLinear(b, c)
  const disc = b * b - 4 * a * c
  if (disc < -EPS * scaleRef * scaleRef) return []
  if (disc <= EPS * scaleRef * scaleRef) return [-b / (2 * a)]
  const sq = Math.sqrt(disc)
  const q = -0.5 * (b + (b < 0 ? -sq : sq))
  const r1 = q / a
  const r2 = c / q
  return r1 < r2 ? [r1, r2] : [r2, r1]
}

/** Polish a root of `a·x³ + b·x² + c·x + d` with Newton steps on the original form. */
function polishCubic(a: number, b: number, c: number, d: number, x: number): number {
  let r = x
  for (let i = 0; i < 4; i++) {
    const f = ((a * r + b) * r + c) * r + d
    const df = (3 * a * r + 2 * b) * r + c
    if (df === 0) break
    const next = r - f / df
    if (!Number.isFinite(next) || Math.abs(next - r) <= 1e-15 * Math.max(1, Math.abs(r))) {
      if (Number.isFinite(next)) r = next
      break
    }
    r = next
  }
  return r
}

/**
 * Real roots of `a·x³ + b·x² + c·x + d`.
 *
 * Cardano on the depressed cubic, with the trigonometric branch for three real
 * roots, followed by Newton polishing. Degenerates to the quadratic solver when
 * the cubic term is negligible *relative to the others* — the same rule as
 * above, for the same reason.
 */
export function solveCubic(a: number, b: number, c: number, d: number): number[] {
  const scaleRef = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d))
  if (scaleRef === 0) return []
  if (Math.abs(a) <= EPS * scaleRef) return solveQuadratic(b, c, d)

  // normalise to a monic cubic x³ + A x² + B x + C
  const A = b / a
  const B = c / a
  const C = d / a
  // depressed: t³ + p t + q, with x = t - A/3
  const A3 = A / 3
  const p = B - A * A3
  const q = (2 * A * A * A) / 27 - (A * B) / 3 + C
  const disc = (q * q) / 4 + (p * p * p) / 27

  let roots: number[]
  if (Math.abs(disc) < 1e-14 * Math.max(1, Math.abs(q * q))) {
    // a double root and a single root (or a triple root when p = q = 0)
    const u = Math.cbrt(-q / 2)
    roots = [2 * u - A3, -u - A3]
  } else if (disc > 0) {
    const sq = Math.sqrt(disc)
    const u = Math.cbrt(-q / 2 + sq)
    const v = Math.cbrt(-q / 2 - sq)
    roots = [u + v - A3]
  } else {
    // three distinct real roots
    const r = Math.sqrt(-p / 3)
    const phi = Math.acos(Math.max(-1, Math.min(1, (-q / 2) / (r * r * r))))
    roots = [
      2 * r * Math.cos(phi / 3) - A3,
      2 * r * Math.cos((phi + 2 * Math.PI) / 3) - A3,
      2 * r * Math.cos((phi + 4 * Math.PI) / 3) - A3,
    ]
  }
  return dedupe(roots.map((x) => polishCubic(a, b, c, d, x)))
}

function dedupe(values: number[]): number[] {
  const sorted = values.filter(Number.isFinite).sort((x, y) => x - y)
  const out: number[] = []
  for (const v of sorted) {
    if (!out.length || Math.abs(v - out[out.length - 1]) > 1e-10) out.push(v)
  }
  return out
}

/**
 * The roots that lie in the closed unit interval, snapped onto its ends when
 * they are within `slack` of them. Curve parameters live in [0, 1], and a root
 * at -1e-13 is a root at 0 that rounding moved.
 */
export function inUnitInterval(roots: readonly number[], slack = 1e-9): number[] {
  const out: number[] = []
  for (const r of roots) {
    if (r < -slack || r > 1 + slack) continue
    const t = r < 0 ? 0 : r > 1 ? 1 : r
    if (!out.length || Math.abs(t - out[out.length - 1]) > 1e-10) out.push(t)
  }
  return out
}

/**
 * The root of a function known to change sign on `[lo, hi]`, by bisection
 * accelerated with the secant step (Illinois variant). Used where a monotone
 * piece of a curve has to be inverted, and where Newton could leave the piece.
 */
export function bracketRoot(
  f: (x: number) => number,
  lo: number,
  hi: number,
  tolerance = 1e-12,
  maxIterations = 80,
): number {
  let a = lo
  let b = hi
  let fa = f(a)
  let fb = f(b)
  if (fa === 0) return a
  if (fb === 0) return b
  if (fa * fb > 0) return Math.abs(fa) < Math.abs(fb) ? a : b
  let side = 0
  let c = a
  for (let i = 0; i < maxIterations; i++) {
    c = (fa * b - fb * a) / (fa - fb)
    if (!(c > Math.min(a, b) && c < Math.max(a, b))) c = (a + b) / 2
    const fc = f(c)
    if (Math.abs(b - a) < tolerance || fc === 0) return c
    if (fc * fb > 0) {
      b = c
      fb = fc
      if (side === -1) fa /= 2
      side = -1
    } else {
      a = c
      fa = fc
      if (side === 1) fb /= 2
      side = 1
    }
  }
  return c
}
