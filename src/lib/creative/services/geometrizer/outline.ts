import type { Pt } from '../construction/geom.js'
import type { VectorPath } from '../construction/items.js'
import { applyIso, type Iso } from './primitives.js'

/**
 * An outline as the recognition reads it: points along the curve, each with
 * the direction the curve arrives and leaves in and the length it stands for.
 *
 * How a shape was drawn, with few anchors or a thousand, as curves or as an
 * automatic trace's short steps, is gone here: the same shape gives the same
 * points. Where the anchors were is kept as a hint and no more.
 */
export interface Outline {
  closed: boolean
  n: number
  x: Float64Array
  y: Float64Array
  /** The direction on the way in and on the way out: they differ at a corner. */
  inX: Float64Array
  inY: Float64Array
  outX: Float64Array
  outY: Float64Array
  /** The length each point stands for. */
  w: Float64Array
  /** How far along the outline it is. */
  at: Float64Array
  /** An anchor of the source is here. */
  anchor: Uint8Array
  length: number
}

interface Raw {
  p: Pt
  i: Pt
  o: Pt
  anchor: boolean
}

const unit = (x: number, y: number): Pt | null => {
  const l = Math.hypot(x, y)
  return l < 1e-12 ? null : [x / l, y / l]
}

/** At most this many points to an outline: what keeps the recognition's cost bounded. */
const MOST = 520

function fromRaw(raw: Raw[], closed: boolean): Outline {
  const n = raw.length
  const take = (f: (r: Raw) => number) => Float64Array.from(raw, f)
  const o: Outline = {
    closed,
    n,
    x: take((r) => r.p[0]),
    y: take((r) => r.p[1]),
    inX: take((r) => r.i[0]),
    inY: take((r) => r.i[1]),
    outX: take((r) => r.o[0]),
    outY: take((r) => r.o[1]),
    w: new Float64Array(n),
    at: new Float64Array(n),
    anchor: Uint8Array.from(raw, (r) => (r.anchor ? 1 : 0)),
    length: 0,
  }
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const j = (i + 1) % n
    const l = Math.hypot(o.x[j] - o.x[i], o.y[j] - o.y[i])
    o.w[i] += l / 2
    o.w[j] += l / 2
    o.length += l
    if (j) o.at[j] = o.length
  }
  return o
}

/**
 * Read a path into an outline, every coordinate first moved by `origin` and
 * divided by `scale`. Null when there is nothing to recognise in it.
 */
export function outlineOf(path: VectorPath, origin: Pt, scale: number, spacing: number): Outline | null {
  const at = (p: Pt): Pt => [(p[0] - origin[0]) / scale, (p[1] - origin[1]) / scale]
  const pts = path.points
  const count = path.closed ? pts.length : pts.length - 1
  const segs: { a: Pt; b: Pt; c: Pt; d: Pt; length: number; turn: number }[] = []
  let total = 0
  for (let i = 0; i < count; i++) {
    const p = pts[i]
    const q = pts[(i + 1) % pts.length]
    const [a, b, c, d] = [at(p.anchor), at(p.right), at(q.left), at(q.anchor)]
    let length = 0
    let turn = 0
    let prev = a
    let dir: Pt | null = null
    for (let k = 1; k <= 12; k++) {
      const r = bezier(a, b, c, d, k / 12)
      const step = unit(r[0] - prev[0], r[1] - prev[1])
      length += Math.hypot(r[0] - prev[0], r[1] - prev[1])
      if (step && dir) turn += Math.abs(Math.atan2(dir[0] * step[1] - dir[1] * step[0], dir[0] * step[0] + dir[1] * step[1]))
      if (step) dir = step
      prev = r
    }
    // an anchor on top of another draws nothing
    if (length < 1e-7) continue
    segs.push({ a, b, c, d, length, turn })
    total += length
  }
  if (!segs.length || total < 1e-5) return null
  const h = Math.max(spacing, total / (MOST * 0.7))

  const raw: Raw[] = []
  let arriving: Pt | null = null
  for (const s of segs) {
    const straight = s.turn < 1e-4
    // an automatic trace has more anchors than points are needed: several of its steps make one
    const k = Math.max(1, Math.ceil(s.length / (straight ? h * 2 : h)), Math.ceil(s.turn / 0.17))
    for (let i = 0; i < k; i++) {
      const t = i / k
      const o = slope(s.a, s.b, s.c, s.d, t)
      raw.push({ p: bezier(s.a, s.b, s.c, s.d, t), i: i === 0 ? (arriving ?? o) : o, o, anchor: i === 0 })
    }
    arriving = slope(s.a, s.b, s.c, s.d, 1)
  }
  if (path.closed) raw[0].i = arriving!
  else raw.push({ p: segs[segs.length - 1].d, i: arriving!, o: arriving!, anchor: true })
  return raw.length > MOST * 1.3 || total / raw.length < h * 0.45 ? fromRaw(resampled(raw, path.closed, h), path.closed) : fromRaw(raw, path.closed)
}

/**
 * Points at even steps along too dense an outline, each direction taken from
 * a step to either side: what is left of a trace's jitter after that is small
 * enough not to look like corners.
 */
function resampled(raw: Raw[], closed: boolean, h: number): Raw[] {
  const pts = raw.map((r) => r.p)
  if (closed) pts.push(pts[0])
  const at = [0]
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
  const total = at[at.length - 1]
  const k = Math.max(8, Math.min(MOST, Math.round(total / h)))
  const where = (d: number): Pt => {
    const s = closed ? ((d % total) + total) % total : Math.max(0, Math.min(total, d))
    let lo = 0
    let hi = at.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (at[mid] <= s) lo = mid
      else hi = mid
    }
    const t = at[hi] > at[lo] ? (s - at[lo]) / (at[hi] - at[lo]) : 0
    return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * t, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * t]
  }
  const step = total / k
  const out: Raw[] = []
  for (let i = 0; i < (closed ? k : k + 1); i++) {
    const s = i * step
    const p = where(s)
    const back = where(s - step * 1.5)
    const ahead = where(s + step * 1.5)
    const i1 = unit(p[0] - back[0], p[1] - back[1])
    const o1 = unit(ahead[0] - p[0], ahead[1] - p[1])
    out.push({ p, i: i1 ?? o1 ?? [1, 0], o: o1 ?? i1 ?? [1, 0], anchor: false })
  }
  return out
}

export function bezier(a: Pt, b: Pt, c: Pt, d: Pt, t: number): Pt {
  const m = 1 - t
  const [p, q, r, s] = [m * m * m, 3 * m * m * t, 3 * m * t * t, t * t * t]
  return [p * a[0] + q * b[0] + r * c[0] + s * d[0], p * a[1] + q * b[1] + r * c[1] + s * d[1]]
}

/** The direction at `t`, looking past a retracted handle as an editor does. */
function slope(a: Pt, b: Pt, c: Pt, d: Pt, t: number): Pt {
  const m = 1 - t
  const dx = m * m * (b[0] - a[0]) + 2 * m * t * (c[0] - b[0]) + t * t * (d[0] - c[0])
  const dy = m * m * (b[1] - a[1]) + 2 * m * t * (c[1] - b[1]) + t * t * (d[1] - c[1])
  if (Math.hypot(dx, dy) > 1e-7) return unit(dx, dy)!
  const near = t < 0.5 ? [c, d] : [b, a]
  for (const q of near) {
    const u = t < 0.5 ? unit(q[0] - a[0], q[1] - a[1]) : unit(d[0] - q[0], d[1] - q[1])
    if (u) return u
  }
  return [1, 0]
}

/** The points `from … to` of a closed outline, once round at most, as an open one. `to` may be past the end. */
export function stretch(o: Outline, from: number, to: number): Outline {
  const raw: Raw[] = []
  for (let k = from; k <= to; k++) {
    const i = ((k % o.n) + o.n) % o.n
    raw.push({ p: [o.x[i], o.y[i]], i: [o.inX[i], o.inY[i]], o: [o.outX[i], o.outY[i]], anchor: o.anchor[i] === 1 })
  }
  return fromRaw(raw, false)
}

/** The same outline with a point put in on the step after `i`, at `t` of it. Returns where it is. */
export function withPoint(o: Outline, i: number, t: number): { outline: Outline; index: number } {
  const j = (i + 1) % o.n
  if (t < 0.02) return { outline: o, index: i }
  if (t > 0.98) return { outline: o, index: j }
  const raw: Raw[] = []
  for (let k = 0; k < o.n; k++) {
    raw.push({ p: [o.x[k], o.y[k]], i: [o.inX[k], o.inY[k]], o: [o.outX[k], o.outY[k]], anchor: o.anchor[k] === 1 })
    if (k !== i) continue
    const dir = unit(o.outX[i] + o.inX[j], o.outY[i] + o.inY[j]) ?? [o.outX[i], o.outY[i]]
    raw.push({ p: [o.x[i] + (o.x[j] - o.x[i]) * t, o.y[i] + (o.y[j] - o.y[i]) * t], i: dir, o: dir, anchor: false })
  }
  return { outline: fromRaw(raw, o.closed), index: i + 1 }
}

/** An outline turned round the origin. */
export function turnedBy(o: Outline, angle: number): Outline {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const x = (a: Float64Array, b: Float64Array) => a.map((v, i) => v * c - b[i] * s)
  const y = (a: Float64Array, b: Float64Array) => a.map((v, i) => v * s + b[i] * c)
  return { ...o, x: x(o.x, o.y), y: y(o.x, o.y), inX: x(o.inX, o.inY), inY: y(o.inX, o.inY), outX: x(o.outX, o.outY), outY: y(o.outX, o.outY) }
}

/** The corner at a point of the outline: how far its direction turns there, 0 – π. */
export function turnAt(o: Outline, i: number): number {
  return Math.abs(Math.atan2(o.inX[i] * o.outY[i] - o.inY[i] * o.outX[i], o.inX[i] * o.outX[i] + o.inY[i] * o.outY[i]))
}

export function boxOf(outlines: readonly Outline[]): { l: number; r: number; b: number; t: number } {
  const box = { l: Infinity, r: -Infinity, b: Infinity, t: -Infinity }
  for (const o of outlines) {
    for (let i = 0; i < o.n; i++) {
      if (o.x[i] < box.l) box.l = o.x[i]
      if (o.x[i] > box.r) box.r = o.x[i]
      if (o.y[i] < box.b) box.b = o.y[i]
      if (o.y[i] > box.t) box.t = o.y[i]
    }
  }
  return box
}

/**
 * The steps of some outlines by where they are, for asking what is nearest to
 * a point.
 */
export class Nearby {
  private readonly cells = new Map<number, number[]>()
  private readonly segs: [number, number, number, number, number][] = []

  constructor(outlines: readonly Outline[], private readonly cell: number) {
    outlines.forEach((o, which) => {
      for (let i = 0; i < (o.closed ? o.n : o.n - 1); i++) {
        const j = (i + 1) % o.n
        const id = this.segs.push([o.x[i], o.y[i], o.x[j], o.y[j], which]) - 1
        const k = Math.max(1, Math.ceil(Math.hypot(o.x[j] - o.x[i], o.y[j] - o.y[i]) / cell))
        let last = NaN
        for (let t = 0; t <= k; t++) {
          const key = this.key(this.at(o.x[i] + ((o.x[j] - o.x[i]) * t) / k), this.at(o.y[i] + ((o.y[j] - o.y[i]) * t) / k))
          if (key === last) continue
          last = key
          const list = this.cells.get(key)
          if (list) list.push(id)
          else this.cells.set(key, [id])
        }
      }
    })
  }

  private at(v: number): number {
    return Math.floor(v / this.cell)
  }

  private key(column: number, row: number): number {
    return (column + 20000) * 40000 + row + 20000
  }

  /** The nearest step within one cell's size, or null. `only`: of that outline. `accept`: of those running this way. */
  nearest(x: number, y: number, only?: number, accept?: (dx: number, dy: number) => boolean): { distance: number; which: number } | null {
    let best = this.cell
    let which = -1
    // the cells are counted, not reached by adding a cell's size: at the edge of one that can skip the next
    const [column, row] = [this.at(x), this.at(y)]
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        for (const id of this.cells.get(this.key(column + a, row + b)) ?? []) {
          const [x0, y0, x1, y1, o] = this.segs[id]
          if (only !== undefined && o !== only) continue
          const dx = x1 - x0
          const dy = y1 - y0
          if (accept && !accept(dx, dy)) continue
          const l = dx * dx + dy * dy
          const t = l > 0 ? Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / l)) : 0
          const d = Math.hypot(x - x0 - dx * t, y - y0 - dy * t)
          if (d < best) {
            best = d
            which = o
          }
        }
      }
    }
    return which < 0 ? null : { distance: best, which }
  }
}

/** An outline's points moved by an isometry. */
export function movedPoints(o: Outline, g: Iso): Pt[] {
  return Array.from({ length: o.n }, (_, i) => applyIso(g, o.x[i], o.y[i]))
}

/** Which way round it goes: 1 is counterclockwise. */
export function directionOf(o: Outline): 1 | -1 {
  let area = 0
  for (let i = 0; i < o.n; i++) area += o.x[i] * o.y[(i + 1) % o.n] - o.y[i] * o.x[(i + 1) % o.n]
  return area >= 0 ? 1 : -1
}
