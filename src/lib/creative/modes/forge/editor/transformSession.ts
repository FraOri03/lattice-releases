import { contentBounds, mapBounds, overMaps, readRegion, writeRegion } from '../raster/region'
import { maskToMap, trim, type MaskRegion } from '../raster/mask'
import { boundsOfQuad, IDENTITY_H, quadOf, transformMap, type Homography } from '../raster/transform'
import { DEFAULT_RESAMPLING, type Resampling } from '../raster/resample'
import { liftLayer } from './floating'
import { isPixelLayer, isSmartLayer, type ForgeLayer, type ForgePayload, type TileMap } from '../model/types'
import { smartBounds } from '../computed/smartTile'
import { placeSmart } from '../model/geometry'
import { orderAbove, pixelDomain, newLayer } from '../model/document'
import { selectionMask } from './selection'
import type { ForgeEditor } from './editor'
import type { PixelRect, TilePixels } from '../raster/tiles'

/**
 * A transform in progress (28.2): Free transform of the active layer, of
 * the pixels the selection holds, or of the selection's outline only.
 *
 * Begun, the content is lifted once — into the GPU's floating layer for the
 * preview, and as tiles for the commit — and every handle drag replaces one
 * matrix. Committed, the pixels are resampled **once**, from the lifted
 * original, through that matrix; cancelled, nothing in the document changed.
 */

export type TransformTarget = 'layer' | 'selection' | 'outline'

export interface TransformState {
  target: TransformTarget
  layerId: string
  /** The lifted rectangle, in document pixels. */
  sourceRect: PixelRect
  /** The lifted pixels (for 'outline', the selection map). */
  sourceMap: TileMap
  /** What stays on the layer meanwhile: the layer without the selected pixels. */
  baseMap: TileMap | null
  matrix: Homography
}

/** The id the preview gives the lifted pixels when they float above what stays. */
export const FLOAT_LAYER_ID = 'forge-transform-float'

function stateOf(editor: ForgeEditor): TransformState | null {
  return editor.transform
}

/** Begin Free transform. Returns false when there is nothing to transform. */
export async function beginTransform(editor: ForgeEditor, outlineOnly = false): Promise<boolean> {
  const p = editor.payload
  if (!p || editor.transform) return false
  const mask = selectionMask(editor)
  if (outlineOnly) {
    if (!mask || !p.selection) return false
    editor.transform = { target: 'outline', layerId: '', sourceRect: mask.rect, sourceMap: p.selection, baseMap: null, matrix: IDENTITY_H }
    editor.touch()
    return true
  }
  const layer = editor.activeLayer
  // a smart object is transformed by its matrix: nothing is lifted, and nothing is resampled
  if (layer && isSmartLayer(layer)) {
    if (!editor.canEdit || layer.flags.locked || layer.domain.locks.position) return false
    const bounds = smartBounds(layer.domain.smart)
    if (!bounds.width || !bounds.height) return false
    editor.transform = { target: 'layer', layerId: layer.id, sourceRect: bounds, sourceMap: {}, baseMap: null, matrix: IDENTITY_H }
    editor.touch()
    return true
  }
  if (!layer || !isPixelLayer(layer) || !editor.canPaint(layer.id) || layer.domain.locks.position) return false
  await editor.ensureLayers([layer])
  if (mask) {
    const lifted = liftSelected(editor, layer, mask)
    if (!lifted) return false
    const source = liftLayer(lifted.top, p.depth, editor.store, p.canvas)
    if (!source) return false
    editor.transform = { target: 'selection', layerId: layer.id, sourceRect: mask.rect, sourceMap: lifted.top, baseMap: lifted.base, matrix: IDENTITY_H }
    editor.floating = { layerId: FLOAT_LAYER_ID, source, matrix: [1, 0, 0, 1, 0, 0], homography: IDENTITY_H }
    showPreview(editor)
    return true
  }
  const bounds = contentBounds(layer.domain.tiles, p.depth, editor.store)
  if (!bounds.width) return false
  const source = liftLayer(layer.domain.tiles, p.depth, editor.store, p.canvas)
  if (!source) return false
  editor.transform = { target: 'layer', layerId: layer.id, sourceRect: bounds, sourceMap: layer.domain.tiles, baseMap: null, matrix: IDENTITY_H }
  editor.floating = { layerId: layer.id, source, matrix: [1, 0, 0, 1, 0, 0], homography: IDENTITY_H }
  editor.touch()
  return true
}

/** The selected pixels lifted off a layer: what moves, and what stays. */
function liftSelected(editor: ForgeEditor, layer: ForgeLayer, m: MaskRegion): { top: TileMap; base: TileMap } | null {
  const p = editor.payload as ForgePayload
  if (layer.domain.type !== 'forge.pixel') return null
  const intern = (px: TilePixels, d: 8 | 16, c: 1 | 4) => editor.store.intern(px, d, c)
  const top = readRegion(layer.domain.tiles, m.rect, p.depth, 4, editor.store)
  const stay = readRegion(layer.domain.tiles, m.rect, p.depth, 4, editor.store)
  if (!top || !stay) return null
  for (let i = 0; i < m.data.length; i++) {
    top[i * 4 + 3] = Math.round(top[i * 4 + 3] * m.data[i])
    stay[i * 4 + 3] = Math.round(stay[i * 4 + 3] * (1 - m.data[i]))
  }
  const lifted = writeRegion({}, m.rect, top, p.depth, 4, editor.store, intern)
  const base = writeRegion(layer.domain.tiles, m.rect, stay, p.depth, 4, editor.store, intern)
  if (!lifted || !base) return null
  return { top: lifted.map, base: base.map }
}

/** The preview while selected pixels float: the layer as it stays, the lifted pixels above it. */
function showPreview(editor: ForgeEditor): void {
  const p = editor.payload
  const t = editor.transform
  if (!p || !t || t.target !== 'selection' || !t.baseMap) return
  const layer = p.tree.objects[t.layerId]
  if (!layer || layer.domain.type !== 'forge.pixel') return
  const stays: ForgeLayer = { ...layer, domain: { ...layer.domain, tiles: t.baseMap } }
  const floating = newLayer(layer.name, { ...pixelDomain({}), blend: layer.domain.blend, opacity: layer.domain.opacity, fill: layer.domain.fill }, orderAbove(p.tree, layer.id, layer.parentId), layer.parentId, FLOAT_LAYER_ID)
  editor.setPreview({ ...p, tree: { objects: { ...p.tree.objects, [layer.id]: stays, [FLOAT_LAYER_ID]: floating } } })
}

/** Where the transformed content is shown now. */
export function setTransformMatrix(editor: ForgeEditor, matrix: Homography): void {
  const t = stateOf(editor)
  if (!t) return
  editor.transform = { ...t, matrix }
  if (editor.floating) editor.floating = { ...editor.floating, homography: matrix }
  else showSmartPreview(editor)
  editor.touch(true)
}

/** A smart object shown where the transform would put it: the same layer with one more matrix. */
function showSmartPreview(editor: ForgeEditor): void {
  const p = editor.payload
  const t = editor.transform
  const layer = p && t ? p.tree.objects[t.layerId] : undefined
  if (!p || !t || t.target !== 'layer' || !layer || layer.domain.type !== 'forge.smart') return
  const moved: ForgeLayer = { ...layer, domain: { ...layer.domain, smart: placeSmart(layer.domain.smart, t.matrix) } }
  editor.setPreview({ ...p, tree: { objects: { ...p.tree.objects, [layer.id]: moved } } }, true)
}

/** The quad the transform box draws: the lifted rectangle's corners, through the matrix. */
export function transformQuad(editor: ForgeEditor): { x: number; y: number }[] | null {
  const t = stateOf(editor)
  return t ? quadOf(t.matrix, t.sourceRect) : null
}

export function cancelTransform(editor: ForgeEditor): void {
  if (!editor.transform) return
  editor.transform = null
  editor.floating = null
  editor.setPreview(null)
}

/**
 * Let the transform go where it is shown: resampled once, from the lifted
 * original, by `method` (bicubic unless asked). One undoable step.
 */
export async function commitTransform(editor: ForgeEditor, label: string, method: Resampling = DEFAULT_RESAMPLING.transform): Promise<boolean> {
  const p = editor.payload
  const t = stateOf(editor)
  if (!p || !t) return false
  const isIdentity = t.matrix.every((v, i) => Math.abs(v - IDENTITY_H[i]) < 1e-9)
  if (isIdentity) {
    cancelTransform(editor)
    return false
  }
  const clip = { x: 0, y: 0, width: p.canvas.width, height: p.canvas.height }
  const intern = (px: TilePixels, d: 8 | 16, c: 1 | 4) => editor.store.intern(px, d, c)
  // a smart object: one more matrix on its placement, exact, from the original rendition (28.3)
  const target = t.target === 'layer' ? p.tree.objects[t.layerId] : undefined
  if (target && target.domain.type === 'forge.smart') {
    const d = target.domain
    let mask = d.mask
    if (mask && mask.linked) {
      await editor.store.ensure(Object.values(mask.tiles))
      const bg = Math.round(mask.background * (p.depth === 16 ? 65535 : 255))
      const mm = transformMap(mask.tiles, mapBounds(mask.tiles).width ? mapBounds(mask.tiles) : clip, t.matrix, clip, p.depth, 1, method, editor.store, intern, bg)
      if (!mm) return false
      mask = { ...mask, tiles: mm }
    }
    const matrix = t.matrix
    cancelTransform(editor)
    return editor.apply({ op: 'update', before: [target], after: [{ ...target, domain: { ...d, smart: placeSmart(d.smart, matrix), mask } }] }, label)
  }
  // the selection moves with what it selected
  let selection = p.selection
  if (p.selection) {
    const moved = transformMap(p.selection, mapBounds(p.selection), t.matrix, clip, p.depth, 1, method, editor.store, intern)
    if (!moved) return false
    selection = Object.keys(moved).length ? moved : null
  }
  if (t.target === 'outline') {
    cancelTransform(editor)
    return editor.apply({ op: 'doc', before: { selection: p.selection }, after: { selection } }, label)
  }
  const layer = p.tree.objects[t.layerId]
  if (!layer || layer.domain.type !== 'forge.pixel') {
    cancelTransform(editor)
    return false
  }
  const moved = transformMap(t.sourceMap, t.sourceRect, t.matrix, clip, p.depth, 4, method, editor.store, intern)
  if (!moved) return false
  const tiles = t.target === 'selection' && t.baseMap ? overMaps(t.baseMap, moved, p.depth, editor.store, intern) : moved
  if (!tiles) return false
  let mask = layer.domain.mask
  if (mask && mask.linked && t.target === 'layer') {
    const bg = Math.round(mask.background * (p.depth === 16 ? 65535 : 255))
    const mm = transformMap(mask.tiles, mapBounds(mask.tiles).width ? mapBounds(mask.tiles) : clip, t.matrix, clip, p.depth, 1, method, editor.store, intern, bg)
    if (!mm) return false
    mask = { ...mask, tiles: mm }
  }
  cancelTransform(editor)
  return editor.apply(
    {
      op: 'batch',
      patches: [
        { op: 'update', before: [layer], after: [{ ...layer, domain: { ...layer.domain, tiles, mask } }] },
        ...(selection !== p.selection ? [{ op: 'doc' as const, before: { selection: p.selection }, after: { selection } }] : []),
      ],
    },
    label,
  )
}

/** The rectangle the transformed content will cover — for the options bar's readout. */
export function transformBounds(editor: ForgeEditor): PixelRect | null {
  const quad = transformQuad(editor)
  return quad ? boundsOfQuad(quad) : null
}

/** A mask, transformed and stored — for the "transform selection" path's tests. */
export function maskThrough(editor: ForgeEditor, m: MaskRegion): TileMap {
  const p = editor.payload as ForgePayload
  return maskToMap(trim(m), p.depth, (px, d, c) => editor.store.intern(px, d, c))
}
