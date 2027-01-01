import { KAPPA, subpathFrom, type Anchor, type PathGeometry } from './path.js'
import type { Vec } from './vec.js'

/**
 * Live shapes (26.4): the parameters a rectangle, an ellipse, a polygon, a
 * star, a line or a spiral is made of, and the geometry they make.
 *
 * A live shape is a path that also carries its parameters. Its geometry is
 * always *derived* from them — whoever changes a parameter regenerates the
 * geometry, and loading or merging a document regenerates it too, so the two
 * can never disagree. Editing the geometry directly (moving one anchor) is the
 * explicit boundary where the parameters are lost: the shape is **expanded**
 * into a plain path, the person is told once, and it is one undoable step.
 *
 * Parameters are in the path's own space. Position and rotation live in the
 * object's transform like any other object's; a scale that keeps the axes is
 * folded back into the parameters (see `editor/shapeEdit.ts`), so resizing a
 * rounded rectangle keeps its corners round — which is what "live" means to a
 * person.
 */

export type EllipseClosure = 'pie' | 'chord' | 'open'

export type ShapeParams =
  | {
      kind: 'rect'
      x: number
      y: number
      width: number
      height: number
      /** Corner radii, top-left, top-right, bottom-right, bottom-left — each its own. */
      radii: [number, number, number, number]
    }
  | {
      kind: 'ellipse'
      cx: number
      cy: number
      rx: number
      ry: number
      /** Degrees, clockwise from the positive x axis on a y-down page. */
      start: number
      /** Degrees; 360 is a whole ellipse. */
      sweep: number
      closure: EllipseClosure
    }
  | { kind: 'polygon'; cx: number; cy: number; radius: number; sides: number }
  | { kind: 'star'; cx: number; cy: number; outer: number; inner: number; points: number }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number }
  | {
      kind: 'spiral'
      cx: number
      cy: number
      /** The outer radius, where the spiral starts. */
      radius: number
      /** How much each quarter turn keeps of the radius before it, 0.05 to 0.99. */
      decay: number
      /** Quarter turns. */
      segments: number
      clockwise: boolean
    }

export type ShapeKind = ShapeParams['kind']

const corner = (x: number, y: number): Anchor => ({ x, y, inX: 0, inY: 0, outX: 0, outY: 0, kind: 'c' })

/**
 * Radii that fit: where two neighbouring corners would overlap on a side,
 * all four shrink by the same factor — the CSS rule, so a radius larger than
 * the shape draws the roundest shape it can rather than a knot.
 */
export function fittedRadii(width: number, height: number, radii: readonly number[]): [number, number, number, number] {
  const w = Math.abs(width)
  const h = Math.abs(height)
  const r = radii.map((v) => Math.max(0, Number.isFinite(v) ? v : 0))
  const factors = [w / (r[0] + r[1] || 1), h / (r[1] + r[2] || 1), w / (r[2] + r[3] || 1), h / (r[3] + r[0] || 1)]
  const f = Math.min(1, ...factors)
  return [r[0] * f, r[1] * f, r[2] * f, r[3] * f]
}

function rectGeometryFrom(p: Extract<ShapeParams, { kind: 'rect' }>): PathGeometry {
  const { x, y } = p
  const w = p.width
  const h = p.height
  const [tl, tr, br, bl] = fittedRadii(w, h, p.radii)
  const k = KAPPA
  const anchors: Anchor[] = []
  // clockwise on the page from the top-left corner's end of the top side
  const push = (a: Anchor) => anchors.push(a)
  if (tl > 0) push({ x: x + tl, y, inX: -tl * k, inY: 0, outX: 0, outY: 0, kind: 'c' })
  else push(corner(x, y))
  if (tr > 0) {
    push({ x: x + w - tr, y, inX: 0, inY: 0, outX: tr * k, outY: 0, kind: 'c' })
    push({ x: x + w, y: y + tr, inX: 0, inY: -tr * k, outX: 0, outY: 0, kind: 'c' })
  } else push(corner(x + w, y))
  if (br > 0) {
    push({ x: x + w, y: y + h - br, inX: 0, inY: 0, outX: 0, outY: br * k, kind: 'c' })
    push({ x: x + w - br, y: y + h, inX: br * k, inY: 0, outX: 0, outY: 0, kind: 'c' })
  } else push(corner(x + w, y + h))
  if (bl > 0) {
    push({ x: x + bl, y: y + h, inX: 0, inY: 0, outX: -bl * k, outY: 0, kind: 'c' })
    push({ x, y: y + h - bl, inX: 0, inY: bl * k, outX: 0, outY: 0, kind: 'c' })
  } else push(corner(x, y + h))
  if (tl > 0) push({ x, y: y + tl, inX: 0, inY: 0, outX: 0, outY: -tl * k, kind: 'c' })
  return { subpaths: [subpathFrom(anchors, true)] }
}

/** Anchors of an elliptical arc from `a0` to `a1` radians, one cubic per quarter turn or less. */
function arcAnchors(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number): Anchor[] {
  const sweep = a1 - a0
  const pieces = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9))
  const step = sweep / pieces
  // the handle length that makes a cubic match a circular arc of `step`
  const k = (4 / 3) * Math.tan(step / 4)
  const anchors: Anchor[] = []
  for (let i = 0; i <= pieces; i++) {
    const a = a0 + step * i
    const cos = Math.cos(a)
    const sin = Math.sin(a)
    const tx = -sin * rx * k
    const ty = cos * ry * k
    anchors.push({
      x: cx + cos * rx,
      y: cy + sin * ry,
      inX: i === 0 ? 0 : -tx,
      inY: i === 0 ? 0 : -ty,
      outX: i === pieces ? 0 : tx,
      outY: i === pieces ? 0 : ty,
      kind: i === 0 || i === pieces ? 'c' : 's',
    })
  }
  return anchors
}

function ellipseGeometryFrom(p: Extract<ShapeParams, { kind: 'ellipse' }>): PathGeometry {
  const sweep = Math.max(-360, Math.min(360, p.sweep))
  const a0 = (p.start * Math.PI) / 180
  if (Math.abs(sweep) >= 360 - 1e-9) {
    const anchors = arcAnchors(p.cx, p.cy, p.rx, p.ry, a0, a0 + Math.PI * 2)
    // the last anchor is the first again: close by merging them
    const first = anchors[0]
    const last = anchors.pop()!
    anchors[0] = { ...first, inX: last.inX, inY: last.inY, kind: 's' }
    return { subpaths: [subpathFrom(anchors, true)] }
  }
  const anchors = arcAnchors(p.cx, p.cy, p.rx, p.ry, a0, a0 + (sweep * Math.PI) / 180)
  if (p.closure === 'pie') return { subpaths: [subpathFrom([...anchors, corner(p.cx, p.cy)], true)] }
  return { subpaths: [subpathFrom(anchors, p.closure === 'chord')] }
}

function polygonGeometryFrom(p: Extract<ShapeParams, { kind: 'polygon' }>): PathGeometry {
  const n = Math.max(3, Math.round(p.sides))
  const anchors: Anchor[] = []
  for (let i = 0; i < n; i++) {
    // the first vertex at the top, as a person draws a triangle
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n
    anchors.push(corner(p.cx + Math.cos(a) * p.radius, p.cy + Math.sin(a) * p.radius))
  }
  return { subpaths: [subpathFrom(anchors, true)] }
}

function starGeometryFrom(p: Extract<ShapeParams, { kind: 'star' }>): PathGeometry {
  const n = Math.max(2, Math.round(p.points))
  const anchors: Anchor[] = []
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / n
    const r = i % 2 === 0 ? p.outer : p.inner
    anchors.push(corner(p.cx + Math.cos(a) * r, p.cy + Math.sin(a) * r))
  }
  return { subpaths: [subpathFrom(anchors, true)] }
}

function lineGeometryFrom(p: Extract<ShapeParams, { kind: 'line' }>): PathGeometry {
  return { subpaths: [subpathFrom([corner(p.x1, p.y1), corner(p.x2, p.y2)], false)] }
}

/**
 * A logarithmic spiral, one cubic per quarter turn: the radius is multiplied
 * by `decay` each quarter, and each piece's handles follow the spiral's own
 * tangent, so the curve is smooth everywhere and exact at the anchors.
 */
function spiralGeometryFrom(p: Extract<ShapeParams, { kind: 'spiral' }>): PathGeometry {
  const segments = Math.max(1, Math.round(p.segments))
  const decay = Math.min(0.99, Math.max(0.05, p.decay))
  const dir = p.clockwise ? 1 : -1
  const quarter = Math.PI / 2
  // r(θ) = R·decay^(θ/quarter): the log spiral's pitch
  const b = Math.log(decay) / quarter
  const k = (4 / 3) * Math.tan(quarter / 4)
  const anchors: Anchor[] = []
  for (let i = 0; i <= segments; i++) {
    const theta = i * quarter
    const r = p.radius * Math.pow(decay, i)
    const a = dir * theta - Math.PI / 2
    const x = p.cx + Math.cos(a) * r
    const y = p.cy + Math.sin(a) * r
    // tangent of the spiral at θ: d/dθ of r(θ)·(cos a, sin a), scaled to the piece
    const dx = r * (b * Math.cos(a) - dir * Math.sin(a))
    const dy = r * (b * Math.sin(a) + dir * Math.cos(a))
    const tx = dx * k
    const ty = dy * k
    anchors.push({
      x,
      y,
      inX: i === 0 ? 0 : -tx,
      inY: i === 0 ? 0 : -ty,
      outX: i === segments ? 0 : tx,
      outY: i === segments ? 0 : ty,
      kind: i === 0 || i === segments ? 'c' : 's',
    })
  }
  return { subpaths: [subpathFrom(anchors, false)] }
}

/** The geometry a set of parameters makes. */
export function shapeGeometry(p: ShapeParams): PathGeometry {
  switch (p.kind) {
    case 'rect':
      return rectGeometryFrom(p)
    case 'ellipse':
      return ellipseGeometryFrom(p)
    case 'polygon':
      return polygonGeometryFrom(p)
    case 'star':
      return starGeometryFrom(p)
    case 'line':
      return lineGeometryFrom(p)
    case 'spiral':
      return spiralGeometryFrom(p)
  }
}

const finite = (...v: unknown[]) => v.every((x) => typeof x === 'number' && Number.isFinite(x))

/** Is this a set of parameters this build can make a shape from? */
export function isValidShape(value: unknown): value is ShapeParams {
  if (!value || typeof value !== 'object') return false
  const p = value as Record<string, unknown>
  switch (p.kind) {
    case 'rect':
      return finite(p.x, p.y, p.width, p.height) && Array.isArray(p.radii) && p.radii.length === 4 && finite(...p.radii)
    case 'ellipse':
      return (
        finite(p.cx, p.cy, p.rx, p.ry, p.start, p.sweep) && (p.closure === 'pie' || p.closure === 'chord' || p.closure === 'open')
      )
    case 'polygon':
      return finite(p.cx, p.cy, p.radius, p.sides) && (p.sides as number) >= 3
    case 'star':
      return finite(p.cx, p.cy, p.outer, p.inner, p.points) && (p.points as number) >= 2
    case 'line':
      return finite(p.x1, p.y1, p.x2, p.y2)
    case 'spiral':
      return finite(p.cx, p.cy, p.radius, p.decay, p.segments) && typeof p.clockwise === 'boolean'
    default:
      return false
  }
}

/**
 * Parameters scaled by `sx`, `sy` about the origin of the path's space — a
 * resize folded into the shape instead of into its transform, so corners,
 * arcs and points keep their form. Returns null where a shape cannot take the
 * scale and stay itself: a polygon or a star scaled unevenly is no longer
 * regular, and a spiral unevenly scaled is no longer a spiral.
 */
export function scaleShape(p: ShapeParams, sx: number, sy: number): ShapeParams | null {
  const even = Math.abs(Math.abs(sx) - Math.abs(sy)) < 1e-12
  switch (p.kind) {
    case 'rect': {
      const x0 = p.x * sx
      const x1 = (p.x + p.width) * sx
      const y0 = p.y * sy
      const y1 = (p.y + p.height) * sy
      // a flip reorders the corners: the radius stays with the corner it rounds
      const [tl, tr, br, bl] = p.radii
      const radii: [number, number, number, number] =
        sx < 0 && sy < 0 ? [br, bl, tl, tr] : sx < 0 ? [tr, tl, bl, br] : sy < 0 ? [bl, br, tr, tl] : [tl, tr, br, bl]
      return { ...p, x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0), radii }
    }
    case 'ellipse':
      if (sx < 0 || sy < 0) return null
      return { ...p, cx: p.cx * sx, cy: p.cy * sy, rx: p.rx * Math.abs(sx), ry: p.ry * Math.abs(sy) }
    case 'polygon':
      if (!even || sx < 0 || sy < 0) return null
      return { ...p, cx: p.cx * sx, cy: p.cy * sy, radius: p.radius * Math.abs(sx) }
    case 'star':
      if (!even || sx < 0 || sy < 0) return null
      return { ...p, cx: p.cx * sx, cy: p.cy * sy, outer: p.outer * Math.abs(sx), inner: p.inner * Math.abs(sx) }
    case 'line':
      return { ...p, x1: p.x1 * sx, y1: p.y1 * sy, x2: p.x2 * sx, y2: p.y2 * sy }
    case 'spiral':
      if (!even || sx < 0 || sy < 0) return null
      return { ...p, cx: p.cx * sx, cy: p.cy * sy, radius: p.radius * Math.abs(sx) }
  }
}

/* ------------------------------------------------------------------ */
/* Drawing one                                                         */
/* ------------------------------------------------------------------ */

/** The size a shape takes when it is clicked into place, or made from the keyboard. */
export const DEFAULT_SIZE = 100

/**
 * The parameters a drag from `a` to `b` makes, in the parent's space. Shift
 * keeps proportions (a square, a circle, a 45° line); alt draws from the
 * centre, as every editor's shape tools do.
 */
export function shapeFromDrag(kind: ShapeKind, a: Vec, b: Vec, mods: { shift?: boolean; alt?: boolean } = {}): ShapeParams {
  let dx = b.x - a.x
  let dy = b.y - a.y
  if (mods.shift && (kind === 'rect' || kind === 'ellipse')) {
    const m = Math.max(Math.abs(dx), Math.abs(dy))
    dx = Math.sign(dx || 1) * m
    dy = Math.sign(dy || 1) * m
  }
  const radius = Math.hypot(dx, dy)
  switch (kind) {
    case 'rect': {
      const x = mods.alt ? a.x - Math.abs(dx) : Math.min(a.x, a.x + dx)
      const y = mods.alt ? a.y - Math.abs(dy) : Math.min(a.y, a.y + dy)
      const w = mods.alt ? Math.abs(dx) * 2 : Math.abs(dx)
      const h = mods.alt ? Math.abs(dy) * 2 : Math.abs(dy)
      return { kind: 'rect', x, y, width: w, height: h, radii: [0, 0, 0, 0] }
    }
    case 'ellipse': {
      const rx = mods.alt ? Math.abs(dx) : Math.abs(dx) / 2
      const ry = mods.alt ? Math.abs(dy) : Math.abs(dy) / 2
      const cx = mods.alt ? a.x : a.x + dx / 2
      const cy = mods.alt ? a.y : a.y + dy / 2
      return { kind: 'ellipse', cx, cy, rx, ry, start: 0, sweep: 360, closure: 'pie' }
    }
    case 'polygon':
      return { kind: 'polygon', cx: a.x, cy: a.y, radius, sides: 6 }
    case 'star':
      return { kind: 'star', cx: a.x, cy: a.y, outer: radius, inner: radius / 2, points: 5 }
    case 'line': {
      let end = b
      if (mods.shift) {
        const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
        end = { x: a.x + Math.cos(angle) * radius, y: a.y + Math.sin(angle) * radius }
      }
      const start = mods.alt ? { x: a.x - (end.x - a.x), y: a.y - (end.y - a.y) } : a
      return { kind: 'line', x1: start.x, y1: start.y, x2: end.x, y2: end.y }
    }
    case 'spiral':
      return { kind: 'spiral', cx: a.x, cy: a.y, radius, decay: 0.8, segments: 10, clockwise: dx >= 0 }
  }
}

/** A shape of the default size at `at`: what a click, or Enter, makes. */
export function defaultShape(kind: ShapeKind, at: Vec): ShapeParams {
  const s = DEFAULT_SIZE
  return kind === 'rect' || kind === 'ellipse'
    ? shapeFromDrag(kind, at, { x: at.x + s, y: at.y + s })
    : shapeFromDrag(kind, at, { x: at.x + s / 2, y: at.y }, {})
}

/** Too small to be what anyone meant: a drag of a few pixels is a click. */
export function degenerate(p: ShapeParams): boolean {
  switch (p.kind) {
    case 'rect':
      return p.width < 1e-9 || p.height < 1e-9
    case 'ellipse':
      return p.rx < 1e-9 || p.ry < 1e-9
    case 'polygon':
    case 'spiral':
      return p.radius < 1e-9
    case 'star':
      return p.outer < 1e-9
    case 'line':
      return Math.hypot(p.x2 - p.x1, p.y2 - p.y1) < 1e-9
  }
}
