import type { Matrix } from '../../../object/transform'
import { anchorCount, containsPoint, corner, ellipseGeometry, flattenGeometry, geometryBounds, KAPPA, segmentAt, segmentCount, subpathFrom, transformGeometry, type Anchor, type PathGeometry } from '../../trace/geometry/path'
import { fittedRadii, shapeGeometry } from '../../trace/geometry/shapes'
import type { FrameDomain } from './types'

/**
 * What a frame's edge is (29.3), in the path model the suite draws with. A
 * free shape is kept as fractions of its frame's width and height, so sizing
 * the frame sizes it and nothing else has to know.
 */

export type Shaped = Pick<FrameDomain, 'shape' | 'width' | 'height' | 'cornerRadius' | 'corner' | 'corners' | 'path'>

const MADE = new WeakMap<Shaped, PathGeometry>()
const RINGS = new WeakMap<Shaped, number[][]>()

export const isPlainRect = (d: Shaped): boolean => d.shape === 'rect' && !(d.corners ?? [d.cornerRadius]).some((r) => r > 0)

/** The four radii: top-left, top-right, bottom-right, bottom-left. */
export const radiiOf = (d: Pick<Shaped, 'cornerRadius' | 'corners'>): readonly [number, number, number, number] => d.corners ?? [d.cornerRadius, d.cornerRadius, d.cornerRadius, d.cornerRadius]

/** Where a side ends and the next begins at each corner, clockwise from the top left: the corner, and which way the sides leave it. */
const CORNERS = [
  { x: 0, y: 0, from: [0, 1], to: [1, 0] },
  { x: 1, y: 0, from: [-1, 0], to: [0, 1] },
  { x: 1, y: 1, from: [0, -1], to: [-1, 0] },
  { x: 0, y: 1, from: [1, 0], to: [0, -1] },
] as const

function rectWith(d: Shaped): PathGeometry {
  const radii = fittedRadii(d.width, d.height, radiiOf(d))
  const out: Anchor[] = []
  CORNERS.forEach((c, i) => {
    const r = radii[i]
    const [x, y] = [c.x * d.width, c.y * d.height]
    if (!(r > 0)) return void out.push(corner(x, y))
    const a = corner(x + c.from[0] * r, y + c.from[1] * r)
    const b = corner(x + c.to[0] * r, y + c.to[1] * r)
    if (d.corner === 'round') {
      out.push({ ...a, outX: -c.from[0] * r * KAPPA, outY: -c.from[1] * r * KAPPA }, { ...b, inX: -c.to[0] * r * KAPPA, inY: -c.to[1] * r * KAPPA })
    } else if (d.corner === 'inverse') {
      // a quarter circle about the corner itself
      out.push({ ...a, outX: c.to[0] * r * KAPPA, outY: c.to[1] * r * KAPPA }, { ...b, inX: c.from[0] * r * KAPPA, inY: c.from[1] * r * KAPPA })
    } else if (d.corner === 'inset') out.push(a, corner(a.x + c.to[0] * r, a.y + c.to[1] * r), b)
    else out.push(a, b)
  })
  return { subpaths: [subpathFrom(out, true)] }
}

/** A frame's edge, in its own space. */
export function frameGeometry(d: Shaped): PathGeometry {
  let made = MADE.get(d)
  if (made) return made
  if (d.shape === 'path' && d.path) made = transformGeometry(d.path, [d.width, 0, 0, d.height, 0, 0])
  else if (d.shape === 'ellipse') made = ellipseGeometry(d.width / 2, d.height / 2, d.width / 2, d.height / 2)
  else made = rectWith(d)
  MADE.set(d, made)
  return made
}

/** The edge as closed rings of points. */
export function frameRings(d: Shaped, m?: Matrix): number[][] {
  if (m) return flattenGeometry(frameGeometry(d), 0.2, m).map((l) => l.pts)
  let made = RINGS.get(d)
  if (!made) RINGS.set(d, (made = flattenGeometry(frameGeometry(d), 0.2).map((l) => l.pts)))
  return made
}

export const insideShape = (d: Shaped, x: number, y: number): boolean => containsPoint(frameGeometry(d), { x, y }, 'evenodd')

/** Geometry as a frame keeps it: where it is, how large, and itself in fractions of that. */
export function fitPath(g: PathGeometry): { x: number; y: number; width: number; height: number; path: PathGeometry } | null {
  const closed: PathGeometry = { subpaths: g.subpaths.filter((sp) => anchorCount(sp) > 1).map((sp) => ({ ...sp, closed: true })) }
  if (!closed.subpaths.length) return null
  const b = geometryBounds(closed)
  if (!(b.width > 1e-6) || !(b.height > 1e-6)) return null
  return { x: b.x, y: b.y, width: b.width, height: b.height, path: transformGeometry(closed, [1 / b.width, 0, 0, 1 / b.height, -b.x / b.width, -b.y / b.height]) }
}

export type ReadyShape = 'triangle' | 'polygon' | 'star'

/** Shapes offered by name, as fractions of any frame. */
export function readyShape(kind: ReadyShape, sides = kind === 'triangle' ? 3 : kind === 'star' ? 5 : 6): PathGeometry {
  const g = kind === 'star' ? shapeGeometry({ kind: 'star', cx: 0, cy: 0, outer: 1, inner: 0.5, points: sides }) : shapeGeometry({ kind: 'polygon', cx: 0, cy: 0, radius: 1, sides })
  return fitPath(g)!.path
}

/** A frame's edge as a free path: what it becomes when its points are edited. */
export const asPath = (d: Shaped): PathGeometry => transformGeometry(frameGeometry(d), [1 / d.width, 0, 0, 1 / d.height, 0, 0])

/** Trace a geometry into anything that draws with the canvas's words. */
export function tracePath(ctx: Pick<CanvasRenderingContext2D, 'moveTo' | 'lineTo' | 'bezierCurveTo' | 'closePath'>, g: PathGeometry): void {
  for (const sp of g.subpaths) {
    if (!anchorCount(sp)) continue
    ctx.moveTo(sp.pts[0], sp.pts[1])
    for (let i = 0; i < segmentCount(sp); i++) {
      const s = segmentAt(sp, i)
      if (s.x0 === s.x1 && s.y0 === s.y1 && s.x2 === s.x3 && s.y2 === s.y3) ctx.lineTo(s.x3, s.y3)
      else ctx.bezierCurveTo(s.x1, s.y1, s.x2, s.y2, s.x3, s.y3)
    }
    if (sp.closed) ctx.closePath()
  }
}
