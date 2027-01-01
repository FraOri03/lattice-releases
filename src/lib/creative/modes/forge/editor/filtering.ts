import { nid } from '@/lib/id'
import { convert } from '../../../services/color'
import type { RasterBlendMode } from '../../../services/blendModes'
import { isPixelLayer, isSmartLayer, type ForgeLayer, type ForgePayload, type LayerMask, type TileMap } from '../model/types'
import { contentBounds } from '../raster/region'
import { computedBounds } from '../computed/source'
import { styleReach } from '../styles/evaluate'
import { tileKey, TILE, type PixelRect } from '../raster/tiles'
import { activeItems, apronTileIds, filteredTile, stackFills, stackReach, type FilterEnv } from '../filters/evaluate'
import { checkParams, filterDefinition, type FilterInstance, type FilterParams, type FilterStack } from '../filters/registry'
import type { ForgeEditor } from './editor'

/**
 * Filters on an editor (28.9): adding one to a layer, changing it (a dragged
 * slider is one step), reordering, switching off, masking, and applying the
 * stack to the pixels when wanted. Everything but applying leaves the
 * layer's pixels as they were: a filter is part of how the layer is drawn.
 */

export interface FilterWords {
  name: (filterId: string) => string
  add: (name: string) => string
  change: (name: string) => string
  remove: (name: string) => string
  reorder: string
  mask: string
  apply: string
}

function toHex(c: Parameters<typeof convert>[0]): string {
  return '#' + convert(c, 'srgb').components.slice(0, 3).map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')
}

/** A layer that takes a filter stack: a pixel layer, or a smart object, whose stack is its smart filters (28.3). */
function pixelLayer(editor: ForgeEditor, id: string): ForgeLayer | null {
  const layer = editor.payload?.tree.objects[id]
  return layer && (isPixelLayer(layer) || isSmartLayer(layer)) ? layer : null
}

function withStack(layer: ForgeLayer, stack: FilterStack | undefined): ForgeLayer {
  const d = layer.domain
  if (d.type !== 'forge.pixel' && d.type !== 'forge.smart') return layer
  const { filters: _old, ...rest } = d
  return { ...layer, domain: stack && (stack.items.length || stack.mask) ? { ...rest, filters: stack } : rest } as ForgeLayer
}

function update(editor: ForgeEditor, layer: ForgeLayer, stack: FilterStack | undefined, label: string, mergeKey?: string): boolean {
  if (!editor.canEdit || layer.flags.locked) return false
  const patch = { op: 'update' as const, before: [layer], after: [withStack(layer, stack)] }
  return mergeKey ? editor.applyMerging(patch, label, mergeKey) : editor.apply(patch, label)
}

/** Add a filter to the top of a pixel layer's stack. Render filters take the painting colours now, and keep them. */
export function addFilter(editor: ForgeEditor, layerId: string, filterId: string, words: FilterWords): string | null {
  const layer = pixelLayer(editor, layerId)
  const def = filterDefinition(filterId)
  if (!layer || !def || (layer.domain.type !== 'forge.pixel' && layer.domain.type !== 'forge.smart')) return null
  const params = checkParams(def, { foreground: toHex(editor.colors.fg), background: toHex(editor.colors.bg) })
  const item: FilterInstance = { id: nid('fx'), filter: filterId, params, enabled: true, opacity: 1, blend: 'normal' }
  const stack: FilterStack = { items: [...(layer.domain.filters?.items ?? []), item], mask: layer.domain.filters?.mask ?? null }
  return update(editor, layer, stack, words.add(words.name(filterId))) ? item.id : null
}

function changeItem(editor: ForgeEditor, layerId: string, itemId: string, change: (i: FilterInstance) => FilterInstance, label: (name: string) => string, merge: boolean): boolean {
  const layer = pixelLayer(editor, layerId)
  const stack = layer && (layer.domain.type === 'forge.pixel' || layer.domain.type === 'forge.smart') ? layer.domain.filters : undefined
  const item = stack?.items.find((i) => i.id === itemId)
  if (!layer || !stack || !item) return false
  const next = { ...stack, items: stack.items.map((i) => (i.id === itemId ? change(i) : i)) }
  return update(editor, layer, next, label(item.filter), merge ? `filter:${layerId}:${itemId}` : undefined)
}

/** Change a filter's parameters; successive changes a moment apart are one step. */
export function setFilterParams(editor: ForgeEditor, layerId: string, itemId: string, params: Partial<FilterParams>, words: FilterWords): boolean {
  return changeItem(
    editor,
    layerId,
    itemId,
    (i) => {
      const def = filterDefinition(i.filter)
      const merged: Record<string, unknown> = { ...i.params, ...params }
      return { ...i, params: def ? checkParams(def, merged) : (Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== undefined)) as FilterParams) }
    },
    (f) => words.change(words.name(f)),
    true,
  )
}

/** A filter's blending: on or off, opacity, blend mode. */
export function setFilterBlending(editor: ForgeEditor, layerId: string, itemId: string, change: Partial<{ enabled: boolean; opacity: number; blend: RasterBlendMode }>, words: FilterWords): boolean {
  return changeItem(editor, layerId, itemId, (i) => ({ ...i, ...change, opacity: Math.min(1, Math.max(0, change.opacity ?? i.opacity)) }), (f) => words.change(words.name(f)), 'opacity' in change)
}

/**
 * A filter as a developer's slider has it (2026-12-31): the one of its kind in the
 * layer's stack, added when it is first moved, off when what it does is nothing.
 * One change, one step, however far the slider is dragged.
 */
export function tuneFilter(editor: ForgeEditor, layerId: string, filterId: string, params: Partial<FilterParams>, enabled: boolean, words: FilterWords): boolean {
  const layer = pixelLayer(editor, layerId)
  const def = filterDefinition(filterId)
  if (!layer || !def || (layer.domain.type !== 'forge.pixel' && layer.domain.type !== 'forge.smart')) return false
  const stack = layer.domain.filters
  const known = tunedFilter(layer, filterId)
  if (!known && !enabled) return false
  const item: FilterInstance = known ? { ...known, enabled, params: checkParams(def, { ...known.params, ...params }) } : { id: nid('fx'), filter: filterId, params: checkParams(def, params), enabled, opacity: 1, blend: 'normal' }
  const items = known ? (stack?.items ?? []).map((i) => (i.id === known.id ? item : i)) : [...(stack?.items ?? []), item]
  return update(editor, layer, { items, mask: stack?.mask ?? null }, words.change(words.name(filterId)), `tune:${layerId}:${filterId}`)
}

/** The filter of a kind a layer already has: the lowest of them, which is the one a developer's slider moves. */
export function tunedFilter(layer: ForgeLayer, filterId: string): FilterInstance | undefined {
  return layer.domain.type === 'forge.pixel' || layer.domain.type === 'forge.smart' ? layer.domain.filters?.items.find((i) => i.filter === filterId) : undefined
}

export function removeFilter(editor: ForgeEditor, layerId: string, itemId: string, words: FilterWords): boolean {
  const layer = pixelLayer(editor, layerId)
  const stack = layer && (layer.domain.type === 'forge.pixel' || layer.domain.type === 'forge.smart') ? layer.domain.filters : undefined
  const item = stack?.items.find((i) => i.id === itemId)
  if (!layer || !stack || !item) return false
  return update(editor, layer, { ...stack, items: stack.items.filter((i) => i.id !== itemId) }, words.remove(words.name(item.filter)))
}

/** Move a filter up (applied later) or down (earlier) in its stack. */
export function moveFilter(editor: ForgeEditor, layerId: string, itemId: string, direction: 'up' | 'down', words: FilterWords): boolean {
  const layer = pixelLayer(editor, layerId)
  const stack = layer && (layer.domain.type === 'forge.pixel' || layer.domain.type === 'forge.smart') ? layer.domain.filters : undefined
  if (!layer || !stack) return false
  const i = stack.items.findIndex((x) => x.id === itemId)
  const j = direction === 'up' ? i + 1 : i - 1
  if (i < 0 || j < 0 || j >= stack.items.length) return false
  const items = [...stack.items]
  ;[items[i], items[j]] = [items[j], items[i]]
  return update(editor, layer, { ...stack, items }, words.reorder)
}

/** The stack's mask: the selection, nothing, or on/off. */
export function setFilterMask(editor: ForgeEditor, layerId: string, mask: 'selection' | 'none' | { enabled: boolean }, words: FilterWords): boolean {
  const layer = pixelLayer(editor, layerId)
  const p = editor.payload
  const stack = layer && (layer.domain.type === 'forge.pixel' || layer.domain.type === 'forge.smart') ? layer.domain.filters : undefined
  if (!layer || !p || !stack) return false
  let next: LayerMask | null
  if (mask === 'none') next = null
  else if (mask === 'selection') {
    if (!p.selection) return false
    next = { tiles: p.selection, background: 0, enabled: true, density: 1, feather: 0, linked: true }
  } else {
    if (!stack.mask) return false
    next = { ...stack.mask, enabled: mask.enabled }
  }
  return update(editor, layer, { ...stack, mask: next }, words.mask)
}

/* ------------------------------------------------------------------ */
/* Bounds, and applying                                                */
/* ------------------------------------------------------------------ */

/**
 * Where a filtered layer shows: its pixels' bounds grown by how far its
 * filters spread them (a blur's reach), or the whole canvas when a filter
 * renders everywhere or reads anywhere (25.4's bounds effect, #167).
 */
export function visualBounds(editor: ForgeEditor, layer: ForgeLayer): PixelRect {
  const p = editor.payload
  const d = layer.domain
  if (!p || (d.type !== 'forge.pixel' && d.type !== 'forge.smart' && d.type !== 'forge.fill' && d.type !== 'forge.shape' && d.type !== 'forge.text')) return { x: 0, y: 0, width: 0, height: 0 }
  // stored pixels are measured; a fill's, a smart object's, a shape's or a text's are where its definition puts them (28.3, 28.11)
  const own = d.type === 'forge.pixel' ? contentBounds(d.tiles, p.depth, editor.store) : (computedBounds(layer, p.canvas) ?? { x: 0, y: 0, width: 0, height: 0 })
  const inner = filteredBounds(editor, layer, own)
  const reach = styleReach(d.styles)
  if (!reach || !inner.width) return inner
  const x0 = Math.max(0, inner.x - reach)
  const y0 = Math.max(0, inner.y - reach)
  const x1 = Math.min(p.canvas.width, inner.x + inner.width + reach)
  const y1 = Math.min(p.canvas.height, inner.y + inner.height + reach)
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

/** Where a layer's pixels reach once its filters have spread them. */
function filteredBounds(editor: ForgeEditor, layer: ForgeLayer, own: PixelRect): PixelRect {
  const p = editor.payload as ForgePayload
  const d = layer.domain
  const stack = d.type === 'forge.pixel' || d.type === 'forge.smart' ? d.filters : undefined
  if (!stack || !activeItems(stack).length) return own
  const whole = { x: 0, y: 0, width: p.canvas.width, height: p.canvas.height }
  if (stackFills(stack)) return whole
  const reach = stackReach(stack, 0)
  if (reach === 'canvas') return own.width ? whole : own
  if (!own.width) return own
  const grows = activeItems(stack).some((i) => filterDefinition(i.filter)?.grows)
  if (!grows) return own
  const x0 = Math.max(0, own.x - reach)
  const y0 = Math.max(0, own.y - reach)
  const x1 = Math.min(p.canvas.width, own.x + own.width + reach)
  const y1 = Math.min(p.canvas.height, own.y + own.height + reach)
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

/** The level-0 tiles a filtered layer covers. */
export function coveredTiles(editor: ForgeEditor, layer: ForgeLayer): { tx: number; ty: number }[] {
  const b = visualBounds(editor, layer)
  const out: { tx: number; ty: number }[] = []
  if (!b.width || !b.height) return out
  for (let ty = Math.floor(b.y / TILE); ty <= Math.floor((b.y + b.height - 1) / TILE); ty++) for (let tx = Math.floor(b.x / TILE); tx <= Math.floor((b.x + b.width - 1) / TILE); tx++) out.push({ tx, ty })
  return out
}

/**
 * Apply a layer's filters to its pixels — the one destructive step, asked
 * for — at full resolution, tile by tile, reporting progress and stopping
 * when `signal` aborts (nothing is written then). One undo step.
 */
export async function applyFilters(editor: ForgeEditor, layerId: string, words: FilterWords, onProgress: (fraction: number) => void, signal: AbortSignal): Promise<boolean> {
  // a smart object keeps its filters: applying them would write pixels into it, so it is rasterised first, on purpose
  const layer = pixelLayer(editor, layerId)
  if (layer && !isPixelLayer(layer)) return false
  const p = editor.payload
  if (!layer || !p || layer.domain.type !== 'forge.pixel' || !layer.domain.filters || !editor.canPaint(layerId)) return false
  const env: FilterEnv = {
    depth: p.depth,
    linear: p.color.linearBlend,
    canvas: p.canvas,
    resolver: editor.store,
    idAt: (map, tx, ty) => map[tileKey(tx, ty)] ?? null,
  }
  const tiles = coveredTiles(editor, layer)
  const map: Record<string, string> = {}
  for (const [k, v] of Object.entries(layer.domain.tiles)) map[k] = v
  // an autosave can run while this gives the page its turn: what it has made so far is not garbage
  const release = editor.store.holdCollection()
  try {
    for (let n = 0; n < tiles.length; n++) {
      if (signal.aborted) return false
      const { tx, ty } = tiles[n]
      // the tile and what it reads around it, all at once
      await editor.store.ensure(apronTileIds(layer, tx, ty, p.canvas))
      let px = filteredTile(layer, tx, ty, 0, env)
      for (let attempts = 0; px === undefined && editor.store.pendingLoads > 0 && attempts < 16; attempts++) {
        await editor.store.settled()
        px = filteredTile(layer, tx, ty, 0, env)
      }
      if (px === undefined) return false
      const key = tileKey(tx, ty)
      const id = px ? editor.store.intern(px, p.depth, 4) : null
      if (id) map[key] = id
      else delete map[key]
      onProgress((n + 1) / tiles.length)
      // yield, so the frame goes on and a cancel can land
      if (n % 4 === 3) await new Promise((r) => setTimeout(r, 0))
    }
    if (signal.aborted) return false
    const d = layer.domain
    const { filters: _gone, ...rest } = d
    const after = { ...layer, domain: { ...rest, tiles: map as TileMap } } as ForgeLayer
    return editor.apply({ op: 'update', before: [layer], after: [after] }, words.apply)
  } finally {
    release()
  }
}
