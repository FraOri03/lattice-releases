import type { Pt } from '../construction/geom.js'
import { segment, type Piece } from './fit.js'
import { stretch, turnAt, withPoint, type Outline } from './outline.js'
import { angleBetween, applyIso, composeIso, crossing, directionAt, mirrorOver, movePrim, SAME, touchPoint, turnAbout, type Iso, type Prim } from './primitives.js'
import type { Symmetry } from './symmetry.js'

/**
 * One outline being rebuilt: the part of it that has to be solved, and how
 * the whole comes from it.
 *
 * A symmetric outline is solved on one part only, from one axis to the next,
 * or over one turn of several, and the rest is that part's images. So its
 * symmetry is not a rule that could be broken: there is nothing else to draw
 * it from.
 */

/** Where one primitive passes into the next. */
export interface Joint {
  /** Without a corner: the two touch. */
  smooth: boolean
  /** Where it was in the source. */
  at: Pt
}

export interface Work {
  /** The part that is solved, as an open outline. */
  outline: Outline
  closed: boolean
  pieces: Piece[]
  /** After each piece but the last. */
  joints: Joint[]
  /** From the last piece to the first, moved: what closes an outline that does not end at axes. */
  wrap: { joint: Joint; move: Iso } | null
  /** The part's images, in the order they follow each other; a mirrored one runs backwards. */
  copies: Iso[]
  /** The axes the part begins and ends at, as angles through `centre`. */
  axes: { start?: number; end?: number }
  centre: Pt
}

/** A whole outline again: every primitive in order, with what it came from. */
export interface Whole {
  closed: boolean
  prims: Prim[]
  /** The piece each is an image of. */
  base: number[]
  /** After each primitive; the last closes the outline. */
  joints: Joint[]
  /** Where an open outline begins and ends. */
  ends: [Pt, Pt] | null
}

const SMOOTH_TURN = (15 * Math.PI) / 180
const SMOOTH_AT_MOST = (32 * Math.PI) / 180
const SMOOTH_ANYWAY = (11 * Math.PI) / 180

function jointOf(o: Outline, i: number, a: Prim, b: Prim): Joint {
  const at: Pt = [o.x[i], o.y[i]]
  const turn = angleBetween(directionAt(a, at[0], at[1]), directionAt(b, at[0], at[1]))
  const both = a.kind === 'line' && b.kind === 'line'
  return { smooth: !both && (turn < SMOOTH_ANYWAY || (turnAt(o, i) < SMOOTH_TURN && turn < SMOOTH_AT_MOST)), at }
}

const jointsOf = (o: Outline, pieces: readonly Piece[]): Joint[] => pieces.slice(1).map((p, k) => jointOf(o, p.from, pieces[k].prim, p.prim))

/** Take an outline apart into the lines and arcs that draw it. `own`: how it comes back on itself. */
export function workOf(o: Outline, tol: number, own: Symmetry): Work {
  return (own.axes.length ? mirrored(o, tol, own) : own.turns > 1 && o.closed ? turning(o, tol, own) : null) ?? plain(o, tol)
}

function plain(o: Outline, tol: number): Work {
  const base = { closed: o.closed, copies: [SAME], axes: {}, centre: [0, 0] as Pt }
  if (!o.closed) {
    const pieces = segment(o, tol)
    return { ...base, outline: o, pieces, joints: jointsOf(o, pieces), wrap: null }
  }
  return { ...base, ...looped(o, tol, o.n, SAME) }
}

/** The part of a closed outline from its sharpest corner once round, or to the next image of it. */
function looped(o: Outline, tol: number, steps: number, move: Iso): Pick<Work, 'outline' | 'pieces' | 'joints' | 'wrap'> {
  let start = 0
  for (let i = 1; i < o.n; i++) if (turnAt(o, i) > turnAt(o, start)) start = i
  let part = stretch(o, start, start + steps)
  let pieces = segment(part, tol)
  if (turnAt(o, start) < 0.35 && pieces.length > 1) {
    // no corner to begin at: where two primitives met is the place to begin again
    const cut = pieces[pieces.length > 2 ? 1 : 0].to
    part = stretch(o, start + cut, start + cut + steps)
    pieces = segment(part, tol)
  }
  const joint = jointOf(o, (start + o.n * 2) % o.n, pieces[pieces.length - 1].prim, movePrim(move, pieces[0].prim))
  const at: Pt = [part.x[part.n - 1], part.y[part.n - 1]]
  const a = pieces[pieces.length - 1].prim
  const b = movePrim(move, pieces[0].prim)
  const turn = angleBetween(directionAt(a, at[0], at[1]), directionAt(b, at[0], at[1]))
  const source = Math.abs(angleBetween([part.inX[part.n - 1], part.inY[part.n - 1]], directionOf(move, [part.outX[0], part.outY[0]])))
  joint.at = at
  joint.smooth = !(a.kind === 'line' && b.kind === 'line') && (turn < SMOOTH_ANYWAY || (source < SMOOTH_TURN && turn < SMOOTH_AT_MOST))
  return { outline: part, pieces, joints: jointsOf(part, pieces), wrap: { joint, move } }
}

function directionOf(g: Iso, d: Pt): Pt {
  const a = applyIso(g, 0, 0)
  const b = applyIso(g, d[0], d[1])
  return [b[0] - a[0], b[1] - a[1]]
}

function turning(o: Outline, tol: number, own: Symmetry): Work | null {
  const steps = Math.round(o.n / own.turns)
  const i = 0
  const j = steps % o.n
  const from: Pt = [o.x[i], o.y[i]]
  const to: Pt = [o.x[j], o.y[j]]
  const angle = (2 * Math.PI) / own.turns
  const miss = (g: Iso) => {
    const p = applyIso(g, from[0], from[1])
    return Math.hypot(p[0] - to[0], p[1] - to[1])
  }
  const ahead = turnAbout(own.centre, angle)
  const back = turnAbout(own.centre, -angle)
  const move = miss(ahead) <= miss(back) ? ahead : back
  // points that do not fall on each other evenly cannot be cut by counting them
  if (miss(move) > tol * 3) return null
  const copies: Iso[] = [SAME]
  for (let k = 1; k < own.turns; k++) copies.push(composeIso(copies[k - 1], move))
  return { closed: true, copies, axes: {}, centre: own.centre, ...looped(o, tol, steps, move) }
}

/** The part between two axes, or from the axis to the end of an open outline. */
function mirrored(source: Outline, tol: number, own: Symmetry): Work | null {
  let o = source
  const cuts = () => {
    const out: { i: number; t: number; axis: number; at: number }[] = []
    own.axes.forEach((axis) => {
      const side = (i: number) => -Math.sin(axis) * (o.x[i] - own.centre[0]) + Math.cos(axis) * (o.y[i] - own.centre[1])
      for (let i = 0; i < (o.closed ? o.n : o.n - 1); i++) {
        const j = (i + 1) % o.n
        const a = side(i)
        const b = side(j)
        if (Math.abs(a) < 1e-9 ? true : Math.abs(b) >= 1e-9 && a < 0 !== b < 0) {
          const t = Math.abs(a) < 1e-9 ? 0 : a / (a - b)
          out.push({ i, t, axis, at: o.at[i] + t * Math.hypot(o.x[j] - o.x[i], o.y[j] - o.y[i]) })
        }
      }
    })
    // a corner that lies on an axis by a hair crosses it once, not three times
    out.sort((a, b) => a.at - b.at)
    const kept = out.filter((c, k) => {
      const prev = out[(k + out.length - 1) % out.length]
      return out.length === 1 || k === 0 || c.axis !== prev.axis || c.at - prev.at > tol * 4
    })
    if (o.closed && kept.length > 1 && kept[0].axis === kept[kept.length - 1].axis && kept[0].at + o.length - kept[kept.length - 1].at < tol * 4) kept.pop()
    return kept
  }
  const found = cuts()
  // a corner drawn a little beside the axis was meant on it: the part begins at the corner
  for (const c of found) {
    let near = tol * 3
    for (let i = 0; i < o.n; i++) {
      const gone = Math.abs(o.at[i] - c.at)
      const d = o.closed ? Math.min(gone, o.length - gone) : gone
      if (d >= near || turnAt(o, i) < 0.5) continue
      near = d
      c.i = i
      c.t = 0
    }
    if (c.t === 0) c.at = o.at[c.i]
  }
  if (!o.closed) {
    if (found.length !== 1 || own.axes.length !== 1) return null
    const put = withPoint(o, found[0].i, found[0].t)
    o = put.outline
    const part = stretch({ ...o, closed: true }, put.index, o.n - 1)
    if (part.n < 2) return null
    const mirror = mirrorOver(own.centre, found[0].axis)
    const pieces = segment(part, tol, mirror)
    return { outline: part, closed: false, pieces, joints: jointsOf(part, pieces), wrap: null, copies: [mirror, SAME], axes: { start: found[0].axis }, centre: own.centre }
  }
  const n = own.axes.length
  if (found.length !== n * 2) return null
  // of the equal parts, the one nearest to what each should be
  const length = (k: number) => (((found[(k + 1) % found.length].at - found[k].at) % o.length) + o.length) % o.length
  let pick = 0
  for (let k = 1; k < found.length; k++) if (Math.abs(length(k) - o.length / (2 * n)) < Math.abs(length(pick) - o.length / (2 * n)) - 1e-6) pick = k
  if (Math.abs(length(pick) - o.length / (2 * n)) > o.length * 0.06) return null
  const first = found[pick]
  const second = found[(pick + 1) % found.length]
  // the later of the two goes in first, so that the earlier one's place does not move
  const later = second.i > first.i || (second.i === first.i && second.t > first.t) ? second : first
  const earlier = later === second ? first : second
  const a = withPoint(o, later.i, later.t)
  const grew = a.outline.n - o.n
  const b = withPoint(a.outline, earlier.i, earlier.t)
  const shifted = b.outline.n - a.outline.n
  const laterAt = (a.index + (a.index > earlier.i || (a.index === 0 && grew === 0) ? shifted : 0)) % b.outline.n
  o = b.outline
  const from = later === second ? b.index : laterAt
  let to = later === second ? laterAt : b.index
  if (to <= from) to += o.n
  const part = stretch(o, from, to)
  if (part.n < 2) return null
  const start = mirrorOver(own.centre, first.axis)
  const end = mirrorOver(own.centre, second.axis)
  const pieces = segment(part, tol, start, end)
  const copies: Iso[] = [SAME]
  for (let k = 1; k < 2 * n; k++) copies.push(composeIso(copies[k - 1], k % 2 ? end : start))
  return { outline: part, closed: true, pieces, joints: jointsOf(part, pieces), wrap: null, copies, axes: { start: first.axis, end: second.axis }, centre: own.centre }
}

/** The whole outline from its solved part. */
export function wholeOf(w: Work, prims: readonly Prim[]): Whole {
  const out: Whole = { closed: w.closed, prims: [], base: [], joints: [], ends: null }
  const last = prims.length - 1
  const overStart = w.pieces[0].over === 'start'
  const overEnd = w.pieces[last].over === 'end'
  const o = w.outline
  const first: Pt = [o.x[0], o.y[0]]
  const end: Pt = [o.x[o.n - 1], o.y[o.n - 1]]
  w.copies.forEach((g, c) => {
    const back = g.mirror
    for (let k = 0; k <= last; k++) {
      const i = back ? last - k : k
      const joined = k === 0 && c > 0 && (back ? overEnd : overStart)
      if (!joined) {
        out.prims.push(movePrim(g, prims[i]))
        out.base.push(i)
      }
      if (k < last) {
        const j = w.joints[back ? i - 1 : i]
        out.joints.push({ smooth: j.smooth, at: applyIso(g, j.at[0], j.at[1]) })
      } else {
        // where this image passes into the next one
        const over = w.wrap ? false : back ? overStart : overEnd
        const closing = c === w.copies.length - 1
        if (over && !(closing && !w.closed)) {
          if (closing) {
            out.prims.pop()
            out.base.pop()
          }
          continue
        }
        if (closing && !w.closed) continue
        const at = w.wrap ? w.wrap.joint.at : back ? first : end
        out.joints.push({ smooth: w.wrap?.joint.smooth ?? false, at: applyIso(g, at[0], at[1]) })
      }
    }
  })
  if (!w.closed) {
    const head = w.copies[0]
    out.ends = [applyIso(head, ...(head.mirror ? end : first)), end]
  }
  return out
}

/** A whole outline laid out: where every primitive begins and ends. Null when it cannot be drawn. */
export interface Layout {
  from: Pt[]
  to: Pt[]
  /** How far each arc turns; a line's is 0. */
  sweep: number[]
}

export function layOut(w: Whole, endAt?: (p: Pt, prim: Prim) => Pt): Layout | null {
  const n = w.prims.length
  const at: Pt[] = []
  for (let k = 0; k < w.joints.length; k++) {
    const a = w.prims[k]
    const b = w.prims[(k + 1) % n]
    if (n === 1) return null
    const p = w.joints[k].smooth ? touchPoint(a, b) : crossing(a, b, w.joints[k].at)
    if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null
    at.push(p)
  }
  const place = endAt ?? ((p: Pt) => p)
  const from: Pt[] = []
  const to: Pt[] = []
  const sweep: number[] = []
  for (let k = 0; k < n; k++) {
    const p = w.prims[k]
    const a = k > 0 ? at[k - 1] : w.closed ? at[at.length - 1] : place(w.ends![0], p)
    const b = k < at.length ? at[k] : place(w.ends![1], p)
    from.push(a)
    to.push(b)
    if (p.kind === 'line') {
      if ((b[0] - a[0]) * Math.cos(p.phi) + (b[1] - a[1]) * Math.sin(p.phi) <= 1e-9) return null
      sweep.push(0)
      continue
    }
    let t = (Math.atan2(b[1] - p.cy, b[0] - p.cx) - Math.atan2(a[1] - p.cy, a[0] - p.cx)) * p.s
    while (t <= 1e-9) t += Math.PI * 2
    while (t > Math.PI * 2 + 1e-9) t -= Math.PI * 2
    sweep.push(t)
  }
  return { from, to, sweep }
}
