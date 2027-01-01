import { readGradient } from './gradient'
import { readGenerated, readLong } from './long'
import type { FolioLong } from './longTypes'
import { readPrint, type FolioPrint } from './print'
import { readStructure, type FolioStructure } from './structure'
import { DEFAULT_FLAGS } from '../../../object/node'
import { treeFromObjects, walk } from '../../../object/tree'
import { IDENTITY, type Matrix } from '../../../object/transform'
import { COLOR_MODES, DEFAULT_DOCUMENT_COLOR, type DocumentColor } from '../../../services/colorManagement'
import { isBlendMode } from '../../../services/blendModes'
import { normalizeRich, type RichText, type TextSpan } from '../../../services/richText'
import { cleanTypeStyles } from '../../../services/typeStyles'
import { isValidGeometry } from '../../trace/geometry/path'
import { LOOK_KEYS, lookOf } from './objectStyles'
import { bool, idOr, isObj, num, obj, oneOf, readColor, readSides, str, strings, type Raw } from './reading'
import { readCellStyles, readTable, readTableStyles } from './serializeTables'
import { defaultSetup, frameDomain, frameText, MAX_PAGE, MAX_PAGES, MIN_PAGE, NO_SIDES, pageDomain } from './document'
import {
  FOLIO_PAYLOAD_SCHEMA,
  PAGE_NUMBERINGS,
  type ColumnGrid,
  type FirstBaseline,
  type FolioDomain,
  type FolioObject,
  type FolioPayload,
  type FolioSetup,
  type FolioStory,
  type FrameAnchor,
  type FrameContent,
  type FrameDomain,
  type FrameImage,
  type FrameOverride,
  type FrameShadow,
  type FrameSource,
  type ObjectStyle,
  type FrameText,
  type ImageFit,
  type ImageOutline,
  type OverrideKey,
  type PageDomain,
  type PageGuide,
  type PageNumbering,
  type PageSection,
  type VerticalAlign,
  type WrapMode,
} from './types'

/**
 * Folio's stored form: plain JSON, written in the tree's own order so the same
 * document is always the same bytes, and read back with every field checked.
 *
 * What is read is of two kinds. A document without pages, or whose objects do
 * not make a tree, cannot be opened, and says so (`FolioLoadError`): the bytes
 * are left as they are. A field that is malformed is given its default, because
 * one bad number in one frame is no reason to refuse a book.
 */

export class FolioLoadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FolioLoadError'
  }
}

export interface StoredFolio {
  folio: number
  setup: FolioSetup
  objects: unknown[]
  stories: Pick<FolioStory, 'id' | 'name' | 'content' | 'table' | 'generated'>[]
  styles: unknown
  objectStyles: unknown
  tableStyles: unknown
  cellStyles: unknown
  color: DocumentColor
  print: FolioPrint
  structure: FolioStructure
  long: FolioLong
  [extra: string]: unknown
}

const KNOWN = new Set(['folio', 'setup', 'objects', 'stories', 'styles', 'objectStyles', 'tableStyles', 'cellStyles', 'color', 'print', 'long', 'structure'])

export function saveFolio(payload: FolioPayload): StoredFolio {
  const objects: unknown[] = []
  walk(payload.tree, (o) => {
    objects.push({ id: o.id, parentId: o.parentId, order: o.order, name: o.name, transform: o.transform, flags: o.flags, metadata: o.metadata, references: o.references, schema: o.schema, domain: o.domain })
  })
  const stories = Object.values(payload.stories)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((s) => ({ id: s.id, name: s.name, content: s.content, ...(s.table ? { table: s.table } : {}), ...(s.generated ? { generated: s.generated } : {}) }))
  return { ...(payload.extra ?? {}), folio: FOLIO_PAYLOAD_SCHEMA, setup: payload.setup, objects, stories, styles: payload.styles, objectStyles: payload.objectStyles, tableStyles: payload.tableStyles, cellStyles: payload.cellStyles, color: payload.color, print: payload.print, long: payload.long, structure: payload.structure }
}

/* ------------------------------------------------------------------ */
/* Reading, field by field                                             */
/* ------------------------------------------------------------------ */

function readColumns(v: unknown, or: ColumnGrid): ColumnGrid {
  return isObj(v) ? { count: Math.round(num(v.count, or.count, 1, 216)), gutter: num(v.gutter, or.gutter, 0, 1440) } : or
}

function readSetup(v: unknown): FolioSetup {
  const d = defaultSetup()
  const r = obj(v)
  const baseline = obj(r.baseline)
  const grid = obj(r.grid)
  const guides = obj(r.guides)
  return {
    width: num(r.width, d.width, MIN_PAGE, MAX_PAGE),
    height: num(r.height, d.height, MIN_PAGE, MAX_PAGE),
    facing: bool(r.facing, d.facing),
    binding: oneOf(r.binding, ['left', 'right'] as const, 'left'),
    startNumber: Math.round(num(r.startNumber, 1, 1, 999999)),
    margins: readSides(r.margins, d.margins, 0),
    columns: readColumns(r.columns, d.columns),
    bleed: readSides(r.bleed, NO_SIDES, 0),
    slug: readSides(r.slug, NO_SIDES, 0),
    baseline: {
      start: num(baseline.start, d.baseline.start, 0, MAX_PAGE),
      step: num(baseline.step, d.baseline.step, 1, 1440),
      relativeTo: oneOf(baseline.relativeTo, ['page', 'margin'] as const, 'page'),
      threshold: num(baseline.threshold, d.baseline.threshold, 0.05, 40),
      visible: bool(baseline.visible, false),
    },
    grid: { spacing: num(grid.spacing, d.grid.spacing, 1, MAX_PAGE), subdivisions: Math.round(num(grid.subdivisions, d.grid.subdivisions, 1, 100)), visible: bool(grid.visible, false) },
    guides: { visible: bool(guides.visible, true), locked: bool(guides.locked, false), snap: bool(guides.snap, true), behind: bool(guides.behind, false) },
    minPpi: Math.round(num(r.minPpi, d.minPpi, 1, 2400)),
    smartQuotes: typeof r.smartQuotes === 'boolean' ? r.smartQuotes : d.smartQuotes,
  }
}

function readSection(v: unknown): PageSection | null {
  if (!isObj(v)) return null
  return {
    name: str(v.name),
    prefix: str(v.prefix),
    numbering: oneOf<PageNumbering>(v.numbering, PAGE_NUMBERINGS, 'decimal'),
    start: typeof v.start === 'number' && Number.isFinite(v.start) ? Math.round(num(v.start, 1, 1, 999999)) : null,
    marker: str(v.marker),
  }
}

function readGuides(v: unknown): PageGuide[] {
  if (!Array.isArray(v)) return []
  return v.filter(isObj).flatMap((g) => (typeof g.id === 'string' && (g.axis === 'x' || g.axis === 'y') && typeof g.at === 'number' && Number.isFinite(g.at) ? [{ id: g.id, axis: g.axis, at: g.at, locked: bool(g.locked, false), spread: bool(g.spread, false) }] : []))
}

function readPage(r: Raw): PageDomain {
  const side = (v: unknown) => (v === null || v === undefined ? null : num(v, 0) >= MIN_PAGE ? num(v, MIN_PAGE, MIN_PAGE, MAX_PAGE) : null)
  return pageDomain({
    width: side(r.width),
    height: side(r.height),
    margins: isObj(r.margins) ? readSides(r.margins, NO_SIDES, 0) : null,
    columns: isObj(r.columns) ? readColumns(r.columns, { count: 1, gutter: 12 }) : null,
    masterId: idOr(r.masterId),
    hideMaster: bool(r.hideMaster, false),
    join: bool(r.join, false),
    section: readSection(r.section),
    guides: readGuides(r.guides),
  })
}

function readText(v: unknown): FrameText | null {
  if (!isObj(v) || typeof v.storyId !== 'string') return null
  const d = frameText(v.storyId)
  return {
    storyId: v.storyId,
    thread: str(v.thread) || d.thread,
    columns: Math.round(num(v.columns, 1, 1, 40)),
    gutter: num(v.gutter, d.gutter, 0, 1440),
    insets: readSides(v.insets, NO_SIDES, 0),
    align: oneOf<VerticalAlign>(v.align, ['top', 'center', 'bottom', 'justify'], 'top'),
    firstBaseline: oneOf<FirstBaseline>(v.firstBaseline, ['ascent', 'capHeight', 'leading', 'fixed'], 'ascent'),
    firstBaselineMin: num(v.firstBaselineMin, 0, 0, MAX_PAGE),
    ignoreWrap: bool(v.ignoreWrap, false),
  }
}

function readSource(v: unknown): FrameSource | null {
  if (!isObj(v) || typeof v.blobId !== 'string') return null
  if (v.kind === 'linked' && typeof v.assetId === 'string') return { kind: 'linked', assetId: v.assetId, version: num(v.version, 1), blobId: v.blobId }
  if (v.kind === 'document' && typeof v.documentId === 'string' && typeof v.documentKind === 'string') {
    return {
      kind: 'document',
      documentId: v.documentId,
      documentKind: v.documentKind,
      seenAt: num(v.seenAt, 0),
      blobId: v.blobId,
      view: typeof v.view === 'string' ? v.view : null,
      viewName: str(v.viewName),
      layers: Array.isArray(v.layers) ? strings(v.layers) : null,
      vector: bool(v.vector, false),
      spots: strings(v.spots),
    }
  }
  return v.kind === 'embedded' ? { kind: 'embedded', blobId: v.blobId } : null
}

const FITS: readonly ImageFit[] = ['fill', 'fit', 'stretch', 'center', 'none']

/** More points than this are not an outline a page of text can run round. */
const MOST_POINTS = 4000

function readOutline(v: unknown): ImageOutline | null {
  if (!isObj(v) || !Array.isArray(v.rings)) return null
  const rings = v.rings.filter((r): r is number[] => Array.isArray(r) && r.length >= 6 && r.length % 2 === 0 && r.every((n) => typeof n === 'number' && Number.isFinite(n)))
  if (!rings.length || rings.reduce((n, r) => n + r.length / 2, 0) > MOST_POINTS) return null
  return { from: oneOf(v.from, ['alpha', 'path'] as const, 'alpha'), name: str(v.name), threshold: num(v.threshold, 0.5, 0, 1), invert: bool(v.invert, false), ...(v.edited === true ? { edited: true as const } : {}), rings }
}

function readImage(v: unknown): FrameImage | null {
  const r = obj(v)
  const source = readSource(r.source)
  if (!source) return null
  const outline = readOutline(r.outline)
  return {
    source,
    name: str(r.name),
    width: num(r.width, 1, 1),
    height: num(r.height, 1, 1),
    x: num(r.x, 0),
    y: num(r.y, 0),
    scaleX: num(r.scaleX, 1) || 1,
    scaleY: num(r.scaleY, 1) || 1,
    autoFit: oneOf(r.autoFit, FITS, 'none'),
    alt: str(r.alt),
    outline,
    clipped: !!outline && bool(r.clipped, false),
  }
}

export const OVERRIDE_KEYS: readonly OverrideKey[] = ['style', 'transform', 'size', 'shape', 'fill', 'stroke', 'opacity', 'text', 'story', 'image', 'wrap', 'effects', 'flags', 'name']

function readOverride(v: unknown): FrameOverride | null {
  if (!isObj(v) || typeof v.itemId !== 'string') return null
  const keys = Array.isArray(v.keys) ? OVERRIDE_KEYS.filter((k) => (v.keys as unknown[]).includes(k)) : []
  return { itemId: v.itemId, keys, removed: bool(v.removed, false) }
}

function readShadow(v: unknown): FrameShadow | null {
  const r = obj(v)
  const color = readColor(r.color)
  return color ? { color, opacity: num(r.opacity, 0.5, 0, 1), x: num(r.x, 0), y: num(r.y, 0), blur: num(r.blur, 0, 0, 500) } : null
}

function readAnchor(v: unknown): FrameAnchor | null {
  if (!isObj(v)) return null
  return {
    mode: oneOf(v.mode, ['inline', 'custom'] as const, 'inline'),
    shift: num(v.shift, 0),
    x: oneOf(v.x, ['left', 'center', 'right'] as const, 'left'),
    y: oneOf(v.y, ['top', 'center', 'bottom'] as const, 'top'),
    overX: oneOf(v.overX, ['character', 'column', 'frame', 'page'] as const, 'column'),
    overY: oneOf(v.overY, ['line', 'column', 'frame', 'page'] as const, 'line'),
    dx: num(v.dx, 0),
    dy: num(v.dy, 0),
  }
}

function readFrame(r: Raw): FrameDomain {
  const text = readText(r.text)
  const image = readImage(r.image)
  const content = oneOf<FrameContent>(r.content, ['graphic', 'text', 'image'], 'graphic')
  const wrap = obj(r.wrap)
  const path = r.shape === 'path' && isValidGeometry(r.path) && r.path.subpaths.length ? r.path : null
  return frameDomain({
    style: idOr(r.style),
    // a text frame that lost its story is an empty shape, not a hole in the page
    content: content === 'text' && !text ? 'graphic' : content,
    shape: path ? 'path' : r.shape === 'ellipse' ? 'ellipse' : 'rect',
    path,
    corner: oneOf(r.corner, ['round', 'bevel', 'inverse', 'inset'] as const, 'round'),
    corners: Array.isArray(r.corners) && r.corners.length === 4 ? (r.corners.map((v) => num(v, 0, 0, MAX_PAGE)) as unknown as FrameDomain['corners']) : null,
    width: num(r.width, 1, 1, MAX_PAGE * 4),
    height: num(r.height, 1, 1, MAX_PAGE * 4),
    cornerRadius: num(r.cornerRadius, 0, 0, MAX_PAGE),
    fill: readColor(r.fill),
    gradient: readGradient(r.gradient),
    stroke: readColor(r.stroke),
    strokeWidth: num(r.strokeWidth, 1, 0, 800),
    opacity: num(r.opacity, 1, 0, 1),
    overprint: { fill: bool(obj(r.overprint).fill, false), stroke: bool(obj(r.overprint).stroke, false) },
    nonprinting: bool(r.nonprinting, false),
    blend: isBlendMode(r.blend) ? r.blend : 'normal',
    shadow: readShadow(r.shadow),
    text,
    image,
    wrap: { mode: oneOf<WrapMode>(wrap.mode, ['none', 'box', 'contour', 'jump', 'column'], 'none'), offsets: readSides(wrap.offsets, NO_SIDES), side: oneOf(wrap.side, ['both', 'left', 'right', 'largest'] as const, 'both') },
    override: readOverride(r.override),
    anchor: readAnchor(r.anchor),
  })
}

/** A style's look is checked by being read as a frame's. */
function readObjectStyles(v: unknown): ObjectStyle[] {
  return (Array.isArray(v) ? v : []).filter(isObj).flatMap((s) => {
    if (typeof s.id !== 'string' || typeof s.name !== 'string') return []
    const raw = obj(s.look)
    const read = lookOf(readFrame({ ...raw, text: { ...raw, storyId: '-' } }))
    const look = Object.fromEntries(LOOK_KEYS.filter((k) => k in raw).map((k) => [k, k === 'fit' ? oneOf(raw.fit, FITS, 'none') : read[k]]))
    return [{ id: s.id, name: s.name, basedOn: idOr(s.basedOn), ...(str(s.group) ? { group: str(s.group) } : {}), look }]
  })
}

function readDomain(v: unknown): FolioDomain {
  const r = obj(v)
  switch (r.type) {
    case 'folio.page':
      return readPage(r)
    case 'folio.master':
      return { type: 'folio.master', prefix: str(r.prefix), basedOn: idOr(r.basedOn) }
    case 'folio.frame':
      return readFrame(r)
    default:
      throw new FolioLoadError(`unknown object type: ${String(r.type)}`)
  }
}

function readMatrix(v: unknown): Matrix {
  return Array.isArray(v) && v.length === 6 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? (v as unknown as Matrix) : IDENTITY
}

function readObject(raw: unknown): FolioObject {
  if (!isObj(raw) || typeof raw.id !== 'string' || typeof raw.order !== 'string') throw new FolioLoadError('an object has no id or order')
  const flags = obj(raw.flags)
  return {
    id: raw.id,
    parentId: idOr(raw.parentId),
    order: raw.order,
    name: str(raw.name),
    transform: readMatrix(raw.transform),
    flags: {
      hidden: bool(flags.hidden, DEFAULT_FLAGS.hidden),
      excludeFromExport: bool(flags.excludeFromExport, DEFAULT_FLAGS.excludeFromExport),
      locked: bool(flags.locked, DEFAULT_FLAGS.locked),
      hitTestable: bool(flags.hitTestable, DEFAULT_FLAGS.hitTestable),
    },
    metadata: isObj(raw.metadata) ? (raw.metadata as FolioObject['metadata']) : {},
    references: Array.isArray(raw.references) ? (raw.references as FolioObject['references']) : [],
    schema: num(raw.schema, 1),
    domain: readDomain(raw.domain),
  }
}

function readContent(v: unknown): RichText {
  const spans = (Array.isArray(v) ? v : []).filter((s): s is TextSpan => isObj(s) && typeof s.insert === 'string').map((s) => (isObj(s.attributes) ? { insert: s.insert, attributes: s.attributes } : { insert: s.insert }))
  return normalizeRich(spans)
}

function readStories(v: unknown): Record<string, FolioStory> {
  const out: Record<string, FolioStory> = {}
  for (const s of Array.isArray(v) ? v : []) if (isObj(s) && typeof s.id === 'string') out[s.id] = { id: s.id, name: str(s.name), content: readContent(s.content), ...(readGenerated(s.generated) ? { generated: readGenerated(s.generated)! } : {}) }
  // a table once every story its cells name is known
  for (const s of Array.isArray(v) ? v : []) {
    const table = isObj(s) && typeof s.id === 'string' && s.table ? readTable(s.table, out) : null
    if (table) out[s.id] = { ...out[s.id], table }
  }
  return out
}

function readDocumentColor(v: unknown): DocumentColor {
  const r = obj(v)
  return COLOR_MODES.includes(r.mode as DocumentColor['mode']) && typeof r.rgb === 'string' ? { ...DEFAULT_DOCUMENT_COLOR, ...(r as unknown as DocumentColor) } : DEFAULT_DOCUMENT_COLOR
}

/** Where an object may be: pages at the root or under a master, masters at the root, frames under a page. */
function homes(objects: readonly FolioObject[]): FolioObject[] {
  const byId = new Map(objects.map((o) => [o.id, o]))
  return objects.filter((o) => {
    const parent = o.parentId ? byId.get(o.parentId) : null
    switch (o.domain.type) {
      case 'folio.master':
        return parent === null
      case 'folio.page':
        return parent === null || parent?.domain.type === 'folio.master'
      case 'folio.frame':
        // one that stands in a text is on no page
        return parent?.domain.type === 'folio.page' || (parent === null && !!o.domain.anchor)
    }
  })
}

export function loadFolio(raw: unknown, storedSchema: number): FolioPayload {
  if (storedSchema > FOLIO_PAYLOAD_SCHEMA) throw new FolioLoadError('written by a newer build')
  if (!isObj(raw) || !Array.isArray(raw.objects)) throw new FolioLoadError('not a Folio document')
  const read = raw.objects.map(readObject)
  if (new Set(read.map((o) => o.id)).size !== read.length) throw new FolioLoadError('two objects share an id')
  // twice: a frame on a page whose master is gone goes with the page
  const objects = homes(homes(read))
  const pages = objects.filter((o) => o.domain.type === 'folio.page' && o.parentId === null)
  if (!pages.length) throw new FolioLoadError('the document has no pages')
  if (pages.length > MAX_PAGES) throw new FolioLoadError('the document has too many pages')
  const stories = readStories(raw.stories)
  for (const o of objects) {
    const text = o.domain.type === 'folio.frame' ? o.domain.text : null
    if (text && !stories[text.storyId]) stories[text.storyId] = { id: text.storyId, name: '', content: normalizeRich([]) }
  }
  let tree
  try {
    tree = treeFromObjects(objects)
  } catch (e) {
    throw new FolioLoadError(`the pages do not make a document: ${(e as Error).message}`)
  }
  const extra: Raw = {}
  for (const [k, v] of Object.entries(raw)) if (!KNOWN.has(k)) extra[k] = v
  return { setup: readSetup(raw.setup), tree, stories, styles: cleanTypeStyles(raw.styles), objectStyles: readObjectStyles(raw.objectStyles), tableStyles: readTableStyles(raw.tableStyles), cellStyles: readCellStyles(raw.cellStyles), color: readDocumentColor(raw.color), print: readPrint(raw.print), long: readLong(raw.long), structure: readStructure(raw.structure), ...(Object.keys(extra).length ? { extra } : {}) }
}
