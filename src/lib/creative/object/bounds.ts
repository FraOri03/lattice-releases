import { applyToPoint, type Matrix } from './transform.js'

/**
 * Bounds (25.4) — two of them, deliberately.
 *
 * **Geometric bounds** are what the object *is*: the extent of its path, its
 * pixels, its frame, its clip. **Rendered bounds** are what it *paints*: the
 * geometric bounds grown by everything that escapes them — a stroke centred on
 * the path, a drop shadow, a blur, a glow.
 *
 * Keeping one number for both is the mistake that produces the two symptoms
 * every drawing tool has had at some point: a selection rectangle that cuts
 * through the object's own shadow, and a canvas that leaves a smear behind
 * when you drag a blurred object, because the region it repainted was the
 * geometry rather than the paint. Selection, snapping and alignment use the
 * geometric box; damage, culling and export use the rendered one.
 *
 * Invalidation runs **up** the hierarchy: a leaf whose bounds change dirties
 * every ancestor, because a group's box is the union of its children. It never
 * runs down. That is stated here and measured in 25.7, where the cost of the
 * walk is what decides whether the hierarchy needs a cached box per node.
 */

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface ObjectBounds {
  /** The shape itself. Selection, snapping and alignment read this. */
  geometric: Rect
  /**
   * What it actually paints. Never smaller than `geometric`. Damage, culling
   * and export read this.
   */
  rendered: Rect
}

export const EMPTY_RECT: Rect = { x: 0, y: 0, width: 0, height: 0 }

export function isEmpty(r: Rect): boolean {
  return r.width <= 0 || r.height <= 0
}

export function rectFromPoints(xs: readonly number[], ys: readonly number[]): Rect {
  if (!xs.length || !ys.length) return EMPTY_RECT
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY }
}

/**
 * The union of two rectangles. An empty rectangle is absorbed rather than
 * unioned, so a group with one real child and one zero-size child does not get
 * a box stretched to the origin.
 */
export function union(a: Rect, b: Rect): Rect {
  if (isEmpty(a)) return b
  if (isEmpty(b)) return a
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  }
}

export function unionAll(rects: readonly Rect[]): Rect {
  return rects.reduce(union, EMPTY_RECT)
}

export function intersects(a: Rect, b: Rect): boolean {
  return (
    !isEmpty(a) &&
    !isEmpty(b) &&
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  )
}

export function containsPoint(r: Rect, x: number, y: number): boolean {
  return x >= r.x && y >= r.y && x <= r.x + r.width && y <= r.y + r.height
}

/**
 * The axis-aligned box of `r` after `m`.
 *
 * All four corners are transformed, not two: under rotation or skew the
 * transformed min/max corners are not the corners of the transformed box, and
 * a two-corner implementation produces a box that is correct at 0° and wrong
 * everywhere else — which is exactly the kind of bug that survives review
 * because the fixture was axis-aligned.
 */
export function transformRect(m: Matrix, r: Rect): Rect {
  if (isEmpty(r)) return EMPTY_RECT
  const corners = [
    applyToPoint(m, { x: r.x, y: r.y }),
    applyToPoint(m, { x: r.x + r.width, y: r.y }),
    applyToPoint(m, { x: r.x, y: r.y + r.height }),
    applyToPoint(m, { x: r.x + r.width, y: r.y + r.height }),
  ]
  return rectFromPoints(
    corners.map((p) => p.x),
    corners.map((p) => p.y),
  )
}

/** Grow a rectangle by `by` on every side — a stroke, a blur radius, a margin. */
export function inflate(r: Rect, by: number): Rect {
  if (isEmpty(r) && by <= 0) return EMPTY_RECT
  return { x: r.x - by, y: r.y - by, width: r.width + by * 2, height: r.height + by * 2 }
}

/** Geometric and rendered bounds from a shape plus the overflow it paints. */
export function boundsWithOverflow(geometric: Rect, overflow: number): ObjectBounds {
  return { geometric, rendered: overflow > 0 ? inflate(geometric, overflow) : geometric }
}

export function unionBounds(a: ObjectBounds, b: ObjectBounds): ObjectBounds {
  return {
    geometric: union(a.geometric, b.geometric),
    rendered: union(a.rendered, b.rendered),
  }
}

export const EMPTY_BOUNDS: ObjectBounds = { geometric: EMPTY_RECT, rendered: EMPTY_RECT }
