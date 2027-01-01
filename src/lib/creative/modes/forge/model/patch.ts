import { insertMany, removeMany, treeFromObjects, updateObjects } from '../../../object/tree'
import { layerTileIds } from './document'
import type { ForgeChannel, ForgeLayer, ForgePayload, ForgeTree, TileMap } from './types'

/**
 * Forge's patches (28.1) — what one undo step is.
 *
 * Every patch carries **both** sides of the change, so inverting one is a swap
 * and never a recomputation: the Core's generic undo property (25.8) holds by
 * construction. A raster edit is a `tiles` patch — tile keys and the ids
 * before and after — and because a tile id names immutable content, undoing a
 * brush stroke on an 8000 × 8000 layer is swapping a few dozen strings. The
 * pixels of both sides stay in the tile store for as long as a history entry
 * names them; that, and nothing else, is the undo store's memory, and it is
 * counted (`patchTileIds`).
 */

export type TileTarget = { kind: 'layer'; id: string } | { kind: 'mask'; id: string } | { kind: 'channel'; id: string }

export interface TileChange {
  key: string
  before: string | null
  after: string | null
}

/** The fields of the document outside the tree. */
export type DocFields = Partial<Pick<ForgePayload, 'canvas' | 'depth' | 'color' | 'channels' | 'activeLayerId' | 'selection' | 'metadata' | 'comps' | 'slices'>>

export type ForgePatch =
  | { op: 'tiles'; target: TileTarget; changes: readonly TileChange[] }
  | { op: 'insert'; objects: readonly ForgeLayer[] }
  | { op: 'remove'; objects: readonly ForgeLayer[] }
  | { op: 'update'; before: readonly ForgeLayer[]; after: readonly ForgeLayer[] }
  | { op: 'doc'; before: DocFields; after: DocFields }
  | { op: 'replace'; before: ForgePayload; after: ForgePayload }
  | { op: 'batch'; patches: readonly ForgePatch[] }

function applyChanges(map: TileMap, changes: readonly TileChange[], side: 'before' | 'after'): TileMap {
  const next: Record<string, string> = { ...map }
  for (const c of changes) {
    const id = c[side]
    if (id) next[c.key] = id
    else delete next[c.key]
  }
  return next
}

function withTiles(payload: ForgePayload, target: TileTarget, changes: readonly TileChange[], side: 'before' | 'after'): ForgePayload {
  if (target.kind === 'channel') {
    const channels = payload.channels.map((c): ForgeChannel => (c.id === target.id ? { ...c, tiles: applyChanges(c.tiles, changes, side) } : c))
    return { ...payload, channels }
  }
  const layer = payload.tree.objects[target.id]
  if (!layer) return payload
  const d = layer.domain
  let next: ForgeLayer
  if (target.kind === 'mask') {
    if (!d.mask) return payload
    next = { ...layer, domain: { ...d, mask: { ...d.mask, tiles: applyChanges(d.mask.tiles, changes, side) } } }
  } else {
    if (d.type !== 'forge.pixel') return payload
    next = { ...layer, domain: { ...d, tiles: applyChanges(d.tiles, changes, side) } }
  }
  return { ...payload, tree: updateObjects(payload.tree, [next]) as ForgeTree }
}

function applySide(payload: ForgePayload, patch: ForgePatch, side: 'before' | 'after'): ForgePayload {
  switch (patch.op) {
    case 'tiles':
      return withTiles(payload, patch.target, patch.changes, side)
    case 'insert':
    case 'remove': {
      const adding = (patch.op === 'insert') === (side === 'after')
      if (adding) {
        const fresh = patch.objects.filter((o) => !payload.tree.objects[o.id])
        return fresh.length ? { ...payload, tree: insertMany(payload.tree, fresh) as ForgeTree } : payload
      }
      return { ...payload, tree: removeMany(payload.tree, patch.objects.map((o) => o.id)).tree as ForgeTree }
    }
    case 'update': {
      const objects = side === 'after' ? patch.after : patch.before
      const moved = objects.some((o) => {
        const was = payload.tree.objects[o.id]
        return was && (was.parentId !== o.parentId || was.order !== o.order)
      })
      if (!moved) return { ...payload, tree: updateObjects(payload.tree, objects) as ForgeTree }
      // a move changes the shape: rebuild the tree so its child index is exact
      const all = { ...payload.tree.objects }
      for (const o of objects) if (all[o.id]) all[o.id] = o
      return { ...payload, tree: treeFromObjects(Object.values(all)) as ForgeTree }
    }
    case 'doc':
      return { ...payload, ...(side === 'after' ? patch.after : patch.before) }
    case 'replace':
      return side === 'after' ? patch.after : patch.before
    case 'batch': {
      let p = payload
      const list = side === 'after' ? patch.patches : [...patch.patches].reverse()
      for (const step of list) p = applySide(p, step, side)
      return p
    }
  }
}

export function applyForgePatch(payload: ForgePayload, patch: ForgePatch): ForgePayload {
  return applySide(payload, patch, 'after')
}

export function invertForgePatch(patch: ForgePatch): ForgePatch {
  switch (patch.op) {
    case 'tiles':
      return { op: 'tiles', target: patch.target, changes: patch.changes.map((c) => ({ key: c.key, before: c.after, after: c.before })) }
    case 'insert':
      return { op: 'remove', objects: patch.objects }
    case 'remove':
      return { op: 'insert', objects: patch.objects }
    case 'update':
      return { op: 'update', before: patch.after, after: patch.before }
    case 'doc':
      return { op: 'doc', before: patch.after, after: patch.before }
    case 'replace':
      return { op: 'replace', before: patch.after, after: patch.before }
    case 'batch':
      return { op: 'batch', patches: [...patch.patches].reverse().map(invertForgePatch) }
  }
}

export function batch(patches: readonly (ForgePatch | null | undefined)[]): ForgePatch | null {
  const list = patches.filter((p): p is ForgePatch => !!p)
  if (!list.length) return null
  return list.length === 1 ? list[0] : { op: 'batch', patches: list }
}

function addMapIds(map: TileMap | undefined, out: Set<string>): void {
  if (!map) return
  for (const id of Object.values(map)) if (id.charCodeAt(0) === 99) out.add(id)
}

function addLayerIds(layer: ForgeLayer, out: Set<string>): void {
  layerTileIds(layer, out)
}

function addPayloadIds(payload: ForgePayload, out: Set<string>): void {
  for (const layer of Object.values(payload.tree.objects)) addLayerIds(layer, out)
  for (const c of payload.channels) addMapIds(c.tiles, out)
  addMapIds(payload.selection ?? undefined, out)
}

/**
 * Every content tile a patch names, on either side — what a history entry
 * holds in the tile store while it can still be undone or redone.
 */
export function patchTileIds(patch: ForgePatch, out: Set<string> = new Set()): Set<string> {
  switch (patch.op) {
    case 'tiles':
      for (const c of patch.changes) {
        if (c.before && c.before.charCodeAt(0) === 99) out.add(c.before)
        if (c.after && c.after.charCodeAt(0) === 99) out.add(c.after)
      }
      break
    case 'insert':
    case 'remove':
      for (const o of patch.objects) addLayerIds(o, out)
      break
    case 'update':
      for (const o of patch.before) addLayerIds(o, out)
      for (const o of patch.after) addLayerIds(o, out)
      break
    case 'doc':
      for (const side of [patch.before, patch.after]) {
        for (const c of side.channels ?? []) addMapIds(c.tiles, out)
        addMapIds(side.selection ?? undefined, out)
      }
      break
    case 'replace':
      addPayloadIds(patch.before, out)
      addPayloadIds(patch.after, out)
      break
    case 'batch':
      for (const p of patch.patches) patchTileIds(p, out)
      break
  }
  return out
}

/** The layers a patch touches, for the history's object scoping and for a renderer's damage. */
export function touchedLayers(patch: ForgePatch, out: Set<string> = new Set()): Set<string> {
  switch (patch.op) {
    case 'tiles':
      if (patch.target.kind !== 'channel') out.add(patch.target.id)
      break
    case 'insert':
    case 'remove':
      for (const o of patch.objects) out.add(o.id)
      break
    case 'update':
      for (const o of patch.after) out.add(o.id)
      break
    case 'batch':
      for (const p of patch.patches) touchedLayers(p, out)
      break
    default:
      break
  }
  return out
}
