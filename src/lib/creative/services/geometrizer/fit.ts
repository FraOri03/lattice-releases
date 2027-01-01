import type { Pt } from '../construction/geom.js'
import { turnAt, type Outline } from './outline.js'
import { angleBetween, applyIso, directionAt, offsetFrom, type ArcPrim, type Iso, type LinePrim, type Prim } from './primitives.js'

/**
 * The fewest lines and arcs that draw an outline to a tolerance.
 *
 * Every stretch of the outline that one line or one arc follows closely is a
 * candidate, and the cheapest chain of them from one end to the other is found
 * by dynamic programming: the whole outline is weighed at once, so nothing
 * depends on where the walk began or on where the anchors happened to be. An
 * arc costs a little more than a line, and a stretch pays for running in
 * another direction than the outline does, which is what keeps a small
 * rounding a rounding rather than two lines that cut it short.
 */

const LINE = 1
const ARC = 1.3
/** An arc that hardly turns is mostly a line drawn by hand: what it costs more, and from how little a turn. */
const SHALLOW = 0.8
const SHALLOW_AT = 0.35
/** A break where the source had no anchor: a hint, never a rule. */
const NO_ANCHOR = 0.1
/** How much running the wrong way costs, per eight tolerances of length. */
const AWRY = 2
const AWRY_AT = (30 * Math.PI) / 180
/** A stretch's ends not running as the outline does: a corner nobody drew. */
const KINK = 0.5
const KINK_AT = (22 * Math.PI) / 180
/** What a stretch too short to have been meant costs: a corner drawn twice, a notch of a trace. */
const SCRAP = 1.3
/** Points weighed as breaks, at most. */
const BREAKS = 170

export interface Piece {
  prim: Prim
  from: number
  to: number
  /** It runs over an axis of symmetry, at the outline's start or its end, and is its own other half. */
  over?: 'start' | 'end'
}

interface Cloud {
  x: number[]
  y: number[]
  w: number[]
}

function cloud(o: Outline, from: number, to: number, over?: Iso): Cloud {
  const c: Cloud = { x: [], y: [], w: [] }
  for (let i = from; i <= to; i++) {
    c.x.push(o.x[i])
    c.y.push(o.y[i])
    c.w.push(o.w[i])
    if (!over) continue
    const [x, y] = applyIso(over, o.x[i], o.y[i])
    c.x.push(x)
    c.y.push(y)
    c.w.push(o.w[i])
  }
  return c
}

export function fitLine(c: Cloud, along: Pt): LinePrim | null {
  const n = c.x.length
  let W = 0
  let mx = 0
  let my = 0
  for (let i = 0; i < n; i++) {
    W += c.w[i]
    mx += c.w[i] * c.x[i]
    my += c.w[i] * c.y[i]
  }
  if (!(W > 0)) return null
  mx /= W
  my /= W
  let xx = 0
  let xy = 0
  let yy = 0
  for (let i = 0; i < n; i++) {
    const dx = c.x[i] - mx
    const dy = c.y[i] - my
    xx += c.w[i] * dx * dx
    xy += c.w[i] * dx * dy
    yy += c.w[i] * dy * dy
  }
  if (xx + yy < 1e-18) return null
  let phi = Math.atan2(2 * xy, xx - yy) / 2
  if (Math.cos(phi) * along[0] + Math.sin(phi) * along[1] < 0) phi += phi > 0 ? -Math.PI : Math.PI
  return { kind: 'line', phi, d: -Math.sin(phi) * mx + Math.cos(phi) * my }
}

/** Taubin's circle fit: unbiased on the short arcs a plain least-squares fit draws too small. */
export function fitCircle(c: Cloud, s: 1 | -1): ArcPrim | null {
  const n = c.x.length
  let W = 0
  let mx = 0
  let my = 0
  for (let i = 0; i < n; i++) {
    W += c.w[i]
    mx += c.w[i] * c.x[i]
    my += c.w[i] * c.y[i]
  }
  if (!(W > 0)) return null
  mx /= W
  my /= W
  let xx = 0
  let yy = 0
  let xy = 0
  let xz = 0
  let yz = 0
  let zz = 0
  for (let i = 0; i < n; i++) {
    const x = c.x[i] - mx
    const y = c.y[i] - my
    const z = x * x + y * y
    const w = c.w[i] / W
    xx += w * x * x
    yy += w * y * y
    xy += w * x * y
    xz += w * x * z
    yz += w * y * z
    zz += w * z * z
  }
  const z = xx + yy
  const cov = xx * yy - xy * xy
  if (!(z > 1e-18)) return null
  const varZ = zz - z * z
  const a3 = 4 * z
  const a2 = -3 * z * z - zz
  const a1 = varZ * z + 4 * cov * z - xz * xz - yz * yz
  const a0 = xz * (xz * yy - yz * xy) + yz * (yz * xx - xz * xy) - varZ * cov
  let root = 0
  let value = a0
  for (let k = 0; k < 60; k++) {
    const slope = a1 + root * (2 * a2 + 3 * a3 * root)
    const next = root - value / slope
    if (!Number.isFinite(next) || next === root) break
    const v = a0 + next * (a1 + next * (a2 + next * a3))
    if (Math.abs(v) >= Math.abs(value)) break
    root = next
    value = v
  }
  const det = root * root - root * z + cov
  if (Math.abs(det) < 1e-24) return null
  const cx = (xz * (yy - root) - yz * xy) / det / 2
  const cy = (yz * (xx - root) - xz * xy) / det / 2
  const r = Math.sqrt(cx * cx + cy * cy + z)
  return Number.isFinite(r) && r < 60 ? { kind: 'arc', cx: cx + mx, cy: cy + my, r, s } : null
}

/** How far the points of a stretch are from a primitive at most. */
export function farthest(o: Outline, p: Prim, from: number, to: number): number {
  let most = 0
  for (let i = from; i <= to; i++) {
    const e = Math.abs(offsetFrom(p, o.x[i], o.y[i]))
    if (e > most) most = e
  }
  return most
}

function weigh(o: Outline, p: Prim, from: number, to: number, tol: number, open: { start: boolean; end: boolean }): number | null {
  let most = 0
  let sq = 0
  let len = 0
  let awry = 0
  for (let i = from; i <= to; i++) {
    const e = Math.abs(offsetFrom(p, o.x[i], o.y[i]))
    if (e > tol) return null
    if (e > most) most = e
    sq += e * e * o.w[i]
    len += o.w[i]
    const dir = directionAt(p, o.x[i], o.y[i])
    const into = i > from ? angleBetween(dir, [o.inX[i], o.inY[i]]) : 0
    const out = i < to ? angleBetween(dir, [o.outX[i], o.outY[i]]) : 0
    const a = Math.min(1, Math.max(into, out) / AWRY_AT)
    awry += a * a * o.w[i]
  }
  const whole = open.start && open.end ? len : len * 2
  const scrap = Math.max(0, 1 - whole / (9 * tol))
  // a hair from its end a stretch may do as it likes: a corner drawn a little beside an axis crosses it twice
  const slack = len > 6 * tol ? tol * 1.3 : 0
  const end = (at: number, x: Float64Array, y: Float64Array): number => {
    const inward = at === from ? 1 : -1
    let i = at
    while (Math.abs(o.at[i] - o.at[at]) < slack && i + inward > from && i + inward < to) i += inward
    const k = Math.min(1, angleBetween(directionAt(p, o.x[i], o.y[i]), [x[i], y[i]]) / KINK_AT)
    return KINK * k * k
  }
  return (
    (p.kind === 'line' ? LINE : ARC) +
    0.5 * (sq / Math.max(len, 1e-12) / (tol * tol)) +
    0.25 * (most / tol) * (most / tol) +
    (AWRY * awry) / (8 * tol) +
    SCRAP * scrap * (open.start && open.end ? 1 : 2) +
    (open.start ? end(from, o.outX, o.outY) : 0) +
    (open.end ? end(to, o.inX, o.inY) : 0)
  )
}

function candidates(o: Outline, from: number, to: number, tol: number, over?: Iso, side?: 'start' | 'end'): { prim: Prim; cost: number }[] {
  const out: { prim: Prim; cost: number }[] = []
  const c = cloud(o, from, to, over)
  const mid = (from + to) >> 1
  const open = { start: side !== 'start', end: side !== 'end' }
  const line = fitLine(c, [o.x[to] - o.x[from], o.y[to] - o.y[from]])
  if (line) {
    // over an axis a line runs square to it
    const square = !over || angleBetween(applyDirection(over, line), [-Math.cos(line.phi), -Math.sin(line.phi)]) < 0.01
    const cost = square ? weigh(o, line, from, to, tol, open) : null
    if (cost !== null) out.push({ prim: line, cost })
  }
  if (to - from >= 2 || over) {
    // which way it turns, by the area between the stretch and its chord
    let area = 0
    for (let i = from; i < to; i++) area += (o.x[i] - o.x[from]) * (o.y[i + 1] - o.y[from]) - (o.y[i] - o.y[from]) * (o.x[i + 1] - o.x[from])
    const arc = fitCircle(c, area >= 0 ? 1 : -1)
    if (arc) {
      const turned = ((o.at[to] - o.at[from]) * (over ? 2 : 1)) / arc.r
      const follows = weigh(o, arc, from, to, tol, open)
      const cost = follows === null ? null : follows + SHALLOW * Math.max(0, 1 - turned / SHALLOW_AT)
      // almost straight is straight: an arc has to turn by a few degrees to be one
      if (cost !== null && turned > 0.07 && angleBetween(directionAt(arc, o.x[mid], o.y[mid]), [o.outX[mid], o.outY[mid]]) < 1) out.push({ prim: arc, cost })
    }
  }
  return out
}

function applyDirection(g: Iso, l: LinePrim): Pt {
  const a = applyIso(g, 0, 0)
  const b = applyIso(g, Math.cos(l.phi), Math.sin(l.phi))
  return [b[0] - a[0], b[1] - a[1]]
}

/**
 * The cheapest chain of lines and arcs along an open stretch. `start` and
 * `end`: reflections over the axes the stretch goes from and to, when it is
 * one part of a symmetric outline.
 */
export function segment(o: Outline, tol: number, start?: Iso, end?: Iso): Piece[] {
  const last = o.n - 1
  const stride = Math.max(1, Math.ceil(o.n / BREAKS))
  const at: number[] = []
  for (let i = 0; i <= last; i++) if (i === 0 || i === last || i % stride === 0 || turnAt(o, i) > 0.35) at.push(i)
  const m = at.length
  const best = new Float64Array(m).fill(Infinity)
  const from: ({ k: number; piece: Piece } | null)[] = new Array(m).fill(null)
  best[0] = 0
  for (let a = 0; a < m - 1; a++) {
    if (!Number.isFinite(best[a])) continue
    const paid = best[a] + (a > 0 && !o.anchor[at[a]] ? NO_ANCHOR * (1 - Math.min(1, turnAt(o, at[a]))) : 0)
    let missed = 0
    for (let b = a + 1; b < m && missed < 6; b++) {
      let found = false
      const take = (list: { prim: Prim; cost: number }[], share: number, over?: 'start' | 'end') => {
        for (const c of list) {
          found = true
          const cost = paid + c.cost * share
          if (cost < best[b]) {
            best[b] = cost
            from[b] = { k: a, piece: { prim: c.prim, from: at[a], to: at[b], ...(over ? { over } : {}) } }
          }
        }
      }
      take(candidates(o, at[a], at[b], tol), 1)
      // over an axis it is half of one: the other half is its own image
      if (start && a === 0) take(candidates(o, at[a], at[b], tol, start, 'start'), 0.5, 'start')
      if (end && b === m - 1) take(candidates(o, at[a], at[b], tol, end, 'end'), 0.5, 'end')
      missed = found ? 0 : missed + 1
    }
    // one step is always a line, so the chain always reaches the end
    if (!Number.isFinite(best[a + 1])) {
      const line = fitLine(cloud(o, at[a], at[a + 1]), [o.x[at[a + 1]] - o.x[at[a]], o.y[at[a + 1]] - o.y[at[a]]]) ?? { kind: 'line' as const, phi: 0, d: o.y[at[a]] }
      best[a + 1] = paid + LINE * 4
      from[a + 1] = { k: a, piece: { prim: line, from: at[a], to: at[a + 1] } }
    }
  }
  const out: Piece[] = []
  for (let b = m - 1; b > 0; b = from[b]!.k) out.unshift(from[b]!.piece)
  return settled(o, out, start, end)
}

/** Each break moved to where its two sides part best, and both fitted again. */
function settled(o: Outline, pieces: Piece[], start?: Iso, end?: Iso): Piece[] {
  const out = pieces.map((p) => ({ ...p }))
  for (let round = 0; round < 2; round++) {
    for (let k = 0; k + 1 < out.length; k++) {
      const a = out[k]
      const b = out[k + 1]
      const lo = Math.max(a.from + (a.prim.kind === 'arc' ? 2 : 1), a.to - 6)
      const hi = Math.min(b.to - (b.prim.kind === 'arc' ? 2 : 1), b.from + 6)
      let bestAt = a.to
      let bestCost = Infinity
      for (let i = lo; i <= hi; i++) {
        let sum = o.anchor[i] ? 0 : 1e-12
        for (let j = lo; j <= hi; j++) {
          const e = offsetFrom(j < i ? a.prim : b.prim, o.x[j], o.y[j])
          sum += e * e
        }
        if (sum < bestCost) {
          bestCost = sum
          bestAt = i
        }
      }
      a.to = bestAt
      b.from = bestAt
    }
    for (const p of out) {
      const c = cloud(o, p.from, p.to, p.over === 'start' ? start : p.over === 'end' ? end : undefined)
      const again = p.prim.kind === 'line' ? fitLine(c, [Math.cos(p.prim.phi), Math.sin(p.prim.phi)]) : c.x.length > 2 ? fitCircle(c, p.prim.s) : null
      if (again && farthest(o, again, p.from, p.to) <= farthest(o, p.prim, p.from, p.to) * 1.5 + 1e-9) p.prim = again
    }
  }
  return out
}

/* ------------------------------------------------------------------ */
/* Whole outlines                                                      */
/* ------------------------------------------------------------------ */

export interface EllipseShape {
  cx: number
  cy: number
  rx: number
  ry: number
  /** The angle of `rx`, radians. */
  rotation: number
}

/** The circle a closed outline is, if it is one. */
export function wholeCircle(o: Outline, tol: number): ArcPrim | null {
  if (!o.closed || o.n < 6) return null
  let area = 0
  for (let i = 0; i < o.n; i++) area += o.x[i] * o.y[(i + 1) % o.n] - o.y[i] * o.x[(i + 1) % o.n]
  const c = fitCircle(cloud(o, 0, o.n - 1), area >= 0 ? 1 : -1)
  if (!c || farthest(o, c, 0, o.n - 1) > Math.min(tol, c.r * 0.09)) return null
  return roundAll(o, (x, y) => directionAt(c, x, y)) && Math.abs(o.length - 2 * Math.PI * c.r) < c.r * 0.6 ? c : null
}

/**
 * It runs as the curve does, nearly everywhere, its directions taken over a
 * few steps so that a trace's jitter is not a corner. A polygon of few sides
 * near a circle is a polygon.
 */
function roundAll(o: Outline, dir: (x: number, y: number) => Pt): boolean {
  let off = 0
  let anchors = 0
  let corners = 0
  const k = Math.max(1, Math.min(Math.floor(o.n / 24), 4))
  for (let i = 0; i < o.n; i++) {
    const a = (i + o.n - k) % o.n
    const b = (i + k) % o.n
    const t = Math.min(1, angleBetween(dir(o.x[i], o.y[i]), [o.x[b] - o.x[a], o.y[b] - o.y[a]]) / 0.5)
    off += t * t * o.w[i]
    if (!o.anchor[i]) continue
    anchors++
    corners += turnAt(o, i)
  }
  return off / o.length < 0.1 && !(anchors <= 20 && corners > Math.PI)
}

/** The ellipse a closed outline is, if it is one and not a circle. */
export function wholeEllipse(o: Outline, tol: number): EllipseShape | null {
  if (!o.closed || o.n < 8) return null
  let mx = 0
  let my = 0
  for (let i = 0; i < o.n; i++) {
    mx += o.x[i] * o.w[i]
    my += o.y[i] * o.w[i]
  }
  mx /= o.length
  my /= o.length
  const size = o.length / 6
  // a x² + b xy + c y² + d x + e y = 1, round the middle, where the right side cannot be zero
  const A = Array.from({ length: 5 }, () => new Float64Array(6))
  const row = new Float64Array(5)
  for (let i = 0; i < o.n; i++) {
    const x = (o.x[i] - mx) / size
    const y = (o.y[i] - my) / size
    row.set([x * x, x * y, y * y, x, y])
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) A[r][c] += row[r] * row[c] * o.w[i]
      A[r][5] += row[r] * o.w[i]
    }
  }
  const s = solveSmall(A)
  if (!s) return null
  const [a, b, c, d, e] = s
  const det = 4 * a * c - b * b
  if (!(det > 1e-9)) return null
  const x0 = (b * e - 2 * c * d) / det
  const y0 = (b * d - 2 * a * e) / det
  const k = 1 - (d * x0 + e * y0) / 2
  const mean = (a + c) / 2
  const diff = Math.hypot((a - c) / 2, b / 2)
  const r1 = Math.sqrt(k / (mean - diff))
  const r2 = Math.sqrt(k / (mean + diff))
  if (!(r1 > 0) || !(r2 > 0) || r1 > r2 * 12) return null
  const rotation = Math.atan2(-b, c - a) / 2
  const shape: EllipseShape = { cx: x0 * size + mx, cy: y0 * size + my, rx: r1 * size, ry: r2 * size, rotation }
  if (shape.rx - shape.ry < tol * 1.5) return null
  for (let i = 0; i < o.n; i++) if (ellipseOffset(shape, o.x[i], o.y[i]) > Math.min(tol, shape.ry * 0.09)) return null
  return roundAll(o, (x, y) => {
    const cs = Math.cos(rotation)
    const sn = Math.sin(rotation)
    const u = ((x - shape.cx) * cs + (y - shape.cy) * sn) / (shape.rx * shape.rx)
    const v = (-(x - shape.cx) * sn + (y - shape.cy) * cs) / (shape.ry * shape.ry)
    const g: Pt = [u * cs - v * sn, u * sn + v * cs]
    const turn = o.inX[0] * -(o.y[0] - shape.cy) + o.inY[0] * (o.x[0] - shape.cx) >= 0 ? 1 : -1
    return [-g[1] * turn, g[0] * turn]
  })
    ? shape
    : null
}

/** A point's distance from an ellipse, to first order: what a tolerance needs. */
export function ellipseOffset(e: EllipseShape, x: number, y: number): number {
  const cs = Math.cos(e.rotation)
  const sn = Math.sin(e.rotation)
  const u = ((x - e.cx) * cs + (y - e.cy) * sn) / e.rx
  const v = (-(x - e.cx) * sn + (y - e.cy) * cs) / e.ry
  const g = 2 * Math.hypot(u / e.rx, v / e.ry)
  return g < 1e-12 ? e.ry : Math.abs(u * u + v * v - 1) / g
}

function solveSmall(A: Float64Array[]): number[] | null {
  const n = A.length
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r
    if (Math.abs(A[p][c]) < 1e-14) return null
    ;[A[c], A[p]] = [A[p], A[c]]
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = A[r][c] / A[c][c]
      for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k]
    }
  }
  return A.map((row, i) => row[n] / row[i])
}
