import { nid } from '@/lib/id'
import { isPixelLayer, isTiledLayer, type ForgeLayer, type ForgeLayerDomain, type ForgePayload, type LayerMask, type TileMap } from '../model/types'
import { MAX_FEATHER, effectiveMask } from '../raster/maskFeather'
import { expand, feather as featherRegion, mapToMask, rectShape, smooth, type MaskRegion } from '../raster/mask'
import { mapBounds, writeRegion } from '../raster/region'
import { maxValue, parseTileId, parseTileKey, TILE, tileKey, uniformTileId, type PixelRect, type TilePixels } from '../raster/tiles'
import { coveredTiles } from './filtering'
import { setSelection } from './selection'
import { setVectorOptions } from './vectorMask'
import type { ForgeEditor } from './editor'

/**
 * Masks on an editor (28.4): one representation — a one-channel tile map at the
 * document's depth, with the value an absent tile holds — and several ways to
 * make one, each of which ends as that.
 *
 * - **From nothing**: reveal all or hide all, an empty map and a background.
 * - **From the selection, a saved channel, or a layer's pixels**: its
 *   transparency, its luminance, a colour channel — of the layer alone or of the
 *   picture as it shows.
 * - **From a path** (`vectorMask.ts`): the path is the source and the tiles are
 *   what it draws; painting on it rasterises it first, as a step of its own.
 *
 * What a mask does to a layer is `density` (how strongly it hides), `feather`
 * (a blur when it is drawn), `enabled` and `linked` — all of them properties, so
 * they can be changed or undone without touching the tiles that were painted.
 * What changes the tiles is a step: painting, invert, refine, apply.
 */

export interface MaskWords {
  add: string
  remove: string
  apply: string
  invert: string
  enable: string
  disable: string
  link: string
  unlink: string
  density: string
  feather: string
  refine: string
  toSelection: string
  toChannel: string
  channelName: string
}

export const ENGLISH_MASK_WORDS: MaskWords = {
  add: 'Add mask',
  remove: 'Delete mask',
  apply: 'Apply mask',
  invert: 'Invert mask',
  enable: 'Enable mask',
  disable: 'Disable mask',
  link: 'Link mask to layer',
  unlink: 'Unlink mask from layer',
  density: 'Mask density',
  feather: 'Mask feather',
  refine: 'Refine mask',
  toSelection: 'Load mask as selection',
  toChannel: 'Save mask as channel',
  channelName: 'Mask',
}

/** What a mask can be made from. */
export type MaskSource =
  | 'revealAll'
  | 'hideAll'
  | 'selection'
  | 'transparency'
  | { luminance: 'layer' | 'merged' }
  | { channel: 'red' | 'green' | 'blue' | 'alpha'; from: 'layer' | 'merged' }
  | { alphaChannel: string }

type Grey = 'alpha' | 'luminance' | 'red' | 'green' | 'blue'

const mapOf = (layer: ForgeLayer): LayerMask | null => layer.domain.mask

/** The picture, or one layer by itself, as four-channel tiles: what a derived mask is read from. */
async function sourceTiles(editor: ForgeEditor, layer: ForgeLayer, from: 'layer' | 'merged'): Promise<TileMap | null> {
  const p = editor.payload as ForgePayload
  if (from === 'merged') return editor.compositeToMap(p)
  const alone = editor.isolatedLayer(p, layer)
  const keys = new Set(coveredTiles(editor, layer).map((t) => tileKey(t.tx, t.ty)))
  if (!keys.size) return {}
  return editor.compositeToMap(alone, keys)
}

/** Each four-channel tile as a one-channel tile of a channel's, or the luminance's, value, weighted by coverage. */
async function toGrey(editor: ForgeEditor, map: TileMap, kind: Grey): Promise<TileMap> {
  const p = editor.payload as ForgePayload
  const max = maxValue(p.depth)
  const out: Record<string, string> = {}
  const channel = kind === 'red' ? 0 : kind === 'green' ? 1 : 2
  const value = (r: number, g: number, b: number, a: number): number => {
    const al = a / max
    if (kind === 'alpha') return a
    if (kind === 'luminance') return Math.round((0.299 * r + 0.587 * g + 0.114 * b) * al)
    return Math.round((channel === 0 ? r : channel === 1 ? g : b) * al)
  }
  const release = editor.store.holdCollection()
  try {
    await editor.store.ensure(Object.values(map))
    let n = 0
    for (const [key, id] of Object.entries(map)) {
      const info = parseTileId(id)
      if (info?.uniform) {
        const v = info.value ?? [0, 0, 0, 0]
        const grey = value(v[0], v[1], v[2], v[3])
        if (grey > 0) out[key] = uniformTileId(p.depth, 1, [grey])
        continue
      }
      const px = editor.store.pixels(id)
      if (!px) continue
      const tile: TilePixels = p.depth === 16 ? new Uint16Array(TILE * TILE) : new Uint8ClampedArray(TILE * TILE)
      for (let i = 0; i < TILE * TILE; i++) tile[i] = value(px[i * 4], px[i * 4 + 1], px[i * 4 + 2], px[i * 4 + 3])
      const gid = editor.store.intern(tile, p.depth, 1)
      if (gid) out[key] = gid
      if (++n % 16 === 0) await new Promise((r) => setTimeout(r, 0))
    }
  } finally {
    release()
  }
  return out
}

/** Add a mask to a layer, made from `source`. The mask becomes what the tools edit. False when the layer has one, is locked, or has nothing to derive from. */
export async function addMaskFrom(editor: ForgeEditor, layerId: string, source: MaskSource, words: MaskWords = ENGLISH_MASK_WORDS): Promise<boolean> {
  const p = editor.payload
  const layer = p?.tree.objects[layerId]
  if (!p || !layer || mapOf(layer) || !editor.canEdit || layer.flags.locked) return false
  let tiles: TileMap = {}
  let background: 0 | 1 = 1
  if (source === 'hideAll') background = 0
  else if (source === 'selection') {
    if (!p.selection) return false
    tiles = p.selection
    background = 0
  } else if (typeof source === 'object' && 'alphaChannel' in source) {
    const c = p.channels.find((ch) => ch.id === source.alphaChannel)
    if (!c) return false
    tiles = c.tiles
    background = 0
  } else if (source !== 'revealAll') {
    const kind: Grey = source === 'transparency' ? 'alpha' : 'luminance' in source ? 'luminance' : source.channel
    const from = source === 'transparency' ? 'layer' : 'luminance' in source ? source.luminance : source.from
    // a group or an adjustment has no pixels of its own to read: it can be masked by the picture, not made from itself
    if (from === 'layer' && !isTiledLayer(layer)) return false
    const four = await sourceTiles(editor, layer, from)
    if (!four || editor.payload !== p) return false
    tiles = await toGrey(editor, four, kind)
    background = 0
  }
  const mask: LayerMask = { tiles, background, enabled: true, density: 1, feather: 0, linked: true }
  const ok = editor.updateLayers([layerId], (l) => (mapOf(l) ? null : { ...l, domain: { ...l.domain, mask } as ForgeLayerDomain }), words.add)
  if (ok) editor.setEditTarget('mask', layerId)
  return ok
}

/* ------------------------------------------------------------------ */
/* Properties                                                          */
/* ------------------------------------------------------------------ */

export type MaskProps = Partial<Pick<LayerMask, 'enabled' | 'density' | 'feather' | 'linked'>>

/** Density, feather, enabled and linked: properties, so each is undone alone, and a dragged slider is one step. */
export function setMaskProps(editor: ForgeEditor, layerId: string, change: MaskProps, words: MaskWords = ENGLISH_MASK_WORDS): boolean {
  const layer = editor.payload?.tree.objects[layerId]
  const mask = layer ? mapOf(layer) : null
  if (!layer || !mask || !editor.canEdit || layer.flags.locked) return false
  const next: LayerMask = {
    ...mask,
    ...(change.enabled !== undefined ? { enabled: change.enabled } : {}),
    ...(change.linked !== undefined ? { linked: change.linked } : {}),
    ...(change.density !== undefined ? { density: Math.min(1, Math.max(0, change.density)) } : {}),
    ...(change.feather !== undefined ? { feather: Math.min(MAX_FEATHER, Math.max(0, change.feather)) } : {}),
  }
  if (next.enabled === mask.enabled && next.linked === mask.linked && next.density === mask.density && next.feather === mask.feather) return false
  const label = change.enabled !== undefined ? (change.enabled ? words.enable : words.disable) : change.linked !== undefined ? (change.linked ? words.link : words.unlink) : change.feather !== undefined ? words.feather : words.density
  const patch = { op: 'update' as const, before: [layer], after: [{ ...layer, domain: { ...layer.domain, mask: next } as ForgeLayerDomain }] }
  return change.density !== undefined || change.feather !== undefined ? editor.applyMerging(patch, label, `mask:${layerId}:${change.density !== undefined ? 'density' : 'feather'}`) : editor.apply(patch, label)
}

/* ------------------------------------------------------------------ */
/* Invert, apply, delete                                               */
/* ------------------------------------------------------------------ */

/** Every value of the mask becomes what is left of it: a step that rewrites the tiles. */
export async function invertMask(editor: ForgeEditor, layerId: string, words: MaskWords = ENGLISH_MASK_WORDS): Promise<boolean> {
  const p = editor.payload
  const layer = p?.tree.objects[layerId]
  const mask = layer ? mapOf(layer) : null
  if (!p || !layer || !mask || !editor.canEdit || layer.flags.locked) return false
  // a path inverts by showing its outside; there is no tile to rewrite
  if (mask.vector) return setVectorOptions(editor, layerId, { invert: !mask.vector.invert }, { add: '', edit: '', props: words.invert, rasterize: '', remove: '' })
  const max = maxValue(p.depth)
  const release = editor.store.holdCollection()
  try {
    await editor.store.ensure(Object.values(mask.tiles))
    const tiles: Record<string, string> = {}
    let n = 0
    for (const [key, id] of Object.entries(mask.tiles)) {
      const info = parseTileId(id)
      let flipped: string | null
      if (info?.uniform) flipped = uniformTileId(p.depth, 1, [max - (info.value?.[0] ?? 0)])
      else {
        const px = editor.store.pixels(id)
        if (!px) return false
        const out: TilePixels = p.depth === 16 ? new Uint16Array(TILE * TILE) : new Uint8ClampedArray(TILE * TILE)
        for (let i = 0; i < out.length; i++) out[i] = max - px[i]
        flipped = editor.store.intern(out, p.depth, 1)
      }
      if (flipped) tiles[key] = flipped
      if (++n % 16 === 0) await new Promise((r) => setTimeout(r, 0))
    }
    if (editor.payload !== p || p.tree.objects[layerId] !== layer) return false
    const next: LayerMask = { ...mask, tiles, background: mask.background ? 0 : 1 }
    return editor.apply({ op: 'update', before: [layer], after: [{ ...layer, domain: { ...layer.domain, mask: next } as ForgeLayerDomain }] }, words.invert)
  } finally {
    release()
  }
}

/** Take the mask off the layer, leaving the layer as it was. */
export function deleteMask(editor: ForgeEditor, layerId: string, words: MaskWords = ENGLISH_MASK_WORDS): boolean {
  return editor.deleteMask(layerId) && !!words
}

/**
 * Bake the mask into the layer's pixels — alpha times what the mask shows, its
 * density and feather included — and remove it. **Destructive**, as the panel
 * says before it is pressed: the pixels the mask hid are gone, and only undo
 * brings them back. Pixel layers only: a smart object, a fill or a group has no
 * pixels of its own to write it into (rasterize it first).
 */
export async function applyMask(editor: ForgeEditor, layerId: string, words: MaskWords = ENGLISH_MASK_WORDS): Promise<boolean> {
  const p = editor.payload
  const layer = p?.tree.objects[layerId]
  if (!p || !layer || !isPixelLayer(layer) || !layer.domain.mask || !editor.canPaint(layerId)) return false
  const d = layer.domain
  const mask = d.mask as LayerMask
  await editor.ensureLayers([layer])
  const tiles: Record<string, string> = { ...d.tiles }
  const release = editor.store.holdCollection()
  try {
    let n = 0
    for (const [key, id] of Object.entries(d.tiles)) {
      const [tx, ty] = parseTileKey(key)
      const m = mask.enabled ? effectiveMask(mask, tx, ty, p.depth, p.canvas, editor.store) : 1
      if (m === undefined) return false
      if (m === 1) continue
      const info = parseTileId(id)
      let px: TilePixels
      if (info?.uniform) {
        px = p.depth === 16 ? new Uint16Array(TILE * TILE * 4) : new Uint8ClampedArray(TILE * TILE * 4)
        const v = info.value ?? [0, 0, 0, 0]
        for (let i = 0; i < TILE * TILE; i++) px.set(v, i * 4)
      } else {
        const src = editor.store.pixels(id)
        if (!src) return false
        px = src.slice()
      }
      for (let i = 0; i < TILE * TILE; i++) px[i * 4 + 3] = Math.round(px[i * 4 + 3] * (typeof m === 'number' ? m : m[i]))
      const next = editor.store.intern(px, p.depth, 4)
      if (next) tiles[key] = next
      else delete tiles[key]
      if (++n % 16 === 0) await new Promise((r) => setTimeout(r, 0))
    }
    if (editor.payload !== p || p.tree.objects[layerId] !== layer) return false
    const ok = editor.apply({ op: 'update', before: [layer], after: [{ ...layer, domain: { ...d, tiles, mask: null } as ForgeLayerDomain }] }, words.apply)
    return ok
  } finally {
    release()
  }
}

/* ------------------------------------------------------------------ */
/* To a selection, to a channel                                        */
/* ------------------------------------------------------------------ */

/** The mask's values over a rectangle, as the selection tools hold a selection. */
async function maskRegion(editor: ForgeEditor, mask: LayerMask, rect: PixelRect): Promise<MaskRegion | null> {
  const p = editor.payload as ForgePayload
  await editor.store.ensure(Object.values(mask.tiles))
  return mapToMask(mask.tiles, rect, p.depth, editor.store, mask.background)
}

/** Load the mask as the selection: what it shows is what is selected. */
export async function maskToSelection(editor: ForgeEditor, layerId: string, words: MaskWords = ENGLISH_MASK_WORDS): Promise<boolean> {
  const p = editor.payload
  const layer = p?.tree.objects[layerId]
  const mask = layer ? mapOf(layer) : null
  if (!p || !layer || !mask) return false
  const canvas: PixelRect = { x: 0, y: 0, width: p.canvas.width, height: p.canvas.height }
  // a reveal-all mask with nothing painted is the whole canvas, and need not be a million floats
  if (!Object.keys(mask.tiles).length) return setSelection(editor, mask.background ? rectShape(0, 0, p.canvas.width, p.canvas.height, false) : null, words.toSelection)
  const rect = mask.background ? canvas : alignedBounds(mapBounds(mask.tiles), canvas)
  const region = await maskRegion(editor, mask, rect)
  if (!region || editor.payload !== p) return false
  return setSelection(editor, region, words.toSelection)
}

/** Save the mask as an alpha channel of the image, kept with its name. */
export function maskToChannel(editor: ForgeEditor, layerId: string, name: string = ENGLISH_MASK_WORDS.channelName, words: MaskWords = ENGLISH_MASK_WORDS): string | null {
  const p = editor.payload
  const layer = p?.tree.objects[layerId]
  const mask = layer ? mapOf(layer) : null
  if (!p || !layer || !mask || !editor.canEdit) return null
  // a hide-all mask's absent tiles are black, like a channel's; a reveal-all one's are white, and must be named
  const tiles: TileMap = mask.background ? whiteBackground(p, mask.tiles) : mask.tiles
  const channel = { id: nid('ch'), name: name.trim() || words.channelName, tiles }
  return editor.apply({ op: 'doc', before: { channels: p.channels }, after: { channels: [...p.channels, channel] } }, words.toChannel) ? channel.id : null
}

/** A map whose absent tiles are white, as one whose absent tiles are black: every tile of the canvas named. */
function whiteBackground(p: ForgePayload, tiles: TileMap): TileMap {
  const white = uniformTileId(p.depth, 1, [maxValue(p.depth)])
  const out: Record<string, string> = {}
  for (let ty = 0; ty < Math.ceil(p.canvas.height / TILE); ty++) for (let tx = 0; tx < Math.ceil(p.canvas.width / TILE); tx++) out[tileKey(tx, ty)] = tiles[tileKey(tx, ty)] ?? white
  return out
}

/** A rectangle grown to whole tiles and kept inside the canvas. */
function alignedBounds(r: PixelRect, canvas: PixelRect): PixelRect {
  const x0 = Math.max(0, Math.floor(r.x / TILE) * TILE)
  const y0 = Math.max(0, Math.floor(r.y / TILE) * TILE)
  const x1 = Math.min(canvas.width, Math.ceil((r.x + r.width) / TILE) * TILE)
  const y1 = Math.min(canvas.height, Math.ceil((r.y + r.height) / TILE) * TILE)
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) }
}

/* ------------------------------------------------------------------ */
/* Refine                                                              */
/* ------------------------------------------------------------------ */

export interface Refinement {
  /** Pixels: round off the mask's corners and jaggies. */
  smooth?: number
  /** Pixels: negative shrinks the edge, positive grows it. */
  shift?: number
  /** 0..1: push values towards black and white, hardening the edge. */
  contrast?: number
  /** Pixels: blur the stored mask (a property of its own, `feather`, blurs it only when it is drawn). */
  feather?: number
}

/**
 * Refine the stored mask: smooth, shift the edge, harden it, blur it — in that
 * order, over the part of the canvas the mask has anything in, plus the reach of
 * what was asked. A step that rewrites tiles, so it is undone as one.
 */
export async function refineMask(editor: ForgeEditor, layerId: string, change: Refinement, words: MaskWords = ENGLISH_MASK_WORDS): Promise<boolean> {
  const p = editor.payload
  const layer = p?.tree.objects[layerId]
  const mask = layer ? mapOf(layer) : null
  if (!p || !layer || !mask || !editor.canEdit || layer.flags.locked) return false
  const smoothBy = Math.max(0, change.smooth ?? 0)
  const shiftBy = change.shift ?? 0
  const featherBy = Math.max(0, change.feather ?? 0)
  const contrast = Math.min(1, Math.max(0, change.contrast ?? 0))
  if (!smoothBy && !shiftBy && !featherBy && !contrast) return false
  if (!Object.keys(mask.tiles).length) return false
  const canvas: PixelRect = { x: 0, y: 0, width: p.canvas.width, height: p.canvas.height }
  const reach = Math.ceil(smoothBy + Math.abs(shiftBy) + featherBy * 2) + 2
  const named = mapBounds(mask.tiles)
  const grown: PixelRect = { x: named.x - reach, y: named.y - reach, width: named.width + 2 * reach, height: named.height + 2 * reach }
  const rect = alignedBounds(grown, canvas)
  let region = await maskRegion(editor, mask, rect)
  if (!region || editor.payload !== p) return false
  if (smoothBy) region = smooth(region, smoothBy)
  if (shiftBy) region = expand(region, shiftBy, p.canvas)
  if (featherBy) region = featherRegion(region, featherBy)
  const max = maxValue(p.depth)
  const px: TilePixels = p.depth === 16 ? new Uint16Array(rect.width * rect.height) : new Uint8ClampedArray(rect.width * rect.height)
  // the refined region may be smaller than the rect it came from: what it does not cover is the mask's background
  const bg = mask.background
  px.fill(Math.round(bg * max))
  for (let y = 0; y < region.rect.height; y++) {
    for (let x = 0; x < region.rect.width; x++) {
      let v = region.data[y * region.rect.width + x]
      if (contrast) v = Math.min(1, Math.max(0, (v - 0.5) * (1 + 3 * contrast) + 0.5))
      const dx = region.rect.x + x - rect.x
      const dy = region.rect.y + y - rect.y
      if (dx >= 0 && dy >= 0 && dx < rect.width && dy < rect.height) px[dy * rect.width + dx] = Math.round(v * max)
    }
  }
  const written = writeRegion(mask.tiles, rect, px, p.depth, 1, editor.store, (t, d, c) => editor.store.intern(t, d, c), Math.round(bg * max))
  if (!written) return false
  const next: LayerMask = { ...mask, tiles: written.map }
  return editor.apply({ op: 'update', before: [layer], after: [{ ...layer, domain: { ...layer.domain, mask: next } as ForgeLayerDomain }] }, words.refine)
}
