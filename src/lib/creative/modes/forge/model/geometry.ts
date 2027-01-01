import { multiplyH, type Homography } from '../raster/transform'
import { styleDefinition } from '../styles/registry'
import type { LayerStyles } from '../styles/registry'
import type { FillSpec } from './fill'
import type { ShapeSpec, SmartSpec, TextSpec } from './types'
import { compose, scaling, translation } from '../../../object/transform'
import { transformGeometry } from '../../trace/geometry/path'
import type { TextSpan } from '../../../services/richText'
import { DEFAULT_CHARACTER } from '../../../services/typeStyles'

/**
 * How the layer kinds of 28.3 follow the document when it is moved, resized or
 * transformed. A fill and a smart object have no pixels in document space to
 * rewrite, and that is the point of both: what changes is a number.
 *
 * - a smart object's **placement** is its matrix: the rendition is never
 *   touched, so moving or scaling it a hundred times is one matrix, and the
 *   last scale is made from the original and not from the one before;
 * - a fill is defined against the canvas (a gradient's ends are fractions of
 *   it), so it follows a canvas size by itself; a pattern's cell is in pixels
 *   and is scaled;
 * - a style's lengths (a shadow's distance, a stroke's width) are in document
 *   pixels, and are scaled with the image, as the reference editors' "Scale
 *   styles" does by default — an image halved with its strokes left at 4 px
 *   would have thicker strokes than the one it was.
 */

export const translateH = (dx: number, dy: number): Homography => [1, 0, dx, 0, 1, dy, 0, 0, 1]
export const scaleH = (sx: number, sy: number): Homography => [sx, 0, 0, 0, sy, 0, 0, 0, 1]

/** A smart object placed through one more matrix, applied after the one it has. */
export function placeSmart(smart: SmartSpec, by: Homography): SmartSpec {
  return { ...smart, matrix: multiplyH(by, smart.matrix) }
}

/** A smart object moved: exact, since nothing is resampled. */
export function moveSmart(smart: SmartSpec, dx: number, dy: number): SmartSpec {
  return dx || dy ? placeSmart(smart, translateH(dx, dy)) : smart
}

/** A shape moved: its matrix is placed after, the geometry itself untouched (28.11). */
export function moveShape(shape: ShapeSpec, dx: number, dy: number): ShapeSpec {
  return dx || dy ? { ...shape, matrix: compose(translation(dx, dy), shape.matrix) } : shape
}

/**
 * A shape scaled with the image (28.11): the matrix takes the scale, and the
 * lengths the shape holds — a stroke's width and dashes, a pattern's cell —
 * follow by the geometric mean of the two factors, as a layer style's do.
 */
export function scaleShape(shape: ShapeSpec, sx: number, sy: number): ShapeSpec {
  if (sx === 1 && sy === 1) return shape
  const k = Math.sqrt(sx * sy)
  return {
    ...shape,
    matrix: compose(scaling(sx, sy), shape.matrix),
    fill: shape.fill && scaleFill(shape.fill, k),
    stroke: shape.stroke && {
      ...shape.stroke,
      paint: scaleFill(shape.stroke.paint, k),
      style: { ...shape.stroke.style, width: shape.stroke.style.width * k, dash: shape.stroke.style.dash.map((v) => v * k), dashOffset: shape.stroke.style.dashOffset * k },
    },
  }
}

/** A text moved: where its origin is. */
export function moveText(text: TextSpec, dx: number, dy: number): TextSpec {
  return dx || dy ? { ...text, x: text.x + dx, y: text.y + dy } : text
}

/** One span with every length it sets multiplied by `k`: the size, a leading in pixels, a baseline shift, and a paragraph's indents and spacing. */
function scaleSpan(span: TextSpan, k: number): TextSpan {
  const a = span.attributes
  const size = (a?.size ?? DEFAULT_CHARACTER.size) * k
  const p = a?.p
  return {
    insert: span.insert,
    attributes: {
      ...a,
      size,
      ...(typeof a?.leading === 'number' ? { leading: a.leading * k } : {}),
      ...(typeof a?.baselineShift === 'number' && a.baselineShift ? { baselineShift: a.baselineShift * k } : {}),
      ...(p
        ? {
            p: {
              ...p,
              ...(p.firstIndent ? { firstIndent: p.firstIndent * k } : {}),
              ...(p.startIndent ? { startIndent: p.startIndent * k } : {}),
              ...(p.endIndent ? { endIndent: p.endIndent * k } : {}),
              ...(p.spaceBefore ? { spaceBefore: p.spaceBefore * k } : {}),
              ...(p.spaceAfter ? { spaceAfter: p.spaceAfter * k } : {}),
            },
          }
        : {}),
    },
  }
}

/**
 * A text scaled with the image (28.11): its origin and box by the two factors,
 * its sizes by their geometric mean — text is not stretched, because the shared
 * engine has no non-uniform scale of a face; an image resized unevenly keeps its
 * letters' shapes.
 */
export function scaleText(text: TextSpec, sx: number, sy: number): TextSpec {
  if (sx === 1 && sy === 1) return text
  const k = Math.sqrt(sx * sy)
  const path = text.path && { ...text.path, geometry: transformGeometry(text.path.geometry, scaling(sx, sy)), spacing: text.path.spacing * k, offset: text.path.offset * k }
  return { ...text, ...(path ? { path } : {}), x: text.x * sx, y: text.y * sy, width: text.width * sx, height: text.height * sy, content: text.content.map((s) => scaleSpan(s, k)), paint: scaleFill(text.paint, k) }
}

/** A fill, with the lengths it holds multiplied by `k` (a pattern's cell). */
export function scaleFill(paint: FillSpec, k: number): FillSpec {
  if (paint.kind !== 'pattern' || k === 1) return paint
  return { ...paint, scale: Math.min(2048, Math.max(2, Math.round(paint.scale * k * 100) / 100)) }
}

/** A stack of styles, with every length parameter multiplied by `k` and kept in the range its style declares. */
export function scaleStyles(styles: LayerStyles | undefined, k: number): LayerStyles | undefined {
  if (!styles || k === 1) return styles
  return {
    ...styles,
    effects: styles.effects.map((e) => {
      const def = styleDefinition(e.style)
      if (!def) return e
      const params: Record<string, number | boolean | string> = { ...e.params }
      for (const spec of def.params) {
        const v = params[spec.key]
        if (!spec.length || typeof v !== 'number') continue
        const step = spec.step ?? 1
        const scaled = Math.round((v * k) / step) * step
        params[spec.key] = Math.min(spec.max ?? Infinity, Math.max(spec.min ?? 0, scaled))
      }
      return { ...e, params }
    }),
  }
}
