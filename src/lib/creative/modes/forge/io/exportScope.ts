import type { ExportTarget } from '../../../services/exportPipeline'
import type { CreativeObject } from '../../../object/node'
import { childrenOf } from '../../../object/tree'
import type { ForgeLayer, ForgeLayerDomain, ForgePayload, TileMap } from '../model/types'
import { parseTileId, TILE, type PixelRect } from '../raster/tiles'
import type { TileStore } from '../raster/tileStore'

/**
 * What an export is *of* (28.13): the whole picture, the part of it a selection
 * boxes, or one layer (or group) on its own — through the shared dialogue's
 * targets, so "export the selected layers" and "the selected area" are the same
 * mechanism as a drawing's artboards, with the same file naming and the same
 * "all, the active one, or the ones I choose".
 *
 * A **slice** is a named rectangle of the picture the document keeps
 * (`model/slices.ts`); the selection's bounding box is one for the moment — its box
 * and not its shape (what lies in the box and outside the selection is exported).
 */

export const DOCUMENT_TARGET = 'document'
export const SELECTION_TARGET = 'selection'
const SLICE = 'slice:'

/** The slice a target names, or undefined: for a target that is no slice, and for a slice that is gone. */
export const sliceOf = (payload: ForgePayload, target: string) => (target.startsWith(SLICE) ? payload.slices?.find((s) => s.id === target.slice(SLICE.length)) : undefined)
export const isSliceTarget = (target: string): boolean => target.startsWith(SLICE)

/** The targets of a document: the picture as a page, and as assets the selection's box and each selected layer on its own. */
export function forgeTargets(payload: ForgePayload, selected: readonly string[], names: { document: string; selection: string }): ExportTarget[] {
  const out: ExportTarget[] = [{ id: DOCUMENT_TARGET, name: names.document, kind: 'page' }]
  if (payload.selection && Object.keys(payload.selection).length) out.push({ id: SELECTION_TARGET, name: names.selection, kind: 'asset' })
  for (const s of payload.slices ?? []) out.push({ id: SLICE + s.id, name: s.name, kind: 'asset' })
  for (const id of selected) {
    const layer = payload.tree.objects[id]
    if (layer) out.push({ id, name: layer.name, kind: 'asset' })
  }
  return out
}

/**
 * The document with only one layer — or one group and what is in it — shown: the
 * rest of the tree is left out, the layer is lifted to the root and made visible,
 * and its clipping and blend are what they are on their own (clipping needs a base
 * that is no longer there). Null for an id that is not in the document.
 */
export function isolateLayer(payload: ForgePayload, id: string): ForgePayload | null {
  const root = payload.tree.objects[id]
  if (!root) return null
  const objects: Record<string, ForgeLayer> = {}
  const take = (layer: ForgeLayer, parentId: string | null) => {
    const domain = { ...layer.domain, clip: false } as ForgeLayerDomain
    objects[layer.id] = { ...layer, parentId, flags: { ...layer.flags, hidden: false }, domain } as CreativeObject<ForgeLayerDomain>
    for (const child of childrenOf(payload.tree, layer.id)) take(child as ForgeLayer, layer.id)
  }
  take(root, null)
  return { ...payload, tree: { objects }, activeLayerId: id }
}

/**
 * The box of a selection, in document pixels, read from its tiles one at a time —
 * never the selection as one mask, which at 8000 × 8000 is 256 MB. Null where the
 * selection holds nothing.
 */
export async function selectionBounds(selection: TileMap | null, store: TileStore, canvas: { width: number; height: number }): Promise<PixelRect | null> {
  if (!selection) return null
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  const grow = (x: number, y: number) => {
    if (x < x0) x0 = x
    if (y < y0) y0 = y
    if (x > x1) x1 = x
    if (y > y1) y1 = y
  }
  for (const [key, id] of Object.entries(selection)) {
    const [tx, ty] = key.split(',').map(Number)
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) continue
    const info = parseTileId(id)
    if (info?.uniform) {
      // a tile that is one value is all of it, or none
      if ((info.value?.[0] ?? 0) > 0) {
        grow(tx * TILE, ty * TILE)
        grow(Math.min(canvas.width, (tx + 1) * TILE) - 1, Math.min(canvas.height, (ty + 1) * TILE) - 1)
      }
      continue
    }
    await store.ensure([id])
    const px = store.pixels(id)
    if (!px) continue
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        if (px[y * TILE + x] > 0) grow(tx * TILE + x, ty * TILE + y)
      }
    }
  }
  if (!Number.isFinite(x0)) return null
  x0 = Math.max(0, x0)
  y0 = Math.max(0, y0)
  x1 = Math.min(canvas.width - 1, x1)
  y1 = Math.min(canvas.height - 1, y1)
  return x1 >= x0 && y1 >= y0 ? { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } : null
}
