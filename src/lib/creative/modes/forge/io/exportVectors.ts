import { childrenBottomUp } from '../model/document'
import { isShapeLayer, isTextLayer, type ForgeLayer, type ForgePayload, type ForgeTree } from '../model/types'

/**
 * Which layers a PDF keeps as vectors (28.13). The picture is pixels and text and
 * shapes are drawn over it as what they are, so only layers **over every pixel**
 * can be: from the top of the stack down, the text and shape layers a PDF draws
 * exactly as Forge does, until the first layer that is not one. A layer under it
 * stays in the picture, since drawing it later would put it on top.
 */

/** A layer a PDF can draw to look the same: no mask, clipping, style or blend mode, and solid paints. */
export function drawsAsVector(layer: ForgeLayer, payload: Pick<ForgePayload, 'color'>): boolean {
  const d = layer.domain
  if (!isTextLayer(layer) && !isShapeLayer(layer)) return false
  if (d.blend !== 'normal' || d.clip || d.mask || d.styles?.effects.some((e) => e.enabled)) return false
  let alpha = d.opacity * d.fill
  if (isTextLayer(layer)) {
    const t = layer.domain.text
    if (t.paint.kind !== 'solid') return false
    alpha *= t.paint.alpha
    for (const s of t.content) alpha *= s.attributes?.color?.alpha ?? 1
  } else if (isShapeLayer(layer)) {
    const s = layer.domain.shape
    if (s.fill && s.fill.kind !== 'solid') return false
    if (s.fill?.kind === 'solid') alpha *= s.fill.alpha
    const st = s.stroke
    if (st) {
      // PDF has a centred stroke of one width; inside is one clipped to the outline, and outside has no equivalent
      if (st.paint.kind !== 'solid' || st.align === 'outside' || st.style.profile?.length || (st.style.dash.length && st.style.dashAlign === 'corners')) return false
      alpha *= st.paint.alpha
    }
  }
  // a PDF blends encoded values: a see-through layer of a document blended in linear light would come out another colour
  return alpha >= 1 || !payload.color?.linearBlend
}

export interface VectorSplit {
  /** The document without the layers drawn as vectors. */
  raster: ForgePayload
  /** The layers drawn as vectors, bottom first. */
  vectors: ForgeLayer[]
}

export function splitVectors(payload: ForgePayload): VectorSplit {
  const vectors: ForgeLayer[] = []
  for (const layer of [...childrenBottomUp(payload.tree, null)].reverse()) {
    if (layer.flags.hidden) continue
    if (!drawsAsVector(layer, payload)) break
    vectors.unshift(layer)
  }
  if (!vectors.length) return { raster: payload, vectors }
  const out = new Set(vectors.map((l) => l.id))
  const objects = Object.fromEntries(Object.entries(payload.tree.objects).filter(([id]) => !out.has(id)))
  return { raster: { ...payload, tree: { ...payload.tree, objects } as ForgeTree }, vectors }
}
