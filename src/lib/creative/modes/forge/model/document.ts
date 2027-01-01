import { createObject, orderBetween } from '../../../object/node'
import { childrenOf, nextOrderIn, treeFromObjects, walk } from '../../../object/tree'
import { DEFAULT_DOCUMENT_COLOR, RGB_WORKING_SPACES, type RgbWorkingSpace } from '../../../services/colorManagement'
import { isBlendMode } from '../../../services/blendModes'
import { IDENTITY as IDENTITY_MATRIX, type Matrix } from '../../../object/transform'
import { EMPTY_RICH, normalizeRich, type RichText, type SpanAttributes, type TextSpan } from '../../../services/richText'
import { cleanCharacterAttributes, cleanParagraphAttributes, cleanTypeStyles } from '../../../services/typeStyles'
import { ADJUSTMENT_KINDS, checkAdjustment, type Adjustment, type AdjustmentKind } from '../adjust/types'
import { checkFilterStack } from '../filters/stack'
import { checkStyles } from '../styles/stack'
import { IDENTITY_H, type Homography } from '../raster/transform'
import { MAX_FEATHER } from '../raster/maskFeather'
import { isValidGeometry } from '../../trace/geometry/path'
import type { PathTextOptions } from '../../trace/geometry/textOnPath'
import { maxValue, tileKey, tilesAcross, uniformTileId, type Depth } from '../raster/tiles'
import type { CreativeReference } from '../../../core/document'
import { readOrigin } from '../../../interop/pictureOrigin'
import { checkFill, type FillSpec } from './fill'
import {
  FORGE_PAYLOAD_SCHEMA,
  isGroupLayer,
  isPixelLayer,
  LAYER_LABELS,
  MAX_CANVAS_SIDE,
  NO_LOCKS,
  type ForgeAdjustmentDomain,
  type ForgeChannel,
  type ForgeFillDomain,
  type ForgeGroupDomain,
  type ForgeShapeDomain,
  type ForgeSmartDomain,
  type ForgeTextDomain,
  type LayerLabel,
  type ShapeSpec,
  type ShapeStroke,
  type TextSpec,
  type SmartSource,
  type SmartSpec,
  type ForgeLayer,
  type ForgeLayerDomain,
  type ForgeMetadata,
  type ForgePayload,
  type ForgePixelDomain,
  type ForgeTree,
  type LayerMask,
  type TileMap,
  type VectorMaskSource,
} from './types'

/**
 * Making, reading and checking Forge documents (28.1).
 */

/**
 * A stored working space, read: one of the four, or sRGB. A build older than
 * 28.10 reads an Adobe RGB or ProPhoto document as sRGB — the same numbers, the
 * wrong meaning — which `forge.md` says; this one never does.
 */
export function checkWorkingSpace(value: unknown): RgbWorkingSpace {
  return RGB_WORKING_SPACES.find((s) => s === value) ?? 'srgb'
}

export type BackgroundFill = 'white' | 'black' | 'transparent' | readonly [number, number, number]

export interface NewDocumentOptions {
  width: number
  height: number
  ppi?: number
  depth?: Depth
  rgb?: RgbWorkingSpace
  background?: BackgroundFill
  /** The background layer's name, in the reader's language. */
  backgroundName?: string
}

export class ForgeLoadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ForgeLoadError'
  }
}

/** A canvas side Forge accepts: a whole number of pixels, at least 1, at most `MAX_CANVAS_SIDE`. */
export function validSide(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= MAX_CANVAS_SIDE
}

/** A layer map with one tile id at every tile the canvas covers. */
export function uniformMap(width: number, height: number, id: string): TileMap {
  const map: Record<string, string> = {}
  const tw = tilesAcross(width)
  const th = tilesAcross(height)
  for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) map[tileKey(tx, ty)] = id
  return map
}

export function backgroundTileId(depth: Depth, fill: BackgroundFill): string | null {
  if (fill === 'transparent') return null
  const max = maxValue(depth)
  const rgb = fill === 'white' ? [1, 1, 1] : fill === 'black' ? [0, 0, 0] : fill
  return uniformTileId(depth, 4, [rgb[0] * max, rgb[1] * max, rgb[2] * max, max])
}

export function pixelDomain(tiles: TileMap = {}): ForgePixelDomain {
  return { type: 'forge.pixel', blend: 'normal', opacity: 1, fill: 1, clip: false, locks: { ...NO_LOCKS }, mask: null, tiles }
}

/** An adjustment layer's domain: a "reveal all" mask, as the reference editors give a new one (28.8). */
export function adjustmentDomain(adjustment: Adjustment, mask: LayerMask | null = newMask(1)): ForgeAdjustmentDomain {
  return { type: 'forge.adjustment', blend: 'normal', opacity: 1, fill: 1, clip: false, locks: { ...NO_LOCKS }, mask, adjustment }
}

/** A fill layer's domain (28.3). */
export function fillDomain(paint: FillSpec): ForgeFillDomain {
  return { type: 'forge.fill', blend: 'normal', opacity: 1, fill: 1, clip: false, locks: { ...NO_LOCKS }, mask: null, paint }
}

/** A shape layer's domain (28.11). */
export function shapeDomain(shape: ShapeSpec): ForgeShapeDomain {
  return { type: 'forge.shape', blend: 'normal', opacity: 1, fill: 1, clip: false, locks: { ...NO_LOCKS }, mask: null, shape }
}

/** A text layer's domain (28.11). */
export function textDomain(text: TextSpec): ForgeTextDomain {
  return { type: 'forge.text', blend: 'normal', opacity: 1, fill: 1, clip: false, locks: { ...NO_LOCKS }, mask: null, text }
}

/** A smart object's domain (28.3). */
export function smartDomain(smart: SmartSpec): ForgeSmartDomain {
  return { type: 'forge.smart', blend: 'normal', opacity: 1, fill: 1, clip: false, locks: { ...NO_LOCKS }, mask: null, smart }
}

export function groupDomain(): ForgeGroupDomain {
  return { type: 'forge.group', blend: 'pass-through', opacity: 1, fill: 1, clip: false, locks: { ...NO_LOCKS }, mask: null, collapsed: false }
}

export function newMask(background: 0 | 1 = 1): LayerMask {
  return { tiles: {}, background, enabled: true, density: 1, feather: 0, linked: true }
}

export function newLayer(name: string, domain: ForgeLayerDomain, order: string, parentId: string | null = null, id?: string): ForgeLayer {
  return createObject<ForgeLayerDomain>({ name, domain, order, parentId, id })
}

/** A new document: one background layer, filled — a white background costs one tile id per tile, and no pixels. */
export function createDocument(options: NewDocumentOptions): ForgePayload {
  const width = Math.round(options.width)
  const height = Math.round(options.height)
  if (!validSide(width) || !validSide(height)) throw new ForgeLoadError(`canvas ${width}×${height} is out of range`)
  const depth = options.depth ?? 8
  const fillId = backgroundTileId(depth, options.background ?? 'white')
  const background = newLayer(options.backgroundName ?? 'Background', pixelDomain(fillId ? uniformMap(width, height, fillId) : {}), orderBetween(null, null))
  return {
    canvas: { width, height, ppi: options.ppi ?? 72 },
    depth,
    color: { rgb: options.rgb ?? DEFAULT_DOCUMENT_COLOR.rgb, linearBlend: false },
    tree: treeFromObjects([background]) as ForgeTree,
    channels: [],
    activeLayerId: background.id,
    selection: null,
  }
}

/* ------------------------------------------------------------------ */
/* Reading the stack                                                   */
/* ------------------------------------------------------------------ */

/** A parent's children, bottom first — the order they are composited in. */
export function childrenBottomUp(tree: ForgeTree, parentId: string | null): ForgeLayer[] {
  return childrenOf(tree, parentId) as ForgeLayer[]
}

/** Every layer, top first, with its depth in the tree: what the layers panel lists. */
export function stackTopDown(tree: ForgeTree): { layer: ForgeLayer; depth: number }[] {
  const out: { layer: ForgeLayer; depth: number }[] = []
  const visit = (parentId: string | null, depth: number) => {
    const kids = childrenBottomUp(tree, parentId)
    for (let i = kids.length - 1; i >= 0; i--) {
      out.push({ layer: kids[i], depth })
      if (isGroupLayer(kids[i])) visit(kids[i].id, depth + 1)
    }
  }
  visit(null, 0)
  return out
}

/** The order key that puts a new layer directly above `belowId` among its siblings (or on top). */
export function orderAbove(tree: ForgeTree, belowId: string | null, parentId: string | null): string {
  const kids = childrenBottomUp(tree, parentId)
  if (!belowId) return nextOrderIn(tree, parentId)
  const i = kids.findIndex((k) => k.id === belowId)
  if (i < 0) return nextOrderIn(tree, parentId)
  const above = kids[i + 1]
  return orderBetween(kids[i].order, above ? above.order : null)
}

/** The content tile ids a layer holds — its pixels and its mask, a smart object's rendition and its embedded content. Uniform ids are values, not storage. */
export function layerTileIds(layer: ForgeLayer, out: Set<string> = new Set()): Set<string> {
  const d = layer.domain
  if (d.type === 'forge.pixel') for (const id of Object.values(d.tiles)) if (id.charCodeAt(0) === 99) out.add(id)
  if (d.type === 'forge.smart') {
    for (const id of Object.values(d.smart.raster)) if (id.charCodeAt(0) === 99) out.add(id)
    if (d.smart.source.kind === 'embedded') documentTileIds(d.smart.source.content, out)
  }
  if (d.mask) for (const id of Object.values(d.mask.tiles)) if (id.charCodeAt(0) === 99) out.add(id)
  if (d.type === 'forge.pixel' || d.type === 'forge.smart') if (d.filters?.mask) for (const id of Object.values(d.filters.mask.tiles)) if (id.charCodeAt(0) === 99) out.add(id)
  return out
}

/** Every content tile a document names: the set a save must have stored. */
export function documentTileIds(payload: ForgePayload, out: Set<string> = new Set()): Set<string> {
  for (const layer of Object.values(payload.tree.objects)) layerTileIds(layer, out)
  for (const channel of payload.channels) for (const id of Object.values(channel.tiles)) if (id.charCodeAt(0) === 99) out.add(id)
  if (payload.selection) for (const id of Object.values(payload.selection)) if (id.charCodeAt(0) === 99) out.add(id)
  return out
}

export function pixelLayers(tree: ForgeTree): ForgeLayer[] {
  const out: ForgeLayer[] = []
  walk(tree, (o) => {
    if (isPixelLayer(o as ForgeLayer)) out.push(o as ForgeLayer)
  })
  return out
}

export function layerCount(tree: ForgeTree): number {
  return Object.keys(tree.objects).length
}

/* ------------------------------------------------------------------ */
/* Checking what was stored                                            */
/* ------------------------------------------------------------------ */

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const unit = (v: unknown, fallback: number) => (isNum(v) ? Math.min(1, Math.max(0, v)) : fallback)

function tileMap(raw: unknown): TileMap {
  if (!isObj(raw)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' && /^\d+,\d+$/.test(k)) out[k] = v
  }
  return out
}

function mask(raw: unknown): LayerMask | null {
  if (!isObj(raw)) return null
  // a vector mask's path, kept only if it is one the geometry core would draw
  const v = isObj(raw.vector) ? raw.vector : null
  const vector: VectorMaskSource | null = v && isValidGeometry(v.geometry) ? { geometry: v.geometry, rule: v.rule === 'evenodd' ? 'evenodd' : 'nonzero', invert: v.invert === true } : null
  return {
    tiles: tileMap(raw.tiles),
    background: raw.background === 0 ? 0 : 1,
    enabled: raw.enabled !== false,
    density: unit(raw.density, 1),
    feather: isNum(raw.feather) ? Math.min(MAX_FEATHER, Math.max(0, raw.feather)) : 0,
    linked: raw.linked !== false,
    ...(vector ? { vector } : {}),
  }
}

function locks(raw: unknown) {
  const r = isObj(raw) ? raw : {}
  return { pixels: r.pixels === true, position: r.position === true, alpha: r.alpha === true }
}

/**
 * Check a layer's domain, keeping what it knows and repairing what it can: a
 * missing number takes its default, an unknown blend mode becomes normal. A
 * domain whose type this build does not know is refused (the caller turns
 * that into a refusal for the document), never dropped — dropping it would
 * lose the layer on the next save.
 */
/**
 * A domain with its optional fields — filters, label, styles — after the rest,
 * in a fixed order. Whoever added them, and in whichever order, the stored form
 * is the same bytes: save, load, save is the identity (25.8).
 */
export function orderedDomain<T extends ForgeLayerDomain>(domain: T): T {
  const { filters, label, styles, ...rest } = domain as T & { filters?: unknown; label?: unknown; styles?: unknown }
  return { ...rest, ...(filters ? { filters } : {}), ...(label ? { label } : {}), ...(styles ? { styles } : {}) } as unknown as T
}

/** Numbers a stored shape or text carries are finite and in a range a drawing can use; what is not is mended, not trusted. */
const bounded = (v: unknown, fallback: number, lo = -1e7, hi = 1e7): number => (isNum(v) ? Math.min(hi, Math.max(lo, v)) : fallback)

function checkStroke(raw: unknown): ShapeStroke | null {
  if (!isObj(raw)) return null
  const paint = checkFill(raw.paint)
  const s = isObj(raw.style) ? raw.style : {}
  if (!paint) return null
  return {
    paint,
    style: {
      width: bounded(s.width, 1, 0, 100000),
      cap: s.cap === 'round' || s.cap === 'square' ? s.cap : 'butt',
      join: s.join === 'round' || s.join === 'bevel' ? s.join : 'miter',
      miterLimit: bounded(s.miterLimit, 4, 1, 100),
      dash: Array.isArray(s.dash) ? s.dash.filter((v): v is number => isNum(v) && v >= 0).slice(0, 16) : [],
      dashOffset: bounded(s.dashOffset, 0),
    },
    ...(raw.align === 'inside' || raw.align === 'outside' ? { align: raw.align } : {}),
  }
}

function checkMatrix(raw: unknown): Matrix {
  return Array.isArray(raw) && raw.length === 6 && raw.every(isNum) ? (raw.map((v) => bounded(v, 0)) as unknown as Matrix) : IDENTITY_MATRIX
}

/** A shape layer's definition, read: the geometry must be one, or the layer is refused whole — a drawing is not guessed. */
export function checkShape(raw: unknown): ShapeSpec {
  if (!isObj(raw)) throw new ForgeLoadError('a shape layer has no shape')
  if (!isValidGeometry(raw.geometry)) throw new ForgeLoadError('a shape layer holds a path that is not one')
  return {
    geometry: raw.geometry,
    rule: raw.rule === 'evenodd' ? 'evenodd' : 'nonzero',
    fill: raw.fill === null || raw.fill === undefined ? null : checkFill(raw.fill),
    stroke: checkStroke(raw.stroke),
    matrix: checkMatrix(raw.matrix),
  }
}

/** Rich text, read: spans of text with attributes the shared cleaners keep, and the invariants the model needs restored. */
function checkRich(raw: unknown): RichText {
  if (!Array.isArray(raw)) return EMPTY_RICH
  const spans: TextSpan[] = []
  let length = 0
  for (const s of raw) {
    if (!isObj(s) || typeof s.insert !== 'string') continue
    length += s.insert.length
    if (length > 200000) break
    const a = isObj(s.attributes) ? s.attributes : null
    const attributes: SpanAttributes | undefined = a
      ? {
          ...cleanCharacterAttributes(a),
          ...(typeof a.cs === 'string' ? { cs: a.cs } : {}),
          ...(typeof a.ps === 'string' ? { ps: a.ps } : {}),
          ...(isObj(a.p) ? { p: cleanParagraphAttributes(a.p) } : {}),
        }
      : undefined
    spans.push(attributes && Object.keys(attributes).length ? { insert: s.insert, attributes } : { insert: s.insert })
  }
  return spans.length ? normalizeRich(spans) : EMPTY_RICH
}

/** What a text runs along, read; a path that is not one leaves the text a point's. */
function checkTextPath(raw: unknown): PathTextOptions | null {
  if (!isObj(raw) || !isValidGeometry(raw.geometry) || !raw.geometry.subpaths.length) return null
  const aligns = ['baseline', 'ascender', 'descender', 'center'] as const
  return {
    geometry: raw.geometry,
    start: bounded(raw.start, 0, 0, 1),
    end: bounded(raw.end, 1, 0, 1),
    align: aligns.find((a) => a === raw.align) ?? 'baseline',
    flip: raw.flip === true,
    spacing: bounded(raw.spacing, 0, -10000, 10000),
    offset: bounded(raw.offset, 0, -10000, 10000),
  }
}

/** A text layer's definition, read. */
export function checkText(raw: unknown): TextSpec {
  if (!isObj(raw)) throw new ForgeLoadError('a text layer has no text')
  const paint = checkFill(raw.paint) ?? { kind: 'solid', color: '#000000', alpha: 1 }
  const path = raw.mode === 'path' ? checkTextPath(raw.path) : null
  return {
    content: checkRich(raw.content),
    mode: path ? 'path' : raw.mode === 'area' ? 'area' : 'point',
    ...(path ? { path } : {}),
    width: bounded(raw.width, 0, 0, 1e6),
    height: bounded(raw.height, 0, 0, 1e6),
    x: bounded(raw.x, 0),
    y: bounded(raw.y, 0),
    rotation: bounded(raw.rotation, 0, -3600, 3600),
    paint,
    ...(raw.styles ? { styles: cleanTypeStyles(raw.styles) } : {}),
  }
}

export function checkDomain(raw: unknown): ForgeLayerDomain {
  return orderedDomain(checkDomainUnordered(raw))
}

function checkDomainUnordered(raw: unknown): ForgeLayerDomain {
  if (!isObj(raw)) throw new ForgeLoadError('a layer has no domain')
  const styles = checkStyles(raw.styles)
  const common = {
    opacity: unit(raw.opacity, 1),
    fill: unit(raw.fill, 1),
    clip: raw.clip === true,
    locks: locks(raw.locks),
    mask: mask(raw.mask),
    ...(LAYER_LABELS.includes(raw.label as LayerLabel) ? { label: raw.label as LayerLabel } : {}),
    ...(styles && styles.effects.length ? { styles } : {}),
  }
  if (raw.type === 'forge.pixel') {
    const filters = checkFilterStack(raw.filters, mask)
    return { type: 'forge.pixel', blend: isBlendMode(raw.blend) ? raw.blend : 'normal', ...common, tiles: tileMap(raw.tiles), ...(filters ? { filters } : {}) }
  }
  if (raw.type === 'forge.group') {
    const blend = raw.blend === 'pass-through' || isBlendMode(raw.blend) ? raw.blend : 'pass-through'
    return { type: 'forge.group', blend, ...common, collapsed: raw.collapsed === true }
  }
  if (raw.type === 'forge.adjustment') {
    // one this build has not heard of is refused, as an unknown layer type is, and left as it is
    // in storage: checkAdjustment's default would quietly turn it into Levels on the next save
    const kind = isObj(raw.adjustment) ? raw.adjustment.kind : undefined
    if (!ADJUSTMENT_KINDS.includes(kind as AdjustmentKind)) throw new ForgeLoadError(`an adjustment of a kind this build does not know: ${String(kind)}`)
    return { type: 'forge.adjustment', blend: isBlendMode(raw.blend) ? raw.blend : 'normal', ...common, adjustment: checkAdjustment(raw.adjustment) }
  }
  if (raw.type === 'forge.fill') {
    const paint = checkFill(raw.paint)
    if (!paint) throw new ForgeLoadError('a fill layer of a kind this build does not know')
    return { type: 'forge.fill', blend: isBlendMode(raw.blend) ? raw.blend : 'normal', ...common, paint }
  }
  if (raw.type === 'forge.shape') return { type: 'forge.shape', blend: isBlendMode(raw.blend) ? raw.blend : 'normal', ...common, shape: checkShape(raw.shape) }
  if (raw.type === 'forge.text') return { type: 'forge.text', blend: isBlendMode(raw.blend) ? raw.blend : 'normal', ...common, text: checkText(raw.text) }
  if (raw.type === 'forge.smart') {
    const filters = checkFilterStack(raw.filters, mask)
    return { type: 'forge.smart', blend: isBlendMode(raw.blend) ? raw.blend : 'normal', ...common, smart: checkSmart(raw.smart), ...(filters ? { filters } : {}) }
  }
  throw new ForgeLoadError(`unknown layer type ${String(raw.type)}`)
}

/**
 * How an embedded smart object's content is read: it is a document, so it is
 * read as one. The loader is `loadForge`, handed in by `serialize.ts` (which
 * imports this module, so it cannot be imported here).
 */
let loadNested: ((raw: unknown) => ForgePayload) | null = null
export function setNestedLoader(fn: (raw: unknown) => ForgePayload): void {
  loadNested = fn
}

function reference(raw: unknown): CreativeReference {
  if (!isObj(raw) || typeof raw.id !== 'string' || !isObj(raw.target)) throw new ForgeLoadError('a smart object has a link with no target')
  const t = raw.target
  let target: CreativeReference['target']
  if (t.type === 'document' && typeof t.documentId === 'string') target = { type: 'document', documentId: t.documentId }
  else if (t.type === 'asset' && typeof t.assetId === 'string') target = { type: 'asset', assetId: t.assetId }
  else throw new ForgeLoadError('a smart object links to something this build does not know')
  return { id: raw.id, target, seenAt: isNum(raw.seenAt) ? raw.seenAt : 0, mode: raw.mode === 'flattened' ? 'flattened' : 'link' }
}

/** The conversions a link recorded (28.14): a few pairs of names, each checked; what is not one is left out. */
function convertedOf(raw: unknown): { converted?: { from: string; to: string }[] } {
  if (!Array.isArray(raw)) return {}
  const out = raw
    .filter(isObj)
    .filter((c) => typeof c.from === 'string' && typeof c.to === 'string')
    .slice(0, 8)
    .map((c) => ({ from: (c.from as string).slice(0, 80), to: (c.to as string).slice(0, 80) }))
  return out.length ? { converted: out } : {}
}

function matrix9(raw: unknown): Homography {
  return Array.isArray(raw) && raw.length === 9 && raw.every(isNum) ? (raw as unknown as Homography) : IDENTITY_H
}

function checkSmart(raw: unknown): SmartSpec {
  if (!isObj(raw) || !isObj(raw.source)) throw new ForgeLoadError('a smart object has no source')
  const src = raw.source
  let source: SmartSource
  if (src.kind === 'embedded') {
    if (!loadNested) throw new ForgeLoadError('smart objects cannot be read here')
    source = { kind: 'embedded', name: typeof src.name === 'string' ? src.name.slice(0, 500) : 'Smart object', content: loadNested(src.content) }
  } else if (src.kind === 'linked') {
    source = {
      kind: 'linked',
      ref: reference(src.ref),
      documentKind: typeof src.documentKind === 'string' ? src.documentKind.slice(0, 80) : 'asset',
      title: typeof src.title === 'string' ? src.title.slice(0, 500) : '',
      resolution: isNum(src.resolution) && src.resolution > 0 ? src.resolution : 1,
      ...convertedOf(src.converted),
    }
  } else throw new ForgeLoadError(`a smart object of a kind this build does not know: ${String(src.kind)}`)
  const side = (v: unknown) => (isNum(v) && v >= 1 && v <= MAX_CANVAS_SIDE * 4 ? Math.round(v) : 1)
  return {
    source,
    raster: tileMap(raw.raster),
    width: side(raw.width),
    height: side(raw.height),
    matrix: matrix9(raw.matrix),
    ...(raw.dirty === true ? { dirty: true } : {}),
  }
}

export function checkChannels(raw: unknown): ForgeChannel[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter(isObj)
    .filter((c) => typeof c.id === 'string')
    .map((c) => ({ id: c.id as string, name: typeof c.name === 'string' ? c.name : 'Alpha', tiles: tileMap(c.tiles) }))
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
const optStr = (v: unknown, max: number) => (typeof v === 'string' && v ? v.slice(0, max) : undefined)
const finite = (v: unknown, lo: number, hi: number) => (isNum(v) && v >= lo && v <= hi ? v : undefined)

/** The largest EXIF block or XMP packet a document keeps: a photograph's are tens of kilobytes. */
export const MAX_METADATA_BLOCK = 1 << 20

/** Metadata read back from a document: every field checked, what is wrong left out. */
export function checkMetadata(raw: Record<string, unknown>): ForgeMetadata {
  const out: ForgeMetadata = {
    title: str(raw.title, 2000),
    creator: str(raw.creator, 2000),
    copyright: str(raw.copyright, 2000),
    description: str(raw.description, 20000),
    keywords: Array.isArray(raw.keywords) ? raw.keywords.filter((k): k is string => typeof k === 'string' && !!k).slice(0, 500).map((k) => k.slice(0, 200)) : [],
  }
  const camera = optStr(raw.camera, 200)
  if (camera) out.camera = camera
  const lens = optStr(raw.lens, 200)
  if (lens) out.lens = lens
  if (isObj(raw.exposure)) {
    const e = raw.exposure
    const exposure: NonNullable<ForgeMetadata['exposure']> = {}
    const time = finite(e.time, 0, 1e5)
    const fNumber = finite(e.fNumber, 0, 1e3)
    const iso = finite(e.iso, 0, 1e7)
    const focalLength = finite(e.focalLength, 0, 1e5)
    if (time !== undefined) exposure.time = time
    if (fNumber !== undefined) exposure.fNumber = fNumber
    if (iso !== undefined) exposure.iso = iso
    if (focalLength !== undefined) exposure.focalLength = focalLength
    if (Object.keys(exposure).length) out.exposure = exposure
  }
  const taken = optStr(raw.taken, 40)
  if (taken && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(taken)) out.taken = taken.slice(0, 19)
  if (isObj(raw.location)) {
    const lat = finite(raw.location.lat, -90, 90)
    const lon = finite(raw.location.lon, -180, 180)
    const alt = finite(raw.location.alt, -1e5, 1e6)
    if (lat !== undefined && lon !== undefined) out.location = { lat, lon, ...(alt !== undefined ? { alt } : {}) }
  }
  const software = optStr(raw.software, 200)
  if (software) out.software = software
  if (typeof raw.exif === 'string' && raw.exif.length <= MAX_METADATA_BLOCK && /^[A-Za-z0-9+/]*={0,2}$/.test(raw.exif)) out.exif = raw.exif
  if (typeof raw.xmp === 'string' && raw.xmp.length <= MAX_METADATA_BLOCK) out.xmp = raw.xmp
  if (isObj(raw.source) && typeof raw.source.name === 'string' && typeof raw.source.format === 'string') {
    const bits = finite(raw.source.bits, 1, 32)
    const profile = optStr(raw.source.profile, 200)
    out.source = { name: raw.source.name.slice(0, 500), format: raw.source.format.slice(0, 40), ...(bits !== undefined ? { bits } : {}), ...(profile ? { profile } : {}) }
  }
  const from = readOrigin(raw.from)
  if (from) out.from = from
  return out
}

export { FORGE_PAYLOAD_SCHEMA }
