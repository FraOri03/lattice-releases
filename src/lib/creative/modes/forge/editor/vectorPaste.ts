import { creativeClipboard, negotiatePaste, type ClipboardPayload, type PasteCapability } from '../../../services/clipboard'
import { convert, fromHex, toHex, type CreativeColor } from '../../../services/color'
import { IDENTITY } from '../../../object/transform'
import { orderBetween } from '../../../object/node'
import { isValidGeometry } from '../../trace/geometry/path'
import { SOLID_STROKE } from '../../trace/geometry/stroke'
import { readVectorClip, type VectorClip, type VectorClipItem } from '../../trace/model/vectorClip'
import { childrenBottomUp, newLayer, shapeDomain } from '../model/document'
import { solidFill } from '../model/fill'
import { isShapeLayer, type ForgeLayer, type ShapeSpec } from '../model/types'
import { ENGLISH_VECTOR_WORDS, type VectorWords } from './vectorLayers'
import type { ForgeEditor } from './editor'

/**
 * Paths between environments (28.11): copy a shape, paste a path.
 *
 * Through the creative clipboard (25.5), which carries every form the source can
 * offer and lets the destination take the best it can use **and say so** — a
 * vector pasted into a raster environment is a *shape layer* here, the geometry
 * as it came, not pixels without anybody being asked. The portable description
 * of vector content is the Core's `vector` representation: shapes whose geometry
 * is the shared path model, so there is nothing to convert on either side, and
 * "preserves geometry exactly" is a property of the format and not a promise.
 *
 * Forge pasting what Forge copied takes the `native` form (the shape layers'
 * own definitions, matrices and all); anything else offering `vector` is read
 * through `readVectorClip`, which checks every number before a layer is made.
 *
 * Trace writes this clipboard too (`trace/editor/clipboard.ts`): a path copied
 * there arrives here as a shape layer through the same `vector` form, which is
 * why the form itself lives beside the path model (`trace/model/vectorClip.ts`)
 * and is only re-exported from here.
 */

export const FORGE_PASTE: PasteCapability = { modeId: 'forge', accepts: ['native', 'vector'] }

export { readVectorClip, type VectorClip, type VectorClipItem }

/** A colour as the six-digit hex a Forge fill holds; sRGB's numbers, clamped — the same reading every other Forge colour has. */
function hexOf(c: CreativeColor): string {
  try {
    return toHex(convert(c, 'srgb'))
  } catch {
    return '#000000'
  }
}

function colorOf(hex: string, alpha = 1): CreativeColor {
  const c = fromHex(hex)
  return c ? { ...c, alpha } : { space: 'srgb', components: [0, 0, 0], alpha }
}

/** The shape layers of the editor selection (or the active one) as a clipboard payload: native for Forge, vector for anyone else. */
export function copyShapeAsVector(editor: ForgeEditor): boolean {
  const p = editor.payload
  if (!p) return false
  const ids = editor.selectedLayers.size ? [...editor.selectedLayers] : editor.activeLayerId ? [editor.activeLayerId] : []
  const layers = ids.map((id) => p.tree.objects[id]).filter((l) => !!l && isShapeLayer(l))
  if (!layers.length) return false
  const shapes = layers.map((l) => ({ name: l.name, shape: (l.domain as { shape: ShapeSpec }).shape }))
  const items: VectorClipItem[] = shapes.map(({ name, shape }) => ({
    geometry: shape.geometry,
    rule: shape.rule,
    fill: shape.fill?.kind === 'solid' ? colorOf(shape.fill.color, shape.fill.alpha) : null,
    stroke: shape.stroke?.paint.kind === 'solid' ? { color: colorOf(shape.stroke.paint.color, shape.stroke.paint.alpha), width: shape.stroke.style.width, join: shape.stroke.style.join, cap: shape.stroke.style.cap, miterLimit: shape.stroke.style.miterLimit, dash: shape.stroke.style.dash } : null,
    matrix: shape.matrix,
    name,
  }))
  const payload: ClipboardPayload = {
    representations: [
      { kind: 'native', modeId: 'forge', data: { shapes }, lossy: false },
      // a gradient or a pattern has no portable colour: the vector form carries the geometry and the colours that can travel, and says what it left
      { kind: 'vector', data: { items } satisfies VectorClip, lossy: shapes.some(({ shape }) => (shape.fill && shape.fill.kind !== 'solid') || (shape.stroke && shape.stroke.paint.kind !== 'solid')), lossKey: 'forge.vector.paste.paintLost' },
    ],
    sourceModeId: 'forge',
    sourceDocumentId: editor.documentId ?? '',
    copiedAt: Date.now(),
  }
  creativeClipboard.write(payload)
  return true
}

export type PasteResult = { status: 'pasted'; count: number; via: 'native' | 'vector'; warnKey?: string } | { status: 'empty' } | { status: 'refused'; reasonKey: string }

/**
 * Paste the clipboard's vector content as shape layers, above the active one, one
 * step. Native Forge shapes come back as they were; a portable `vector` is made
 * into shapes with its geometry as it came and its colours as Forge's fills.
 */
export function pasteVectorShapes(editor: ForgeEditor, words: VectorWords = ENGLISH_VECTOR_WORDS, payload: ClipboardPayload | null = creativeClipboard.read()): PasteResult {
  if (!payload) return { status: 'empty' }
  const negotiated = negotiatePaste(payload, FORGE_PASTE)
  if (!negotiated.ok) return { status: 'refused', reasonKey: negotiated.reasonKey }
  if (!editor.payload || !editor.canEdit) return { status: 'empty' }
  const rep = negotiated.representation
  const made: { name: string; shape: ShapeSpec }[] = []
  if (rep.kind === 'native') {
    const data = rep.data as { shapes?: { name?: string; shape?: ShapeSpec }[] }
    for (const s of data.shapes ?? []) if (s.shape && isValidGeometry(s.shape.geometry)) made.push({ name: s.name ?? words.shapeName('rect'), shape: s.shape })
  } else {
    const clip = readVectorClip(rep.data)
    for (const item of clip?.items ?? []) {
      made.push({
        name: item.name ?? words.shapeName('rect'),
        shape: {
          geometry: item.geometry,
          rule: item.rule ?? 'nonzero',
          fill: item.fill ? solidFill(hexOf(item.fill), item.fill.alpha) : null,
          stroke: item.stroke ? { paint: solidFill(hexOf(item.stroke.color), item.stroke.color.alpha), style: { ...SOLID_STROKE, width: item.stroke.width, join: item.stroke.join ?? 'miter', cap: item.stroke.cap ?? 'butt', miterLimit: item.stroke.miterLimit ?? 4, dash: [...(item.stroke.dash ?? [])] } } : null,
          matrix: item.matrix ?? IDENTITY,
        },
      })
    }
  }
  if (!made.length) return { status: 'empty' }
  // where they go: above the active layer, each above the last, all below the next sibling up
  const first = editor.placeAboveActive()
  const ceiling = childrenBottomUp(editor.payload.tree, first.parentId).find((s) => s.order > first.order)?.order ?? null
  const layers: ForgeLayer[] = []
  for (const { name, shape } of made) {
    const last = layers[layers.length - 1]
    layers.push(newLayer(name, shapeDomain(shape), last ? orderBetween(last.order, ceiling) : first.order, first.parentId))
  }
  // all of them in one step
  const ok = editor.insertLayers(layers, words.pastePath)
  return ok ? { status: 'pasted', count: layers.length, via: rep.kind === 'native' ? 'native' : 'vector', ...(negotiated.warnKey ? { warnKey: negotiated.warnKey } : {}) } : { status: 'empty' }
}
