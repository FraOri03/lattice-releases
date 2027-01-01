import { viewMatrix, type Viewport } from '@/lib/creative/shell/viewport'
import { applyToPoint } from '@/lib/creative/object/transform'
import { outline, type MaskRegion } from '@/lib/creative/modes/forge/raster/mask'
import type { Symmetry } from '@/lib/creative/modes/forge/brush/brush'
import { anchorAt, anchorCount, flattenGeometry, type PathGeometry } from '@/lib/creative/modes/trace/geometry/path'

/**
 * What Forge draws over its canvas (28.2): interface, never the document —
 * the selection's marching ants, the shape a selection tool is drawing, the
 * crop, the transform box, a painting tool's outline and its symmetry axes
 * (28.5). A 2D canvas the size of the surface, cleared and drawn after every
 * GPU frame.
 */

export type Pt = { x: number; y: number }

/** One tile of the quick mask's veil (28.4): a flat colour, or an image made from the tile's pixels; document pixels. */
export interface VeilTile {
  x: number
  y: number
  w: number
  h: number
  fill?: string
  image?: CanvasImageSource
}

/** A vector mask's path under the pen (28.4), and what the pen has hold of. */
export interface PathOverlay {
  geometry: PathGeometry
  /** The subpath being drawn: its last anchor is the one a click would continue from. */
  drawing: number | null
  hold: { subpath: number; anchor: number } | null
}

export type Gesture =
  | { kind: 'marquee'; shape: 'rect' | 'ellipse'; a: Pt; b: Pt }
  | { kind: 'lasso'; points: Pt[]; closed: boolean; cursor?: Pt | null }
  | { kind: 'crop'; a: Pt; b: Pt }
  | { kind: 'line'; a: Pt; b: Pt }
  | { kind: 'transform'; quad: Pt[] }
  /** A shape being drawn (28.11): its outline, document pixels. */
  | { kind: 'shape'; geometry: PathGeometry }
  | null

export interface OverlayInput {
  viewport: Viewport
  dpr: number
  selection: MaskRegion | null
  /** Identity of the selection, so its outline is traced once per selection and zoom. */
  selectionKey: unknown
  gesture: Gesture
  canvas: { width: number; height: number; bleed?: readonly [number, number, number, number] }
  /** Milliseconds, for the ants' march. */
  now: number
  /** A painting tool's tip at the pointer (document pixels), and the symmetry it paints with. */
  brush?: { at: Pt | null; diameter: number; roundness: number; angle: number; symmetry: Symmetry; radial: number; blocked?: boolean } | null
  /** The clone source under the tip before a stroke (28.7). */
  clone?: ClonePreview | null
  /** The patch tool's selection while it is dragged: the offset it has moved, document pixels. */
  patchOffset?: Pt | null
  /** The quick mask's veil over what is in view (28.4). */
  veil?: readonly VeilTile[] | null
  /** The vector mask's path, drawn while the pen is the tool (28.4). */
  path?: PathOverlay | null
}

/**
 * The clone source preview: screen pixels, `size × size` samples each `step`
 * screen pixels wide, its top-left at (x, y), drawn at `opacity`; and the
 * source point's mark. `data` is null when only the mark is shown.
 */
export interface ClonePreview {
  data: Uint8ClampedArray | null
  size: number
  step: number
  x: number
  y: number
  opacity: number
  mark: Pt
}

let scratch: HTMLCanvasElement | null = null

/**
 * The mark of a stroke the selection holds off (#164: "painting outside a
 * selection is visibly prevented rather than silently ignored"): a circle with
 * a slash through it at the tip, dark under light so it reads on any picture.
 * A shape, never colour alone.
 */
export function drawBlocked(ctx: CanvasRenderingContext2D, c: Pt, r: number): void {
  const k = r * 0.7071
  const trace = () => {
    ctx.beginPath()
    ctx.arc(c.x, c.y, r, 0, Math.PI * 2)
    ctx.moveTo(c.x - k, c.y + k)
    ctx.lineTo(c.x + k, c.y - k)
    ctx.stroke()
  }
  ctx.setLineDash([])
  ctx.strokeStyle = 'rgba(0,0,0,0.55)'
  ctx.lineWidth = 3
  trace()
  ctx.strokeStyle = '#fff'
  ctx.lineWidth = 1.25
  trace()
}

/** Where the symmetry axes run, in document pixels: through the canvas's centre. */
export function symmetryAxes(symmetry: Symmetry, radial: number, canvas: { width: number; height: number }): [Pt, Pt][] {
  const cx = canvas.width / 2
  const cy = canvas.height / 2
  const out: [Pt, Pt][] = []
  if (symmetry === 'vertical' || symmetry === 'both') out.push([{ x: cx, y: 0 }, { x: cx, y: canvas.height }])
  if (symmetry === 'horizontal' || symmetry === 'both') out.push([{ x: 0, y: cy }, { x: canvas.width, y: cy }])
  if (symmetry === 'radial') {
    const r = Math.hypot(canvas.width, canvas.height) / 2
    for (let k = 0; k < radial; k++) {
      const a = (k / radial) * Math.PI * 2 - Math.PI / 2
      out.push([{ x: cx, y: cy }, { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r }])
    }
  }
  return out
}

/** A tip's outline, document pixels: the ellipse the painter stamps, by its roundness and angle. */
export function tipOutline(at: Pt, diameter: number, roundness: number, angle: number, steps = 48): Pt[] {
  const r = diameter / 2
  const t = (angle * Math.PI) / 180
  const c = Math.cos(t)
  const s = Math.sin(t)
  const out: Pt[] = []
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2
    const u = r * Math.cos(a)
    const v = r * roundness * Math.sin(a)
    out.push({ x: at.x + u * c - v * s, y: at.y + u * s + v * c })
  }
  return out
}

const OUTLINES = new WeakMap<object, { step: number; segs: Float32Array }>()

function outlineFor(selection: MaskRegion, key: unknown, scale: number): Float32Array {
  // trace at screen precision: one sample per screen pixel, never finer than a document pixel
  const step = Math.max(1, Math.floor(1 / Math.max(scale, 1e-6)))
  const cacheKey = (key && typeof key === 'object' ? key : selection) as object
  const known = OUTLINES.get(cacheKey)
  if (known && known.step === step) return known.segs
  const segs = outline(selection, step)
  OUTLINES.set(cacheKey, { step, segs })
  return segs
}

export function drawOverlay(ctx: CanvasRenderingContext2D, input: OverlayInput): void {
  const { viewport, dpr } = input
  const w = Math.round(viewport.width * dpr)
  const h = Math.round(viewport.height * dpr)
  if (ctx.canvas.width !== w) ctx.canvas.width = w
  if (ctx.canvas.height !== h) ctx.canvas.height = h
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, w, h)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  const m = viewMatrix(viewport)
  const toScreen = (p: Pt) => applyToPoint(m, p)
  const march = (input.now / 60) % 8

  // the quick mask's veil, under everything else the overlay draws: in document space, through the view's own matrix
  if (input.veil?.length) {
    ctx.save()
    ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5])
    ctx.imageSmoothingEnabled = false
    for (const t of input.veil) {
      if (t.fill) {
        ctx.fillStyle = t.fill
        ctx.fillRect(t.x, t.y, t.w, t.h)
      } else if (t.image) ctx.drawImage(t.image, 0, 0, t.w, t.h, t.x, t.y, t.w, t.h)
    }
    ctx.restore()
  }

  // the bleed (pagina al vivo): the canvas's edge is the bleed's, drawn red as the vector editors draw
  // it; the trim inside it, black on white so it reads on any picture
  const bleed = input.canvas.bleed
  if (bleed && bleed.some((v) => v > 0)) {
    const { width, height } = input.canvas
    const box = (x0: number, y0: number, x1: number, y1: number) => {
      const pts = [toScreen({ x: x0, y: y0 }), toScreen({ x: x1, y: y0 }), toScreen({ x: x1, y: y1 }), toScreen({ x: x0, y: y1 })]
      ctx.beginPath()
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
      ctx.closePath()
    }
    ctx.save()
    ctx.lineWidth = 1
    ctx.strokeStyle = 'rgba(229, 72, 77, 0.95)'
    box(0, 0, width, height)
    ctx.stroke()
    const [t, r, b, l] = bleed
    box(l, t, width - r, height - b)
    ctx.strokeStyle = '#fff'
    ctx.stroke()
    ctx.setLineDash([5, 4])
    ctx.strokeStyle = '#000'
    ctx.stroke()
    ctx.restore()
  }

  const ants = (draw: () => void) => {
    ctx.lineWidth = 1
    ctx.setLineDash([4, 4])
    ctx.strokeStyle = '#000'
    ctx.lineDashOffset = -march
    ctx.beginPath()
    draw()
    ctx.stroke()
    ctx.strokeStyle = '#fff'
    ctx.lineDashOffset = -march + 4
    ctx.beginPath()
    draw()
    ctx.stroke()
    ctx.setLineDash([])
  }

  if (input.selection) {
    const segs = outlineFor(input.selection, input.selectionKey, viewport.scale)
    ants(() => {
      for (let i = 0; i < segs.length; i += 4) {
        const a = toScreen({ x: segs[i], y: segs[i + 1] })
        const b = toScreen({ x: segs[i + 2], y: segs[i + 3] })
        ctx.moveTo(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5)
        ctx.lineTo(Math.round(b.x) + 0.5, Math.round(b.y) + 0.5)
      }
    })
  }

  const path = input.path
  if (path) {
    const lines = flattenGeometry(path.geometry, 0.5 / Math.max(viewport.scale, 1e-6))
    for (const [style, width] of [
      ['rgba(255,255,255,0.9)', 3],
      ['#0d99ff', 1.25],
    ] as const) {
      ctx.strokeStyle = style
      ctx.lineWidth = width
      ctx.beginPath()
      for (const line of lines) {
        for (let i = 0; i < line.pts.length; i += 2) {
          const s = toScreen({ x: line.pts[i], y: line.pts[i + 1] })
          if (i === 0) ctx.moveTo(s.x, s.y)
          else ctx.lineTo(s.x, s.y)
        }
        if (line.closed) ctx.closePath()
      }
      ctx.stroke()
    }
    path.geometry.subpaths.forEach((sp, si) => {
      for (let i = 0; i < anchorCount(sp); i++) {
        const a = anchorAt(sp, i)
        const c = toScreen({ x: a.x, y: a.y })
        const held = path.hold?.subpath === si && path.hold.anchor === i
        const handles: Pt[] = []
        if (a.outX || a.outY) handles.push(toScreen({ x: a.x + a.outX, y: a.y + a.outY }))
        if (a.inX || a.inY) handles.push(toScreen({ x: a.x + a.inX, y: a.y + a.inY }))
        ctx.strokeStyle = '#0d99ff'
        ctx.lineWidth = 1
        for (const hp of handles) {
          ctx.beginPath()
          ctx.moveTo(c.x, c.y)
          ctx.lineTo(hp.x, hp.y)
          ctx.stroke()
          ctx.fillStyle = '#fff'
          ctx.beginPath()
          ctx.arc(hp.x, hp.y, 3, 0, Math.PI * 2)
          ctx.fill()
          ctx.stroke()
        }
        // an anchor is a square, filled when it is the one being held; the first of a path being drawn is ringed (a click there closes it)
        ctx.fillStyle = held ? '#0d99ff' : '#fff'
        ctx.fillRect(c.x - 3.5, c.y - 3.5, 7, 7)
        ctx.strokeRect(c.x - 3.5, c.y - 3.5, 7, 7)
        if (i === 0 && path.drawing === si && !sp.closed && anchorCount(sp) >= 2) {
          ctx.beginPath()
          ctx.arc(c.x, c.y, 8, 0, Math.PI * 2)
          ctx.stroke()
        }
      }
    })
  }

  const cp = input.clone
  if (cp) {
    if (cp.data && cp.size > 0 && typeof document !== 'undefined') {
      scratch ??= document.createElement('canvas')
      if (scratch.width !== cp.size) scratch.width = cp.size
      if (scratch.height !== cp.size) scratch.height = cp.size
      const sctx = scratch.getContext('2d')
      if (sctx) {
        const image = sctx.createImageData(cp.size, cp.size)
        image.data.set(cp.data)
        sctx.putImageData(image, 0, 0)
        ctx.save()
        ctx.globalAlpha = cp.opacity
        ctx.imageSmoothingEnabled = cp.step > 1
        ctx.drawImage(scratch, cp.x, cp.y, cp.size * cp.step, cp.size * cp.step)
        ctx.restore()
      }
    }
    // the source point: a ring and a cross, dark under light
    for (const [style, width] of [
      ['rgba(0,0,0,0.6)', 3],
      ['#fff', 1],
    ] as const) {
      ctx.strokeStyle = style
      ctx.lineWidth = width
      ctx.beginPath()
      ctx.arc(cp.mark.x, cp.mark.y, 6, 0, Math.PI * 2)
      ctx.moveTo(cp.mark.x - 10, cp.mark.y)
      ctx.lineTo(cp.mark.x + 10, cp.mark.y)
      ctx.moveTo(cp.mark.x, cp.mark.y - 10)
      ctx.lineTo(cp.mark.x, cp.mark.y + 10)
      ctx.stroke()
    }
  }

  if (input.patchOffset && input.selection) {
    // where the patch will take content from (or put it): the selection's outline, moved
    const segs = outlineFor(input.selection, input.selectionKey, viewport.scale)
    const o = input.patchOffset
    ctx.strokeStyle = '#0d99ff'
    ctx.lineWidth = 1
    ctx.setLineDash([4, 3])
    ctx.beginPath()
    for (let i = 0; i < segs.length; i += 4) {
      const a = toScreen({ x: segs[i] + o.x, y: segs[i + 1] + o.y })
      const z = toScreen({ x: segs[i + 2] + o.x, y: segs[i + 3] + o.y })
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(z.x, z.y)
    }
    ctx.stroke()
    ctx.setLineDash([])
  }

  const b = input.brush
  if (b) {
    // the symmetry axes, dashed, as the owner's Painting frame draws the vertical one
    const axes = symmetryAxes(b.symmetry, b.radial, input.canvas)
    if (axes.length) {
      ctx.strokeStyle = '#0d99ff'
      ctx.lineWidth = 1
      ctx.setLineDash([6, 4])
      ctx.beginPath()
      for (const [a, z] of axes) {
        const s = toScreen(a)
        const e = toScreen(z)
        ctx.moveTo(s.x, s.y)
        ctx.lineTo(e.x, e.y)
      }
      ctx.stroke()
      ctx.setLineDash([])
    }
    if (b.at) {
      const c = toScreen(b.at)
      const onScreen = b.diameter * viewport.scale
      if (onScreen >= 6) {
        // the tip's outline: dark under light, so it reads on any picture
        const pts = tipOutline(b.at, b.diameter, b.roundness, b.angle).map(toScreen)
        const trace = () => {
          ctx.beginPath()
          ctx.moveTo(pts[0].x, pts[0].y)
          for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y)
          ctx.closePath()
          ctx.stroke()
        }
        ctx.strokeStyle = 'rgba(0,0,0,0.55)'
        ctx.lineWidth = 3
        trace()
        ctx.strokeStyle = '#fff'
        ctx.lineWidth = 1
        trace()
      }
      if (b.blocked) drawBlocked(ctx, c, Math.min(14, Math.max(7, onScreen / 2)))
      if (onScreen < 24) {
        // a small tip: a cross shows exactly where it lands
        ctx.strokeStyle = '#fff'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(c.x - 4, c.y)
        ctx.lineTo(c.x + 4, c.y)
        ctx.moveTo(c.x, c.y - 4)
        ctx.lineTo(c.x, c.y + 4)
        ctx.stroke()
      }
    }
  }

  const g = input.gesture
  if (!g) return
  if (g.kind === 'marquee') {
    const x0 = Math.min(g.a.x, g.b.x)
    const y0 = Math.min(g.a.y, g.b.y)
    const x1 = Math.max(g.a.x, g.b.x)
    const y1 = Math.max(g.a.y, g.b.y)
    ants(() => {
      if (g.shape === 'rect') {
        const corners = [toScreen({ x: x0, y: y0 }), toScreen({ x: x1, y: y0 }), toScreen({ x: x1, y: y1 }), toScreen({ x: x0, y: y1 })]
        ctx.moveTo(corners[0].x, corners[0].y)
        for (const c of corners.slice(1)) ctx.lineTo(c.x, c.y)
        ctx.closePath()
        return
      }
      const cx = (x0 + x1) / 2
      const cy = (y0 + y1) / 2
      for (let i = 0; i <= 64; i++) {
        const t = (i / 64) * Math.PI * 2
        const p = toScreen({ x: cx + ((x1 - x0) / 2) * Math.cos(t), y: cy + ((y1 - y0) / 2) * Math.sin(t) })
        if (i === 0) ctx.moveTo(p.x, p.y)
        else ctx.lineTo(p.x, p.y)
      }
    })
    return
  }
  if (g.kind === 'shape') {
    const lines = flattenGeometry(g.geometry, 0.5 / Math.max(viewport.scale, 1e-6))
    ants(() => {
      for (const line of lines) {
        for (let i = 0; i < line.pts.length; i += 2) {
          const s = toScreen({ x: line.pts[i], y: line.pts[i + 1] })
          if (i === 0) ctx.moveTo(s.x, s.y)
          else ctx.lineTo(s.x, s.y)
        }
        if (line.closed) ctx.closePath()
      }
    })
    return
  }
  if (g.kind === 'line') {
    // the gradient tool's drag: from where the ramp starts to where it ends
    const a = toScreen(g.a)
    const z = toScreen(g.b)
    for (const [style, width] of [
      ['rgba(0,0,0,0.6)', 3],
      ['#fff', 1.25],
    ] as const) {
      ctx.strokeStyle = style
      ctx.lineWidth = width
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(z.x, z.y)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(a.x, a.y, 4, 0, Math.PI * 2)
      ctx.arc(z.x, z.y, 4, 0, Math.PI * 2)
      ctx.stroke()
    }
    return
  }
  if (g.kind === 'lasso') {
    if (!g.points.length) return
    ants(() => {
      const first = toScreen(g.points[0])
      ctx.moveTo(first.x, first.y)
      for (const p of g.points.slice(1)) {
        const s = toScreen(p)
        ctx.lineTo(s.x, s.y)
      }
      if (g.cursor) {
        const c = toScreen(g.cursor)
        ctx.lineTo(c.x, c.y)
      }
      if (g.closed) ctx.closePath()
    })
    // the first point: closing there closes the outline
    const f = toScreen(g.points[0])
    ctx.strokeStyle = '#0d99ff'
    ctx.lineWidth = 1.5
    ctx.strokeRect(f.x - 3, f.y - 3, 6, 6)
    return
  }
  if (g.kind === 'crop') {
    const x0 = Math.max(0, Math.min(g.a.x, g.b.x))
    const y0 = Math.max(0, Math.min(g.a.y, g.b.y))
    const x1 = Math.min(input.canvas.width, Math.max(g.a.x, g.b.x))
    const y1 = Math.min(input.canvas.height, Math.max(g.a.y, g.b.y))
    const outer = [toScreen({ x: 0, y: 0 }), toScreen({ x: input.canvas.width, y: 0 }), toScreen({ x: input.canvas.width, y: input.canvas.height }), toScreen({ x: 0, y: input.canvas.height })]
    const inner = [toScreen({ x: x0, y: y0 }), toScreen({ x: x1, y: y0 }), toScreen({ x: x1, y: y1 }), toScreen({ x: x0, y: y1 })]
    // what will be cut off, darkened
    ctx.fillStyle = 'rgba(0,0,0,0.45)'
    ctx.beginPath()
    ctx.moveTo(outer[0].x, outer[0].y)
    for (const p of outer.slice(1)) ctx.lineTo(p.x, p.y)
    ctx.closePath()
    ctx.moveTo(inner[0].x, inner[0].y)
    for (const p of [...inner.slice(1)].reverse()) ctx.lineTo(p.x, p.y)
    ctx.closePath()
    ctx.fill('evenodd')
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(inner[0].x, inner[0].y)
    for (const p of inner.slice(1)) ctx.lineTo(p.x, p.y)
    ctx.closePath()
    ctx.stroke()
    // thirds
    ctx.strokeStyle = 'rgba(255,255,255,0.45)'
    ctx.beginPath()
    for (const t of [1 / 3, 2 / 3]) {
      const a = toScreen({ x: x0 + (x1 - x0) * t, y: y0 })
      const b = toScreen({ x: x0 + (x1 - x0) * t, y: y1 })
      const c = toScreen({ x: x0, y: y0 + (y1 - y0) * t })
      const d = toScreen({ x: x1, y: y0 + (y1 - y0) * t })
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.moveTo(c.x, c.y)
      ctx.lineTo(d.x, d.y)
    }
    ctx.stroke()
    return
  }
  if (g.kind === 'transform') {
    const q = g.quad.map(toScreen)
    ctx.strokeStyle = '#0d99ff'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(q[0].x, q[0].y)
    for (const p of q.slice(1)) ctx.lineTo(p.x, p.y)
    ctx.closePath()
    ctx.stroke()
    const handles = [...q, ...q.map((p, i) => ({ x: (p.x + q[(i + 1) % 4].x) / 2, y: (p.y + q[(i + 1) % 4].y) / 2 }))]
    ctx.fillStyle = '#fff'
    for (const hnd of handles) {
      ctx.fillRect(hnd.x - 3.5, hnd.y - 3.5, 7, 7)
      ctx.strokeRect(hnd.x - 3.5, hnd.y - 3.5, 7, 7)
    }
  }

}

/** Which handle of a transform quad a screen point is on: corner 0–3, edge 4–7, inside 8, outside a corner (rotate) 9, nothing null. */
export function transformHandleAt(quadScreen: readonly Pt[], p: Pt, radius = 7): number | null {
  for (let i = 0; i < 4; i++) if (Math.hypot(quadScreen[i].x - p.x, quadScreen[i].y - p.y) <= radius) return i
  for (let i = 0; i < 4; i++) {
    const a = quadScreen[i]
    const b = quadScreen[(i + 1) % 4]
    if (Math.hypot((a.x + b.x) / 2 - p.x, (a.y + b.y) / 2 - p.y) <= radius) return 4 + i
  }
  if (insideQuad(quadScreen, p)) return 8
  for (let i = 0; i < 4; i++) if (Math.hypot(quadScreen[i].x - p.x, quadScreen[i].y - p.y) <= radius * 4) return 9
  return null
}

export function insideQuad(q: readonly Pt[], p: Pt): boolean {
  let inside = false
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    const a = q[i]
    const b = q[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}
