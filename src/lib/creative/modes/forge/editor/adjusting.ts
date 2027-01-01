import { srgbToLinear, linearToSrgb } from '../../../services/color'
import { adjustmentDomain, newLayer, newMask } from '../model/document'
import { isAdjustmentLayer, type ForgeLayer, type ForgePayload, type LayerMask } from '../model/types'
import { compositeTile } from '../raster/composite'
import { whenResident } from '../raster/compositeLoaded'
import { maskAt } from '../raster/mask'
import { TILE, tilesAcross } from '../raster/tiles'
import { defaultAdjustment, type Adjustment, type AdjustmentKind } from '../adjust/types'
import { compileAdjustment } from '../adjust/compile'
import { countHistogram } from '../adjust/histogramClient'
import type { HistogramStats } from '../adjust/histogram'
import { selectionMask } from './selection'
import type { ForgeEditor } from './editor'

/**
 * Adjustment layers on an editor (28.8): adding one, changing it (a dragged
 * slider is one step, not a hundred), the picture without them for a
 * before/after look, and the histogram of what is shown.
 */

export interface AdjustWords {
  names: Readonly<Record<AdjustmentKind, string>>
  newLayer: (name: string) => string
  change: (name: string) => string
}

/** Add an adjustment layer above the active one. With a selection, its mask is the selection, as in the reference editors. */
export function addAdjustmentLayer(editor: ForgeEditor, kind: AdjustmentKind, words: AdjustWords, adjustment: Adjustment = defaultAdjustment(kind)): string | null {
  const p = editor.payload
  if (!p || !editor.canEdit) return null
  const { parentId, order } = editor.placeAboveActive()
  const mask: LayerMask = p.selection ? { tiles: p.selection, background: 0, enabled: true, density: 1, feather: 0, linked: true } : newMask(1)
  const layer = newLayer(words.names[kind], adjustmentDomain(adjustment, mask), order, parentId)
  return editor.insertLayer(layer, words.newLayer(words.names[kind])) ? layer.id : null
}

/** Change an adjustment. Successive changes of the same layer within a moment are one undo step. */
export function setAdjustment(editor: ForgeEditor, id: string, adjustment: Adjustment, words: AdjustWords): boolean {
  const layer = editor.payload?.tree.objects[id]
  if (!layer || !isAdjustmentLayer(layer) || !editor.canEdit) return false
  const after = { ...layer, domain: { ...layer.domain, adjustment } } as ForgeLayer
  return editor.applyMerging({ op: 'update', before: [layer], after: [after] }, words.change(words.names[adjustment.kind]), `adjust:${id}`)
}

/* ------------------------------------------------------------------ */
/* Before and after                                                    */
/* ------------------------------------------------------------------ */

const WITHOUT = new WeakMap<ForgePayload, ForgePayload>()

/** The document with its adjustment layers hidden: the "before" of a before/after. */
export function withoutAdjustments(p: ForgePayload): ForgePayload {
  const known = WITHOUT.get(p)
  if (known) return known
  let changed = false
  const objects: Record<string, ForgeLayer> = {}
  for (const [id, l] of Object.entries(p.tree.objects)) {
    if (isAdjustmentLayer(l) && !l.flags.hidden) {
      objects[id] = { ...l, flags: { ...l.flags, hidden: true } } as ForgeLayer
      changed = true
    } else objects[id] = l
  }
  const out = changed ? { ...p, tree: { ...p.tree, objects } } : p
  WITHOUT.set(p, out)
  return out
}

/* ------------------------------------------------------------------ */
/* Histogram                                                           */
/* ------------------------------------------------------------------ */

/** The most samples a histogram reads: enough for every bin, bounded on a large picture. */
const HISTOGRAM_SAMPLES = 512 * 512

/**
 * What is shown, sampled for a histogram: the composite at the mip level that
 * keeps it within the bound, display-encoded 8-bit, and the selection's
 * weights at the same samples when it is scoped to the selection. Null while
 * a tile is not here.
 */
export async function sampleForHistogram(editor: ForgeEditor, scoped: boolean): Promise<{ rgba: Uint8ClampedArray; mask: Uint8Array | null } | null> {
  const p = editor.shown
  if (!p) return null
  const { width, height } = p.canvas
  let level = 0
  while ((width >> level) * (height >> level) > HISTOGRAM_SAMPLES && level < 8) level++
  const w = Math.max(1, Math.ceil(width / (1 << level)))
  const h = Math.max(1, Math.ceil(height / (1 << level)))
  const rgba = new Uint8ClampedArray(w * h * 4)
  const linear = p.color.linearBlend
  const encode = (v: number) => Math.round((linear ? linearToSrgb(Math.min(1, Math.max(0, v))) : Math.min(1, Math.max(0, v))) * 255)
  const tilesX = tilesAcross(width, level)
  const tilesY = tilesAcross(height, level)
  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      const idAt = level ? (map: Parameters<typeof editor.pyramid.idAt>[0], channels: 1 | 4) => editor.pyramid.idAt(map, tx, ty, level, p.depth, channels, null) : undefined
      // a filtered layer reads around the tile at this level too (28.9)
      const tileIdAt = level ? (map: Parameters<typeof editor.pyramid.idAt>[0], x: number, y: number, channels: 1 | 4, background: number | null) => editor.pyramid.idAt(map, x, y, level, p.depth, channels, background) : undefined
      // what the mip levels already hold costs no tile from storage: it loads only what it lacks
      const { pixels, missing } = await whenResident(editor.store, () => compositeTile(p, editor.pyramid, { tx, ty, level }, idAt, tileIdAt))
      if (missing) return null
      const x0 = tx * TILE
      const y0 = ty * TILE
      for (let y = 0; y < TILE && y0 + y < h; y++) {
        for (let x = 0; x < TILE && x0 + x < w; x++) {
          const s = (y * TILE + x) * 4
          const d = ((y0 + y) * w + x0 + x) * 4
          const a = pixels[s + 3]
          if (a <= 0) continue
          rgba[d] = encode(pixels[s] / a)
          rgba[d + 1] = encode(pixels[s + 1] / a)
          rgba[d + 2] = encode(pixels[s + 2] / a)
          rgba[d + 3] = Math.round(Math.min(1, a) * 255)
        }
      }
    }
  }
  let mask: Uint8Array | null = null
  const sel = scoped ? selectionMask(editor) : null
  if (sel) {
    mask = new Uint8Array(w * h)
    const step = 1 << level
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = Math.round(maskAt(sel, x * step + (step >> 1), y * step + (step >> 1)) * 255)
  }
  return { rgba, mask }
}

/** The histogram of what is shown, counted off the main thread. */
export async function histogramOf(editor: ForgeEditor, scoped: boolean): Promise<HistogramStats | null> {
  const sample = await sampleForHistogram(editor, scoped)
  return sample ? countHistogram(sample.rgba, sample.mask) : null
}

/**
 * The value under a point *below* an adjustment layer, 0..1 in the working
 * space: what Curves' on-canvas adjustment puts a point at. The layer and
 * everything above it are left out, so the curve is pinned where the pixel
 * enters it.
 */
export function valueBelow(editor: ForgeEditor, layerId: string, x: number, y: number): [number, number, number] | null {
  const p = editor.payload
  if (!p || x < 0 || y < 0 || x >= p.canvas.width || y >= p.canvas.height) return null
  const layer = p.tree.objects[layerId]
  if (!layer) return null
  // hide the layer and what is above it in its own stack
  const objects: Record<string, ForgeLayer> = { ...p.tree.objects }
  const siblings = Object.values(p.tree.objects).filter((l) => l.parentId === layer.parentId && l.order >= layer.order)
  for (const l of siblings) objects[l.id] = { ...l, flags: { ...l.flags, hidden: true } } as ForgeLayer
  const below: ForgePayload = { ...p, tree: { ...p.tree, objects } }
  const tx = Math.floor(x / TILE)
  const ty = Math.floor(y / TILE)
  const { pixels } = compositeTile(below, editor.store, { tx, ty })
  const i = ((Math.floor(y) - ty * TILE) * TILE + (Math.floor(x) - tx * TILE)) * 4
  const a = pixels[i + 3]
  if (a <= 0) return null
  return [pixels[i] / a, pixels[i + 1] / a, pixels[i + 2] / a]
}

/** A working-space value as the 0..1 a curve's axes show (the encoded value people read). */
export function axisValue(v: number, linear: boolean): number {
  return linear ? linearToSrgb(Math.min(1, Math.max(0, v))) : v
}

/** And back. */
export function fromAxis(v: number, linear: boolean): number {
  return linear ? srgbToLinear(Math.min(1, Math.max(0, v))) : v
}

/** An adjustment applied to one colour, straight working-space RGB: for a swatch or a test. */
export function adjustColor(adj: Adjustment, linear: boolean, rgb: readonly [number, number, number]): [number, number, number] {
  const out = new Float32Array(3)
  compileAdjustment(adj, linear).apply(rgb[0], rgb[1], rgb[2], out)
  return [out[0], out[1], out[2]]
}
