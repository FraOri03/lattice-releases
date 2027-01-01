import type { Matrix } from '../../../object/transform.js'
import { EMPTY_RECT, union, type Rect } from '../../../object/bounds.js'
import {
  bounds as cubicBounds,
  flattenInto,
  hullBounds,
  nearest as nearestOnCubic,
  pointAt,
  signedArea as cubicArea,
  tangentAt,
  transform as transformCubic,
  paramAtYMonotone,
  yMonotoneParams,
  type Cubic,
} from './cubic.js'
import type { Vec } from './vec.js'

/**
 * The path representation of a Trace document (26.1).
 *
 * ## Anchors with relative handles, stored flat
 *
 * A subpath is a list of **anchors**, each with an in-handle and an
 * out-handle stored *relative to the anchor* — the model every vector editor
 * a designer has used presents, and the one 26.3 edits. Relative handles make
 * the everyday edit (move an anchor) one field instead of three, and they make
 * two collaborators' edits compose: one moves an anchor while the other bends
 * its handle, and neither overwrites the other.
 *
 * The numbers are stored in one flat array per subpath, six per anchor:
 *
 * ```
 *   x, y, inX, inY, outX, outY,   x, y, inX, inY, outX, outY,   …
 * ```
 *
 * rather than as an object per anchor. The 25.7 vector target is 50,000 paths,
 * which is on the order of half a million anchors: as objects that is a large
 * slice of the memory budget and a slow structured clone; as flat numbers it is
 * a quarter of the size, it serialises as a bare array, and the hot loops
 * (flattening, bounds, hit testing) read it without allocating.
 *
 * ## Anchor kind is stored, not inferred
 *
 * `kinds` holds one character per anchor. Whether an anchor is a corner or a
 * smooth point is the *author's intent*, and it cannot be recovered from the
 * handle positions: two collinear handles are smooth by accident as often as
 * by choice, and the next edit behaves differently depending on which. 26.3
 * requires the symmetry state to survive a save and a reload, so it is data.
 *
 * | char | kind | handles |
 * |---|---|---|
 * | `c` | corner | independent |
 * | `s` | smooth | collinear, lengths independent |
 * | `m` | mirrored | collinear and equal length |
 */

export type AnchorKind = 'c' | 's' | 'm'

export const ANCHOR_STRIDE = 6

export interface Subpath {
  closed: boolean
  /** `ANCHOR_STRIDE` numbers per anchor — see the module comment. */
  pts: number[]
  /** One {@link AnchorKind} character per anchor. */
  kinds: string
}

export interface PathGeometry {
  subpaths: Subpath[]
}

/** An anchor as a record, for code that edits one at a time. */
export interface Anchor {
  x: number
  y: number
  inX: number
  inY: number
  outX: number
  outY: number
  kind: AnchorKind
}

export const EMPTY_GEOMETRY: PathGeometry = { subpaths: [] }

export function anchorCount(sp: Subpath): number {
  return Math.floor(sp.pts.length / ANCHOR_STRIDE)
}

export function anchorAt(sp: Subpath, i: number): Anchor {
  const o = i * ANCHOR_STRIDE
  const p = sp.pts
  return {
    x: p[o],
    y: p[o + 1],
    inX: p[o + 2],
    inY: p[o + 3],
    outX: p[o + 4],
    outY: p[o + 5],
    kind: (sp.kinds[i] as AnchorKind) ?? 'c',
  }
}

export function anchorPoint(sp: Subpath, i: number): Vec {
  const o = i * ANCHOR_STRIDE
  return { x: sp.pts[o], y: sp.pts[o + 1] }
}

/** Build a subpath from anchor records. */
export function subpathFrom(anchors: readonly Anchor[], closed: boolean): Subpath {
  const pts: number[] = []
  let kinds = ''
  for (const a of anchors) {
    pts.push(a.x, a.y, a.inX, a.inY, a.outX, a.outY)
    kinds += a.kind
  }
  return { closed, pts, kinds }
}

export function anchorsOf(sp: Subpath): Anchor[] {
  const out: Anchor[] = []
  for (let i = 0; i < anchorCount(sp); i++) out.push(anchorAt(sp, i))
  return out
}

/** A corner anchor with retracted handles. */
export function corner(x: number, y: number): Anchor {
  return { x, y, inX: 0, inY: 0, outX: 0, outY: 0, kind: 'c' }
}

/** Number of segments: a closed subpath has one more than an open one. */
export function segmentCount(sp: Subpath): number {
  const n = anchorCount(sp)
  if (n === 0) return 0
  if (sp.closed) return n
  return n - 1
}

/** Segment `i`, from anchor `i` to the next (wrapping when closed). */
export function segmentAt(sp: Subpath, i: number): Cubic {
  const n = anchorCount(sp)
  const a = i * ANCHOR_STRIDE
  const b = ((i + 1) % n) * ANCHOR_STRIDE
  const p = sp.pts
  return {
    x0: p[a],
    y0: p[a + 1],
    x1: p[a] + p[a + 4],
    y1: p[a + 1] + p[a + 5],
    x2: p[b] + p[b + 2],
    y2: p[b + 1] + p[b + 3],
    x3: p[b],
    y3: p[b + 1],
  }
}

/** Does a step differ from nothing, as `tangentAt` decides it? */
function differs(x: number, y: number): boolean {
  return Math.abs(x) > 1e-12 || Math.abs(y) > 1e-12
}

/**
 * The unit tangents either side of the anchor segment `i` ends on —
 * `tangentAt(segmentAt(sp, i), 1)` and `tangentAt` at the start of the next
 * segment — written into `out` as `[inX, inY, outX, outY]` (26.14). The same
 * operations on the same numbers, so the same answer to the bit, without
 * making the two segments and two vectors: asked of every corner of every
 * stroked path when a scene is built, where at 50,000 paths that was a
 * quarter of the work. Where a handle is retracted, the direction comes from
 * the first control point along the segment that differs, as `tangentAt`
 * finds it.
 */
export function cornerTangents(sp: Subpath, i: number, out: Float64Array | number[]): void {
  const n = anchorCount(sp)
  const count = segmentCount(sp)
  const p = sp.pts
  const a = i * ANCHOR_STRIDE
  const k = ((i + 1) % n) * ANCHOR_STRIDE
  const c = ((((i + 1) % count) + 1) % n) * ANCHOR_STRIDE
  // into the corner: the derivative at the end of segment i, every term of it
  // as derivativeAt sums them — the zero ones decide the sign of a zero
  let dx = 0 * (p[a] + p[a + 4] - p[a]) + 0 * (p[k] + p[k + 2] - (p[a] + p[a + 4])) + 3 * (p[k] - (p[k] + p[k + 2]))
  let dy = 0 * (p[a + 1] + p[a + 5] - p[a + 1]) + 0 * (p[k + 1] + p[k + 3] - (p[a + 1] + p[a + 5])) + 3 * (p[k + 1] - (p[k + 1] + p[k + 3]))
  let l = Math.hypot(dx, dy)
  if (l < 1e-12) {
    let bx = p[k] + p[k + 2] - p[k]
    let by = p[k + 1] + p[k + 3] - p[k + 1]
    if (!differs(bx, by)) {
      bx = p[a] + p[a + 4] - p[k]
      by = p[a + 1] + p[a + 5] - p[k + 1]
      if (!differs(bx, by)) {
        bx = p[a] - p[k]
        by = p[a + 1] - p[k + 1]
        if (!differs(bx, by)) bx = by = 0
      }
    }
    dx = -bx
    dy = -by
    l = Math.hypot(dx, dy)
  }
  out[0] = l > 0 ? dx / l : 0
  out[1] = l > 0 ? dy / l : 0
  // out of it: the derivative at the start of the next segment
  dx = 3 * (p[k] + p[k + 4] - p[k]) + 0 * (p[c] + p[c + 2] - (p[k] + p[k + 4])) + 0 * (p[c] - (p[c] + p[c + 2]))
  dy = 3 * (p[k + 1] + p[k + 5] - p[k + 1]) + 0 * (p[c + 1] + p[c + 3] - (p[k + 1] + p[k + 5])) + 0 * (p[c + 1] - (p[c + 1] + p[c + 3]))
  l = Math.hypot(dx, dy)
  if (l < 1e-12) {
    dx = p[k] + p[k + 4] - p[k]
    dy = p[k + 1] + p[k + 5] - p[k + 1]
    if (!differs(dx, dy)) {
      dx = p[c] + p[c + 2] - p[k]
      dy = p[c + 1] + p[c + 3] - p[k + 1]
      if (!differs(dx, dy)) {
        dx = p[c] - p[k]
        dy = p[c + 1] - p[k + 1]
        if (!differs(dx, dy)) dx = dy = 0
      }
    }
    l = Math.hypot(dx, dy)
  }
  out[2] = l > 0 ? dx / l : 0
  out[3] = l > 0 ? dy / l : 0
}

/** Every segment of every subpath, in order. */
export function forEachSegment(
  geometry: PathGeometry,
  visit: (segment: Cubic, subpathIndex: number, segmentIndex: number) => void,
): void {
  geometry.subpaths.forEach((sp, si) => {
    const count = segmentCount(sp)
    for (let i = 0; i < count; i++) visit(segmentAt(sp, i), si, i)
  })
}

/**
 * Segments of a subpath as a *filled* region sees it: a closed subpath as is,
 * an open one closed by a straight line from its last anchor to its first.
 * That is the rule SVG, PDF and every drawing tool apply to filling an open
 * path, and applying it here — in one place — is what keeps the renderer, the
 * hit test and the boolean engine agreeing about what is inside.
 */
export function fillSegments(sp: Subpath): Cubic[] {
  const out: Cubic[] = []
  const count = segmentCount(sp)
  for (let i = 0; i < count; i++) out.push(segmentAt(sp, i))
  const n = anchorCount(sp)
  if (!sp.closed && n >= 2) {
    const last = anchorPoint(sp, n - 1)
    const first = anchorPoint(sp, 0)
    if (last.x !== first.x || last.y !== first.y) {
      out.push({
        x0: last.x,
        y0: last.y,
        x1: last.x,
        y1: last.y,
        x2: first.x,
        y2: first.y,
        x3: first.x,
        y3: first.y,
      })
    }
  }
  return out
}

/* ------------------------------------------------------------------ */
/* Constructors                                                        */
/* ------------------------------------------------------------------ */

export function polygonGeometry(points: readonly Vec[], closed = true): PathGeometry {
  return { subpaths: [subpathFrom(points.map((p) => corner(p.x, p.y)), closed)] }
}

export function rectGeometry(x: number, y: number, width: number, height: number): PathGeometry {
  return polygonGeometry(
    [
      { x, y },
      { x: x + width, y },
      { x: x + width, y: y + height },
      { x, y: y + height },
    ],
    true,
  )
}

/**
 * The cubic approximation of a quarter circle. `4/3·(√2 − 1)` is the textbook
 * handle length; its radial error is 2.7e-4 of the radius, which is below a
 * pixel for any circle smaller than 3,700 px across.
 */
export const KAPPA = (4 / 3) * (Math.SQRT2 - 1)

export function ellipseGeometry(cx: number, cy: number, rx: number, ry: number): PathGeometry {
  const kx = rx * KAPPA
  const ky = ry * KAPPA
  // clockwise on a y-down screen, starting at the top, like every other tool
  const anchors: Anchor[] = [
    { x: cx, y: cy - ry, inX: -kx, inY: 0, outX: kx, outY: 0, kind: 'm' },
    { x: cx + rx, y: cy, inX: 0, inY: -ky, outX: 0, outY: ky, kind: 'm' },
    { x: cx, y: cy + ry, inX: kx, inY: 0, outX: -kx, outY: 0, kind: 'm' },
    { x: cx - rx, y: cy, inX: 0, inY: ky, outX: 0, outY: -ky, kind: 'm' },
  ]
  return { subpaths: [subpathFrom(anchors, true)] }
}

/* ------------------------------------------------------------------ */
/* Transform and structure                                             */
/* ------------------------------------------------------------------ */

/**
 * Apply `m` to the geometry. Anchors transform as points and handles as
 * vectors — the translation must not move a relative handle, which is the
 * mistake that makes every handle of a moved path point at the origin.
 */
export function transformGeometry(geometry: PathGeometry, m: Matrix): PathGeometry {
  return {
    subpaths: geometry.subpaths.map((sp) => {
      const pts = sp.pts.slice()
      for (let o = 0; o + ANCHOR_STRIDE <= pts.length; o += ANCHOR_STRIDE) {
        const x = pts[o]
        const y = pts[o + 1]
        pts[o] = m[0] * x + m[2] * y + m[4]
        pts[o + 1] = m[1] * x + m[3] * y + m[5]
        for (const h of [o + 2, o + 4]) {
          const hx = pts[h]
          const hy = pts[h + 1]
          pts[h] = m[0] * hx + m[2] * hy
          pts[h + 1] = m[1] * hx + m[3] * hy
        }
      }
      return { closed: sp.closed, pts, kinds: sp.kinds }
    }),
  }
}

/**
 * The same subpath traversed backwards. In- and out-handles swap, because
 * what led *into* an anchor now leads *out* of it.
 */
export function reverseSubpath(sp: Subpath): Subpath {
  const n = anchorCount(sp)
  const pts: number[] = new Array(sp.pts.length)
  let kinds = ''
  for (let i = 0; i < n; i++) {
    const src = (n - 1 - i) * ANCHOR_STRIDE
    const dst = i * ANCHOR_STRIDE
    pts[dst] = sp.pts[src]
    pts[dst + 1] = sp.pts[src + 1]
    pts[dst + 2] = sp.pts[src + 4]
    pts[dst + 3] = sp.pts[src + 5]
    pts[dst + 4] = sp.pts[src + 2]
    pts[dst + 5] = sp.pts[src + 3]
    kinds += sp.kinds[n - 1 - i] ?? 'c'
  }
  // a closed subpath keeps starting at the same anchor, so reversing is not
  // also a rotation of where its first segment is
  if (sp.closed && n > 1) {
    const rotated = pts.slice((n - 1) * ANCHOR_STRIDE).concat(pts.slice(0, (n - 1) * ANCHOR_STRIDE))
    return { closed: true, pts: rotated, kinds: kinds[n - 1] + kinds.slice(0, n - 1) }
  }
  return { closed: sp.closed, pts, kinds }
}

export function geometryAnchorCount(geometry: PathGeometry): number {
  let n = 0
  for (const sp of geometry.subpaths) n += anchorCount(sp)
  return n
}

/* ------------------------------------------------------------------ */
/* Measurement                                                         */
/* ------------------------------------------------------------------ */

/**
 * The tight box of the geometry, optionally after `m`. Transforming the
 * control points first and measuring after is what keeps the box tight under
 * rotation; transforming a box that was measured before loses it at 45°.
 */
export function geometryBounds(geometry: PathGeometry, m?: Matrix): Rect {
  let acc: Rect = EMPTY_RECT
  let seen = false
  for (const sp of geometry.subpaths) {
    const n = anchorCount(sp)
    if (n === 0) continue
    if (segmentCount(sp) === 0) {
      // a single-anchor subpath is a point: it has a position but no extent,
      // and it still has to be inside the box that selects it
      const p = anchorPoint(sp, 0)
      const q = m ? { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] } : p
      acc = seen ? unionPoint(acc, q) : { x: q.x, y: q.y, width: 0, height: 0 }
      seen = true
      continue
    }
    for (let i = 0; i < segmentCount(sp); i++) {
      const seg = m ? transformCubic(segmentAt(sp, i), m) : segmentAt(sp, i)
      const b = cubicBounds(seg)
      acc = seen ? unionInclusive(acc, b) : b
      seen = true
    }
  }
  return acc
}

/** Like `union`, but a zero-area box still counts — a horizontal line has a width and no height. */
function unionInclusive(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  }
}

function unionPoint(a: Rect, p: Vec): Rect {
  return unionInclusive(a, { x: p.x, y: p.y, width: 0, height: 0 })
}

/** The box of the control polygon. Never smaller than the tight box, and cheap. */
export function controlBounds(geometry: PathGeometry): Rect {
  let acc: Rect = EMPTY_RECT
  forEachSegment(geometry, (seg) => {
    acc = union(acc, hullBounds(seg))
  })
  return acc
}

/** Signed area of the filled region, open subpaths closed by a straight line. */
export function geometryArea(geometry: PathGeometry): number {
  let area = 0
  for (const sp of geometry.subpaths) {
    for (const seg of fillSegments(sp)) area += cubicArea(seg)
  }
  return area
}

/* ------------------------------------------------------------------ */
/* Flattening                                                          */
/* ------------------------------------------------------------------ */

export interface Polyline {
  /** `x, y` pairs. */
  pts: number[]
  closed: boolean
  /**
   * For each vertex, whether it is an anchor or a point the flattening
   * introduced inside a curve (0). The stroker needs it: the author's join
   * style applies at an anchor, and inside a curve there is no corner to join.
   * An anchor where the curve turns — its tangents in and out differ — is 2,
   * a smooth one 1 (26.5: dashes align to corners, not to smooth anchors).
   */
  anchors: Uint8Array
}

/**
 * Flatten to polylines within `tolerance`, measured in the space *after* `m`.
 * The tolerance belongs to the space the result is used in — screen pixels
 * divided by the zoom — which is why the transform is applied before the
 * curve is subdivided rather than to the points afterwards.
 */
export function flattenGeometry(geometry: PathGeometry, tolerance: number, m?: Matrix): Polyline[] {
  const out: Polyline[] = []
  for (const sp of geometry.subpaths) {
    const n = anchorCount(sp)
    if (n === 0) continue
    const first = anchorPoint(sp, 0)
    const p0 = m ? { x: m[0] * first.x + m[2] * first.y + m[4], y: m[1] * first.x + m[3] * first.y + m[5] } : first
    const pts: number[] = [p0.x, p0.y]
    const flags: number[] = [1]
    const count = segmentCount(sp)
    const segs: Cubic[] = []
    /** The vertex each segment ends on. */
    const ends: number[] = []
    for (let i = 0; i < count; i++) {
      const seg = m ? transformCubic(segmentAt(sp, i), m) : segmentAt(sp, i)
      segs.push(seg)
      const before = pts.length
      flattenInto(seg, tolerance, pts)
      const added = (pts.length - before) / 2
      for (let k = 0; k < added; k++) flags.push(k === added - 1 ? 1 : 0)
      ends.push(flags.length - 1)
    }
    // mark the anchors the curve turns at: where one segment's end tangent is
    // not the next one's start tangent
    for (let i = 0; i < count; i++) {
      const next = i + 1 < count ? segs[i + 1] : sp.closed ? segs[0] : null
      if (!next) continue
      const u = tangentAt(segs[i], 1)
      const v = tangentAt(next, 0)
      if (u.x * v.x + u.y * v.y < 1 - 1e-6) flags[ends[i]] = 2
    }
    if (sp.closed && pts.length >= 4) {
      // the closing segment ends on the first vertex again; keep one copy
      pts.length -= 2
      const last = flags.pop()
      if (last === 2) flags[0] = 2
    }
    out.push({ pts, closed: sp.closed, anchors: Uint8Array.from(flags) })
  }
  return out
}

/* ------------------------------------------------------------------ */
/* Inside / outside                                                    */
/* ------------------------------------------------------------------ */

export type FillRule = 'nonzero' | 'evenodd'

/**
 * The winding number of `p` with respect to the filled geometry, computed on
 * the curves themselves rather than on a flattened copy — so a hit test at
 * 6400% is as exact as one at 10%, and inside does not depend on the zoom.
 *
 * Each segment is split into pieces monotone in y. A monotone piece crosses
 * the horizontal ray from `p` at most once, and the **half-open rule** — a
 * piece counts when `y0 ≤ py < y1` or `y1 ≤ py < y0` — counts a ray through a
 * vertex exactly once and a ray that grazes a tangency not at all. That is the
 * case the naive per-root count gets wrong, and it is the one that makes a
 * fill leak through a pixel-wide gap at the top of a circle.
 *
 * The sign follows the direction of travel: +1 for a piece going down the
 * screen (y increasing), −1 going up.
 */
export function windingNumber(geometry: PathGeometry, p: Vec): number {
  let winding = 0
  for (const sp of geometry.subpaths) {
    for (const seg of fillSegments(sp)) winding += segmentWinding(seg, p)
  }
  return winding
}

export function segmentWinding(seg: Cubic, p: Vec): number {
  const minY = Math.min(seg.y0, seg.y1, seg.y2, seg.y3)
  const maxY = Math.max(seg.y0, seg.y1, seg.y2, seg.y3)
  if (p.y < minY || p.y > maxY) return 0
  if (Math.max(seg.x0, seg.x1, seg.x2, seg.x3) <= p.x) return 0
  const cuts = [0, ...yMonotoneParams(seg), 1]
  let winding = 0
  for (let k = 0; k < cuts.length - 1; k++) {
    const t0 = cuts[k]
    const t1 = cuts[k + 1]
    const a = pointAt(seg, t0)
    const b = pointAt(seg, t1)
    if (a.y === b.y) continue
    const up = b.y < a.y
    const lo = up ? b.y : a.y
    const hi = up ? a.y : b.y
    if (!(p.y >= lo && p.y < hi)) continue
    const t = paramAtYMonotone(seg, p.y, t0, t1)
    const x = pointAt(seg, t).x
    if (x > p.x) winding += up ? -1 : 1
  }
  return winding
}

export function containsPoint(geometry: PathGeometry, p: Vec, rule: FillRule): boolean {
  const w = windingNumber(geometry, p)
  return rule === 'nonzero' ? w !== 0 : (w & 1) === 1
}

/** The nearest point on any segment of the geometry. */
export function nearestOnGeometry(
  geometry: PathGeometry,
  p: Vec,
): { subpath: number; segment: number; t: number; point: Vec; distance: number } | null {
  let best: { subpath: number; segment: number; t: number; point: Vec; distance: number } | null = null
  geometry.subpaths.forEach((sp, si) => {
    const count = segmentCount(sp)
    if (count === 0 && anchorCount(sp) === 1) {
      const q = anchorPoint(sp, 0)
      const d = Math.hypot(q.x - p.x, q.y - p.y)
      if (!best || d < best.distance) best = { subpath: si, segment: 0, t: 0, point: q, distance: d }
      return
    }
    for (let i = 0; i < count; i++) {
      const seg = segmentAt(sp, i)
      const hull = hullBounds(seg)
      // a segment whose control box is further than the best so far cannot win
      if (best) {
        const dx = Math.max(hull.x - p.x, 0, p.x - (hull.x + hull.width))
        const dy = Math.max(hull.y - p.y, 0, p.y - (hull.y + hull.height))
        if (Math.hypot(dx, dy) > best.distance) continue
      }
      const hit = nearestOnCubic(seg, p)
      if (!best || hit.distance < best.distance) {
        best = { subpath: si, segment: i, t: hit.t, point: hit.point, distance: hit.distance }
      }
    }
  })
  return best
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

/**
 * Is this a well-formed geometry? Used on load: a document is data from disk,
 * from a colleague's build and from a CRDT merge, and a subpath whose number
 * array is not a multiple of six is one the tessellator would read past the
 * end of. Refusing it here names the problem; accepting it paints garbage.
 */
export function isValidGeometry(value: unknown): value is PathGeometry {
  if (!value || typeof value !== 'object') return false
  const subpaths = (value as { subpaths?: unknown }).subpaths
  if (!Array.isArray(subpaths)) return false
  for (const sp of subpaths) {
    if (!sp || typeof sp !== 'object') return false
    const { closed, pts, kinds } = sp as Partial<Subpath>
    if (typeof closed !== 'boolean' || !Array.isArray(pts) || typeof kinds !== 'string') return false
    if (pts.length % ANCHOR_STRIDE !== 0) return false
    if (kinds.length !== pts.length / ANCHOR_STRIDE) return false
    for (const v of pts) if (typeof v !== 'number' || !Number.isFinite(v)) return false
    for (const k of kinds) if (k !== 'c' && k !== 's' && k !== 'm') return false
  }
  return true
}

export function geometryEquals(a: PathGeometry, b: PathGeometry, epsilon = 0): boolean {
  if (a.subpaths.length !== b.subpaths.length) return false
  for (let i = 0; i < a.subpaths.length; i++) {
    const x = a.subpaths[i]
    const y = b.subpaths[i]
    if (x.closed !== y.closed || x.kinds !== y.kinds || x.pts.length !== y.pts.length) return false
    for (let k = 0; k < x.pts.length; k++) {
      if (Math.abs(x.pts[k] - y.pts[k]) > epsilon) return false
    }
  }
  return true
}
