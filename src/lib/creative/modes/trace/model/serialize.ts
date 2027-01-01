import { DEFAULT_FLAGS, firstOrder, orderBetween, type CreativeObject } from '../../../object/node'
import { cleanCharacterAttributes, cleanParagraphAttributes, cleanTypeStyles, type TypeStyles } from '../../../services/typeStyles'
import { normalizeRich } from '../../../services/richText'
import { COLOR_MODES, type DocumentColor } from '../../../services/colorManagement'
import { RENDERING_INTENTS } from '../../../services/icc'
import { bindDocument } from './patch'
import { migrateObjects, objectVersions } from '../../../object/objectVersion'
import { treeFromObjects, walk } from '../../../object/tree'
import type { Matrix } from '../../../object/transform'
import { isValidGeometry } from '../geometry/path'
import { isValidAppearance } from './appearance'
import { isValidShape, shapeGeometry } from '../geometry/shapes'
import { BOOLEAN_OPS } from '../geometry/boolean'
import { artboard, DEFAULT_ARTBOARD, emptyPayload, layerObject, LAYER_COLORS } from './document'
import {
  DEFAULT_SETTINGS,
  TRACE_PAYLOAD_SCHEMA,
  type Artboard,
  type TraceDomain,
  type TraceObject,
  type TracePattern,
  type GraphicStyle,
  type TracePayload,
  type TraceSettings,
  type TraceTree,
  type TextDomain,
  type ImageDomain,
  type InstanceDomain,
  type SymbolOverride,
  type TraceSymbol,
  type MainPlace,
  type TraceGuide,
  type GridSettings,
  type BlendMode,
  type EffectOverride,
  type ItemOverride,
  type StrokeProps,
  type ComponentProperty,
  type ComponentPropertyValue,
  type VariantOf,
  BLEND_MODES,
  COMPONENT_PROPERTY_KINDS,
  GUIDE_COLORS,
} from './types'

/**
 * Saving and loading a Trace document (26.1).
 *
 * ## The stored form
 *
 * ```
 * { revision, settings, artboards, objects: [ …in paint order… ], …unknown }
 * ```
 *
 * Objects are written **in paint order**, not in whatever order the object map
 * happens to hold them. The 25.8 round-trip harness requires save → load →
 * save to produce identical bytes, and a map's insertion order after a load is
 * the order the loader inserted in, not the order the first save wrote.
 *
 * ## Reading is strict about shape and generous about content
 *
 * A geometry that is not a multiple of six numbers, a transform with a `NaN`
 * in it, an appearance with no items array — these are refused with a message
 * that names the object, because painting them paints garbage and saving them
 * back writes the garbage out again. Fields this build does not know, and
 * object types it does not know, are *kept*: they ride through load and save
 * untouched, so a colleague on last week's deploy cannot strip this week's
 * work (25.4).
 *
 * A document whose hierarchy is damaged — an object naming a parent that is
 * not there, a non-layer at the top — is repaired rather than refused, and
 * the repair is reported. The alternative is a document nobody can open to
 * fix, which is worse than one that opens with a sentence explaining what
 * moved.
 */

export class TraceLoadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TraceLoadError'
  }
}

export const TRACE_OBJECT_TYPES = ['trace.layer', 'trace.group', 'trace.path', 'trace.text', 'trace.instance', 'trace.image'] as const

let versionsRegistered = false

/** Declare the per-object schema versions this build writes (25.4). */
export function registerTraceObjectVersions(): void {
  if (versionsRegistered && objectVersions.currentVersion('trace.path') !== undefined) return
  versionsRegistered = true
  for (const type of TRACE_OBJECT_TYPES) objectVersions.register(type, 1)
}

interface StoredTrace {
  revision: number
  settings: TraceSettings
  artboards: Artboard[]
  objects: unknown[]
  [key: string]: unknown
}

const KNOWN_TOP_LEVEL = new Set(['revision', 'settings', 'artboards', 'objects', 'patterns', 'styles', 'typeStyles', 'symbols', 'guides'])

/** What the loader had to change to make a damaged document openable. */
export interface LoadReport {
  repairedOrphans: string[]
  wrappedTopLevel: string[]
  unknownTypes: string[]
}

let lastReport: LoadReport = { repairedOrphans: [], wrappedTopLevel: [], unknownTypes: [] }

/** The report for the most recent load, for the status bar's health slot. */
export function lastLoadReport(): LoadReport {
  return lastReport
}

function isMatrix(value: unknown): value is Matrix {
  return Array.isArray(value) && value.length === 6 && value.every((v) => typeof v === 'number' && Number.isFinite(v))
}

function checkObject(raw: unknown, index: number): TraceObject {
  if (!raw || typeof raw !== 'object') throw new TraceLoadError(`object #${index} is not an object`)
  const o = raw as Partial<CreativeObject<TraceDomain>> & Record<string, unknown>
  if (typeof o.id !== 'string' || !o.id) throw new TraceLoadError(`object #${index} has no id`)
  if (o.parentId !== null && typeof o.parentId !== 'string') {
    throw new TraceLoadError(`object ${o.id} has an invalid parent`)
  }
  if (typeof o.order !== 'string' || !o.order) throw new TraceLoadError(`object ${o.id} has no order key`)
  if (!isMatrix(o.transform)) throw new TraceLoadError(`object ${o.id} has an invalid transform`)
  if (!o.domain || typeof o.domain !== 'object' || typeof (o.domain as { type?: unknown }).type !== 'string') {
    throw new TraceLoadError(`object ${o.id} has no domain type`)
  }
  let domain = o.domain as TraceDomain
  if (domain.type === 'trace.path' && 'shape' in domain && domain.shape !== undefined) {
    // live shape parameters this build cannot read are dropped, not fatal: the
    // geometry they made is still there, and the path is still a path
    if (isValidShape(domain.shape)) domain = { ...domain, geometry: shapeGeometry(domain.shape) }
    else {
      const { shape: _dropped, ...rest } = domain
      domain = rest as TraceDomain
    }
  }
  if (domain.type === 'trace.group' && domain.boolean !== undefined && !BOOLEAN_OPS.includes(domain.boolean)) {
    const { boolean: _dropped, ...rest } = domain
    domain = rest as TraceDomain
  }
  if (domain.type === 'trace.path') {
    if (!isValidGeometry(domain.geometry)) throw new TraceLoadError(`path ${o.id} has malformed geometry`)
    if (domain.fillRule !== 'nonzero' && domain.fillRule !== 'evenodd') {
      throw new TraceLoadError(`path ${o.id} has an unknown fill rule`)
    }
    if (!isValidAppearance(domain.appearance)) throw new TraceLoadError(`path ${o.id} has a malformed appearance`)
  }
  if (domain.type === 'trace.group' && domain.appearance !== null && !isValidAppearance(domain.appearance)) {
    throw new TraceLoadError(`group ${o.id} has a malformed appearance`)
  }
  if (domain.type === 'trace.text') domain = checkText(o.id, domain)
  if (domain.type === 'trace.instance') domain = checkInstance(o.id, domain)
  if (domain.type === 'trace.image') domain = checkImage(o.id, domain)
  // clipping and masks (26.7): malformed flags are dropped, not fatal — the
  // group and its children are still there, drawn unclipped
  if (domain.type === 'trace.group') {
    const g = domain as Partial<Extract<TraceDomain, { type: 'trace.group' }>> & { type: 'trace.group' }
    if (g.clip !== undefined && typeof g.clip !== 'boolean') {
      const { clip: _dropped, ...rest } = g
      domain = rest as TraceDomain
    }
    const m = (domain as { mask?: unknown }).mask as Record<string, unknown> | undefined
    if (m !== undefined && (!m || typeof m !== 'object' || typeof m.invert !== 'boolean' || typeof m.clip !== 'boolean' || typeof m.linked !== 'boolean')) {
      const { mask: _dropped, ...rest } = domain as { mask?: unknown } & TraceDomain
      domain = rest as TraceDomain
    }
  }
  return {
    ...(o as TraceObject),
    domain,
    name: typeof o.name === 'string' ? o.name : '',
    flags: { ...DEFAULT_FLAGS, ...(o.flags ?? {}) },
    metadata: o.metadata && typeof o.metadata === 'object' ? o.metadata : {},
    references: Array.isArray(o.references) ? o.references : [],
    schema: typeof o.schema === 'number' ? o.schema : 1,
  }
}

function checkArtboards(raw: unknown): Artboard[] {
  if (!Array.isArray(raw)) return [artboard({ name: 'Artboard 1', ...DEFAULT_ARTBOARD })]
  const out: Artboard[] = []
  for (const a of raw) {
    if (!a || typeof a !== 'object') continue
    const b = a as Partial<Artboard>
    if (typeof b.id !== 'string' || ![b.x, b.y, b.width, b.height].every((v) => typeof v === 'number' && Number.isFinite(v))) {
      throw new TraceLoadError('an artboard has invalid dimensions')
    }
    const { slug: _slug, ...rest } = b as Artboard
    out.push({
      ...rest,
      name: typeof b.name === 'string' ? b.name : '',
      order: typeof b.order === 'string' && b.order ? b.order : firstOrder(),
      bleed: margins(b.bleed) ?? [0, 0, 0, 0],
      ...(margins(b.slug) ? { slug: margins(b.slug)! } : {}),
    })
  }
  return out
}

/** Four finite, non-negative margins, or undefined. */
function margins(raw: unknown): [number, number, number, number] | undefined {
  if (!Array.isArray(raw) || raw.length !== 4) return undefined
  if (!raw.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)) return undefined
  return raw as [number, number, number, number]
}

/**
 * Guides (26.10): one that is not a position on an axis is dropped — a guide
 * is a working aid, and a malformed one must not cost the drawing. One on an
 * artboard the document no longer has becomes a document guide.
 */
function checkGuides(raw: unknown, artboards: readonly Artboard[]): TraceGuide[] {
  if (!Array.isArray(raw)) return []
  const boards = new Set(artboards.map((a) => a.id))
  const out: TraceGuide[] = []
  for (const g of raw) {
    const v = g as Partial<TraceGuide> | null
    if (!v || typeof v.id !== 'string' || (v.axis !== 'x' && v.axis !== 'y') || typeof v.at !== 'number' || !Number.isFinite(v.at)) continue
    out.push({
      id: v.id,
      axis: v.axis,
      at: v.at,
      artboardId: typeof v.artboardId === 'string' && boards.has(v.artboardId) ? v.artboardId : null,
      locked: v.locked === true,
      color: typeof v.color === 'string' && /^#[0-9a-f]{6}$/i.test(v.color) ? v.color : GUIDE_COLORS[0],
    })
  }
  return out
}

/** The grid, when it is one this build can draw; otherwise the default applies. */
/**
 * The document's colour (26.11). A part that is malformed falls back to its
 * default rather than failing the drawing; a profile reference keeps its name
 * so a missing profile can be named.
 */
function checkColor(raw: unknown): DocumentColor | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const c = raw as Partial<DocumentColor>
  const ref = (r: unknown) =>
    r && typeof r === 'object' && typeof (r as { id?: unknown }).id === 'string' && typeof (r as { name?: unknown }).name === 'string'
      ? { id: (r as { id: string }).id, name: (r as { name: string }).name }
      : null
  return {
    mode: COLOR_MODES.includes(c.mode as DocumentColor['mode']) ? (c.mode as DocumentColor['mode']) : 'rgb',
    rgb: c.rgb === 'display-p3' ? 'display-p3' : 'srgb',
    cmyk: ref(c.cmyk),
    gray: ref(c.gray),
    intent: RENDERING_INTENTS.includes(c.intent as DocumentColor['intent']) ? (c.intent as DocumentColor['intent']) : 'relative',
    bpc: c.bpc !== false,
  }
}

function checkGrid(raw: unknown): GridSettings | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const g = raw as Partial<GridSettings>
  if ((g.kind !== 'rect' && g.kind !== 'iso') || !(Number(g.spacing) > 0) || !Number.isInteger(g.subdivisions) || (g.subdivisions as number) < 1) return undefined
  return { kind: g.kind, spacing: Number(g.spacing), subdivisions: g.subdivisions as number }
}

/**
 * A text object (26.8). Malformed attributes are dropped — the words are the
 * document, and a style this build cannot read must not cost them; a missing
 * frame or path demotes the text to point text rather than losing it.
 */
function checkText(id: string, raw: TextDomain): TextDomain {
  const d = raw as Partial<TextDomain> & { type: 'trace.text' }
  if (!isContent(d.content)) throw new TraceLoadError(`text ${id} has malformed content`)
  if (!isValidAppearance(d.appearance)) throw new TraceLoadError(`text ${id} has a malformed appearance`)
  const content = cleanContent(d.content)
  const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
  let kind: TextDomain['kind'] = d.kind === 'area' || d.kind === 'path' ? d.kind : 'point'
  const frame = d.frame && finite(d.frame.width) && finite(d.frame.height) && d.frame.width > 0 && d.frame.height > 0 ? { width: d.frame.width, height: d.frame.height } : undefined
  const p = d.path
  const path =
    p && isValidGeometry(p.geometry) && finite(p.start) && finite(p.end) && finite(p.spacing) && finite(p.offset)
      ? {
          geometry: p.geometry,
          start: Math.min(1, Math.max(0, p.start)),
          end: Math.min(1, Math.max(0, p.end)),
          align: (['baseline', 'ascender', 'descender', 'center'] as const).includes(p.align) ? p.align : ('baseline' as const),
          flip: p.flip === true,
          spacing: p.spacing,
          offset: p.offset,
        }
      : undefined
  if ((kind === 'area' && !frame) || (kind === 'path' && !path)) kind = 'point'
  return {
    type: 'trace.text',
    kind,
    content,
    appearance: d.appearance as TextDomain['appearance'],
    ...(kind === 'area' && frame ? { frame } : {}),
    ...(kind === 'path' && path ? { path } : {}),
  }
}

function cleanContent(content: readonly unknown[]): TextDomain['content'] {
  return normalizeRich(
    content.map((raw) => {
      const s = raw as { insert: string; attributes?: unknown }
      const a = (s.attributes ?? {}) as Record<string, unknown>
      const attributes = {
        ...cleanCharacterAttributes(a),
        ...(typeof a.cs === 'string' ? { cs: a.cs } : {}),
        ...(typeof a.ps === 'string' ? { ps: a.ps } : {}),
        ...(a.p && typeof a.p === 'object' ? { p: cleanParagraphAttributes(a.p) } : {}),
      }
      return Object.keys(attributes).length ? { insert: s.insert, attributes } : { insert: s.insert }
    }),
  )
}

function isContent(value: unknown): value is unknown[] {
  return Array.isArray(value) && value.every((s) => !!s && typeof s === 'object' && typeof (s as { insert?: unknown }).insert === 'string')
}

function isPaint(value: unknown): boolean {
  return !!value && typeof value === 'object' && typeof (value as { type?: unknown }).type === 'string'
}

/**
 * A placed image (26.12). One that points at no bytes, or has no size, is
 * refused by name; fills or strokes an image cannot have are dropped.
 */
function checkImage(id: string, raw: ImageDomain): ImageDomain {
  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
  const s = raw.source as Partial<ImageDomain['source']> | undefined
  const blobId = s && typeof s.blobId === 'string' && s.blobId ? s.blobId : null
  if (!blobId) throw new TraceLoadError(`image ${id} points at no image`)
  if (!finite(raw.width) || !finite(raw.height) || !finite(raw.pixelWidth) || !finite(raw.pixelHeight)) throw new TraceLoadError(`image ${id} has no size`)
  if (!isValidAppearance(raw.appearance)) throw new TraceLoadError(`image ${id} has a malformed appearance`)
  const linked = s!.kind === 'linked' && typeof (s as { assetId?: unknown }).assetId === 'string' && Number.isInteger((s as { version?: unknown }).version)
  return {
    type: 'trace.image',
    source: linked ? { kind: 'linked', assetId: (s as { assetId: string }).assetId, version: (s as { version: number }).version, blobId } : { kind: 'embedded', blobId },
    fileName: typeof raw.fileName === 'string' ? raw.fileName : '',
    mimeType: typeof raw.mimeType === 'string' ? raw.mimeType : 'application/octet-stream',
    pixelWidth: raw.pixelWidth,
    pixelHeight: raw.pixelHeight,
    width: raw.width,
    height: raw.height,
    appearance: { ...raw.appearance, items: [] },
  }
}

/**
 * What was read, in the order the stored value had its fields: a save, a
 * load and a save again write the same bytes (25.8) whatever order the
 * fields were set in.
 */
function inStoredOrder<T extends object>(raw: unknown, read: T): T {
  if (!raw || typeof raw !== 'object') return read
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(raw)) if (k in read) out[k] = (read as Record<string, unknown>)[k]
  return out as T
}

const finiteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const unit = (v: unknown): v is number => finiteNumber(v) && v >= 0 && v <= 1
const BLENDS = new Set<string>(BLEND_MODES)

/** A stroke's weight and style as an instance changes them (37.11): each field this build can draw, the rest dropped. */
function checkStrokeOverride(raw: unknown): Partial<StrokeProps> | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const out: Partial<StrokeProps> = {}
  if (finiteNumber(r.width) && r.width >= 0) out.width = r.width
  if (r.align === 'center' || r.align === 'inside' || r.align === 'outside') out.align = r.align
  if (r.cap === 'butt' || r.cap === 'round' || r.cap === 'square') out.cap = r.cap
  if (r.join === 'miter' || r.join === 'round' || r.join === 'bevel') out.join = r.join
  if (finiteNumber(r.miterLimit) && r.miterLimit >= 1) out.miterLimit = r.miterLimit
  if (Array.isArray(r.dash) && r.dash.every((v) => finiteNumber(v) && v >= 0)) out.dash = r.dash as number[]
  if (finiteNumber(r.dashOffset)) out.dashOffset = r.dashOffset
  if (r.dashAlign === 'exact' || r.dashAlign === 'corners') out.dashAlign = r.dashAlign
  if (Array.isArray(r.profile) && r.profile.every((p) => !!p && finiteNumber((p as { at?: unknown }).at) && finiteNumber((p as { width?: unknown }).width))) {
    out.profile = r.profile as StrokeProps['profile']
  }
  return Object.keys(out).length ? inStoredOrder(raw, out) : undefined
}

/** What an instance changes of one fill or stroke (37.11). */
function checkItemOverride(raw: unknown): ItemOverride | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const out: ItemOverride = {}
  if (isPaint(r.paint)) out.paint = r.paint as ItemOverride['paint']
  if (unit(r.opacity)) out.opacity = r.opacity
  if (BLENDS.has(r.blend as string)) out.blend = r.blend as BlendMode
  if (typeof r.visible === 'boolean') out.visible = r.visible
  if (typeof r.overprint === 'boolean') out.overprint = r.overprint
  const stroke = checkStrokeOverride(r.stroke)
  if (stroke) out.stroke = stroke
  return Object.keys(out).length ? inStoredOrder(raw, out) : undefined
}

/** What an instance changes of one effect (37.11): settings by name, never its id or kind; applied only where the effect has them, of their kind. */
function checkEffectOverride(raw: unknown): EffectOverride | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'id' || k === 'type') continue
    if (typeof v === 'boolean' || typeof v === 'string' || finiteNumber(v) || (!!v && typeof v === 'object')) out[k] = v
  }
  return Object.keys(out).length ? out : undefined
}

/** A map of checked values by id, or undefined when none is left. */
function checkedMap<T>(raw: unknown, check: (v: unknown) => T | undefined): Record<string, T> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: Record<string, T> = {}
  for (const [k, v] of Object.entries(raw)) {
    const checked = k ? check(v) : undefined
    if (checked !== undefined) out[k] = checked
  }
  return Object.keys(out).length ? out : undefined
}

/**
 * A symbol instance (26.9). An instance that names no symbol is refused by
 * name; an override this build cannot read is dropped — it is a change to one
 * property of one object, and the instance still shows its symbol. 37.11's
 * overrides — items, effects, words, opacity, blend, type — are read the same
 * way, field by field.
 */
function checkInstance(id: string, raw: InstanceDomain): InstanceDomain {
  if (typeof raw.symbolId !== 'string' || !raw.symbolId) throw new TraceLoadError(`instance ${id} names no symbol`)
  const overrides: Record<string, SymbolOverride> = {}
  if (raw.overrides && typeof raw.overrides === 'object') {
    for (const [path, value] of Object.entries(raw.overrides)) {
      if (!path || !value || typeof value !== 'object') continue
      const v = value as Record<string, unknown>
      const o: SymbolOverride = {}
      if (typeof v.hidden === 'boolean') o.hidden = v.hidden
      if (isPaint(v.fill)) o.fill = v.fill as SymbolOverride['fill']
      if (isPaint(v.stroke)) o.stroke = v.stroke as SymbolOverride['stroke']
      if (isContent(v.content)) o.content = cleanContent(v.content)
      if (typeof v.words === 'string') o.words = v.words
      if (unit(v.opacity)) o.opacity = v.opacity
      if (BLENDS.has(v.blend as string)) o.blend = v.blend as BlendMode
      const items = checkedMap(v.items, checkItemOverride)
      if (items) o.items = items
      const effects = checkedMap(v.effects, checkEffectOverride)
      if (effects) o.effects = effects
      const character = v.character && typeof v.character === 'object' ? cleanCharacterAttributes(v.character) : {}
      if (Object.keys(character).length) o.character = inStoredOrder(v.character, character)
      const paragraph = v.paragraph && typeof v.paragraph === 'object' ? cleanParagraphAttributes(v.paragraph) : {}
      if (Object.keys(paragraph).length) o.paragraph = inStoredOrder(v.paragraph, paragraph)
      if (typeof v.swap === 'string' && v.swap) o.swap = v.swap
      if (Object.keys(o).length) overrides[path] = inStoredOrder(v, o)
    }
  }
  const { overrides: _raw, properties: rawProperties, ...rest } = raw
  // 37.12: what it gives its component's properties — a value one can have, or nothing
  const properties: Record<string, ComponentPropertyValue> = {}
  if (rawProperties && typeof rawProperties === 'object') {
    for (const [id, value] of Object.entries(rawProperties)) if (id && (typeof value === 'boolean' || typeof value === 'string')) properties[id] = value
  }
  // in the order it was stored: a save, a load and a save write the same bytes
  return inStoredOrder(raw, {
    ...rest,
    symbolId: raw.symbolId,
    ...(Object.keys(overrides).length ? { overrides } : {}),
    ...(Object.keys(properties).length ? { properties: inStoredOrder(rawProperties, properties) } : {}),
  })
}

/**
 * The document's symbols (26.9), each definition checked object by object as
 * the document's own objects are. An object of a definition naming a parent
 * the definition does not have becomes one of its roots — repaired, as a
 * document's orphans are, not refused.
 */
function checkSymbols(raw: unknown): TraceSymbol[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new TraceLoadError('the symbol library is not a list')
  return raw.map((s, i) => {
    const symbol = s as Partial<TraceSymbol> | null
    const name = typeof symbol?.id === 'string' ? symbol.id : `#${i}`
    if (!symbol || typeof symbol.id !== 'string' || !symbol.id) throw new TraceLoadError(`symbol ${name} has no id`)
    if (!Array.isArray(symbol.objects)) throw new TraceLoadError(`symbol ${name} has no definition`)
    const objects = symbol.objects.map((o, k) => checkObject(o, k))
    const ids = new Set(objects.map((o) => o.id))
    const repaired = objects.map((o) => (o.parentId !== null && !ids.has(o.parentId) ? { ...o, parentId: null } : o))
    try {
      treeFromObjects(repaired)
    } catch {
      throw new TraceLoadError(`symbol ${name} has a cycle in its hierarchy`)
    }
    const lastMain = checkMainPlace(symbol.lastMain)
    const properties = checkComponentProperties(symbol.properties)
    const variantOf = checkVariantOf(symbol.variantOf)
    return {
      id: symbol.id,
      name: typeof symbol.name === 'string' ? symbol.name : '',
      scope: symbol.scope === 'project' ? 'project' : 'document',
      objects: repaired,
      updatedAt: typeof symbol.updatedAt === 'number' && Number.isFinite(symbol.updatedAt) ? symbol.updatedAt : 0,
      ...(typeof symbol.home === 'string' && symbol.home ? { home: symbol.home } : {}),
      ...(lastMain ? { lastMain } : {}),
      ...(properties.length ? { properties } : {}),
      ...(variantOf ? { variantOf } : {}),
    }
  })
}

/**
 * A component's properties (37.12): one this build cannot read — no id, a
 * kind it does not know, no targets — is dropped, and its instances' values
 * for it then mean nothing.
 */
function checkComponentProperties(raw: unknown): ComponentProperty[] {
  if (!Array.isArray(raw)) return []
  const out: ComponentProperty[] = []
  for (const p of raw) {
    const v = p as Partial<ComponentProperty> | null
    if (!v || typeof v.id !== 'string' || !v.id || !COMPONENT_PROPERTY_KINDS.includes(v.kind as ComponentProperty['kind'])) continue
    const targets = Array.isArray(v.targets) ? v.targets.filter((t): t is string => typeof t === 'string' && !!t) : []
    if (!targets.length) continue
    out.push({ id: v.id, name: typeof v.name === 'string' ? v.name : '', kind: v.kind as ComponentProperty['kind'], targets })
  }
  return out
}

/** Which set a variant is of (37.12), when it says so in a form this build can read. */
function checkVariantOf(raw: unknown): VariantOf | undefined {
  const v = raw as Partial<VariantOf> | null | undefined
  if (!v || typeof v !== 'object' || typeof v.set !== 'string' || !v.set) return undefined
  const values: Record<string, string> = {}
  if (v.values && typeof v.values === 'object') for (const [k, x] of Object.entries(v.values)) if (k && typeof x === 'string') values[k] = x
  return { set: v.set, setName: typeof v.setName === 'string' ? v.setName : '', values: inStoredOrder(v.values, values) }
}

/**
 * Where a deleted main was (37.10), when it is a place this build can put it
 * back; otherwise none — Restore main then puts it beside an instance, so a
 * malformed place costs where the main comes back, never the symbol.
 */
function checkMainPlace(raw: unknown): MainPlace | undefined {
  const p = raw as Partial<MainPlace> | null | undefined
  if (!p || typeof p !== 'object' || typeof p.parentId !== 'string' || !p.parentId || typeof p.order !== 'string' || !p.order || !isMatrix(p.transform)) return undefined
  return { parentId: p.parentId, order: p.order, transform: p.transform }
}

/** Read a stored payload into a document, migrating and repairing on the way. */
export function loadTrace(raw: unknown, storedSchema: number): TracePayload {
  registerTraceObjectVersions()
  if (storedSchema > TRACE_PAYLOAD_SCHEMA) {
    throw new TraceLoadError(`this document was written by a newer build (payload v${storedSchema})`)
  }
  if (raw === undefined || raw === null) return emptyPayload()
  if (typeof raw !== 'object') throw new TraceLoadError('the stored document is not an object')
  const stored = raw as Partial<StoredTrace>
  const rawObjects = Array.isArray(stored.objects) ? stored.objects : []
  const checked = rawObjects.map(checkObject)
  const { objects, ahead } = migrateObjects(checked)
  if (ahead.length) {
    throw new TraceLoadError(`${ahead.length} object(s) were written by a newer build`)
  }

  const report: LoadReport = { repairedOrphans: [], wrappedTopLevel: [], unknownTypes: [] }
  const byId = new Map(objects.map((o) => [o.id, o]))
  for (const o of objects) {
    if (!(TRACE_OBJECT_TYPES as readonly string[]).includes(o.domain.type)) report.unknownTypes.push(o.id)
  }

  // a document always has a layer to put things in
  const layers = objects.filter((o) => o.parentId === null && o.domain.type === 'trace.layer')
  let firstLayerId = layers.sort((a, b) => (a.order < b.order ? -1 : 1))[0]?.id ?? null
  const extra: TraceObject[] = []
  if (!firstLayerId) {
    const layer = layerObject('Layer 1', firstOrder(), LAYER_COLORS[0])
    extra.push(layer)
    firstLayerId = layer.id
  }

  // repair: orphans and top-level non-layers move into the first layer
  const repaired: TraceObject[] = objects.map((o) => {
    if (o.parentId !== null && !byId.has(o.parentId)) {
      report.repairedOrphans.push(o.id)
      return { ...o, parentId: firstLayerId }
    }
    if (o.parentId === null && o.domain.type !== 'trace.layer') {
      report.wrappedTopLevel.push(o.id)
      return { ...o, parentId: firstLayerId }
    }
    return o
  })

  // a cycle in the stored parent pointers is broken at its smallest id — the
  // same rule the CRDT projection applies, so a document repairs identically
  // whether it arrived from disk or from a merge
  const all = [...extra, ...repaired]
  const parentOf = new Map(all.map((o) => [o.id, o.parentId]))
  const visit = new Map<string, 1 | 2>()
  for (const id of [...parentOf.keys()].sort()) {
    const path: string[] = []
    let cur: string | null = id
    while (cur !== null && !visit.has(cur)) {
      visit.set(cur, 1)
      path.push(cur)
      cur = parentOf.get(cur) ?? null
    }
    if (cur !== null && visit.get(cur) === 1) {
      const breakAt = path.slice(path.indexOf(cur)).sort()[0]
      parentOf.set(breakAt, breakAt === firstLayerId ? null : firstLayerId)
      report.repairedOrphans.push(breakAt)
    }
    for (const p of path) visit.set(p, 2)
  }

  // anything a repair moved gets an order key after its new siblings
  const moved = new Set([...report.repairedOrphans, ...report.wrappedTopLevel])
  const lastOrder = new Map<string | null, string>()
  for (const o of all) {
    if (moved.has(o.id)) continue
    const p = parentOf.get(o.id) ?? null
    const current = lastOrder.get(p)
    if (current === undefined || o.order > current) lastOrder.set(p, o.order)
  }
  const final = all.map((o) => {
    const p = parentOf.get(o.id) ?? null
    if (!moved.has(o.id)) return p === o.parentId ? o : { ...o, parentId: p }
    const order = orderBetween(lastOrder.get(p) ?? null, null)
    lastOrder.set(p, order)
    return { ...o, parentId: p, order }
  })
  const tree = treeFromObjects(final)

  const unknown: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(stored)) if (!KNOWN_TOP_LEVEL.has(k)) unknown[k] = v

  lastReport = report
  const symbols = checkSymbols(stored.symbols)
  const artboards = checkArtboards(stored.artboards)
  const guides = checkGuides(stored.guides, artboards)
  const grid = checkGrid((stored.settings as TraceSettings | undefined)?.grid)
  const color = checkColor((stored.settings as TraceSettings | undefined)?.color)
  const { grid: _grid, color: _color, ...settings } = { ...DEFAULT_SETTINGS, ...(stored.settings ?? {}) }
  return bindDocument({
    tree,
    revision: typeof stored.revision === 'number' ? stored.revision : 0,
    settings: { ...settings, ...(grid ? { grid } : {}), ...(color ? { color } : {}) },
    artboards,
    ...(checkPatterns(stored.patterns).length ? { patterns: checkPatterns(stored.patterns) } : {}),
    ...(checkStyles(stored.styles).length ? { styles: checkStyles(stored.styles) } : {}),
    ...(hasTypeStyles(cleanTypeStyles(stored.typeStyles)) ? { typeStyles: cleanTypeStyles(stored.typeStyles) } : {}),
    ...(symbols.length ? { symbols } : {}),
    ...(guides.length ? { guides } : {}),
    ...(Object.keys(unknown).length ? { unknown } : {}),
  })
}

/**
 * The pattern library, checked the way objects are: a pattern whose tile has
 * no size or whose artwork is malformed is refused by name, because painting
 * it would paint garbage — and a document that merely lacks one opens.
 */
function checkPatterns(raw: unknown): TracePattern[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new TraceLoadError('the pattern library is not a list')
  return raw.map((p, i) => {
    const pattern = p as Partial<TracePattern> | null
    const name = typeof pattern?.id === 'string' ? pattern.id : `#${i}`
    if (!pattern || typeof pattern.id !== 'string') throw new TraceLoadError(`pattern ${name} has no id`)
    if (!(Number(pattern.width) > 0) || !(Number(pattern.height) > 0)) throw new TraceLoadError(`pattern ${name} has an empty tile`)
    if (!Array.isArray(pattern.art)) throw new TraceLoadError(`pattern ${name} has no artwork`)
    for (const art of pattern.art) {
      if (!art || !isMatrix(art.transform) || !Array.isArray(art.geometry?.subpaths) || !isValidAppearance(art.appearance)) {
        throw new TraceLoadError(`pattern ${name} has malformed artwork`)
      }
    }
    return {
      id: pattern.id,
      name: typeof pattern.name === 'string' ? pattern.name : '',
      width: Number(pattern.width),
      height: Number(pattern.height),
      tiling: pattern.tiling === 'brick-rows' || pattern.tiling === 'brick-columns' ? pattern.tiling : 'grid',
      art: pattern.art,
    }
  })
}

/** Graphic styles, checked like appearances: one that would paint garbage is refused by name. */
function checkStyles(raw: unknown): GraphicStyle[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new TraceLoadError('the graphic style library is not a list')
  return raw.map((s, i) => {
    const style = s as Partial<GraphicStyle> | null
    const name = typeof style?.id === 'string' ? style.id : `#${i}`
    if (!style || typeof style.id !== 'string') throw new TraceLoadError(`graphic style ${name} has no id`)
    if (!isValidAppearance(style.appearance)) throw new TraceLoadError(`graphic style ${name} has a malformed appearance`)
    return { id: style.id, name: typeof style.name === 'string' ? style.name : '', appearance: style.appearance }
  })
}

/** Every object, in paint order: parents before children, siblings by order. */
export function objectsInPaintOrder(tree: TraceTree): TraceObject[] {
  const out: TraceObject[] = []
  walk(tree, (o) => out.push(o))
  return out
}

export function saveTrace(payload: TracePayload): StoredTrace {
  return {
    revision: payload.revision,
    settings: payload.settings,
    artboards: payload.artboards,
    ...(payload.patterns?.length ? { patterns: payload.patterns } : {}),
    ...(payload.styles?.length ? { styles: payload.styles } : {}),
    ...(payload.typeStyles && hasTypeStyles(payload.typeStyles) ? { typeStyles: payload.typeStyles } : {}),
    // written in the order a load gives them back (26.14): a definition built in
    // any other order would not save byte for byte the same after a reload
    ...(payload.symbols?.length
      ? {
          symbols: payload.symbols.map((s) => ({
            id: s.id,
            name: s.name,
            scope: s.scope,
            objects: s.objects,
            updatedAt: s.updatedAt,
            // where its main is, or was (37.10): Go to main and Restore main read them after a reload
            ...(s.home ? { home: s.home } : {}),
            ...(s.lastMain ? { lastMain: s.lastMain } : {}),
            // its properties, and the set it is a variant of (37.12)
            ...(s.properties?.length ? { properties: s.properties } : {}),
            ...(s.variantOf ? { variantOf: s.variantOf } : {}),
          })),
        }
      : {}),
    ...(payload.guides?.length ? { guides: payload.guides } : {}),
    objects: objectsInPaintOrder(payload.tree),
    ...(payload.unknown ?? {}),
  }
}

function hasTypeStyles(t: TypeStyles): boolean {
  return t.character.length > 0 || t.paragraph.length > 0
}
