import { isStraight, pointAt, split, type Cubic } from './cubic'
import { refitOne } from './fit'
import {
  ANCHOR_STRIDE,
  anchorCount,
  anchorsOf,
  reverseSubpath,
  segmentAt,
  segmentCount,
  subpathFrom,
  type Anchor,
  type AnchorKind,
  type Subpath,
} from './path'
import { distance, length, normalize, scale, sub, type Vec } from './vec'

/**
 * Editing paths anchor by anchor (26.3) — what the Pen, the node tools, the
 * scissors and the join commands all do to geometry.
 *
 * Every function takes a subpath and returns a new one; nothing is mutated,
 * because the old subpath is what undo puts back. They work in the path's own
 * space: the editor converts pointer positions into it first.
 *
 * ## The anchor kind is the author's intent
 *
 * `c` corner — the two handles are independent; `s` smooth — collinear, each
 * its own length (Illustrator's "asymmetric"); `m` mirrored — collinear and
 * equal. The kind is stored (26.1) because it cannot be recovered from where
 * the handles happen to be, and every edit here respects it: dragging one
 * handle of a mirrored anchor moves the other, of a smooth one turns the
 * other, of a corner leaves it alone.
 */

const EPS = 1e-9

function withAnchors(sp: Subpath, anchors: Anchor[], closed = sp.closed): Subpath {
  return subpathFrom(anchors, closed)
}

function vecIn(a: Anchor): Vec {
  return { x: a.inX, y: a.inY }
}

function vecOut(a: Anchor): Vec {
  return { x: a.outX, y: a.outY }
}

/* ------------------------------------------------------------------ */
/* Adding and removing anchors                                         */
/* ------------------------------------------------------------------ */

/**
 * Split segment `seg` at `t` with a new anchor, without changing the shape:
 * de Casteljau gives the new anchor's handles and shortens its neighbours'.
 * The new anchor is smooth on a curve and a corner on a straight segment.
 */
export function insertAnchor(sp: Subpath, seg: number, t: number): { subpath: Subpath; index: number } {
  const n = anchorCount(sp)
  const c = segmentAt(sp, seg)
  const [left, right] = split(c, Math.min(1 - 1e-9, Math.max(1e-9, t)))
  const anchors = anchorsOf(sp)
  const a = anchors[seg]
  const b = anchors[(seg + 1) % n]
  const straight = isStraight(c)
  anchors[seg] = straight ? a : { ...a, outX: left.x1 - left.x0, outY: left.y1 - left.y0 }
  anchors[(seg + 1) % n] = straight ? b : { ...b, inX: right.x2 - right.x3, inY: right.y2 - right.y3 }
  const inserted: Anchor = straight
    ? { x: left.x3, y: left.y3, inX: 0, inY: 0, outX: 0, outY: 0, kind: 'c' }
    : {
        x: left.x3,
        y: left.y3,
        inX: left.x2 - left.x3,
        inY: left.y2 - left.y3,
        outX: right.x1 - right.x0,
        outY: right.y1 - right.y0,
        kind: 's',
      }
  anchors.splice(seg + 1, 0, inserted)
  return { subpath: withAnchors(sp, anchors), index: seg + 1 }
}

/**
 * Remove an anchor. With `keepShape`, the two segments either side of it are
 * refitted as one — least squares, with the directions the neighbours' handles
 * already had — so the path keeps as much of its shape as one curve can hold,
 * which is what a designer deleting a redundant point expects. Returns null
 * when too few anchors would be left to be a path.
 */
export function removeAnchor(sp: Subpath, index: number, keepShape = true): Subpath | null {
  const n = anchorCount(sp)
  if (n <= 2) return null
  const anchors = anchorsOf(sp)
  const interior = sp.closed || (index > 0 && index < n - 1)
  if (interior && keepShape) {
    const prevIndex = (index - 1 + n) % n
    const nextIndex = (index + 1) % n
    const before = segmentAt(sp, prevIndex)
    const after = segmentAt(sp, index)
    const samples: Vec[] = []
    for (let i = 0; i <= 24; i++) samples.push(pointAt(before, i / 24))
    for (let i = 1; i <= 24; i++) samples.push(pointAt(after, i / 24))
    const prev = anchors[prevIndex]
    const next = anchors[nextIndex]
    const t1 = length(vecOut(prev)) > EPS ? normalize(vecOut(prev)) : normalize(sub(samples[1], samples[0]))
    const t2 =
      length(vecIn(next)) > EPS ? normalize(vecIn(next)) : normalize(sub(samples[samples.length - 2], samples[samples.length - 1]))
    const fitted = refitOne(samples, t1, t2)
    // the refit keeps each neighbour's handle *direction*, so a smooth
    // neighbour stays smooth; a mirrored one would need its other handle
    // stretched to match, which would bend the segment on its other side —
    // so it becomes smooth instead, and nothing else moves
    const loosen = (k: AnchorKind): AnchorKind => (k === 'm' ? 's' : k)
    anchors[prevIndex] = { ...prev, outX: fitted.x1 - fitted.x0, outY: fitted.y1 - fitted.y0, kind: loosen(prev.kind) }
    anchors[nextIndex] = { ...next, inX: fitted.x2 - fitted.x3, inY: fitted.y2 - fitted.y3, kind: loosen(next.kind) }
  }
  anchors.splice(index, 1)
  return withAnchors(sp, anchors)
}

/** After one handle of an anchor changed, restore what its kind promises. */
function keepKind(a: Anchor, changed: 'in' | 'out'): Anchor {
  if (a.kind === 'c') return a
  const moved = changed === 'in' ? vecIn(a) : vecOut(a)
  const other = changed === 'in' ? vecOut(a) : vecIn(a)
  const len = length(moved)
  if (len < EPS) return a
  const dir = scale(moved, -1 / len)
  const otherLen = a.kind === 'm' ? len : length(other)
  const opposite = scale(dir, otherLen)
  return changed === 'in' ? { ...a, outX: opposite.x, outY: opposite.y } : { ...a, inX: opposite.x, inY: opposite.y }
}

/* ------------------------------------------------------------------ */
/* Handles                                                             */
/* ------------------------------------------------------------------ */

/**
 * Set one handle of an anchor, relative to the anchor. The other handle
 * follows the anchor's kind — unless `breakSymmetry`, the temporary modifier,
 * in which case the anchor becomes a corner and the other handle stays.
 */
export function setHandle(sp: Subpath, index: number, which: 'in' | 'out', rel: Vec, breakSymmetry = false): Subpath {
  const anchors = anchorsOf(sp)
  let a = anchors[index]
  a = which === 'in' ? { ...a, inX: rel.x, inY: rel.y } : { ...a, outX: rel.x, outY: rel.y }
  if (breakSymmetry) a = { ...a, kind: 'c' }
  else a = keepKind(a, which)
  anchors[index] = a
  return withAnchors(sp, anchors)
}

/** Retract one or both handles to the anchor: the segment meets it straight. */
export function retractHandles(sp: Subpath, index: number, which: 'in' | 'out' | 'both'): Subpath {
  const anchors = anchorsOf(sp)
  const a = anchors[index]
  anchors[index] = {
    ...a,
    ...(which !== 'out' ? { inX: 0, inY: 0 } : {}),
    ...(which !== 'in' ? { outX: 0, outY: 0 } : {}),
    kind: which === 'both' ? 'c' : a.kind === 'm' ? 's' : a.kind,
  }
  return withAnchors(sp, anchors)
}

/**
 * Convert an anchor. To a corner: both handles retract. To smooth or
 * mirrored: handles that exist are made collinear along their average
 * direction (and equal, for mirrored); an anchor with none grows them along
 * the line through its neighbours, a third of the way to each — the
 * handles every editor gives a point you convert.
 */
export function convertAnchor(sp: Subpath, index: number, kind: AnchorKind): Subpath {
  const n = anchorCount(sp)
  const anchors = anchorsOf(sp)
  const a = anchors[index]
  if (kind === 'c') return retractHandles(sp, index, 'both')
  const p = { x: a.x, y: a.y }
  const hasPrev = sp.closed || index > 0
  const hasNext = sp.closed || index < n - 1
  const prev = hasPrev ? anchors[(index - 1 + n) % n] : null
  const next = hasNext ? anchors[(index + 1) % n] : null
  let inV = vecIn(a)
  let outV = vecOut(a)
  let dir: Vec
  if (length(inV) > EPS || length(outV) > EPS) {
    const d = sub(normalize(outV), normalize(inV))
    dir = length(d) > EPS ? normalize(d) : length(outV) > EPS ? normalize(outV) : normalize(scale(inV, -1))
  } else {
    const from = prev ? { x: prev.x, y: prev.y } : p
    const to = next ? { x: next.x, y: next.y } : p
    dir = normalize(sub(to, from))
    if (length(dir) < EPS) return withAnchors(sp, anchors.map((x, i) => (i === index ? { ...x, kind } : x)))
    inV = scale(dir, -(prev ? distance(p, prev) : 0) / 3)
    outV = scale(dir, (next ? distance(p, next) : 0) / 3)
  }
  let li = length(inV)
  let lo = length(outV)
  if (kind === 'm') {
    const mean = (li + lo) / 2 || Math.max(li, lo)
    li = mean
    lo = mean
  }
  anchors[index] = {
    ...a,
    inX: -dir.x * li,
    inY: -dir.y * li,
    outX: dir.x * lo,
    outY: dir.y * lo,
    kind,
  }
  return withAnchors(sp, anchors)
}

/** Change only the kind — used when a person breaks or re-links a pair of handles. */
export function setAnchorKind(sp: Subpath, index: number, kind: AnchorKind): Subpath {
  if (kind === 'c') {
    const anchors = anchorsOf(sp)
    anchors[index] = { ...anchors[index], kind }
    return withAnchors(sp, anchors)
  }
  return convertAnchor(sp, index, kind)
}

/* ------------------------------------------------------------------ */
/* Opening, closing, splitting, joining                                */
/* ------------------------------------------------------------------ */

/** The end of an open subpath: its first anchor or its last. */
export type End = 'start' | 'end'

/** Put a subpath's `end` last, so it can be continued by appending. */
export function orientEnd(sp: Subpath, end: End): Subpath {
  return end === 'end' ? sp : reverseSubpath(sp)
}

/** Append an anchor to the end of an open subpath. */
export function appendAnchor(sp: Subpath, anchor: Anchor): Subpath {
  return { closed: sp.closed, pts: [...sp.pts, anchor.x, anchor.y, anchor.inX, anchor.inY, anchor.outX, anchor.outY], kinds: sp.kinds + anchor.kind }
}

/** Replace the last anchor of a subpath — the one being placed. */
export function replaceLast(sp: Subpath, anchor: Anchor): Subpath {
  const pts = sp.pts.slice(0, sp.pts.length - ANCHOR_STRIDE)
  return {
    closed: sp.closed,
    pts: [...pts, anchor.x, anchor.y, anchor.inX, anchor.inY, anchor.outX, anchor.outY],
    kinds: sp.kinds.slice(0, -1) + anchor.kind,
  }
}

/**
 * Close an open subpath. If its ends coincide they become one anchor —
 * the first anchor's outgoing handle and the last's incoming one. Otherwise a
 * closing segment is added: `straight` retracts the two handles that face it,
 * `smooth` makes both ends smooth so the loop has no corner where it closed.
 */
export function closeSubpath(sp: Subpath, mode: 'straight' | 'smooth' = 'straight', tolerance = 1e-9): Subpath {
  if (sp.closed) return sp
  const anchors = anchorsOf(sp)
  if (anchors.length < 2) return sp
  const first = anchors[0]
  const last = anchors[anchors.length - 1]
  if (anchors.length > 2 && distance(first, last) <= tolerance) {
    anchors[0] = { ...first, inX: last.inX, inY: last.inY, kind: mode === 'smooth' ? 's' : first.kind }
    anchors.pop()
    const closed = subpathFrom(anchors, true)
    return mode === 'smooth' ? convertAnchor(closed, 0, 's') : closed
  }
  if (mode === 'straight') {
    anchors[0] = { ...first, inX: 0, inY: 0 }
    anchors[anchors.length - 1] = { ...last, outX: 0, outY: 0 }
    return subpathFrom(anchors, true)
  }
  let closed = subpathFrom(anchors, true)
  closed = convertAnchor(closed, 0, 's')
  closed = convertAnchor(closed, anchors.length - 1, 's')
  return closed
}

/**
 * Split a subpath at an anchor (the scissors). A closed subpath opens there,
 * starting and ending at that anchor; an open one becomes two, both keeping
 * the anchor. Handles stay with the segments they shape.
 */
export function splitAtAnchor(sp: Subpath, index: number): Subpath[] {
  const n = anchorCount(sp)
  const anchors = anchorsOf(sp)
  const at = anchors[index]
  if (sp.closed) {
    const rotated = [...anchors.slice(index), ...anchors.slice(0, index)]
    const start: Anchor = { ...at, inX: 0, inY: 0, kind: 'c' }
    const end: Anchor = { ...at, outX: 0, outY: 0, kind: 'c' }
    return [subpathFrom([start, ...rotated.slice(1), end], false)]
  }
  if (index === 0 || index === n - 1) return [sp]
  const head = anchors.slice(0, index + 1)
  const tail = anchors.slice(index)
  head[head.length - 1] = { ...at, outX: 0, outY: 0, kind: 'c' }
  tail[0] = { ...at, inX: 0, inY: 0, kind: 'c' }
  return [subpathFrom(head, false), subpathFrom(tail, false)]
}

/** Split a subpath at a point on a segment: an anchor is inserted there first. */
export function splitAtPoint(sp: Subpath, seg: number, t: number): Subpath[] {
  if (t <= 1e-9) return splitAtAnchor(sp, seg)
  if (t >= 1 - 1e-9) return splitAtAnchor(sp, (seg + 1) % anchorCount(sp))
  const { subpath, index } = insertAnchor(sp, seg, t)
  return splitAtAnchor(subpath, index)
}

/**
 * Join two open subpaths at the given ends. The result runs from `a`'s other
 * end, through the join, to `b`'s other end.
 *
 * `merge` joins ends that coincide into one anchor; `average` first moves both
 * ends to their midpoint and then merges (average-and-join); `straight`
 * connects them with a straight segment. `merge` falls back to `straight` when
 * the ends are apart.
 */
export function joinSubpaths(
  a: Subpath,
  aEnd: End,
  b: Subpath,
  bEnd: End,
  mode: 'merge' | 'average' | 'straight' = 'merge',
  tolerance = 1e-9,
): Subpath {
  // a's joining end last, b's joining end first
  const first = anchorsOf(orientEnd(a, aEnd))
  const bOriented = anchorsOf(bEnd === 'start' ? b : reverseSubpath(b))
  const tail = first[first.length - 1]
  const head = bOriented[0]
  const apart = distance(tail, head) > tolerance
  if (mode === 'straight' || (mode === 'merge' && apart)) {
    first[first.length - 1] = { ...tail, outX: 0, outY: 0 }
    bOriented[0] = { ...head, inX: 0, inY: 0 }
    return subpathFrom([...first, ...bOriented], false)
  }
  const at = mode === 'average' ? { x: (tail.x + head.x) / 2, y: (tail.y + head.y) / 2 } : { x: tail.x, y: tail.y }
  const merged: Anchor = { x: at.x, y: at.y, inX: tail.inX, inY: tail.inY, outX: head.outX, outY: head.outY, kind: 'c' }
  return subpathFrom([...first.slice(0, -1), merged, ...bOriented.slice(1)], false)
}

/** The point several anchors are averaged to: their centroid, on one axis or both. */
export function averageTarget(points: readonly Vec[], axis: 'x' | 'y' | 'both'): (p: Vec) => Vec {
  const cx = points.reduce((s, p) => s + p.x, 0) / Math.max(1, points.length)
  const cy = points.reduce((s, p) => s + p.y, 0) / Math.max(1, points.length)
  return (p) => ({ x: axis === 'y' ? p.x : cx, y: axis === 'x' ? p.y : cy })
}

/** Move one anchor to `to`, its handles with it. */
export function moveAnchorTo(sp: Subpath, index: number, to: Vec): Subpath {
  const anchors = anchorsOf(sp)
  anchors[index] = { ...anchors[index], x: to.x, y: to.y }
  return withAnchors(sp, anchors)
}

/** Where on the subpath `p` is nearest: segment, parameter, point, distance. */
export function nearestOnSubpath(sp: Subpath, p: Vec): { seg: number; t: number; point: Vec; distance: number } | null {
  let best: { seg: number; t: number; point: Vec; distance: number } | null = null
  for (let s = 0; s < segmentCount(sp); s++) {
    const c: Cubic = segmentAt(sp, s)
    const near = nearestParam(c, p)
    if (!best || near.distance < best.distance) best = { seg: s, ...near }
  }
  return best
}

function nearestParam(c: Cubic, p: Vec): { t: number; point: Vec; distance: number } {
  let bestT = 0
  let bestD = Infinity
  for (let i = 0; i <= 32; i++) {
    const t = i / 32
    const q = pointAt(c, t)
    const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2
    if (d < bestD) {
      bestD = d
      bestT = t
    }
  }
  // golden-section refinement around the sampled minimum
  let lo = Math.max(0, bestT - 1 / 32)
  let hi = Math.min(1, bestT + 1 / 32)
  const f = (t: number) => {
    const q = pointAt(c, t)
    return (q.x - p.x) ** 2 + (q.y - p.y) ** 2
  }
  for (let i = 0; i < 40; i++) {
    const m1 = lo + (hi - lo) / 3
    const m2 = hi - (hi - lo) / 3
    if (f(m1) < f(m2)) hi = m2
    else lo = m1
  }
  const t = (lo + hi) / 2
  const point = pointAt(c, t)
  return { t, point, distance: Math.sqrt(f(t)) }
}
