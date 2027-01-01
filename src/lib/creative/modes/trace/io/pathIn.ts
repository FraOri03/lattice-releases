import { applyToPoint, type Matrix } from '../../../object/transform.js'
import type { Anchor, PathGeometry } from '../geometry/path.js'
import { subpathFrom } from '../geometry/path.js'

/**
 * Paths coming in (26.12): the drawing commands other formats speak — move,
 * line, cubic, quadratic, elliptical arc, close — built into Trace's anchors
 * with relative handles, through a matrix. Shared by SVG and PDF import.
 *
 * An anchor whose two handles point opposite ways along one line is marked
 * smooth: that is what a curve drawn smooth in another editor arrives as, and
 * editing it then keeps it smooth. Everything else is a corner.
 */

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

export class PathBuilder {
  private readonly subpaths: { anchors: Anchor[]; closed: boolean }[] = []
  private current: Anchor[] | null = null
  /** The current point and the start of the current subpath, untransformed. */
  private cx = 0
  private cy = 0
  private sx = 0
  private sy = 0
  /** The last control point, for SVG's smooth curves. */
  private lastCubic: { x: number; y: number } | null = null
  private lastQuad: { x: number; y: number } | null = null

  constructor(private readonly m: Matrix = IDENTITY) {}

  private point(x: number, y: number): { x: number; y: number } {
    return applyToPoint(this.m, { x, y })
  }

  get position(): { x: number; y: number } {
    return { x: this.cx, y: this.cy }
  }

  get empty(): boolean {
    return this.subpaths.length === 0 && !this.current
  }

  moveTo(x: number, y: number): this {
    this.finish(false)
    const p = this.point(x, y)
    this.current = [{ x: p.x, y: p.y, inX: 0, inY: 0, outX: 0, outY: 0, kind: 'c' }]
    this.cx = this.sx = x
    this.cy = this.sy = y
    this.lastCubic = this.lastQuad = null
    return this
  }

  private ensure(): Anchor[] {
    if (!this.current) this.moveTo(this.cx, this.cy)
    return this.current!
  }

  lineTo(x: number, y: number): this {
    const anchors = this.ensure()
    const p = this.point(x, y)
    anchors.push({ x: p.x, y: p.y, inX: 0, inY: 0, outX: 0, outY: 0, kind: 'c' })
    this.cx = x
    this.cy = y
    this.lastCubic = this.lastQuad = null
    return this
  }

  curveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): this {
    const anchors = this.ensure()
    const prev = anchors[anchors.length - 1]
    const c1 = this.point(x1, y1)
    const c2 = this.point(x2, y2)
    const p = this.point(x, y)
    prev.outX = c1.x - prev.x
    prev.outY = c1.y - prev.y
    anchors.push({ x: p.x, y: p.y, inX: c2.x - p.x, inY: c2.y - p.y, outX: 0, outY: 0, kind: 'c' })
    this.cx = x
    this.cy = y
    this.lastCubic = { x: x2, y: y2 }
    this.lastQuad = null
    return this
  }

  /** SVG's `S`: the first control point is the previous curve's second, reflected. */
  smoothCurveTo(x2: number, y2: number, x: number, y: number): this {
    const c = this.lastCubic
    const x1 = c ? 2 * this.cx - c.x : this.cx
    const y1 = c ? 2 * this.cy - c.y : this.cy
    return this.curveTo(x1, y1, x2, y2, x, y)
  }

  quadTo(qx: number, qy: number, x: number, y: number): this {
    // a quadratic is the cubic with its control point two thirds of the way along each side
    const x0 = this.cx
    const y0 = this.cy
    this.curveTo(x0 + (2 / 3) * (qx - x0), y0 + (2 / 3) * (qy - y0), x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x, y)
    this.lastQuad = { x: qx, y: qy }
    this.lastCubic = null
    return this
  }

  /** SVG's `T`. */
  smoothQuadTo(x: number, y: number): this {
    const q = this.lastQuad
    return this.quadTo(q ? 2 * this.cx - q.x : this.cx, q ? 2 * this.cy - q.y : this.cy, x, y)
  }

  /** SVG's elliptical arc, as cubics of at most a quarter turn each. */
  arcTo(rx: number, ry: number, rotation: number, largeArc: boolean, sweep: boolean, x: number, y: number): this {
    const x0 = this.cx
    const y0 = this.cy
    if ((x0 === x && y0 === y) || rx === 0 || ry === 0) return x0 === x && y0 === y ? this : this.lineTo(x, y)
    rx = Math.abs(rx)
    ry = Math.abs(ry)
    const phi = (rotation * Math.PI) / 180
    const cos = Math.cos(phi)
    const sin = Math.sin(phi)
    const dx = (x0 - x) / 2
    const dy = (y0 - y) / 2
    const x1p = cos * dx + sin * dy
    const y1p = -sin * dx + cos * dy
    // radii too small to reach are scaled up until they do
    const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry)
    if (lambda > 1) {
      rx *= Math.sqrt(lambda)
      ry *= Math.sqrt(lambda)
    }
    const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p
    const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p
    const coef = (largeArc !== sweep ? 1 : -1) * Math.sqrt(Math.max(0, num / den))
    const cxp = (coef * rx * y1p) / ry
    const cyp = (-coef * ry * x1p) / rx
    const cx = cos * cxp - sin * cyp + (x0 + x) / 2
    const cy = sin * cxp + cos * cyp + (y0 + y) / 2
    const angle = (ux: number, uy: number, vx: number, vy: number) => {
      const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
      return a
    }
    const theta1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry)
    let delta = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
    if (!sweep && delta > 0) delta -= 2 * Math.PI
    if (sweep && delta < 0) delta += 2 * Math.PI
    const segments = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9))
    const step = delta / segments
    const k = (4 / 3) * Math.tan(step / 4)
    let t = theta1
    for (let i = 0; i < segments; i++) {
      const t2 = t + step
      const e = (a: number) => ({ x: cx + rx * Math.cos(a) * cos - ry * Math.sin(a) * sin, y: cy + rx * Math.cos(a) * sin + ry * Math.sin(a) * cos })
      const d = (a: number) => ({ x: -rx * Math.sin(a) * cos - ry * Math.cos(a) * sin, y: -rx * Math.sin(a) * sin + ry * Math.cos(a) * cos })
      const p1 = e(t)
      const p2 = e(t2)
      const d1 = d(t)
      const d2 = d(t2)
      const end = i === segments - 1 ? { x, y } : p2
      this.curveTo(p1.x + k * d1.x, p1.y + k * d1.y, p2.x - k * d2.x, p2.y - k * d2.y, end.x, end.y)
      t = t2
    }
    this.lastCubic = null
    return this
  }

  rect(x: number, y: number, w: number, h: number): this {
    return this.moveTo(x, y).lineTo(x + w, y).lineTo(x + w, y + h).lineTo(x, y + h).close()
  }

  close(): this {
    this.finish(true)
    this.cx = this.sx
    this.cy = this.sy
    this.lastCubic = this.lastQuad = null
    return this
  }

  private finish(closed: boolean): void {
    const anchors = this.current
    this.current = null
    if (!anchors || !anchors.length) return
    if (closed && anchors.length > 1) {
      // a closing segment that ends on the start is the start: one anchor, both handles
      const first = anchors[0]
      const last = anchors[anchors.length - 1]
      if (Math.abs(first.x - last.x) < 1e-9 && Math.abs(first.y - last.y) < 1e-9) {
        first.inX = last.inX
        first.inY = last.inY
        anchors.pop()
      }
    }
    // a lone move draws nothing
    if (anchors.length === 1 && !closed) return
    for (const a of anchors) a.kind = smooth(a) ? 's' : 'c'
    this.subpaths.push({ anchors, closed })
  }

  geometry(): PathGeometry {
    this.finish(false)
    return { subpaths: this.subpaths.map((s) => subpathFrom(s.anchors, s.closed)) }
  }
}

function smooth(a: Anchor): boolean {
  const li = Math.hypot(a.inX, a.inY)
  const lo = Math.hypot(a.outX, a.outY)
  if (li < 1e-9 || lo < 1e-9) return false
  // opposite directions, within half a degree
  return (a.inX * a.outX + a.inY * a.outY) / (li * lo) < -0.99996
}

/**
 * SVG path data into a builder. Malformed data stops where it breaks, as
 * browsers render it: everything before the error is kept.
 */
export function parsePathData(d: string, b: PathBuilder): PathBuilder {
  const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? []
  let i = 0
  let cmd = ''
  const num = (): number | null => {
    const t = tokens[i]
    if (t === undefined || /^[A-Za-z]/.test(t)) return null
    i++
    return Number(t)
  }
  // an arc's flags may be written together with what follows ("a10 10 0 01 20 20", "a5 5 0 00.8.2")
  const flag = (): boolean | null => {
    const t = tokens[i]
    if (t === undefined) return null
    if (t === '0' || t === '1') {
      i++
      return t === '1'
    }
    if (/^[01][\d.]/.test(t)) {
      tokens[i] = t.slice(1)
      return t[0] === '1'
    }
    return null
  }
  while (i < tokens.length) {
    const t = tokens[i]
    if (/^[A-Za-z]/.test(t)) {
      cmd = t
      i++
      if (cmd === 'Z' || cmd === 'z') {
        b.close()
        continue
      }
    } else if (!cmd) break
    const rel = cmd === cmd.toLowerCase()
    const { x: px, y: py } = b.position
    const X = (v: number) => (rel ? px + v : v)
    const Y = (v: number) => (rel ? py + v : v)
    const C = cmd.toUpperCase()
    if (C === 'M') {
      const x = num()
      const y = num()
      if (x === null || y === null) break
      b.moveTo(X(x), Y(y))
      // more pairs after a move are lines
      cmd = rel ? 'l' : 'L'
    } else if (C === 'L') {
      const x = num()
      const y = num()
      if (x === null || y === null) break
      b.lineTo(X(x), Y(y))
    } else if (C === 'H') {
      const x = num()
      if (x === null) break
      b.lineTo(rel ? px + x : x, py)
    } else if (C === 'V') {
      const y = num()
      if (y === null) break
      b.lineTo(px, rel ? py + y : y)
    } else if (C === 'C') {
      const v = [num(), num(), num(), num(), num(), num()]
      if (v.some((n) => n === null)) break
      b.curveTo(X(v[0]!), Y(v[1]!), X(v[2]!), Y(v[3]!), X(v[4]!), Y(v[5]!))
    } else if (C === 'S') {
      const v = [num(), num(), num(), num()]
      if (v.some((n) => n === null)) break
      b.smoothCurveTo(X(v[0]!), Y(v[1]!), X(v[2]!), Y(v[3]!))
    } else if (C === 'Q') {
      const v = [num(), num(), num(), num()]
      if (v.some((n) => n === null)) break
      b.quadTo(X(v[0]!), Y(v[1]!), X(v[2]!), Y(v[3]!))
    } else if (C === 'T') {
      const x = num()
      const y = num()
      if (x === null || y === null) break
      b.smoothQuadTo(X(x), Y(y))
    } else if (C === 'A') {
      const rx = num()
      const ry = num()
      const rot = num()
      const large = flag()
      const sweep = flag()
      const x = num()
      const y = num()
      if (rx === null || ry === null || rot === null || large === null || sweep === null || x === null || y === null) break
      b.arcTo(rx, ry, rot, large, sweep, X(x), Y(y))
    } else break
  }
  return b
}
