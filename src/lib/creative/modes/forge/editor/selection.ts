import { nid } from '@/lib/id'
import { maxValue, TILE, type TilePixels } from '../raster/tiles'
import { mapBounds, readRegion, writeRegion } from '../raster/region'
import {
  alphaToMask,
  border,
  combine,
  EMPTY_MASK,
  expand,
  feather,
  invert,
  mapToMask,
  maskIsEmpty,
  maskToMap,
  rectShape,
  smooth,
  solidMask,
  trim,
  type MaskRegion,
  type SelectionMode,
} from '../raster/mask'
import { colorRange, magicWand, quickSelect, type WandOptions } from '../raster/wand'
import { layerSource, mergedSource, type PixelSource } from '../raster/pixelSource'
import { isPixelLayer, type ForgeChannel, type ForgePayload, type TileMap } from '../model/types'
import { orderAbove, pixelDomain, newLayer } from '../model/document'
import { batch } from '../model/patch'
import type { ForgeEditor } from './editor'
import { fillSolid } from './fills'

/**
 * Selections (28.2), as operations on an editor: every one is a single
 * undoable step that replaces the document's selection map (see
 * `ForgePayload.selection`). The selection is read as a dense mask over its
 * own bounds and written back as tiles at the document's depth, so a soft
 * edge keeps its values.
 */

export interface SelectionWords {
  select: string
  deselect: string
  reselect: string
  inverse: string
  feather: string
  expand: string
  contract: string
  smooth: string
  border: string
  grow: string
  similar: string
  colorRange: string
  loadSelection: string
  saveSelection: string
  crop: string
  clear: string
  fill: string
  cut: string
  paste: string
  layerViaCopy: string
  layerViaCut: string
  transform: string
  channelName: (n: number) => string
  pastedName: string
}

export const ENGLISH_SELECTION: SelectionWords = {
  select: 'Select',
  deselect: 'Deselect',
  reselect: 'Reselect',
  inverse: 'Select inverse',
  feather: 'Feather',
  expand: 'Expand selection',
  contract: 'Contract selection',
  smooth: 'Smooth selection',
  border: 'Border selection',
  grow: 'Grow',
  similar: 'Similar',
  colorRange: 'Colour range',
  loadSelection: 'Load selection',
  saveSelection: 'Save selection',
  crop: 'Crop',
  clear: 'Clear',
  fill: 'Fill',
  cut: 'Cut',
  paste: 'Paste',
  layerViaCopy: 'Layer via copy',
  layerViaCut: 'Layer via cut',
  transform: 'Free transform',
  channelName: (n) => `Alpha ${n}`,
  pastedName: 'Pasted',
}

/** What was last deselected, for Reselect. Per editor, not part of the document. */
const lastSelections = new WeakMap<ForgeEditor, TileMap>()

/** The pixels copied with Copy or Cut, for Paste: straight RGBA at a depth, and where they came from. */
export interface PixelClipboard {
  rect: { x: number; y: number; width: number; height: number }
  depth: 8 | 16
  pixels: TilePixels
  /** When it was copied: Paste takes whichever of this and the creative clipboard was written last. */
  at: number
}

let clipboard: PixelClipboard | null = null

export function pixelClipboard(): PixelClipboard | null {
  return clipboard
}

const MASKS = new WeakMap<TileMap, MaskRegion>()

/** The current selection as a dense mask over its own bounds; null when nothing is selected. */
export function selectionMask(editor: ForgeEditor): MaskRegion | null {
  const p = editor.payload
  if (!p?.selection) return null
  const known = MASKS.get(p.selection)
  if (known) return known
  const rect = mapBounds(p.selection)
  if (!rect.width) return null
  const m = mapToMask(p.selection, rect, p.depth, editor.store)
  if (!m) return null
  const trimmed = trim(m)
  if (maskIsEmpty(trimmed)) return null
  MASKS.set(p.selection, trimmed)
  return trimmed
}

/** Make `mask` the selection, as one step named `label`. An empty mask deselects. */
export function setSelection(editor: ForgeEditor, mask: MaskRegion | null, label: string): boolean {
  const p = editor.payload
  if (!p) return false
  const clipped = mask ? trim(clipToCanvas(mask, p)) : null
  const next = clipped && !maskIsEmpty(clipped) ? maskToMap(clipped, p.depth, (px, d, c) => editor.store.intern(px, d, c)) : null
  if (next && clipped) MASKS.set(next, clipped)
  if (!next && !p.selection) return false
  if (p.selection && !next) lastSelections.set(editor, p.selection)
  return editor.apply({ op: 'doc', before: { selection: p.selection }, after: { selection: next } }, label)
}

function clipToCanvas(mask: MaskRegion, p: ForgePayload): MaskRegion {
  const r = mask.rect
  if (r.x >= 0 && r.y >= 0 && r.x + r.width <= p.canvas.width && r.y + r.height <= p.canvas.height) return mask
  const x0 = Math.max(0, r.x)
  const y0 = Math.max(0, r.y)
  const x1 = Math.min(p.canvas.width, r.x + r.width)
  const y1 = Math.min(p.canvas.height, r.y + r.height)
  if (x1 <= x0 || y1 <= y0) return EMPTY_MASK
  if (mask.solid) return solidMask({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 })
  const out = { rect: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, data: new Float32Array((x1 - x0) * (y1 - y0)) }
  for (let y = y0; y < y1; y++) out.data.set(mask.data.subarray((y - r.y) * r.width + (x0 - r.x), (y - r.y) * r.width + (x1 - r.x)), (y - y0) * (x1 - x0))
  return out
}

/** A new shape combined with the selection by the mode the modifiers chose. */
export function selectShape(editor: ForgeEditor, shape: MaskRegion, mode: SelectionMode, label: string): boolean {
  const current = mode === 'new' ? null : selectionMask(editor)
  const next = current ? combine(current, shape, mode) : mode === 'subtract' || mode === 'intersect' ? EMPTY_MASK : shape
  return setSelection(editor, next, label)
}

export function selectAll(editor: ForgeEditor, words: SelectionWords): boolean {
  const p = editor.payload
  if (!p) return false
  return setSelection(editor, rectShape(0, 0, p.canvas.width, p.canvas.height, false), words.select)
}

export function deselect(editor: ForgeEditor, words: SelectionWords): boolean {
  return setSelection(editor, null, words.deselect)
}

export function reselect(editor: ForgeEditor, words: SelectionWords): boolean {
  const p = editor.payload
  const last = lastSelections.get(editor)
  if (!p || !last) return false
  return editor.apply({ op: 'doc', before: { selection: p.selection }, after: { selection: last } }, words.reselect)
}

export function selectInverse(editor: ForgeEditor, words: SelectionWords): boolean {
  const p = editor.payload
  if (!p) return false
  const current = selectionMask(editor) ?? EMPTY_MASK
  return setSelection(editor, invert(current, p.canvas), words.inverse)
}

export type Modification = 'feather' | 'expand' | 'contract' | 'smooth' | 'border'

/** Select › Modify: by a number of pixels. */
export function modifySelection(editor: ForgeEditor, kind: Modification, amount: number, words: SelectionWords): boolean {
  const p = editor.payload
  const m = selectionMask(editor)
  if (!p || !m || !(amount > 0)) return false
  const next =
    kind === 'feather'
      ? feather(m, amount)
      : kind === 'expand'
        ? expand(m, amount, p.canvas)
        : kind === 'contract'
          ? expand(m, -amount, p.canvas)
          : kind === 'smooth'
            ? smooth(m, amount)
            : border(m, amount, p.canvas)
  return setSelection(editor, next, words[kind])
}

/** What the wand and its kin read: the active layer, or every layer as composited. */
export function sourceFor(editor: ForgeEditor, sampleAll: boolean): PixelSource | null {
  const p = editor.payload
  if (!p) return null
  if (sampleAll) return mergedSource(p, editor.store)
  const layer = editor.activeLayer
  if (!layer || !isPixelLayer(layer)) return mergedSource(p, editor.store)
  return layerSource(layer.domain.tiles, p, editor.store)
}

export interface WandRequest extends WandOptions {
  sampleAll: boolean
  mode: SelectionMode
}

/** The magic wand at a document point. Loads the layer's tiles first. */
export async function wandAt(editor: ForgeEditor, x: number, y: number, options: WandRequest, words: SelectionWords): Promise<boolean> {
  await ensureSource(editor, options.sampleAll)
  const src = sourceFor(editor, options.sampleAll)
  if (!src) return false
  return selectShape(editor, magicWand(src, x, y, options), options.mode, words.select)
}

/** Quick selection from the points a brush stroke covered. */
export async function quickSelectAlong(editor: ForgeEditor, points: readonly { x: number; y: number }[], radius: number, sampleAll: boolean, mode: SelectionMode, words: SelectionWords): Promise<boolean> {
  await ensureSource(editor, sampleAll)
  const src = sourceFor(editor, sampleAll)
  if (!src) return false
  return selectShape(editor, quickSelect(src, points, radius), mode, words.select)
}

/** Select › Color range: pixels near a colour, softly. */
export async function selectColorRange(editor: ForgeEditor, color: readonly number[], fuzziness: number, sampleAll: boolean, mode: SelectionMode, words: SelectionWords): Promise<boolean> {
  await ensureSource(editor, sampleAll)
  const src = sourceFor(editor, sampleAll)
  if (!src) return false
  return selectShape(editor, colorRange(src, color, fuzziness), mode, words.colorRange)
}

/** Grow: the wand from every selected pixel, connected; Similar: the same, anywhere. */
export async function growSelection(editor: ForgeEditor, tolerance: number, contiguous: boolean, words: SelectionWords): Promise<boolean> {
  const m = selectionMask(editor)
  if (!m) return false
  await ensureSource(editor, false)
  const src = sourceFor(editor, false)
  if (!src) return false
  let result: MaskRegion = m
  // seed from a sparse grid of fully selected pixels: enough to reach every colour inside
  const step = Math.max(1, Math.floor(Math.sqrt((m.rect.width * m.rect.height) / 400)))
  for (let y = 0; y < m.rect.height; y += step) {
    for (let x = 0; x < m.rect.width; x += step) {
      if (m.data[y * m.rect.width + x] < 0.99) continue
      result = combine(result, magicWand(src, m.rect.x + x, m.rect.y + y, { tolerance, contiguous, antialias: true }), 'add')
    }
  }
  return setSelection(editor, result, contiguous ? words.grow : words.similar)
}

async function ensureSource(editor: ForgeEditor, sampleAll: boolean): Promise<void> {
  const p = editor.payload
  if (!p) return
  const layers = sampleAll ? Object.values(p.tree.objects) : editor.activeLayer ? [editor.activeLayer] : []
  await editor.ensureLayers(layers)
}

/** Load a layer's transparency as a selection. */
export async function loadTransparency(editor: ForgeEditor, layerId: string, mode: SelectionMode, words: SelectionWords): Promise<boolean> {
  const p = editor.payload
  const layer = p?.tree.objects[layerId]
  if (!p || !layer || !isPixelLayer(layer)) return false
  await editor.ensureLayers([layer])
  const m = alphaToMask(layer.domain.tiles, { x: 0, y: 0, width: p.canvas.width, height: p.canvas.height }, p.depth, editor.store)
  if (!m) return false
  return selectShape(editor, m, mode, words.loadSelection)
}

/** Save the selection as a named alpha channel. Returns its id. */
export function saveSelectionAsChannel(editor: ForgeEditor, words: SelectionWords, name?: string): string | null {
  const p = editor.payload
  if (!p?.selection) return null
  const channel: ForgeChannel = { id: nid('chan'), name: name ?? words.channelName(p.channels.length + 1), tiles: p.selection }
  const ok = editor.apply({ op: 'doc', before: { channels: p.channels }, after: { channels: [...p.channels, channel] } }, words.saveSelection)
  return ok ? channel.id : null
}

/** Load a saved channel as the selection, combined by `mode`. */
export async function loadChannel(editor: ForgeEditor, channelId: string, mode: SelectionMode, words: SelectionWords): Promise<boolean> {
  const p = editor.payload
  const channel = p?.channels.find((c) => c.id === channelId)
  if (!p || !channel) return false
  await editor.store.ensure(Object.values(channel.tiles))
  const rect = mapBounds(channel.tiles)
  const m = mapToMask(channel.tiles, rect, p.depth, editor.store)
  if (!m) return false
  return selectShape(editor, trim(m), mode, words.loadSelection)
}

export function deleteChannel(editor: ForgeEditor, channelId: string, label: string): boolean {
  const p = editor.payload
  if (!p || !p.channels.some((c) => c.id === channelId)) return false
  return editor.apply({ op: 'doc', before: { channels: p.channels }, after: { channels: p.channels.filter((c) => c.id !== channelId) } }, label)
}

/* ------------------------------------------------------------------ */
/* Pixels through the selection                                        */
/* ------------------------------------------------------------------ */

/** The selected pixels of a layer map, as a region of straight RGBA with alpha multiplied by the mask. */
function selectedPixels(editor: ForgeEditor, map: TileMap, m: MaskRegion): TilePixels | null {
  const p = editor.payload as ForgePayload
  const px = readRegion(map, m.rect, p.depth, 4, editor.store)
  if (!px) return null
  for (let i = 0; i < m.data.length; i++) px[i * 4 + 3] = Math.round(px[i * 4 + 3] * m.data[i])
  return px
}

/** The layer with the selected pixels taken out (Delete, Cut): alpha multiplied by the complement of the mask. */
function withoutSelected(editor: ForgeEditor, map: TileMap, m: MaskRegion): TileMap | null {
  const p = editor.payload as ForgePayload
  const px = readRegion(map, m.rect, p.depth, 4, editor.store)
  if (!px) return null
  for (let i = 0; i < m.data.length; i++) px[i * 4 + 3] = Math.round(px[i * 4 + 3] * (1 - m.data[i]))
  const res = writeRegion(map, m.rect, px, p.depth, 4, editor.store, (t, d, c) => editor.store.intern(t, d, c))
  return res ? res.map : null
}

function tilesPatch(layerId: string, before: TileMap, after: TileMap) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  const changes = []
  for (const key of keys) if (before[key] !== after[key]) changes.push({ key, before: before[key] ?? null, after: after[key] ?? null })
  return changes.length ? { op: 'tiles' as const, target: { kind: 'layer' as const, id: layerId }, changes } : null
}

/** Delete: the selected pixels of the active layer become transparent. */
export async function clearSelected(editor: ForgeEditor, words: SelectionWords): Promise<boolean> {
  // a mask, a channel or the quick mask has no transparency to clear: Delete paints it with the background colour, as the reference editors do (28.6)
  if (editor.quickMask || editor.activeTarget() === 'mask') return editor.payload?.selection || editor.quickMask ? fillSolid(editor, editor.colors.bg, 1, words.clear) : false
  const layer = editor.activeLayer
  const m = selectionMask(editor)
  if (!layer || !isPixelLayer(layer) || !m || !editor.canPaint(layer.id)) return false
  await editor.ensureLayers([layer])
  const next = withoutSelected(editor, layer.domain.tiles, m)
  if (!next) return false
  return editor.apply(tilesPatch(layer.id, layer.domain.tiles, next), words.clear)
}

/** Fill the selection (or the whole layer) with a colour, through the selection's soft edge. */
export async function fillSelection(editor: ForgeEditor, rgba: readonly number[], words: SelectionWords): Promise<boolean> {
  // on a mask, a channel or the quick mask the fill is the grey of the colour, written by the shared fill (28.6)
  if (editor.quickMask || editor.activeTarget() === 'mask') return fillSolid(editor, { space: 'srgb', components: [rgba[0], rgba[1], rgba[2]], alpha: rgba[3] ?? 1 }, 1, words.fill)
  const p = editor.payload
  const layer = editor.activeLayer
  if (!p || !layer || !isPixelLayer(layer) || !editor.canPaint(layer.id)) return false
  await editor.ensureLayers([layer])
  const m = selectionMask(editor) ?? rectShape(0, 0, p.canvas.width, p.canvas.height, false)
  const max = maxValue(p.depth)
  const px = readRegion(layer.domain.tiles, m.rect, p.depth, 4, editor.store)
  if (!px) return false
  const lockAlpha = layer.domain.locks.alpha
  for (let i = 0; i < m.data.length; i++) {
    const k = m.data[i]
    if (k <= 0) continue
    const o = i * 4
    const da = px[o + 3] / max
    if (lockAlpha && da <= 0) continue
    // the colour over what is there, by the mask's value
    const sa = k
    const outA = lockAlpha ? da : sa + da * (1 - sa)
    for (let c = 0; c < 3; c++) {
      const dc = px[o + c] / max
      const v = lockAlpha ? dc + (rgba[c] - dc) * sa : outA > 0 ? (rgba[c] * sa + dc * da * (1 - sa)) / outA : 0
      px[o + c] = Math.round(v * max)
    }
    px[o + 3] = Math.round(outA * max)
  }
  const res = writeRegion(layer.domain.tiles, m.rect, px, p.depth, 4, editor.store, (t, d, c) => editor.store.intern(t, d, c))
  if (!res) return false
  return editor.apply(tilesPatch(layer.id, layer.domain.tiles, res.map), words.fill)
}

/** Copy (or cut) the selected pixels of the active layer to Forge's clipboard. */
export async function copySelected(editor: ForgeEditor, cut: boolean, words: SelectionWords): Promise<boolean> {
  const p = editor.payload
  const layer = editor.activeLayer
  const m = selectionMask(editor)
  if (!p || !layer || !isPixelLayer(layer) || !m) return false
  await editor.ensureLayers([layer])
  const px = selectedPixels(editor, layer.domain.tiles, m)
  if (!px) return false
  clipboard = { rect: m.rect, depth: p.depth, pixels: px, at: Date.now() }
  if (!cut) return true
  if (!editor.canPaint(layer.id)) return false
  const next = withoutSelected(editor, layer.domain.tiles, m)
  return !!next && editor.apply(tilesPatch(layer.id, layer.domain.tiles, next), words.cut)
}

/** Paste Forge's clipboard as a new layer, where it was copied from. */
export function pasteAsLayer(editor: ForgeEditor, words: SelectionWords): string | null {
  const p = editor.payload
  const clip = clipboard
  if (!p || !clip) return null
  let pixels = clip.pixels
  if (clip.depth !== p.depth) {
    pixels = p.depth === 16 ? Uint16Array.from(clip.pixels, (v) => v * 257) : Uint8ClampedArray.from(clip.pixels, (v) => v / 257)
  }
  const res = writeRegion({}, clip.rect, pixels, p.depth, 4, editor.store, (t, d, c) => editor.store.intern(t, d, c))
  if (!res) return null
  return addLayerWith(editor, words.pastedName, res.map, words.paste)
}

/** Layer via copy (or cut): the selected pixels of the active layer, in a new layer above it. */
export async function layerViaCopy(editor: ForgeEditor, cut: boolean, words: SelectionWords): Promise<string | null> {
  const p = editor.payload
  const layer = editor.activeLayer
  const m = selectionMask(editor)
  if (!p || !layer || !isPixelLayer(layer) || !m) return null
  await editor.ensureLayers([layer])
  const px = selectedPixels(editor, layer.domain.tiles, m)
  if (!px) return null
  const res = writeRegion({}, m.rect, px, p.depth, 4, editor.store, (t, d, c) => editor.store.intern(t, d, c))
  if (!res) return null
  const removed = cut && editor.canPaint(layer.id) ? withoutSelected(editor, layer.domain.tiles, m) : null
  const created = newLayer(layer.name, pixelDomain(res.map), orderAbove(p.tree, layer.id, layer.parentId), layer.parentId)
  const ok = editor.apply(
    batch([
      removed ? tilesPatch(layer.id, layer.domain.tiles, removed) : null,
      { op: 'insert', objects: [created] },
      { op: 'doc', before: { activeLayerId: p.activeLayerId, selection: p.selection }, after: { activeLayerId: created.id, selection: null } },
    ]),
    cut ? words.layerViaCut : words.layerViaCopy,
  )
  if (!ok) return null
  editor.selectLayers([created.id])
  return created.id
}

function addLayerWith(editor: ForgeEditor, name: string, tiles: TileMap, label: string): string | null {
  const p = editor.payload as ForgePayload
  const active = editor.activeLayer
  const parentId = active?.parentId ?? null
  const created = newLayer(name, pixelDomain(tiles), orderAbove(p.tree, active?.id ?? null, parentId), parentId)
  const ok = editor.apply(batch([{ op: 'insert', objects: [created] }, { op: 'doc', before: { activeLayerId: p.activeLayerId }, after: { activeLayerId: created.id } }]), label)
  if (!ok) return null
  editor.selectLayers([created.id])
  return created.id
}

/* ------------------------------------------------------------------ */
/* Crop                                                                */
/* ------------------------------------------------------------------ */

/**
 * Crop to a rectangle: the canvas becomes the rectangle, every layer, mask,
 * channel and the selection shifted by its corner — an exact copy, nothing
 * resampled. What falls outside is deleted, and the dialogue says so.
 */
export async function cropTo(editor: ForgeEditor, rect: { x: number; y: number; width: number; height: number }, words: SelectionWords): Promise<boolean> {
  const p = editor.payload
  if (!p) return false
  const x = Math.max(0, Math.round(rect.x))
  const y = Math.max(0, Math.round(rect.y))
  const w = Math.min(p.canvas.width - x, Math.round(rect.width))
  const h = Math.min(p.canvas.height - y, Math.round(rect.height))
  if (w < 1 || h < 1 || (x === 0 && y === 0 && w === p.canvas.width && h === p.canvas.height)) return false
  // the canvas made smaller with the rectangle's corner as its own: every kind of layer follows as it does a canvas size
  const ok = await editor.resizeCanvas(w, h, [w < p.canvas.width ? x / (p.canvas.width - w) : 0, h < p.canvas.height ? y / (p.canvas.height - h) : 0], undefined, words.crop, false)
  if (ok) editor.fitView()
  return ok
}

export function cropToSelection(editor: ForgeEditor, words: SelectionWords): Promise<boolean> {
  const m = selectionMask(editor)
  if (!m) return Promise.resolve(false)
  return cropTo(editor, m.rect, words)
}

export { TILE }
