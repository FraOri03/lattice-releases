import { EMPTY_RECT, isEmpty, type Rect } from '../object/bounds'
import {
  applyToPoint,
  compose,
  invert,
  rotation,
  scaling,
  translation,
  type Matrix,
  type Point,
} from '../object/transform'

/**
 * The shared viewport (25.2).
 *
 * Pan, zoom, fit, zoom-to-selection, and the coordinate-space contract between
 * screen and document space — defined once, as arithmetic, for every creative
 * environment.
 *
 * ## Why it cannot be a CSS transform
 *
 * #138 states the requirement and 25.7 explains it: the viewport must be
 * usable by a canvas that is **not** DOM-based. A vector editor at 50k paths
 * in SVG and a raster editor as thousands of DOM elements are not performance
 * bugs to fix later, they are architectures that cannot be fixed later — so
 * the shared viewport may not assume there is an element tree to transform.
 *
 * What it produces instead is a **matrix**. A DOM-backed surface feeds it to
 * a `transform` on one wrapper; a GPU surface feeds the same numbers to a
 * shader uniform. The acceptance criterion — "pan/zoom/fit works identically
 * for a DOM-backed and a non-DOM-backed surface, proven by two stub modes" —
 * is met by there being only one implementation to be identical to.
 *
 * ## Zoom is about a point, not about the origin
 *
 * Every zoom takes an anchor in screen space and keeps the document point
 * under it fixed. That is the difference between a zoom that feels like a
 * camera and one that throws the drawing off screen every time the wheel
 * moves.
 */

export interface Viewport {
  /** Document units per screen pixel is `1 / scale`. */
  scale: number
  /**
   * Document-space point at the top-left of the surface **before rotation** —
   * with the view rotated, `x`/`y` still anchor the unrotated frame and the
   * rotation turns the view about the surface centre. Keeping the pair's
   * meaning unchanged is what lets every call site written before rotation
   * existed go on working at a rotation of zero.
   */
  x: number
  y: number
  /** Surface size, in screen pixels. */
  width: number
  height: number
  /**
   * View rotation in radians, about the centre of the surface (26.1). Absent
   * means zero. The document does not rotate — the camera does, like turning a
   * sheet of paper on a desk to draw at a comfortable angle.
   */
  rotation?: number
  /**
   * The view mirrored left to right about the surface centre (28.1) — the
   * painter's check of a drawing's balance. Like rotation it is the camera's,
   * not the document's: nothing in the document is flipped. Absent is false.
   */
  flip?: boolean
}

/** Zoom limits. A creative surface that can reach 0 has an unrecoverable view. */
export const MIN_SCALE = 0.02
export const MAX_SCALE = 64

/** The zoom steps the +/- controls walk, matching what other tools offer. */
export const ZOOM_STEPS: readonly number[] = [
  0.02, 0.05, 0.1, 0.25, 0.5, 0.67, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 64,
]

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))
}

export function createViewport(width: number, height: number): Viewport {
  return { scale: 1, x: 0, y: 0, width, height }
}

/**
 * Document space into screen space: scale and translate, then turn about the
 * surface centre. At a rotation of zero this is exactly the matrix the
 * viewport produced before rotation existed.
 */
export function viewMatrix(v: Viewport): Matrix {
  const base = compose(scaling(v.scale), translation(-v.x, -v.y))
  const r = v.rotation ?? 0
  const cx = v.width / 2
  const cy = v.height / 2
  const turned = r ? compose(compose(translation(cx, cy), compose(rotation(r), translation(-cx, -cy))), base) : base
  if (!v.flip) return turned
  // mirrored about the surface centre, after the rotation: the screen flips, the document does not
  return compose(compose(translation(cx, cy), compose(scaling(-1, 1), translation(-cx, -cy))), turned)
}

export function toScreen(v: Viewport, p: Point): Point {
  return applyToPoint(viewMatrix(v), p)
}

export function toDocument(v: Viewport, p: Point): Point {
  const inv = invert(viewMatrix(v))
  // the view matrix is a scale, a rotation and a translation, so it is only
  // singular when the scale is zero — which `clampScale` makes unreachable
  return inv ? applyToPoint(inv, p) : p
}

/** A screen-space displacement as a document-space one: undo the rotation, then the zoom. */
function screenDeltaToDocument(v: Viewport, dxScreen: number, dy: number): Point {
  // a mirrored view undoes the mirror first: it is the last thing the view does
  const dx = v.flip ? -dxScreen : dxScreen
  const r = v.rotation ?? 0
  if (!r) return { x: dx / v.scale, y: dy / v.scale }
  const c = Math.cos(-r)
  const s = Math.sin(-r)
  return { x: (dx * c - dy * s) / v.scale, y: (dx * s + dy * c) / v.scale }
}

export function pan(v: Viewport, dxScreen: number, dyScreen: number): Viewport {
  const d = screenDeltaToDocument(v, dxScreen, dyScreen)
  return { ...v, x: v.x - d.x, y: v.y - d.y }
}

/**
 * Rotate the view to `radians`, keeping the document point under `anchor`
 * where it is on screen (the surface centre by default, which a rotation about
 * the centre keeps fixed by construction).
 */
export function rotateTo(v: Viewport, radians: number, anchor?: Point): Viewport {
  const turned = normalizeAngle(radians)
  const at = anchor ?? { x: v.width / 2, y: v.height / 2 }
  const before = toDocument(v, at)
  const next: Viewport = { ...v, rotation: turned }
  const after = toDocument(next, at)
  return { ...next, x: next.x + (before.x - after.x), y: next.y + (before.y - after.y) }
}

/** An angle in (-π, π]. */
function normalizeAngle(a: number): number {
  if (!Number.isFinite(a)) return 0
  let r = a % (2 * Math.PI)
  if (r <= -Math.PI) r += 2 * Math.PI
  if (r > Math.PI) r -= 2 * Math.PI
  return r
}

/** Zoom to `scale`, keeping the document point under `anchor` where it is. */
export function zoomTo(v: Viewport, scale: number, anchor?: Point): Viewport {
  const next = clampScale(scale)
  const at = anchor ?? { x: v.width / 2, y: v.height / 2 }
  const before = toDocument(v, at)
  const zoomed: Viewport = { ...v, scale: next }
  const after = toDocument(zoomed, at)
  return { ...zoomed, x: zoomed.x + (before.x - after.x), y: zoomed.y + (before.y - after.y) }
}

/**
 * One step along `ZOOM_STEPS`, in the given direction.
 *
 * Each direction asks its own question, and that is the fix for 34.6 (#409):
 * the previous version derived both from "the first step above the current
 * scale", so zooming out did `index - 2` — correct only when the scale is
 * *exactly* a step, and one step too far from anywhere else. Off-step is the
 * normal state, not an edge case: `fit`, a wheel and a pinch all produce
 * arbitrary scales, so fit-the-artboard-then-press-minus was the broken path.
 *
 * The epsilon keeps a scale that is a step within floating-point noise from
 * counting as strictly above or below itself, which would make `+` then `−`
 * fail to return where it started.
 */
export function zoomStep(v: Viewport, direction: 1 | -1, anchor?: Point): Viewport {
  const steps = ZOOM_STEPS
  const next =
    direction > 0
      ? (steps.find((s) => s > v.scale + 1e-9) ?? MAX_SCALE)
      : (findLast(steps, (s) => s < v.scale - 1e-9) ?? MIN_SCALE)
  return zoomTo(v, next, anchor)
}

/** `Array.prototype.findLast` without requiring the lib target to have it. */
function findLast(values: readonly number[], test: (n: number) => boolean): number | undefined {
  for (let i = values.length - 1; i >= 0; i--) {
    if (test(values[i])) return values[i]
  }
  return undefined
}

/**
 * Fit a document-space rectangle into the surface, with a margin in pixels.
 * Under a rotated view it is the rectangle's *turned* extent that has to fit,
 * or a fitted artboard at 30° pokes out of the window.
 */
export function fit(v: Viewport, rect: Rect, margin = 32): Viewport {
  if (isEmpty(rect) || v.width <= 0 || v.height <= 0) return v
  const r = v.rotation ?? 0
  const c = Math.abs(Math.cos(r))
  const s = Math.abs(Math.sin(r))
  const extentW = rect.width * c + rect.height * s
  const extentH = rect.width * s + rect.height * c
  const scale = clampScale(
    Math.min((v.width - margin * 2) / extentW, (v.height - margin * 2) / extentH),
  )
  // the rotation is about the surface centre, so centring the rectangle on
  // the unrotated frame centres it on the rotated one too
  return {
    ...v,
    scale,
    x: rect.x + rect.width / 2 - v.width / (2 * scale),
    y: rect.y + rect.height / 2 - v.height / (2 * scale),
  }
}

/**
 * The document-space rectangle currently on screen — what culling reads. Under
 * a rotated view it is the box around the four turned corners, which is larger
 * than the screen, and culling against less would drop what shows in a corner.
 */
export function visibleRect(v: Viewport): Rect {
  if (v.width <= 0 || v.height <= 0) return EMPTY_RECT
  if (!(v.rotation ?? 0)) {
    return { x: v.x, y: v.y, width: v.width / v.scale, height: v.height / v.scale }
  }
  const corners = [
    toDocument(v, { x: 0, y: 0 }),
    toDocument(v, { x: v.width, y: 0 }),
    toDocument(v, { x: 0, y: v.height }),
    toDocument(v, { x: v.width, y: v.height }),
  ]
  const xs = corners.map((p) => p.x)
  const ys = corners.map((p) => p.y)
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY }
}

/** Resize the surface, keeping the document point at the centre centred. */
export function resize(v: Viewport, width: number, height: number): Viewport {
  const centre = toDocument(v, { x: v.width / 2, y: v.height / 2 })
  const next: Viewport = { ...v, width, height }
  return {
    ...next,
    x: centre.x - width / (2 * next.scale),
    y: centre.y - height / (2 * next.scale),
  }
}

/** The zoom as a percentage, for the status bar. */
export function zoomPercent(v: Viewport): number {
  return Math.round(v.scale * 100)
}
