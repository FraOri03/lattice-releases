import { flattenGeometry } from '../../trace/geometry/path'
import { strokePolylines } from '../../trace/geometry/stroke'
import { hashString } from '../raster/hash'
import type { ShapeSpec, TextSpec } from '../model/types'
import { toHex } from '../../../services/color'
import { solidFill } from '../model/fill'
import { fillKey, fillTile, type FillEnv } from './fillTiles'
import { textGroups, textLayoutKey, textRings } from './textEngine'
import { coverageTile, overTile, paintedTile, ringsBounds, type Ring } from './vectorTiles'
import type { SourceTile } from './types'

/**
 * Shape layers and text layers as tiles (28.11): a definition in, coverage of
 * its rings through its paint out, a tile at a time (`vectorTiles.ts`).
 *
 * Both are *computed* layers (28.3): their pixels are a function of what they
 * hold, so they are drawn at the resolution they are asked at — a tile of mip
 * level 3 is the outlines at an eighth of the size — are as sharp at any canvas
 * size as at the one they were made at, take filters' place nowhere (they have
 * none) and layer styles, masks and clipping like any other layer, and are
 * written to pixels only when the person rasterises them.
 */

const TOLERANCE = 0.25

export interface ShapeGeometryRings {
  fill: Ring[]
  stroke: Ring[]
  /** The outline's own area, whether or not it is filled: what a stroke inside or outside it is cut by. */
  inside: Ring[]
}

const SHAPE_RINGS = new WeakMap<ShapeSpec, ShapeGeometryRings>()

/** A triangle's ring, wound the same way whichever way it was given: a union under the non-zero rule needs one winding. */
function triangleRing(t: readonly number[], o: number): number[] {
  const area = (t[o + 2] - t[o]) * (t[o + 5] - t[o + 1]) - (t[o + 4] - t[o]) * (t[o + 3] - t[o + 1])
  return area >= 0 ? [t[o], t[o + 1], t[o + 2], t[o + 3], t[o + 4], t[o + 5]] : [t[o], t[o + 1], t[o + 4], t[o + 5], t[o + 2], t[o + 3]]
}

/**
 * A shape's rings in document pixels: the geometry flattened through the layer's
 * matrix by the shared flattener, and its stroke tessellated by the shared
 * stroker (whose triangles' union is the stroked area) and wound alike so their
 * union is what a non-zero fill makes of them.
 */
export function shapeRings(spec: ShapeSpec): ShapeGeometryRings {
  const known = SHAPE_RINGS.get(spec)
  if (known) return known
  const lines = flattenGeometry(spec.geometry, TOLERANCE, spec.matrix)
  const inside: Ring[] = lines.filter((l) => l.pts.length >= 6).map((l) => l.pts)
  const fill: Ring[] = spec.fill ? inside : []
  const stroke: Ring[] = []
  if (spec.stroke && spec.stroke.style.width > 0) {
    // inside or outside: a stroke twice as wide, the half on the other side cut away as it is drawn
    const style = spec.stroke.align ? { ...spec.stroke.style, width: spec.stroke.style.width * 2 } : spec.stroke.style
    const tris = strokePolylines(lines, style, TOLERANCE)
    for (let o = 0; o + 5 < tris.length; o += 6) stroke.push(triangleRing(tris, o))
  }
  const rings = { fill, stroke, inside }
  SHAPE_RINGS.set(spec, rings)
  return rings
}

const BOUNDS = new WeakMap<object, [number, number, number, number] | null>()

function boundsOf(rings: readonly Ring[], holder: object): [number, number, number, number] | null {
  if (BOUNDS.has(holder)) return BOUNDS.get(holder) ?? null
  const b = ringsBounds(rings)
  BOUNDS.set(holder, b)
  return b
}

/** Where a shape reaches, in document pixels, stroke included; null for a shape that draws nothing. */
export function shapeBounds(spec: ShapeSpec): [number, number, number, number] | null {
  const r = shapeRings(spec)
  return boundsOf(spec.stroke?.align === 'inside' ? r.inside : [...r.fill, ...r.stroke], r)
}

/** What names a shape's drawing: its geometry, rule, matrix, stroke style and both paints. */
export function shapeKey(spec: ShapeSpec): string {
  return hashString(JSON.stringify([spec.geometry, spec.rule, spec.matrix, spec.stroke?.style ?? null, spec.stroke?.align ?? null]) + `|${spec.fill ? fillKey(spec.fill) : '-'}|${spec.stroke ? fillKey(spec.stroke.paint) : '-'}`)
}

/** One tile of a shape: its fill through its coverage, its stroke over it. */
export function shapeTile(spec: ShapeSpec, tx: number, ty: number, level: number, env: FillEnv): SourceTile {
  const rings = shapeRings(spec)
  const span = 1 << level
  const fillCoverage = spec.fill ? coverageTile(rings.fill, spec.rule, tx, ty, span) : null
  const strokeCoverage = spec.stroke ? coverageTile(rings.stroke, 'nonzero', tx, ty, span) : null
  if (strokeCoverage && spec.stroke?.align) {
    const inside = fillCoverage ?? coverageTile(rings.inside, spec.rule, tx, ty, span)
    const keepsInside = spec.stroke.align === 'inside'
    for (let i = 0; i < strokeCoverage.length; i++) strokeCoverage[i] *= keepsInside ? (inside?.[i] ?? 0) : 1 - (inside?.[i] ?? 0)
  }
  if (!fillCoverage && !strokeCoverage) return null
  const filled = fillCoverage && spec.fill ? paintedTile(fillCoverage, fillTile(spec.fill, tx, ty, level, env), env.depth) : null
  const stroked = strokeCoverage && spec.stroke ? paintedTile(strokeCoverage, fillTile(spec.stroke.paint, tx, ty, level, env), env.depth) : null
  return overTile(stroked, filled, env.depth)
}

/** What names a text's drawing: how it is set and where it is, the paint, and the engine it was set by. */
export function textKey(spec: TextSpec): string {
  return hashString(`${textLayoutKey(spec)}|${spec.x},${spec.y},${spec.rotation}|${fillKey(spec.paint)}`)
}

/** Where a text reaches; undefined while the engine is still arriving, null for text that draws nothing. */
export function textBounds(spec: TextSpec): [number, number, number, number] | null | undefined {
  const rings = textRings(spec)
  return rings === undefined ? undefined : boundsOf(rings, rings)
}

/** One tile of a text: its paint — or, for characters with a colour of their own, that colour — through the coverage of its glyphs. Undefined while the engine is arriving. */
export function textTile(spec: TextSpec, tx: number, ty: number, level: number, env: FillEnv): SourceTile {
  const groups = textGroups(spec)
  if (groups === undefined) return undefined
  let tile: SourceTile = null
  for (const { color, rings } of groups) {
    const coverage = coverageTile(rings, 'nonzero', tx, ty, 1 << level)
    if (!coverage) continue
    const paint = color ? solidFill(toHex(color), color.alpha) : spec.paint
    tile = overTile(paintedTile(coverage, fillTile(paint, tx, ty, level, env), env.depth), tile, env.depth)
  }
  return tile
}
