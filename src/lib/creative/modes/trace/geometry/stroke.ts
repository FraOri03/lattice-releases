import type { Polyline } from './path'

/**
 * Stroke tessellation (26.1).
 *
 * A stroke is turned into a set of triangles whose **union** is the stroked
 * area. The renderer marks that union in the stencil buffer and covers it once
 * — so the triangles may overlap each other freely, at joins, inside tight
 * curves and where a path crosses itself, and a translucent stroke is still
 * painted exactly once per pixel. That is the property that makes this simple
 * enough to be right: no outline has to be cleaned of self-intersections, and
 * the inner side of a join needs no geometry at all because the two segment
 * quads already cover it.
 *
 * The same triangles are what hit testing reads, so "the pointer is on the
 * stroke" means exactly "the renderer painted this pixel", at any zoom.
 *
 * ## Joins happen at anchors, not inside curves
 *
 * The author's join style (miter, round, bevel) applies where the path has a
 * corner — at an anchor. The flattener also introduces vertices *inside* a
 * curve, where there is no corner, only a polyline approximating a smooth
 * bend; there the join is chosen to reproduce the smooth offset (a miter for
 * the tiny turns flattening produces, a round join for the rare sharp one at a
 * cusp), never the author's bevel, which would facet every curve.
 */

export type LineCap = 'butt' | 'round' | 'square'
export type LineJoin = 'miter' | 'round' | 'bevel'

export interface StrokeGeometryStyle {
  width: number
  cap: LineCap
  join: LineJoin
  /** SVG semantics: the limit on miter length / stroke width. */
  miterLimit: number
  /** Dash and gap lengths, alternating. Empty for a solid stroke. */
  dash: readonly number[]
  dashOffset: number
  /** `corners`: a whole number of patterns per stretch between corners (26.5). */
  dashAlign?: 'exact' | 'corners'
  /** Variable width: multiples of `width` at fractions of each subpath's length (26.5). */
  profile?: readonly { at: number; width: number }[]
}

export const SOLID_STROKE: StrokeGeometryStyle = {
  width: 1,
  cap: 'butt',
  join: 'miter',
  miterLimit: 4,
  dash: [],
  dashOffset: 0,
}

/** Six numbers per triangle: x0 y0 x1 y1 x2 y2. */
export type Triangles = number[]

/* ------------------------------------------------------------------ */
/* Polyline hygiene                                                     */
/* ------------------------------------------------------------------ */

interface CleanLine {
  xs: number[]
  ys: number[]
  anchor: boolean[]
  /** Anchors where the curve turns (26.5) — what dashes align to. */
  corner?: boolean[]
  closed: boolean
  /** Direction for a zero-length line, where square caps need an orientation. */
  dir?: { x: number; y: number }
  /** Half-widths per vertex, for a variable-width stroke (26.5). */
  hw?: number[]
}

/**
 * Drop consecutive duplicate vertices. A zero-length segment has no direction,
 * and a join computed from it points anywhere — this is where the stray
 * triangle that sometimes flashes at a path's first anchor comes from in
 * renderers that skip the step.
 */
function clean(line: Polyline, epsilon: number): CleanLine {
  const xs: number[] = []
  const ys: number[] = []
  const anchor: boolean[] = []
  const corner: boolean[] = []
  for (let i = 0; i < line.pts.length; i += 2) {
    const x = line.pts[i]
    const y = line.pts[i + 1]
    const a = line.anchors[i / 2] !== 0
    const c = line.anchors[i / 2] === 2
    const n = xs.length
    if (n && Math.abs(xs[n - 1] - x) <= epsilon && Math.abs(ys[n - 1] - y) <= epsilon) {
      anchor[n - 1] = anchor[n - 1] || a
      corner[n - 1] = corner[n - 1] || c
      continue
    }
    xs.push(x)
    ys.push(y)
    anchor.push(a)
    corner.push(c)
  }
  if (line.closed && xs.length > 1) {
    const n = xs.length
    if (Math.abs(xs[0] - xs[n - 1]) <= epsilon && Math.abs(ys[0] - ys[n - 1]) <= epsilon) {
      anchor[0] = anchor[0] || anchor[n - 1]
      corner[0] = corner[0] || corner[n - 1]
      corner.pop()
      xs.pop()
      ys.pop()
      anchor.pop()
    }
  }
  return { xs, ys, anchor, corner, closed: line.closed && xs.length > 2 }
}

/* ------------------------------------------------------------------ */
/* Dashing                                                              */
/* ------------------------------------------------------------------ */

/**
 * Normalise a dash array the SVG way: an odd-length pattern is repeated so it
 * alternates dash/gap correctly, and a pattern that sums to nothing (or has a
 * negative entry) means a solid stroke rather than an infinite loop.
 */
export function normalizeDash(dash: readonly number[]): number[] {
  if (!dash.length) return []
  if (dash.some((d) => !Number.isFinite(d) || d < 0)) return []
  const pattern = dash.length % 2 === 1 ? [...dash, ...dash] : [...dash]
  const total = pattern.reduce((a, b) => a + b, 0)
  return total > 0 ? pattern : []
}

/**
 * Split a line into its dashes, by arc length along the polyline. The
 * polyline is already within the flattening tolerance of the curve, so its
 * length is the curve's length to the same tolerance — which is what keeps
 * dashes evenly spaced around a bend instead of bunching on its outside.
 */
function dashLine(line: CleanLine, pattern: readonly number[], offset: number): CleanLine[] {
  const n = line.xs.length
  const segCount = line.closed ? n : n - 1
  if (segCount < 1) return [line]
  const total = pattern.reduce((a, b) => a + b, 0)
  // phase within the pattern at the start of the line
  let phase = ((offset % total) + total) % total
  let index = 0
  while (phase >= pattern[index]) {
    phase -= pattern[index]
    index = (index + 1) % pattern.length
  }
  let remaining = pattern[index] - phase
  let on = index % 2 === 0

  const pen = new DashPen(line)
  if (on) pen.begin(0)

  for (let s = 0; s < segCount; s++) {
    const i = s
    const j = (s + 1) % n
    const len = Math.hypot(line.xs[j] - line.xs[i], line.ys[j] - line.ys[i])
    let at = 0
    while (len - at > remaining) {
      at += remaining
      if (on) pen.cut(i, j, at / len)
      else pen.start(i, j, at / len)
      on = !on
      index = (index + 1) % pattern.length
      remaining = pattern[index]
    }
    remaining -= len - at
    if (on) pen.reach(j)
  }
  pen.finish()
  return pen.dashes
}

/**
 * Builds dashes out of a line: begun at a vertex or part-way along a segment,
 * extended to vertices, cut part-way along a segment. Half-widths, when the
 * line has them, are interpolated at every cut, so a dash of a variable-width
 * stroke is exactly as wide as the stroke where it is.
 */
class DashPen {
  readonly dashes: CleanLine[] = []
  current: CleanLine | null = null

  constructor(private readonly line: CleanLine) {}

  private point(i: number, j: number, t: number): { x: number; y: number; hw?: number } {
    const l = this.line
    const p = { x: l.xs[i] + (l.xs[j] - l.xs[i]) * t, y: l.ys[i] + (l.ys[j] - l.ys[i]) * t }
    return l.hw ? { ...p, hw: l.hw[i] + (l.hw[j] - l.hw[i]) * t } : p
  }

  private open(p: { x: number; y: number; hw?: number }, dx: number, dy: number): void {
    this.current = { xs: [p.x], ys: [p.y], anchor: [false], closed: false, dir: { x: dx, y: dy }, ...(p.hw !== undefined ? { hw: [p.hw] } : {}) }
  }

  // a dash boundary that lands exactly on a vertex would otherwise add the
  // same point twice, and a zero-length segment has no direction to offset
  private append(p: { x: number; y: number; hw?: number }, anchor: boolean): void {
    const c = this.current
    if (!c) return
    const k = c.xs.length - 1
    if (k >= 0 && c.xs[k] === p.x && c.ys[k] === p.y) {
      c.anchor[k] = c.anchor[k] || anchor
      return
    }
    c.xs.push(p.x)
    c.ys.push(p.y)
    c.anchor.push(anchor)
    if (c.hw && p.hw !== undefined) c.hw.push(p.hw)
  }

  /** Begin a dash at vertex `v`. */
  begin(v: number): void {
    const l = this.line
    const next = (v + 1) % l.xs.length
    this.open({ x: l.xs[v], y: l.ys[v], ...(l.hw ? { hw: l.hw[v] } : {}) }, l.xs[next] - l.xs[v], l.ys[next] - l.ys[v])
    this.current!.anchor[0] = l.anchor[v]
  }

  /** Begin a dash part-way along the segment `i → j`. */
  start(i: number, j: number, t: number): void {
    const l = this.line
    this.open(this.point(i, j, t), l.xs[j] - l.xs[i], l.ys[j] - l.ys[i])
  }

  /** End the current dash part-way along the segment `i → j`. */
  cut(i: number, j: number, t: number): void {
    this.append(this.point(i, j, t), false)
    this.finish()
  }

  /** Extend the current dash to vertex `v`. */
  reach(v: number): void {
    const l = this.line
    this.append({ x: l.xs[v], y: l.ys[v], ...(l.hw ? { hw: l.hw[v] } : {}) }, l.anchor[v])
  }

  finish(): void {
    if (this.current) this.dashes.push(this.current)
    this.current = null
  }
}

/**
 * Does the line turn at vertex `v`? A smooth anchor is not a corner: the
 * flattener marks the anchors whose tangents differ, and a line built without
 * those marks falls back to the angle the polyline turns through.
 */
function isCorner(line: CleanLine, v: number): boolean {
  const n = line.xs.length
  if (!line.anchor[v]) return false
  if (!line.closed && (v === 0 || v === n - 1)) return false
  if (line.corner) return line.corner[v]
  const p = (v - 1 + n) % n
  const q = (v + 1) % n
  const ax = line.xs[v] - line.xs[p]
  const ay = line.ys[v] - line.ys[p]
  const bx = line.xs[q] - line.xs[v]
  const by = line.ys[q] - line.ys[v]
  const turn = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by))
  return turn > 0.01
}

function rotate(line: CleanLine, start: number): CleanLine {
  if (start === 0) return line
  const r = <T>(a: T[]) => [...a.slice(start), ...a.slice(0, start)]
  return {
    ...line,
    xs: r(line.xs),
    ys: r(line.ys),
    anchor: r(line.anchor),
    ...(line.corner ? { corner: r(line.corner) } : {}),
    ...(line.hw ? { hw: r(line.hw) } : {}),
  }
}

/**
 * Dashes aligned to corners and ends (26.5's `dashAlign: 'corners'`).
 *
 * The line is cut into stretches at its corners. Each stretch is given a whole
 * number of patterns, scaled to fit it exactly, and starts and ends where a
 * dash should be: **centred on a corner**, so the dash bends round it with the
 * stroke's join instead of stopping short of it, and **starting or ending at an
 * open path's end**, so the path visibly reaches both. With `a` the phase the
 * stretch starts at (0 at an end, half the first dash at a corner) and `b` the
 * phase it ends at (the whole first dash at an end, half of it at a corner), a
 * stretch of length `L` holds `n` patterns of length `P` scaled by
 * `s = L / (nP + b − a)`, with `n` the nearest whole number that fits.
 */
function dashLineCorners(input: CleanLine, pattern: readonly number[]): CleanLine[] {
  const n0 = input.xs.length
  if (n0 < 2) return [input]
  let corners: number[] = []
  for (let v = 0; v < n0; v++) if (isCorner(input, v)) corners.push(v)
  const line = input.closed && corners.length ? rotate(input, corners[0]) : input
  if (input.closed && corners.length) corners = corners.map((c) => c - corners[0])
  const n = line.xs.length
  const segCount = line.closed ? n : n - 1
  const bounds = [0, ...corners.filter((c) => c > 0), line.closed ? n : n - 1]
  const total = pattern.reduce((a, b) => a + b, 0)
  const d0 = pattern[0]
  const segLen = (s: number) => Math.hypot(line.xs[(s + 1) % n] - line.xs[s], line.ys[(s + 1) % n] - line.ys[s])

  const pen = new DashPen(line)
  let index = 0
  let remaining = 0
  let on = true
  for (let k = 0; k + 1 < bounds.length; k++) {
    const from = bounds[k]
    const to = bounds[k + 1]
    let length = 0
    for (let s = from; s < to; s++) length += segLen(s)
    const a = !line.closed && from === 0 ? 0 : d0 / 2
    const b = !line.closed && to === n - 1 ? d0 : d0 / 2
    const whole = Math.max(b - a > 0 ? 0 : 1, Math.round((length - (b - a)) / total))
    const span = whole * total + (b - a)
    const scale = span > 0 && length > 0 ? length / span : 1
    // every stretch starts inside the first dash: continue the dash that
    // bends round the corner, or begin one
    index = 0
    remaining = (d0 - a) * scale
    on = true
    if (!pen.current) pen.begin(from)
    for (let s = from; s < to; s++) {
      const j = (s + 1) % n
      const len = segLen(s)
      let at = 0
      // the last toggle of a stretch lands on its end, where rounding decides
      // it; the stretch's end is handled below instead
      while (len - at > remaining + 1e-9 * Math.max(1, len)) {
        at += remaining
        if (on) pen.cut(s, j, at / len)
        else pen.start(s, j, at / len)
        on = !on
        index = (index + 1) % pattern.length
        remaining = pattern[index] * scale
      }
      remaining -= len - at
      if (on) pen.reach(j)
    }
    const atEnd = !line.closed && to === n - 1
    if (!on && !atEnd) {
      // rounding put the corner on a toggle: the dash that should be centred
      // on it starts here
      pen.begin(to % n)
    }
    if (atEnd) pen.finish()
  }
  pen.finish()
  const dashes = pen.dashes
  if (line.closed && dashes.length > 1) {
    // the last dash ends where the first begins, at the first corner: one dash
    const first = dashes[0]
    const last = dashes.pop()!
    dashes[0] = {
      ...first,
      xs: [...last.xs, ...first.xs.slice(1)],
      ys: [...last.ys, ...first.ys.slice(1)],
      anchor: [...last.anchor.slice(0, -1), true, ...first.anchor.slice(1)],
      dir: last.dir,
      ...(first.hw && last.hw ? { hw: [...last.hw, ...first.hw.slice(1)] } : {}),
    }
  } else if (line.closed && dashes.length === 1) {
    dashes[0] = { ...dashes[0], closed: segCount > 2 && dashes[0].xs.length > n }
  }
  return dashes
}

/**
 * Half-widths per vertex from a width profile: `at` is a fraction of the
 * line's length, `width` a multiple of the stroke's; linear in between, and
 * held flat before the first point and after the last.
 */
export function profileHalfWidths(
  xs: readonly number[],
  ys: readonly number[],
  closed: boolean,
  width: number,
  profile: readonly { at: number; width: number }[],
): number[] {
  const n = xs.length
  const points = [...profile].filter((p) => Number.isFinite(p.at) && Number.isFinite(p.width)).sort((a, b) => a.at - b.at)
  const lengths = [0]
  for (let i = 1; i < n; i++) lengths.push(lengths[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]))
  const total = lengths[n - 1] + (closed && n > 1 ? Math.hypot(xs[0] - xs[n - 1], ys[0] - ys[n - 1]) : 0)
  const at = (u: number): number => {
    if (!points.length) return 1
    if (u <= points[0].at) return points[0].width
    for (let k = 1; k < points.length; k++) {
      if (u <= points[k].at) {
        const a = points[k - 1]
        const b = points[k]
        const span = b.at - a.at
        return span <= 0 ? b.width : a.width + ((b.width - a.width) * (u - a.at)) / span
      }
    }
    return points[points.length - 1].width
  }
  return lengths.map((l) => (Math.max(0, at(total > 0 ? l / total : 0)) * width) / 2)
}

/* ------------------------------------------------------------------ */
/* Tessellation                                                        */
/* ------------------------------------------------------------------ */

/** Angular step for a round join or cap that stays within `tolerance` of the arc. */
function arcSteps(radius: number, sweep: number, tolerance: number): number {
  if (radius <= tolerance) return Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2)))
  const step = 2 * Math.acos(Math.max(-1, Math.min(1, 1 - tolerance / radius)))
  return Math.max(1, Math.min(256, Math.ceil(Math.abs(sweep) / Math.max(step, 1e-3))))
}

function fan(
  out: Triangles,
  cx: number,
  cy: number,
  radius: number,
  from: number,
  sweep: number,
  tolerance: number,
): void {
  const steps = arcSteps(radius, sweep, tolerance)
  let px = cx + Math.cos(from) * radius
  let py = cy + Math.sin(from) * radius
  for (let k = 1; k <= steps; k++) {
    const a = from + (sweep * k) / steps
    const nx = cx + Math.cos(a) * radius
    const ny = cy + Math.sin(a) * radius
    out.push(cx, cy, px, py, nx, ny)
    px = nx
    py = ny
  }
}

/** Signed sweep from angle `a` to angle `b`, in (-π, π]. */
function sweepBetween(a: number, b: number): number {
  let d = b - a
  while (d <= -Math.PI) d += 2 * Math.PI
  while (d > Math.PI) d -= 2 * Math.PI
  return d
}

function join(
  out: Triangles,
  x: number,
  y: number,
  d0x: number,
  d0y: number,
  d1x: number,
  d1y: number,
  hw: number,
  style: LineJoin,
  miterLimit: number,
  tolerance: number,
): void {
  const crossZ = d0x * d1y - d0y * d1x
  const dotP = d0x * d1x + d0y * d1y
  if (Math.abs(crossZ) < 1e-12 && dotP > 0) return // collinear, nothing to fill
  // outer side: opposite to the direction the path turns
  const side = crossZ > 0 ? -1 : 1
  const n0x = -d0y * side
  const n0y = d0x * side
  const n1x = -d1y * side
  const n1y = d1x * side
  const ax = x + n0x * hw
  const ay = y + n0y * hw
  const bx = x + n1x * hw
  const by = y + n1y * hw
  if (style === 'round') {
    const a0 = Math.atan2(n0y, n0x)
    const a1 = Math.atan2(n1y, n1x)
    fan(out, x, y, hw, a0, sweepBetween(a0, a1), tolerance)
    return
  }
  if (style === 'miter') {
    const mx = n0x + n1x
    const my = n0y + n1y
    const ml = Math.hypot(mx, my)
    if (ml > 1e-12) {
      const cosHalf = ml / 2 // |n0 + n1| / 2 = cos(α/2)
      if (cosHalf > 1e-12 && 1 / cosHalf <= miterLimit) {
        const k = hw / cosHalf / ml
        const px = x + mx * k
        const py = y + my * k
        out.push(x, y, ax, ay, px, py, x, y, px, py, bx, by)
        return
      }
    }
  }
  out.push(x, y, ax, ay, bx, by) // bevel, and the miter's fallback past the limit
}

function cap(
  out: Triangles,
  x: number,
  y: number,
  dx: number,
  dy: number,
  hw: number,
  style: LineCap,
  tolerance: number,
): void {
  // (dx, dy) is the unit direction pointing *out* of the line at this end
  if (style === 'butt') return
  const nx = -dy
  const ny = dx
  if (style === 'square') {
    const ax = x + nx * hw
    const ay = y + ny * hw
    const bx = x - nx * hw
    const by = y - ny * hw
    const ex = dx * hw
    const ey = dy * hw
    out.push(ax, ay, bx, by, bx + ex, by + ey, ax, ay, bx + ex, by + ey, ax + ex, ay + ey)
    return
  }
  const start = Math.atan2(ny, nx)
  // from +n to −n through the outward direction: a clockwise half turn in this frame
  const mid = Math.atan2(dy, dx)
  const sweep = sweepBetween(start, mid) * 2
  fan(out, x, y, hw, start, sweep, tolerance)
}

function strokeLine(
  out: Triangles,
  line: CleanLine,
  style: StrokeGeometryStyle,
  tolerance: number,
  curveJoinTolerance: number,
): void {
  const hw = style.width / 2
  const w = line.hw
  const hwAt = (v: number) => (w ? w[v] : hw)
  const n = line.xs.length
  if (n === 0) return
  if (n === 1) {
    const hw = hwAt(0)
    // a zero-length subpath: round and square caps still draw a dot, per SVG
    const dir = line.dir && Math.hypot(line.dir.x, line.dir.y) > 0 ? line.dir : { x: 1, y: 0 }
    const l = Math.hypot(dir.x, dir.y)
    const dx = dir.x / l
    const dy = dir.y / l
    if (style.cap === 'round') fan(out, line.xs[0], line.ys[0], hw, 0, Math.PI * 2, tolerance)
    else if (style.cap === 'square') {
      cap(out, line.xs[0], line.ys[0], dx, dy, hw, 'square', tolerance)
      cap(out, line.xs[0], line.ys[0], -dx, -dy, hw, 'square', tolerance)
    }
    return
  }

  const segCount = line.closed ? n : n - 1
  const dirs: { x: number; y: number }[] = []
  for (let s = 0; s < segCount; s++) {
    const j = (s + 1) % n
    const dx = line.xs[j] - line.xs[s]
    const dy = line.ys[j] - line.ys[s]
    const l = Math.hypot(dx, dy)
    dirs.push(l > 0 ? { x: dx / l, y: dy / l } : (dirs[dirs.length - 1] ?? { x: 1, y: 0 }))
  }

  for (let s = 0; s < segCount; s++) {
    const j = (s + 1) % n
    const d = dirs[s]
    // a variable width makes each segment a trapezoid
    const nx0 = -d.y * hwAt(s)
    const ny0 = d.x * hwAt(s)
    const nx1 = -d.y * hwAt(j)
    const ny1 = d.x * hwAt(j)
    const x0 = line.xs[s]
    const y0 = line.ys[s]
    const x1 = line.xs[j]
    const y1 = line.ys[j]
    out.push(x0 + nx0, y0 + ny0, x0 - nx0, y0 - ny0, x1 - nx1, y1 - ny1)
    out.push(x0 + nx0, y0 + ny0, x1 - nx1, y1 - ny1, x1 + nx1, y1 + ny1)
  }

  const joinAt = (vertex: number, before: number, after: number) => {
    const d0 = dirs[before]
    const d1 = dirs[after]
    const h = hwAt(vertex)
    if (line.anchor[vertex]) {
      join(out, line.xs[vertex], line.ys[vertex], d0.x, d0.y, d1.x, d1.y, h, style.join, style.miterLimit, tolerance)
      return
    }
    // inside a curve: reproduce the smooth offset, whatever the author's join
    const turn = Math.abs(Math.atan2(d0.x * d1.y - d0.y * d1.x, d0.x * d1.x + d0.y * d1.y))
    const joinStyle: LineJoin = turn > curveJoinTolerance ? 'round' : 'miter'
    join(out, line.xs[vertex], line.ys[vertex], d0.x, d0.y, d1.x, d1.y, h, joinStyle, 10, tolerance)
  }

  for (let v = 1; v < n - 1; v++) joinAt(v, v - 1, v)
  if (line.closed) {
    joinAt(n - 1, n - 2, n - 1)
    joinAt(0, n - 1, 0)
  } else {
    const first = dirs[0]
    const last = dirs[segCount - 1]
    cap(out, line.xs[0], line.ys[0], -first.x, -first.y, hwAt(0), style.cap, tolerance)
    cap(out, line.xs[n - 1], line.ys[n - 1], last.x, last.y, hwAt(n - 1), style.cap, tolerance)
  }
}

/**
 * Tessellate a stroke. `tolerance` is the flattening tolerance of the space the
 * polylines are in; round joins and caps use it too, so a round cap at 6400%
 * is as smooth as the curve it ends.
 */
export function strokePolylines(
  lines: readonly Polyline[],
  style: StrokeGeometryStyle,
  tolerance: number,
): Triangles {
  const out: Triangles = []
  if (!(style.width > 0)) return out
  const pattern = normalizeDash(style.dash)
  const epsilon = Math.min(tolerance * 1e-3, style.width * 1e-6)
  const profile = style.profile?.length ? style.profile : null
  for (const raw of lines) {
    let line = clean(raw, epsilon)
    if (profile) line = { ...line, hw: profileHalfWidths(line.xs, line.ys, line.closed, style.width, profile) }
    const pieces = !pattern.length
      ? [line]
      : style.dashAlign === 'corners'
        ? dashLineCorners(line, pattern)
        : dashLine(line, pattern, style.dashOffset)
    for (const piece of pieces) strokeLine(out, piece, style, tolerance, 0.35)
  }
  return out
}

/**
 * The dashes a style cuts polylines into, as polylines — what the stroker
 * tessellates, exposed so the dash arithmetic is tested as arithmetic rather
 * than as triangles.
 */
export function dashPieces(lines: readonly Polyline[], style: StrokeGeometryStyle, tolerance = 0.25): { xs: number[]; ys: number[]; closed: boolean }[] {
  const pattern = normalizeDash(style.dash)
  const epsilon = Math.min(tolerance * 1e-3, style.width * 1e-6)
  const out: { xs: number[]; ys: number[]; closed: boolean }[] = []
  for (const raw of lines) {
    const line = clean(raw, epsilon)
    const pieces = !pattern.length ? [line] : style.dashAlign === 'corners' ? dashLineCorners(line, pattern) : dashLine(line, pattern, style.dashOffset)
    for (const p of pieces) out.push({ xs: p.xs, ys: p.ys, closed: p.closed })
  }
  return out
}

/** A polyline's length, closing segment included when it is closed. */
export function pieceLength(p: { xs: readonly number[]; ys: readonly number[]; closed: boolean }): number {
  let l = 0
  const n = p.xs.length
  for (let i = 1; i < n; i++) l += Math.hypot(p.xs[i] - p.xs[i - 1], p.ys[i] - p.ys[i - 1])
  if (p.closed && n > 1) l += Math.hypot(p.xs[0] - p.xs[n - 1], p.ys[0] - p.ys[n - 1])
  return l
}

/* ------------------------------------------------------------------ */
/* Queries on triangle sets                                             */
/* ------------------------------------------------------------------ */

function inTriangle(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): boolean {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by)
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy)
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay)
  const neg = d1 < 0 || d2 < 0 || d3 < 0
  const pos = d1 > 0 || d2 > 0 || d3 > 0
  return !(neg && pos)
}

function segDistSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0
  t = Math.max(0, Math.min(1, t))
  const qx = ax + dx * t - px
  const qy = ay + dy * t - py
  return qx * qx + qy * qy
}

/**
 * Is `p` inside the union of the triangles, or within `slack` of it? The slack
 * is the pointer tolerance: a hairline has to be clickable without landing on
 * it to the pixel.
 */
export function trianglesContain(tris: ArrayLike<number>, px: number, py: number, slack = 0): boolean {
  const slack2 = slack * slack
  for (let i = 0; i < tris.length; i += 6) {
    const ax = tris[i]
    const ay = tris[i + 1]
    const bx = tris[i + 2]
    const by = tris[i + 3]
    const cx = tris[i + 4]
    const cy = tris[i + 5]
    if (
      px < Math.min(ax, bx, cx) - slack ||
      px > Math.max(ax, bx, cx) + slack ||
      py < Math.min(ay, by, cy) - slack ||
      py > Math.max(ay, by, cy) + slack
    ) {
      continue
    }
    if (inTriangle(px, py, ax, ay, bx, by, cx, cy)) return true
    if (
      slack > 0 &&
      (segDistSq(px, py, ax, ay, bx, by) <= slack2 ||
        segDistSq(px, py, bx, by, cx, cy) <= slack2 ||
        segDistSq(px, py, cx, cy, ax, ay) <= slack2)
    ) {
      return true
    }
  }
  return false
}

/** The box of a triangle set, as `[minX, minY, maxX, maxY]`, or null when empty. */
export function trianglesBounds(tris: ArrayLike<number>): [number, number, number, number] | null {
  if (!tris.length) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < tris.length; i += 2) {
    const x = tris[i]
    const y = tris[i + 1]
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return [minX, minY, maxX, maxY]
}
