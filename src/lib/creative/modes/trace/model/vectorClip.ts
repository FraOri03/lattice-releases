import type { CreativeColor } from '../../../services/color'
import type { Matrix } from '../../../object/transform'
import { isValidGeometry, type PathGeometry } from '../geometry/path'

/**
 * The portable description of vector content on the creative clipboard (25.5):
 * the `vector` representation, as every environment that draws paths writes it
 * and reads it.
 *
 * Shapes whose geometry is the shared path model, a fill rule, and colours as
 * the Core's colour — so there is nothing to convert on either side, and
 * "preserves geometry exactly" is a property of the format and not a promise.
 * What cannot be said this way (a gradient, a pattern, type, an effect) is not
 * in it, and the representation that leaves it out is marked lossy by whoever
 * wrote it.
 *
 * It lives beside the path model because that is what it is made of. Forge
 * wrote it first (28.11, `forge/editor/vectorPaste.ts`); Trace writes and reads
 * it too (`trace/editor/clipboard.ts`).
 */

/** One shape: geometry in the shared path model, a rule, and colours as the Core's colour. */
export interface VectorClipItem {
  geometry: PathGeometry
  rule?: 'nonzero' | 'evenodd'
  fill?: CreativeColor | null
  stroke?: { color: CreativeColor; width: number; join?: 'miter' | 'round' | 'bevel'; cap?: 'butt' | 'round' | 'square'; miterLimit?: number; dash?: readonly number[] } | null
  /** Geometry to document coordinates, when the source placed it. */
  matrix?: Matrix
  name?: string
}

export interface VectorClip {
  items: VectorClipItem[]
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isColor = (v: unknown): v is CreativeColor => isObj(v) && typeof v.space === 'string' && Array.isArray(v.components) && v.components.every((c) => typeof c === 'number' && Number.isFinite(c)) && typeof v.alpha === 'number'

/** The portable vector content in a clipboard representation, or null: a shape with a path that is not one is left out, and none at all is no paste. */
export function readVectorClip(data: unknown): VectorClip | null {
  if (!isObj(data) || !Array.isArray(data.items)) return null
  const items: VectorClipItem[] = []
  for (const raw of data.items) {
    if (!isObj(raw) || !isValidGeometry(raw.geometry)) continue
    const stroke = isObj(raw.stroke) && isColor(raw.stroke.color) && typeof raw.stroke.width === 'number' ? (raw.stroke as unknown as NonNullable<VectorClipItem['stroke']>) : null
    items.push({
      geometry: raw.geometry,
      rule: raw.rule === 'evenodd' ? 'evenodd' : 'nonzero',
      fill: isColor(raw.fill) ? raw.fill : null,
      stroke,
      ...(Array.isArray(raw.matrix) && raw.matrix.length === 6 && raw.matrix.every((v) => typeof v === 'number' && Number.isFinite(v)) ? { matrix: raw.matrix as unknown as Matrix } : {}),
      ...(typeof raw.name === 'string' ? { name: raw.name } : {}),
    })
  }
  return items.length ? { items } : null
}
