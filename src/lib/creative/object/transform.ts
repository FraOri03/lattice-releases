/**
 * The one transform model (25.4).
 *
 * A 2-D affine transform as six numbers, in the order SVG, Canvas 2D and
 * `DOMMatrix` all use:
 *
 * ```
 *   [ a c e ]        x' = a·x + c·y + e
 *   [ b d f ]        y' = b·x + d·y + f
 *   [ 0 0 1 ]
 * ```
 *
 * Six numbers rather than a 3×3 array, and this order rather than a friendlier
 * `{ translate, rotate, scale }`, for the reason #140 gives: the representation
 * is chosen for numerical stability under repeated composition, not for
 * readability of the serialised form. A drag is hundreds of compositions; a
 * TRS record has to be decomposed and recomposed at each one, and decomposition
 * of a sheared matrix is not unique. Composition of the matrix form is eight
 * multiplies and loses nothing.
 *
 * The rule that matters more than the representation: **every domain uses this
 * one**. Four environments with four rotation conventions is not four bugs, it
 * is a bug per pair of environments that ever exchange an object — which, in a
 * suite whose entire premise is that content moves between the four, is all of
 * them.
 *
 * ## Composition order
 *
 * `compose(parent, child)` reads left to right as "parent space, then child":
 * the result maps child-local coordinates into parent space. That makes
 * `worldOf(...ancestors, local)` a left fold, and it matches the order the
 * hierarchy is walked in. It is the *opposite* of writing `child × parent`,
 * and it is written down here because getting it backwards produces a picture
 * that looks plausible and is wrong.
 */

/** `[a, b, c, d, e, f]` — see the module comment for the layout. */
export type Matrix = readonly [number, number, number, number, number, number]

export interface Point {
  x: number
  y: number
}

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

export function translation(tx: number, ty: number): Matrix {
  return [1, 0, 0, 1, tx, ty]
}

export function scaling(sx: number, sy: number = sx): Matrix {
  return [sx, 0, 0, sy, 0, 0]
}

/** Rotation by `radians`, counter-clockwise in a y-down document space. */
export function rotation(radians: number): Matrix {
  const c = Math.cos(radians)
  const s = Math.sin(radians)
  return [c, s, -s, c, 0, 0]
}

/** `m ∘ n`: apply `n` first, then `m`. See "composition order" above. */
export function compose(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ]
}

/** Compose a chain, outermost first. `composeAll()` is the identity. */
export function composeAll(...ms: Matrix[]): Matrix {
  return ms.reduce<Matrix>((acc, m) => compose(acc, m), IDENTITY)
}

export function determinant(m: Matrix): number {
  return m[0] * m[3] - m[1] * m[2]
}

/**
 * The inverse, or `null` for a singular matrix.
 *
 * `null` rather than a throw because a degenerate transform is a thing a user
 * can produce — scale a group to zero width — and the caller that needs the
 * inverse (hit-testing a screen point into a collapsed object) has a correct
 * answer for it: nothing is hit.
 */
export function invert(m: Matrix): Matrix | null {
  const det = determinant(m)
  if (det === 0 || !Number.isFinite(det)) return null
  const id = 1 / det
  return [
    m[3] * id,
    -m[1] * id,
    -m[2] * id,
    m[0] * id,
    (m[2] * m[5] - m[3] * m[4]) * id,
    (m[1] * m[4] - m[0] * m[5]) * id,
  ]
}

export function applyToPoint(m: Matrix, p: Point): Point {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] }
}

/** A vector, i.e. a point with the translation left out. */
export function applyToVector(m: Matrix, p: Point): Point {
  return { x: m[0] * p.x + m[2] * p.y, y: m[1] * p.x + m[3] * p.y }
}

/** Are two matrices equal within `epsilon`? Float composition never is exactly. */
export function matrixEquals(a: Matrix, b: Matrix, epsilon = 1e-9): boolean {
  for (let i = 0; i < 6; i++) {
    if (Math.abs(a[i] - b[i]) > epsilon) return false
  }
  return true
}

/**
 * Translation, rotation, scale and skew, for an inspector to show and a person
 * to type into.
 *
 * Decomposition is lossy for a general matrix and this one is documented as a
 * *readout*, never as storage. The inspector shows it; editing a field rebuilds
 * a matrix from the whole readout rather than patching the stored one, so a
 * round trip through the panel does not accumulate drift.
 */
export interface TransformReadout {
  x: number
  y: number
  rotation: number
  scaleX: number
  scaleY: number
  skewX: number
}

export function decompose(m: Matrix): TransformReadout {
  const [a, b, c, d, e, f] = m
  const scaleX = Math.hypot(a, b)
  const det = determinant(m)
  // A negative determinant is a flip; it is attributed to scaleY so that
  // rotation stays in (-π, π] instead of jumping by π when an object is mirrored
  const scaleY = scaleX === 0 ? 0 : det / scaleX
  const rot = Math.atan2(b, a)
  const skewX = scaleX === 0 ? 0 : (a * c + b * d) / (scaleX * scaleX)
  return { x: e, y: f, rotation: rot, scaleX, scaleY, skewX }
}

export function recompose(t: TransformReadout): Matrix {
  const cos = Math.cos(t.rotation)
  const sin = Math.sin(t.rotation)
  const rotateScale: Matrix = [cos * t.scaleX, sin * t.scaleX, -sin * t.scaleY, cos * t.scaleY, t.x, t.y]
  return t.skewX === 0 ? rotateScale : compose(rotateScale, [1, 0, t.skewX, 1, 0, 0])
}

/**
 * Shear: `x' = x + kx·y`, `y' = y + ky·x` (26.2). `shearing(Math.tan(a), 0)`
 * leans vertical lines by the angle `a`, which is what a shear field means.
 */
export function shearing(kx: number, ky = 0): Matrix {
  return [1, ky, kx, 1, 0, 0]
}

/** Reflection across the vertical axis (`'x'` flips left and right) or the horizontal one. */
export function reflection(axis: 'x' | 'y'): Matrix {
  return axis === 'x' ? [-1, 0, 0, 1, 0, 0] : [1, 0, 0, -1, 0, 0]
}

/**
 * `m` performed about `p` instead of about the origin: move `p` to the origin,
 * apply `m`, move back. How every "rotate about the reference point" is
 * written, so the pivot is one argument rather than two translations someone
 * can put in the wrong order.
 */
export function about(m: Matrix, p: Point): Matrix {
  return compose(translation(p.x, p.y), compose(m, translation(-p.x, -p.y)))
}

/** `m` with its translation removed. */
export function linearPart(m: Matrix): Matrix {
  return [m[0], m[1], m[2], m[3], 0, 0]
}
