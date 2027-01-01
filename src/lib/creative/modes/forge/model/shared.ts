import type * as Y from 'yjs'
import { treeFromObjects } from '../../../object/tree'
import { SharedRecords, type Records } from '../../../services/sharedRecords'
import type { DocumentShare } from '../../../services/sharedFiles'
import { storage } from '@/lib/storage/StorageProvider'
import { loadForge, saveForge, storedDomain, type StoredForge } from './serialize'
import { FORGE_PAYLOAD_SCHEMA, type ForgeLayer, type ForgePayload, type ForgeTree } from './types'

/**
 * A Forge image as records (45.1): what two people can change at once and both
 * keep.
 *
 * | record | two people at once |
 * |---|---|
 * | `l\|<layer>\|<field>` — name, opacity, blend, styles, filters, an adjustment… | fields and layers merge; one field is the last writer's |
 * | `l\|<layer>\|tiles\|<x,y>`, and the same for a mask and a smart object's rendition | two brushes on one layer merge tile by tile (256 px); on the same tile, the last stroke to end |
 * | `h\|<channel>\|…` | saved selections, as layers |
 * | `c\|<field>` — canvas, depth, colour, metadata, comps, slices | the last writer's |
 *
 * The active selection and the active layer are each person's own and are not
 * here. A tile is its id: the pixels are the room's files (`sharedFiles.ts`).
 */
export const FORGE_RECORDS = 'forge.image'

const DOC_FIELDS = ['canvas', 'depth', 'color', 'metadata', 'comps', 'slices'] as const
/** A layer's fields outside its domain. */
const LAYER_FIELDS = ['parentId', 'order', 'name', 'transform', 'flags', 'metadata', 'references', 'schema'] as const

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v)

/** Layers do not change, they are replaced: one is flattened once. */
const flat = new WeakMap<ForgeLayer, readonly [string, unknown][]>()

/** Where each kind of tile map is, in a layer's domain: the field, and the map in it. */
const MAPS: Readonly<Record<string, readonly [field: string, map: string | null]>> = { tiles: ['tiles', null], mask: ['mask', 'tiles'], raster: ['smart', 'raster'] }

function layerRecords(layer: ForgeLayer): readonly [string, unknown][] {
  const done = flat.get(layer)
  if (done) return done
  const out: [string, unknown][] = []
  const at = `l|${layer.id}|`
  for (const f of LAYER_FIELDS) out.push([at + f, layer[f]])
  const domain: Json = { ...(storedDomain(layer.domain) as Json) }
  for (const [name, [field, inner]] of Object.entries(MAPS)) {
    const holder = domain[field]
    if (!isObj(holder)) continue
    const map = inner ? holder[inner] : holder
    if (inner) {
      const rest = { ...holder }
      delete rest[inner]
      domain[field] = rest
    } else delete domain[field]
    if (isObj(map)) for (const [key, id] of Object.entries(map)) out.push([`${at}${name}|${key}`, id])
  }
  for (const [k, v] of Object.entries(domain)) if (v !== undefined) out.push([`${at}d.${k}`, v])
  flat.set(layer, out)
  return out
}

export function flattenForge(p: ForgePayload): Records {
  const out = new Map<string, unknown>()
  for (const layer of Object.values(p.tree.objects)) for (const [k, v] of layerRecords(layer)) out.set(k, v)
  for (const f of DOC_FIELDS) if (p[f] !== undefined) out.set(`c|${f}`, p[f])
  for (const [k, v] of Object.entries(p.extra ?? {})) out.set(`c|x.${k}`, v)
  p.channels.forEach((c, i) => {
    out.set(`h|${c.id}|name`, c.name)
    out.set(`h|${c.id}|at`, i)
    for (const [key, id] of Object.entries(c.tiles)) out.set(`h|${c.id}|tiles|${key}`, id)
  })
  return out
}

/** The records as a stored image; null when they are not one. Layers a deletion left only a field of are not there. */
function storedOf(records: Records): StoredForge | null {
  const layers = new Map<string, Json>()
  const channels = new Map<string, { id: string; name: string; at: number; tiles: Record<string, string> }>()
  const doc: Json = {}
  for (const [key, value] of records) {
    const [kind, id, field, tile] = key.split('|')
    if (kind === 'c') doc[id.startsWith('x.') ? id.slice(2) : id] = value
    else if (kind === 'h') {
      let c = channels.get(id)
      if (!c) channels.set(id, (c = { id, name: '', at: -1, tiles: {} }))
      if (field === 'name') c.name = String(value)
      else if (field === 'at') c.at = Number(value)
      else if (field === 'tiles') c.tiles[tile] = String(value)
    } else if (kind === 'l') {
      let l = layers.get(id)
      if (!l) layers.set(id, (l = { id, domain: {}, maps: {} }))
      if (tile !== undefined) (((l.maps as Json)[field] ??= {}) as Json)[tile] = value
      else if (field.startsWith('d.')) (l.domain as Json)[field.slice(2)] = value
      else l[field] = value
    }
  }
  for (const [id, l] of layers) {
    const domain = l.domain as Json
    if (typeof l.order !== 'string' || typeof domain.type !== 'string') {
      layers.delete(id)
      continue
    }
    const maps = l.maps as Record<string, Json>
    for (const [name, [field, inner]] of Object.entries(MAPS)) {
      if (!inner) {
        if (domain.type === 'forge.pixel') domain[field] = maps[name] ?? {}
      } else if (isObj(domain[field])) domain[field] = { ...domain[field], [inner]: maps[name] ?? {} }
    }
    delete l.maps
  }
  // two groups each moved into the other: the one with the smallest id comes out, everywhere the same
  for (const id of [...layers.keys()].sort()) {
    const seen = new Set<string>()
    for (let at: string | null = id; at; at = (layers.get(at)?.parentId as string | null | undefined) ?? null) {
      if (seen.has(at)) {
        layers.get(id)!.parentId = null
        break
      }
      seen.add(at)
    }
  }
  if (!isObj(doc.canvas)) return null
  return {
    ...doc,
    forge: FORGE_PAYLOAD_SCHEMA,
    layers: [...layers.values()],
    channels: [...channels.values()].filter((c) => c.at >= 0).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)).map(({ id, name, tiles }) => ({ id, name, tiles })),
    activeLayerId: null,
    selection: null,
  } as unknown as StoredForge
}

const layerOfKey = (key: string): string | null => (key.startsWith('l|') ? key.split('|')[1] : null)

/** The image the records are. What is each person's own is `before`'s; a layer nothing changed in is the same object. */
export function buildForge(records: Records, before: ForgePayload, changed?: ReadonlySet<string>): ForgePayload | null {
  const stored = storedOf(records)
  if (!stored) return null
  let next: ForgePayload
  try {
    next = loadForge(stored, FORGE_PAYLOAD_SCHEMA)
  } catch {
    return null
  }
  const touched = new Set([...(changed ?? records.keys())].map(layerOfKey))
  const objects = Object.values(next.tree.objects).map((l) => {
    const was = before.tree.objects[l.id]
    // the parent is compared too: a repair moves a layer no record of which changed
    return was && !touched.has(l.id) && was.parentId === l.parentId ? was : (l as ForgeLayer)
  })
  const tree = treeFromObjects(objects) as ForgeTree
  const sameGrid = next.depth === before.depth && next.canvas.width === before.canvas.width && next.canvas.height === before.canvas.height
  return {
    ...next,
    tree,
    activeLayerId: before.activeLayerId && tree.objects[before.activeLayerId] ? before.activeLayerId : next.activeLayerId,
    // a selection is tiles of the canvas it was made on
    selection: sameGrid ? before.selection : null,
  }
}

const TILE_ID = /^c(8|16)x[14]:[0-9a-f]+$/

/** Every tile a value names, however deep: a record of a tile is its id, a smart object's holds a document. */
export function tilesIn(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    if (TILE_ID.test(value)) out.push(value)
  } else if (value && typeof value === 'object') for (const v of Object.values(value)) tilesIn(v, out)
  return out
}

export const tileBlobKey = (documentId: string, id: string): string => `forge:${documentId}:${id}`

export const forgeShare: DocumentShare = {
  isEmpty: (doc: Y.Doc) => doc.getMap(FORGE_RECORDS).size === 0,
  seed(doc, raw, schema) {
    new SharedRecords(doc, FORGE_RECORDS, {}).write(null, flattenForge(loadForge(raw, schema)))
  },
  read(doc) {
    const records = new Map(doc.getMap(FORGE_RECORDS).entries())
    const stored = storedOf(records)
    // through the loader and back: repaired, and as this build writes it
    return stored ? { raw: saveForge(loadForge(stored, FORGE_PAYLOAD_SCHEMA)), schema: FORGE_PAYLOAD_SCHEMA } : null
  },
  files: (raw) => tilesIn((raw as StoredForge).layers).concat(tilesIn((raw as StoredForge).channels)),
  local: async (documentId, id) => (await storage.getBlob(tileBlobKey(documentId, id))) ?? null,
}
