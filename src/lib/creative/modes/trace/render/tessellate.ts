import type { Matrix } from '../../../object/transform'
import { flattenGeometry, type PathGeometry, type Polyline } from '../geometry/path'
import { strokePolylines, type Triangles } from '../geometry/stroke'
import type { StrokeProps } from '../model/types'

/**
 * Tessellation for the renderer and the hit test (26.1).
 *
 * Two outputs, both triangles in **document space** (the world transform is
 * already applied):
 *
 *  - **fill fans** — every flattened subpath as a triangle fan from its first
 *    vertex. Drawn into the stencil buffer with increment/decrement (nonzero)
 *    or invert (even-odd), the fans count exactly the winding number of every
 *    pixel, which is the whole trick of stencil-and-cover: no triangulation of
 *    a self-intersecting path is ever needed, and both fill rules are the same
 *    geometry with a different stencil operation.
 *  - **stroke triangles** — from `geometry/stroke.ts`, drawn as a union.
 *
 * ## Tolerance is bucketed
 *
 * Flattening tolerance is a screen quantity (a quarter of a device pixel)
 * divided by the zoom, so it changes continuously while somebody zooms. The
 * cache keys on the tolerance rounded *down* to a power of two — at most twice
 * as fine as needed — so a zoom from 100% to 180% re-uses one tessellation and
 * a curve is never coarser than the budget allows.
 */

/** A quarter of a device pixel: below the visible threshold on any display. */
export const DEVICE_TOLERANCE = 0.25

export function toleranceBucket(tolerance: number): number {
  const t = Math.max(tolerance, 1e-6)
  return Math.pow(2, Math.floor(Math.log2(t)))
}

/** Document-space flattening tolerance for a zoom (device pixels per document unit). */
export function toleranceForScale(pixelsPerUnit: number): number {
  return toleranceBucket(DEVICE_TOLERANCE / Math.max(pixelsPerUnit, 1e-9))
}

export function fanTriangles(lines: readonly Polyline[]): Triangles {
  const out: Triangles = []
  for (const line of lines) {
    const p = line.pts
    const n = p.length / 2
    if (n < 3) continue
    const x0 = p[0]
    const y0 = p[1]
    for (let i = 1; i < n - 1; i++) {
      out.push(x0, y0, p[i * 2], p[i * 2 + 1], p[i * 2 + 2], p[i * 2 + 3])
    }
  }
  return out
}

function strokeKey(s: StrokeProps): string {
  const profile = s.profile?.map((p) => `${p.at}:${p.width}`).join(',') ?? ''
  return `${s.width}|${s.align}|${s.cap}|${s.join}|${s.miterLimit}|${s.dash.join(',')}|${s.dashOffset}|${s.dashAlign ?? ''}|${profile}`
}

/**
 * The stroke whose triangles are drawn. A stroke aligned inside or outside is
 * tessellated **centred at twice its width** and clipped by its path's fill —
 * kept where the fill is for inside, where it is not for outside (26.5). The
 * clip is exact at every corner and on every curve because it is the fill
 * itself, and dashes, caps and a variable width come out right for free: they
 * are the centred stroke's, halved by the clip. An open path's fill is the
 * one it paints, closed by a straight line.
 */
export function tessellatedStroke(s: StrokeProps): StrokeProps {
  return s.align === 'center' ? s : { ...s, width: s.width * 2 }
}

function matrixKey(m: Matrix): string {
  return `${m[0]},${m[1]},${m[2]},${m[3]},${m[4]},${m[5]}`
}

interface Entry {
  key: string
  triangles: Float64Array
}

/**
 * The tessellation cache: keyed on the geometry *value* (payloads are
 * immutable, so an unchanged path keeps its geometry object), then on world
 * transform, tolerance bucket and stroke style. A handful of entries per
 * geometry — the current zoom bucket and its neighbours — is all a session
 * uses, so each geometry keeps at most four and evicts the oldest.
 */
export class TessellationCache {
  private readonly byGeometry = new WeakMap<PathGeometry, Entry[]>()
  hits = 0
  misses = 0

  private lookup(geometry: PathGeometry, key: string, build: () => Triangles): Float64Array {
    let list = this.byGeometry.get(geometry)
    if (!list) {
      list = []
      this.byGeometry.set(geometry, list)
    }
    const found = list.find((e) => e.key === key)
    if (found) {
      this.hits++
      return found.triangles
    }
    this.misses++
    const triangles = Float64Array.from(build())
    list.push({ key, triangles })
    if (list.length > 4) list.shift()
    return triangles
  }

  fill(geometry: PathGeometry, world: Matrix, tolerance: number): Float64Array {
    const bucket = toleranceBucket(tolerance)
    return this.lookup(geometry, `f|${matrixKey(world)}|${bucket}`, () =>
      fanTriangles(flattenGeometry(geometry, bucket, world)),
    )
  }

  stroke(geometry: PathGeometry, world: Matrix, stroke: StrokeProps, tolerance: number): Float64Array {
    const bucket = toleranceBucket(tolerance)
    return this.lookup(geometry, `s|${matrixKey(world)}|${bucket}|${strokeKey(stroke)}`, () =>
      strokePolylines(flattenGeometry(geometry, bucket * 0.5, world), tessellatedStroke(stroke), bucket),
    )
  }

  /** Flattened outlines, for the outline view and for hairline hit testing. */
  outline(geometry: PathGeometry, world: Matrix, tolerance: number): Polyline[] {
    return flattenGeometry(geometry, toleranceBucket(tolerance), world)
  }
}

/** The process-wide cache the editor, renderer and hit test share. */
export const tessellation = new TessellationCache()
