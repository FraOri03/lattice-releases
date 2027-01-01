import type { MapComponent, MapPoint, MapStop } from './model'
import { centreOf, flatOffset, globeRadius, orthographic, stopOf, unproject, type MapView } from './runtime/maps'

/**
 * Editing a map on the stage (after 43): where a marker sits in the
 * component's box, which point a click in the box means, and what a drag or
 * a wheel does to the camera stop on show. The drawing these follow is the
 * editor's own — the flat picture or the SVG globe the runtime draws without
 * WebGL — so a handle sits exactly on its pin.
 */

export interface BoxPoint {
  x: number
  y: number
  /** on a globe, false for a point on the far side */
  front: boolean
}

/** Stage pixels per unit of the globe drawing (its square viewBox meets the box). */
const globeUnit = (w: number, h: number) => Math.max(1, Math.min(w, h) / 2)

/** Where a map point sits in a `w` × `h` box at the view's camera stop. */
export function pointToBox(v: MapView, p: MapPoint, w: number, h: number): BoxPoint {
  const stop = stopOf(v)
  if (v.kind === 'globe') {
    const c = centreOf(stop)
    const r = globeRadius(c.zoom) * globeUnit(w, h)
    const q = orthographic(p, c)
    return q ? { x: w / 2 + q.x * r, y: h / 2 + q.y * r, front: true } : { x: w / 2, y: h / 2, front: false }
  }
  const { tx, ty, z } = flatOffset(stop)
  return { x: (tx + p.x * z) * w, y: (ty + p.y * z) * h, front: true }
}

/** The map point under `x`, `y` of the box; null off the globe. */
export function boxToPoint(v: MapView, x: number, y: number, w: number, h: number): MapPoint | null {
  const stop = stopOf(v)
  if (v.kind === 'globe') {
    const c = centreOf(stop)
    const r = globeRadius(c.zoom) * globeUnit(w, h)
    const p = unproject((x - w / 2) / r, (y - h / 2) / r, c)
    return p && { x: round(p.x, 2), y: round(p.y, 2) }
  }
  const { tx, ty, z } = flatOffset(stop)
  const px = (x / w - tx) / z
  const py = (y / h - ty) / z
  if (px < 0 || px > 1 || py < 0 || py > 1) return null
  return { x: round(px, 4), y: round(py, 4) }
}

/** The stop after dragging the map by `dx`, `dy` box pixels: the picture follows the pointer, a globe turns with it. */
export function panStop(kind: MapComponent['kind'], from: MapStop, dx: number, dy: number, w: number, h: number): MapStop {
  if (kind === 'globe') {
    const r = globeRadius(from.zoom) * globeUnit(w, h)
    const deg = 180 / Math.PI
    const lon = from.x - (dx / r) * deg
    return { ...from, x: round(((lon + 540) % 360) - 180, 2), y: round(Math.max(-85, Math.min(85, from.y + (dy / r) * deg)), 2) }
  }
  const z = Math.max(1, from.zoom)
  return { ...from, x: round(clamp01(from.x - dx / (w * z)), 4), y: round(clamp01(from.y - dy / (h * z)), 4) }
}

/** The stop after zooming by `factor`, within what a deck keeps (1–20). */
export function zoomStop(from: MapStop, factor: number): MapStop {
  return { ...from, zoom: round(Math.max(1, Math.min(20, from.zoom * factor)), 2) }
}

/** Where the camera would look to show `points`: their middle, and a zoom that keeps them all in view. */
export function frameStop(kind: MapComponent['kind'], points: MapPoint[], label = ''): MapStop {
  if (!points.length) return kind === 'globe' ? { label, x: 0, y: 20, zoom: 1 } : { label, x: 0.5, y: 0.5, zoom: 1 }
  if (kind === 'globe') {
    // the middle of the points on the sphere, and how far the farthest is from it
    let [sx, sy, sz] = [0, 0, 0]
    for (const p of points) {
      const λ = (p.x * Math.PI) / 180
      const φ = (p.y * Math.PI) / 180
      sx += Math.cos(φ) * Math.cos(λ)
      sy += Math.cos(φ) * Math.sin(λ)
      sz += Math.sin(φ)
    }
    const lon = (Math.atan2(sy, sx) * 180) / Math.PI
    const lat = (Math.atan2(sz, Math.hypot(sx, sy)) * 180) / Math.PI
    const centre = { lon, lat, zoom: 1 }
    let far = 0
    for (const p of points) {
      const q = orthographic(p, centre)
      far = Math.max(far, q ? Math.hypot(q.x, q.y) : 1)
    }
    // the farthest point at three quarters of the radius, so its label fits
    const zoom = far > 0 ? Math.max(1, Math.min(20, 0.75 / far)) : 4
    return { label, x: round(lon, 2), y: round(lat, 2), zoom: round(points.length === 1 ? 3 : zoom, 2) }
  }
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const span = Math.max(x1 - x0, y1 - y0, 0.05)
  return { label, x: round((x0 + x1) / 2, 4), y: round((y0 + y1) / 2, 4), zoom: round(Math.max(1, Math.min(20, 0.7 / span)), 2) }
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d
