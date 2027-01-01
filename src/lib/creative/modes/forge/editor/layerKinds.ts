import { orderBetween } from '../../../object/node'
import { fillDomain, newLayer, pixelDomain, smartDomain, stackTopDown } from '../model/document'
import { batch } from '../model/patch'
import { captureComp, layersForComp } from '../model/comps'
import { checkFill, type FillSpec } from '../model/fill'
import { moveSmart } from '../model/geometry'
import {
  isComputedLayer,
  isTiledLayer,
  type ForgeLayer,
  type ForgeLayerDomain,
  type ForgePayload,
  type ForgePixelDomain,
  type ForgeFillDomain,
  type ForgeSmartDomain,
  type LayerComp,
  type LayerLabel,
  type TileMap,
} from '../model/types'
import { prepareText } from '../computed/textEngine'
import { computedBounds, computedSourceIds } from '../computed/source'
import { apronTileIds, type FilterEnv } from '../filters/evaluate'
import { ownTile } from '../styles/evaluate'
import { maxValue, tileKey, uniformTileId, type PixelRect, type TilePixels } from '../raster/tiles'
import { shiftMap } from '../raster/region'
import { coveredTiles, visualBounds } from './filtering'
import type { ForgeEditor } from './editor'

/**
 * Editing the layer kinds of 28.3 on an editor: fill layers, smart objects
 * (made from layers, rasterised back), colour labels and layer comps. Each is
 * one undoable step; none reads or writes pixels except where it says so —
 * converting to a smart object composites the layers once, to make the
 * rendition, and rasterising draws a computed layer's tiles once, to keep them.
 */

export interface LayerKindWords {
  newFill: string
  editFill: string
  convertSmart: string
  rasterize: string
  label: string
  /** The default name of a new fill layer of a kind. */
  fillName: (kind: FillSpec['kind']) => string
  smartName: string
  comp: { save: string; apply: string; update: string; remove: string; rename: string }
}

export const ENGLISH_KIND_WORDS: LayerKindWords = {
  newFill: 'New fill layer',
  editFill: 'Change fill',
  convertSmart: 'Convert to smart object',
  rasterize: 'Rasterize layer',
  label: 'Colour label',
  fillName: (kind) => (kind === 'solid' ? 'Color fill' : kind === 'gradient' ? 'Gradient fill' : 'Pattern fill'),
  smartName: 'Smart object',
  comp: { save: 'New layer comp', apply: 'Apply layer comp', update: 'Update layer comp', remove: 'Delete layer comp', rename: 'Rename layer comp' },
}

/** The environment tiles are made in when a whole layer is: full resolution, the stored tiles as they are. */
export function editorEnv(editor: ForgeEditor): FilterEnv {
  const p = editor.payload as ForgePayload
  return {
    depth: p.depth,
    linear: p.color.linearBlend,
    canvas: p.canvas,
    resolver: editor.store,
    // no pyramid here: a smart object shrunk is averaged from the full-size rendition
    levels: false,
    idAt: (map, tx, ty) => map[tileKey(tx, ty)] ?? null,
  }
}

/* ------------------------------------------------------------------ */
/* Fill layers                                                         */
/* ------------------------------------------------------------------ */

/** A new fill layer above the active one. */
export function addFillLayer(editor: ForgeEditor, paint: FillSpec, words: LayerKindWords = ENGLISH_KIND_WORDS, name?: string): string | null {
  const checked = checkFill(paint)
  if (!checked || !editor.canEdit) return null
  const { parentId, order } = editor.placeAboveActive()
  const layer = newLayer(name ?? words.fillName(checked.kind), fillDomain(checked), order, parentId)
  return editor.insertLayer(layer, words.newFill) ? layer.id : null
}

/** Change what a fill layer paints. A drag through a gradient's handles is one step. */
export function setFillPaint(editor: ForgeEditor, id: string, paint: FillSpec, words: LayerKindWords = ENGLISH_KIND_WORDS, merge = true): boolean {
  const layer = editor.payload?.tree.objects[id]
  const checked = checkFill(paint)
  if (!layer || layer.domain.type !== 'forge.fill' || !checked || layer.flags.locked || layer.domain.locks.pixels) return false
  const patch = { op: 'update' as const, before: [layer], after: [{ ...layer, domain: { ...layer.domain, paint: checked } }] }
  return merge ? editor.applyMerging(patch, words.editFill, `fill:${id}`) : editor.apply(patch, words.editFill)
}

/* ------------------------------------------------------------------ */
/* Colour labels                                                       */
/* ------------------------------------------------------------------ */

export function setLabel(editor: ForgeEditor, ids: readonly string[], label: LayerLabel | null, words: LayerKindWords = ENGLISH_KIND_WORDS): boolean {
  return editor.updateLayers(
    ids,
    (l) => {
      if ((l.domain.label ?? null) === label) return null
      const { label: _gone, ...rest } = l.domain
      return { ...l, domain: (label ? { ...rest, label } : rest) as ForgeLayerDomain }
    },
    words.label,
  )
}

/* ------------------------------------------------------------------ */
/* Layer comps                                                         */
/* ------------------------------------------------------------------ */

function setComps(editor: ForgeEditor, comps: readonly LayerComp[], label: string): boolean {
  const p = editor.payload
  if (!p || !editor.canEdit) return false
  return editor.apply({ op: 'doc', before: { comps: p.comps }, after: { comps: comps.length ? comps : undefined } }, label)
}

/** Save the layers' states as they are now. */
export function saveComp(editor: ForgeEditor, name: string, comment = '', words: LayerKindWords = ENGLISH_KIND_WORDS): string | null {
  const p = editor.payload
  const n = name.trim()
  if (!p || !n) return null
  const comp = captureComp(p, n, comment.trim())
  return setComps(editor, [...(p.comps ?? []), comp], words.comp.save) ? comp.id : null
}

/** Show a comp: the layers it names take its states; the rest stay as they are. Says which layers it names that are gone. */
export function applyComp(editor: ForgeEditor, compId: string, words: LayerKindWords = ENGLISH_KIND_WORDS): { ok: boolean; missing: string[] } {
  const p = editor.payload
  const comp = p?.comps?.find((c) => c.id === compId)
  if (!p || !comp || !editor.canEdit) return { ok: false, missing: [] }
  const { changed, missing } = layersForComp(p, comp)
  if (!changed.length) return { ok: false, missing }
  const before = changed.map((l) => p.tree.objects[l.id])
  return { ok: editor.apply({ op: 'update', before, after: changed }, words.comp.apply), missing }
}

/** Save the layers' states as they are now into a comp that exists, keeping its name and comment. */
export function updateComp(editor: ForgeEditor, compId: string, words: LayerKindWords = ENGLISH_KIND_WORDS): boolean {
  const p = editor.payload
  const comp = p?.comps?.find((c) => c.id === compId)
  if (!p || !comp) return false
  const fresh = captureComp(p, comp.name, comp.comment, comp.id)
  return setComps(editor, (p.comps ?? []).map((c) => (c.id === compId ? fresh : c)), words.comp.update)
}

export function renameComp(editor: ForgeEditor, compId: string, name: string, comment?: string, words: LayerKindWords = ENGLISH_KIND_WORDS): boolean {
  const p = editor.payload
  const n = name.trim()
  if (!p || !n) return false
  const comps = p.comps ?? []
  if (!comps.some((c) => c.id === compId)) return false
  return setComps(editor, comps.map((c) => (c.id === compId ? { ...c, name: n, comment: comment ?? c.comment } : c)), words.comp.rename)
}

export function deleteComp(editor: ForgeEditor, compId: string, words: LayerKindWords = ENGLISH_KIND_WORDS): boolean {
  const p = editor.payload
  if (!p?.comps?.some((c) => c.id === compId)) return false
  return setComps(editor, p.comps.filter((c) => c.id !== compId), words.comp.remove)
}

/* ------------------------------------------------------------------ */
/* Smart objects                                                       */
/* ------------------------------------------------------------------ */

/** A layer carried by (dx, dy) into a document whose canvas is `bounds`: tiles by copying, placements by matrix. */
function shiftLayer(editor: ForgeEditor, p: ForgePayload, layer: ForgeLayer, dx: number, dy: number, bounds: PixelRect): ForgeLayer | null {
  const d = layer.domain
  const intern = (px: TilePixels, depth: 8 | 16, channels: 1 | 4) => editor.store.intern(px, depth, channels)
  const max = maxValue(p.depth)
  let next: ForgeLayer = layer
  if (d.type === 'forge.pixel') {
    const tiles = shiftMap(d.tiles, dx, dy, bounds, p.depth, 4, editor.store, intern)
    if (!tiles) return null
    next = { ...next, domain: { ...d, tiles } }
  }
  if (d.type === 'forge.smart') next = { ...next, domain: { ...d, smart: moveSmart(d.smart, dx, dy) } }
  if (d.mask) {
    const tiles = shiftMap(d.mask.tiles, dx, dy, bounds, p.depth, 1, editor.store, intern, Math.round(d.mask.background * max))
    if (!tiles) return null
    next = { ...next, domain: { ...next.domain, mask: { ...d.mask, tiles } } }
  }
  if ((d.type === 'forge.pixel' || d.type === 'forge.smart') && d.filters?.mask) {
    const fm = d.filters.mask
    const tiles = shiftMap(fm.tiles, dx, dy, bounds, p.depth, 1, editor.store, intern, Math.round(fm.background * max))
    if (!tiles) return null
    next = { ...next, domain: { ...next.domain, filters: { ...d.filters, mask: { ...fm, tiles } } } as ForgeLayerDomain }
  }
  return next
}

/** What the layers that would become a smart object cover, effects and filters included, inside the canvas. */
function coveredRect(editor: ForgeEditor, layers: readonly ForgeLayer[]): PixelRect | null {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const l of layers) {
    if (!isTiledLayer(l)) continue
    const b = visualBounds(editor, l)
    if (!b.width || !b.height) continue
    x0 = Math.min(x0, b.x)
    y0 = Math.min(y0, b.y)
    x1 = Math.max(x1, b.x + b.width)
    y1 = Math.max(y1, b.y + b.height)
  }
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null
}

/**
 * Selected layers into one smart object: their pixels leave the document and
 * become the content of a document of its own, cropped to what they cover, and
 * the document gets a layer that shows it. Nothing visible changes.
 *
 * One layer hands its blend mode, opacity, fill, clipping and styles to the
 * smart object — they belong to how it sits in this picture, and a blend mode
 * has nothing to blend with inside a document of one layer. Several layers keep
 * theirs among themselves, and the result is composited as a unit: a blend mode
 * of one of them no longer reaches layers outside the set.
 */
export async function convertToSmartObject(editor: ForgeEditor, words: LayerKindWords = ENGLISH_KIND_WORDS, name?: string): Promise<string | null> {
  const p = editor.payload
  if (!p || !editor.canEdit) return null
  const tops = editor.selectedTop()
  if (!tops.length || tops.some((t) => t.flags.locked)) return null
  const all = tops.flatMap((t) => editor.subtreeOf(t.id))
  await editor.ensureLayers(all)
  if (editor.payload !== p) return null
  const rect = coveredRect(editor, all)
  if (!rect) return null
  const x0 = Math.max(0, rect.x)
  const y0 = Math.max(0, rect.y)
  const x1 = Math.min(p.canvas.width, rect.x + rect.width)
  const y1 = Math.min(p.canvas.height, rect.y + rect.height)
  if (x1 <= x0 || y1 <= y0) return null
  const width = x1 - x0
  const height = y1 - y0
  const crop: PixelRect = { x: 0, y: 0, width, height }

  // the selected layers, bottom to top as the picture stacks them
  const flat = stackTopDown(p.tree).map((e) => e.layer)
  const bottomUp = flat.filter((l) => tops.some((t) => t.id === l.id)).reverse()
  const single = bottomUp.length === 1 && all.length === 1 && isTiledLayer(bottomUp[0]) ? bottomUp[0] : null

  const inside: Record<string, ForgeLayer> = {}
  let prevOrder: string | null = null
  for (const l of all) {
    const shifted = shiftLayer(editor, p, l, -x0, -y0, crop)
    if (!shifted) return null
    inside[l.id] = shifted
  }
  for (const t of bottomUp) {
    const order = orderBetween(prevOrder, null)
    prevOrder = order
    inside[t.id] = { ...inside[t.id], parentId: null, order }
  }
  if (single) {
    // its place in this picture goes to the smart object; inside, it is a plain layer
    const l = inside[single.id]
    const { styles: _s, ...rest } = l.domain as ForgeLayerDomain & { styles?: unknown }
    inside[single.id] = { ...l, domain: { ...rest, blend: 'normal', opacity: 1, fill: 1, clip: false } as ForgeLayerDomain }
  }
  const content: ForgePayload = {
    canvas: { width, height, ppi: p.canvas.ppi },
    depth: p.depth,
    color: p.color,
    tree: { objects: inside },
    channels: [],
    activeLayerId: bottomUp[bottomUp.length - 1].id,
    selection: null,
  }
  const raster = await editor.compositeToMap(content)
  if (!raster || editor.payload !== p) return null

  const anchor = bottomUp[bottomUp.length - 1]
  const domain: ForgeSmartDomain = {
    ...smartDomain({ source: { kind: 'embedded', name: name ?? single?.name ?? words.smartName, content }, raster, width, height, matrix: [1, 0, x0, 0, 1, y0, 0, 0, 1] }),
    ...(single ? { blend: (single.domain as ForgePixelDomain).blend, opacity: single.domain.opacity, fill: single.domain.fill, clip: single.domain.clip } : {}),
    ...(single?.domain.styles ? { styles: single.domain.styles } : {}),
    ...(single?.domain.label ? { label: single.domain.label } : {}),
  }
  const smart = newLayer(name ?? single?.name ?? words.smartName, domain, anchor.order, anchor.parentId)
  const ok = editor.apply(
    batch([
      { op: 'remove', objects: all },
      { op: 'insert', objects: [smart] },
      { op: 'doc', before: { activeLayerId: p.activeLayerId }, after: { activeLayerId: smart.id } },
    ]),
    words.convertSmart,
  )
  if (ok) editor.selectedLayers = new Set([smart.id])
  return ok ? smart.id : null
}

/* ------------------------------------------------------------------ */
/* Rasterising                                                         */
/* ------------------------------------------------------------------ */

/**
 * A fill or a smart object into a pixel layer, as it is drawn now: its smart
 * filters baked in, its styles still styles. The step that gives up what the
 * layer was — a gradient's handles, a smart object's original — so it is asked
 * for, and one undo step brings it back.
 */
export async function rasterizeLayer(
  editor: ForgeEditor,
  id: string,
  words: LayerKindWords = ENGLISH_KIND_WORDS,
  onProgress: (fraction: number) => void = () => {},
  signal: AbortSignal = new AbortController().signal,
): Promise<boolean> {
  const p = editor.payload
  const layer = p?.tree.objects[id]
  if (!p || !layer || !isComputedLayer(layer) || !editor.canEdit || layer.flags.locked) return false
  // text is drawn by an engine that arrives: rasterising waits for it rather than writing pixels without the text (28.11)
  await prepareText(p)
  if (editor.payload !== p) return false
  const env = editorEnv(editor)
  const tiles = coveredTiles(editor, layer)
  const map: Record<string, string> = {}
  // an autosave can run while this gives the page its turn: what it has made so far is not garbage
  const release = editor.store.holdCollection()
  try {
    for (let n = 0; n < tiles.length; n++) {
      if (signal.aborted) return false
      const { tx, ty } = tiles[n]
      await editor.store.ensure([...apronTileIds(layer, tx, ty, p.canvas), ...computedSourceIds(layer, tx, ty, 0)])
      let tile = ownTile(layer, tx, ty, 0, env)
      for (let attempts = 0; tile === undefined && editor.store.pendingLoads > 0 && attempts < 16; attempts++) {
        await editor.store.settled()
        tile = ownTile(layer, tx, ty, 0, env)
      }
      if (tile === undefined) return false
      if (tile) {
        if ('uniform' in tile) {
          if (tile.uniform[3] > 0) map[tileKey(tx, ty)] = uniformTileId(p.depth, 4, [...tile.uniform])
        } else {
          const tid = editor.store.intern(tile.pixels, p.depth, 4)
          if (tid) map[tileKey(tx, ty)] = tid
        }
      }
      onProgress((n + 1) / tiles.length)
      if (n % 4 === 3) await new Promise((r) => setTimeout(r, 0))
    }
    if (signal.aborted || editor.payload !== p) return false
    const d = layer.domain as ForgeFillDomain | ForgeSmartDomain
    const pixel: ForgePixelDomain = {
      ...pixelDomain(map as TileMap),
      blend: d.blend,
      opacity: d.opacity,
      fill: d.fill,
      clip: d.clip,
      locks: d.locks,
      mask: d.mask,
      ...(d.label ? { label: d.label } : {}),
      ...(d.styles ? { styles: d.styles } : {}),
    }
    return editor.apply({ op: 'update', before: [layer], after: [{ ...layer, domain: pixel }] }, words.rasterize)
  } finally {
    release()
  }
}

/** Where a computed layer shows now, for hit-testing and the layer panel's thumbnail. */
export function computedExtent(editor: ForgeEditor, layer: ForgeLayer): PixelRect | null {
  const p = editor.payload
  return p ? computedBounds(layer, p.canvas) : null
}
