import { DEFAULT_FLAGS, type CreativeObject } from '../../../object/node'
import { IDENTITY, type Matrix } from '../../../object/transform'
import { treeFromObjects, walk } from '../../../object/tree'
import { checkChannels, checkDomain, checkMetadata, checkWorkingSpace, ForgeLoadError, orderedDomain, setNestedLoader, validSide } from './document'
import { checkComps } from './comps'
import { checkSlices } from './slices'
import { cleanBleed, hasBleed } from '../../../services/bleed'
import { FORGE_PAYLOAD_SCHEMA, type ForgeLayer, type ForgeLayerDomain, type ForgeMetadata, type ForgePayload, type ForgeTree } from './types'

/**
 * Forge's stored form (28.1): plain JSON, written in a stable order so the
 * same document is always the same bytes (25.8's round trip), and read back
 * with every field checked. Tiles are not here — only their ids.
 */

const KNOWN = new Set(['forge', 'canvas', 'depth', 'color', 'layers', 'channels', 'activeLayerId', 'selection', 'metadata', 'comps', 'slices'])

export interface StoredForge {
  forge: number
  canvas: { width: number; height: number; ppi: number; bleed?: readonly [number, number, number, number] }
  depth: 8 | 16
  color: { rgb: string; linearBlend: boolean }
  layers: unknown[]
  channels: unknown[]
  activeLayerId: string | null
  selection?: Record<string, string> | null
  metadata?: ForgeMetadata
  comps?: readonly unknown[]
  slices?: readonly unknown[]
  [extra: string]: unknown
}

/**
 * A layer's domain as it is stored. An embedded smart object's content is a
 * document, and is stored as one: its own layers, its own tile ids.
 */
export function storedDomain(domain: ForgeLayerDomain): unknown {
  if (domain.type === 'forge.smart' && domain.smart.source.kind === 'embedded') {
    // the content is stored as a document, so the stored domain is not a `ForgeLayerDomain`: ordered as one, written as another
    return orderedDomain({ ...domain, smart: { ...domain.smart, source: { ...domain.smart.source, content: saveForge(domain.smart.source.content) } } } as unknown as ForgeLayerDomain)
  }
  return orderedDomain(domain)
}

export function saveForge(payload: ForgePayload): StoredForge {
  const layers: ForgeLayer[] = []
  walk(payload.tree, (o) => layers.push(o as ForgeLayer))
  return {
    ...(payload.extra ?? {}),
    forge: FORGE_PAYLOAD_SCHEMA,
    canvas: { width: payload.canvas.width, height: payload.canvas.height, ppi: payload.canvas.ppi, ...(hasBleed(payload.canvas.bleed) ? { bleed: payload.canvas.bleed } : {}) },
    depth: payload.depth,
    color: { rgb: payload.color.rgb, linearBlend: payload.color.linearBlend },
    layers: layers.map((o) => ({
      id: o.id,
      parentId: o.parentId,
      order: o.order,
      name: o.name,
      transform: o.transform,
      flags: o.flags,
      metadata: o.metadata,
      references: o.references,
      schema: o.schema,
      domain: storedDomain(o.domain),
    })),
    channels: payload.channels.map((c) => ({ id: c.id, name: c.name, tiles: c.tiles })),
    activeLayerId: payload.activeLayerId,
    selection: payload.selection,
    ...(payload.metadata ? { metadata: payload.metadata } : {}),
    ...(payload.comps && payload.comps.length ? { comps: payload.comps } : {}),
    ...(payload.slices?.length ? { slices: payload.slices } : {}),
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function checkMatrix(raw: unknown): Matrix {
  if (Array.isArray(raw) && raw.length === 6 && raw.every((n) => typeof n === 'number' && Number.isFinite(n))) return raw as unknown as Matrix
  return IDENTITY
}

function checkLayer(raw: unknown): ForgeLayer {
  if (!isObj(raw) || typeof raw.id !== 'string' || typeof raw.order !== 'string') throw new ForgeLoadError('a layer has no id or order')
  const flags = isObj(raw.flags) ? raw.flags : {}
  const layer: CreativeObject<ForgeLayerDomain> = {
    id: raw.id,
    parentId: typeof raw.parentId === 'string' ? raw.parentId : null,
    order: raw.order,
    name: typeof raw.name === 'string' ? raw.name : 'Layer',
    transform: checkMatrix(raw.transform),
    flags: {
      hidden: flags.hidden === true,
      excludeFromExport: flags.excludeFromExport === true,
      locked: flags.locked === true,
      hitTestable: flags.hitTestable !== false,
    },
    metadata: isObj(raw.metadata) ? (raw.metadata as CreativeObject['metadata']) : {},
    references: Array.isArray(raw.references) ? (raw.references as CreativeObject['references']) : [],
    schema: typeof raw.schema === 'number' ? raw.schema : 1,
    domain: checkDomain(raw.domain),
  }
  return layer
}

/**
 * Read a stored document. Throws `ForgeLoadError` for what cannot be read —
 * the Core turns that into "this document is damaged" and leaves the bytes as
 * they are — and repairs only what has one honest repair: a layer whose
 * parent is gone becomes a top-level layer rather than vanishing.
 */
export function loadForge(raw: unknown, storedSchema: number): ForgePayload {
  if (storedSchema > FORGE_PAYLOAD_SCHEMA) throw new ForgeLoadError('written by a newer build')
  if (!isObj(raw)) throw new ForgeLoadError('not a Forge document')
  const canvas = isObj(raw.canvas) ? raw.canvas : null
  if (!canvas || !validSide(canvas.width as number) || !validSide(canvas.height as number)) throw new ForgeLoadError('the canvas size is missing or out of range')
  const slices = checkSlices(raw.slices, { width: canvas.width as number, height: canvas.height as number })
  const depth = raw.depth === 16 ? 16 : raw.depth === 8 ? 8 : null
  if (!depth) throw new ForgeLoadError('unknown bit depth')
  if (!Array.isArray(raw.layers)) throw new ForgeLoadError('no layers')
  const layers = raw.layers.map(checkLayer)
  const ids = new Set(layers.map((l) => l.id))
  if (ids.size !== layers.length) throw new ForgeLoadError('two layers share an id')
  const repaired = layers.map((l) => (l.parentId && !ids.has(l.parentId) ? { ...l, parentId: null } : l))
  let tree: ForgeTree
  try {
    tree = treeFromObjects(repaired) as ForgeTree
  } catch (e) {
    throw new ForgeLoadError(`the layer tree is not a tree: ${(e as Error).message}`)
  }
  const color = isObj(raw.color) ? raw.color : {}
  const extra: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(raw)) if (!KNOWN.has(k)) extra[k] = v
  const activeLayerId = typeof raw.activeLayerId === 'string' && ids.has(raw.activeLayerId) ? raw.activeLayerId : (layers[layers.length - 1]?.id ?? null)
  return {
    canvas: {
      width: canvas.width as number,
      height: canvas.height as number,
      ppi: typeof canvas.ppi === 'number' && canvas.ppi > 0 ? canvas.ppi : 72,
      ...(hasBleed(cleanBleed(canvas.bleed)) ? { bleed: cleanBleed(canvas.bleed) } : {}),
    },
    depth,
    color: { rgb: checkWorkingSpace(color.rgb), linearBlend: color.linearBlend === true },
    tree,
    channels: checkChannels(raw.channels),
    activeLayerId,
    selection: checkSelection(raw.selection),
    ...(isObj(raw.metadata) ? { metadata: checkMetadata(raw.metadata) } : {}),
    ...(checkComps(raw.comps) ? { comps: checkComps(raw.comps) } : {}),
    ...(slices ? { slices } : {}),
    ...(Object.keys(extra).length ? { extra } : {}),
  }
}

// an embedded smart object's content is read the way any document is
setNestedLoader((raw) => loadForge(raw, FORGE_PAYLOAD_SCHEMA))

function checkSelection(raw: unknown): Record<string, string> | null {
  if (!isObj(raw)) return null
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw)) if (typeof v === 'string' && /^\d+,\d+$/.test(k)) out[k] = v
  return out
}

/** Flags a fresh object starts with, for code that builds layers by hand. */
export const FRESH_FLAGS = DEFAULT_FLAGS
