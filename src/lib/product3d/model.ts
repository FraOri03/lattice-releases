import { BINDINGS, coversAll, FINISHES, FINISHINGS, MATERIALS, MATERIAL_IDS, productType, surfacesOf, thicknessOf, type BindingId, type FinishId, type FinishingId, type MaterialId, type ProductType, type SurfaceRole } from './catalogue.js'
import { caliperOf, type PaperChoice } from './papers.js'

/**
 * A product made of a publication (28.18): what it is, how it is built, which
 * pages or elements are on which of its surfaces, and how it is shown.
 *
 * The artwork is never in here. A surface points at a page or an element of a
 * document and keeps the picture it had when it was last taken from there
 * (`blobId`): what is shown when the document has changed, is gone, or is not
 * for this person to see. Bringing it up to date is a decision, so the product
 * someone approved does not change under them.
 *
 * Plain data, millimetres and degrees. Everything read goes through
 * `normalizeProduct`, which never throws and never keeps what it cannot use.
 *
 * Shared with the server: relative imports, with `.js`.
 */

export const PRODUCT_VERSION = 1

export interface SurfaceLink {
  documentId: string
  documentKind: string
  /** The page or the element, by the document's own id for it. */
  view: string
  /** What it was called when it was taken. */
  label: string
  /** The page is this one, or the element is on it. */
  page: string
  /** The document's `modifiedAt` when it was taken. */
  seenAt: number
  /** The content's own mark when it was taken: only what changed on this page makes it out of date. */
  stamp: string
  /** The last picture there was of it. '' while there has been none. */
  blobId: string
  /** Its size where it comes from, in millimetres. */
  width: number
  height: number
  /** Where it is on its page, so that a mask lands on what it was drawn over. */
  on: PlaceOnPage | null
  /** The finishes drawn on it, each a picture as large as the artwork: where it is opaque, the finish is. */
  finishing: readonly FinishingPlate[]
}

/** A finish drawn in the document: by the name it has there. */
export interface FinishingPlate {
  name: string
  blobId: string
}

/** Millimetres, from the top left of a page of this size. */
export interface PlaceOnPage {
  x: number
  y: number
  pageWidth: number
  pageHeight: number
}

/** The pages inside a book, in order, and the pair a view into it shows. */
export interface InsidePages {
  documentId: string
  documentKind: string
  pages: readonly { view: string; label: string }[]
  /** Which pair is open, from 0. */
  openAt: number
}

export type ViewId = 'perspective' | 'front' | 'back' | 'detail'
export const VIEW_IDS: readonly ViewId[] = ['perspective', 'front', 'back', 'detail']

export interface CameraPose {
  /** Degrees round the product, and above it. */
  yaw: number
  pitch: number
  /** 1 fits the product in the frame. */
  zoom: number
  /** Fractions of the frame. */
  panX: number
  panY: number
}

export interface Pose {
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
  roll: number
  scale: number
}

export type Fit = 'fill' | 'fit' | 'stretch'
export type CutShape = 'artwork' | 'ellipse' | 'rounded' | 'rectangle'

export interface Build {
  /** Micrometres of a sheet inside, and of the cover. */
  insideCaliper: number
  coverCaliper: number
  /** Degrees a cover, a fold or a stand is open. */
  opening: number
  /** Millimetres of the support, for what is not a book. */
  thickness: number
  corner: number
  /** 0–1: how much a sheet bends, or a sticker leaves its backing. */
  curl: number
  /** Millimetres round the cut of a sticker, and left at the foot of a banner. */
  margin: number
  cut: CutShape
  /** The page block, the backing, the second face, the stand: whatever the product has beside its artwork. */
  showParts: boolean
  /** A sheet hangs on a wall instead of standing free. */
  onWall: boolean
}

export interface Studio {
  light: 'soft' | 'side' | 'top'
  intensity: number
  rotation: number
  /** Stops. */
  exposure: number
  contactShadow: boolean
  ground: boolean
  /** null is transparent. */
  background: string | null
}

export interface ProductDoc {
  version: number
  type: string
  rtl: boolean
  /** Millimetres. */
  width: number
  height: number
  binding: BindingId | null
  material: MaterialId
  materialColor: string | null
  roughness: number
  finish: FinishId
  /** What the finishes drawn in the document are, by their names there: what is not said here is `finishingFor`'s. */
  finishings: Readonly<Record<string, FinishingId>>
  /** What it is printed on, of the catalogue: the cover or the whole, and the pages. Null: the material alone. */
  paper: PaperChoice | null
  insidePaper: PaperChoice | null
  /** The artwork takes the colour and the hold of its paper, as ink does. */
  simulate: boolean
  /** White is printed under the colours, on a paper that is not white. */
  underprint: boolean
  /** 0–1: how far an embossed finish stands out. */
  relief: number
  source: { documentId: string; documentKind: string; title: string } | null
  surfaces: Partial<Record<Exclude<SurfaceRole, 'inside'>, SurfaceLink>>
  inside: InsidePages | null
  /** The pair of pages open, as they were last taken: left, right. */
  insideShown: readonly [SurfaceLink | null, SurfaceLink | null]
  fit: Fit
  /** Kept up to date with the document without being asked. */
  live: boolean
  build: Build
  pose: Pose
  views: Record<ViewId, CameraPose>
  projection: 'perspective' | 'orthographic'
  /** Millimetres, on a 36 mm frame. */
  focal: number
  studio: Studio
  /** Goes up each time the product is something else for whoever holds a picture of it: its artwork taken again, a picture sent after a change. */
  revision: number
  /** When the revision was made. */
  revisedAt: number
  /** What the last revision looked like, so that a picture sent twice is one revision. */
  revisedAs: string
}

export const DEFAULT_VIEWS: Record<ViewId, CameraPose> = {
  perspective: { yaw: -32, pitch: 14, zoom: 1, panX: 0, panY: 0 },
  front: { yaw: 0, pitch: 0, zoom: 1, panX: 0, panY: 0 },
  back: { yaw: 180, pitch: 0, zoom: 1, panX: 0, panY: 0 },
  detail: { yaw: -18, pitch: 38, zoom: 1, panX: 0, panY: 0 },
}

export const DEFAULT_STUDIO: Studio = { light: 'soft', intensity: 1, rotation: 45, exposure: 0, contactShadow: true, ground: true, background: null }
export const REST: Pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, scale: 1 }

function buildFor(type: ProductType): Build {
  return {
    insideCaliper: 100,
    coverCaliper: 300,
    opening: type.form === 'foldCard' ? 35 : type.form === 'book' ? 10 : 24,
    thickness: thicknessOf(type),
    corner: type.form === 'card' || type.form === 'foldCard' ? 2 : 0,
    curl: type.form === 'sheet' ? 0.08 : type.form === 'sticker' || type.form === 'stickerSheet' ? 0.3 : 0,
    margin: type.form === 'sticker' ? 2 : 0,
    cut: 'ellipse',
    showParts: true,
    onWall: false,
  }
}

export function createProduct(typeId: string): ProductDoc {
  const type = productType(typeId)
  return {
    version: PRODUCT_VERSION,
    type: type.id,
    rtl: !!type.rtl,
    width: type.size[0],
    height: type.size[1],
    binding: type.bindings[0] ?? null,
    material: type.material,
    materialColor: null,
    roughness: MATERIALS[type.material].roughness,
    finish: type.finish ?? 'none',
    finishings: {},
    paper: null,
    insidePaper: null,
    simulate: true,
    underprint: false,
    relief: 0.2,
    source: null,
    surfaces: {},
    inside: null,
    insideShown: [null, null],
    fit: 'fill',
    live: false,
    build: buildFor(type),
    pose: REST,
    views: DEFAULT_VIEWS,
    projection: 'perspective',
    focal: 50,
    studio: DEFAULT_STUDIO,
    revision: 1,
    revisedAt: 0,
    revisedAs: '',
  }
}

/** The same artwork on another product: what the new one has no place for is let go. One made the same way, a book of a book, is on the same papers, open as it was. */
export function changeType(doc: ProductDoc, typeId: string): ProductDoc {
  const type = productType(typeId)
  const plain = createProduct(typeId)
  const { insideCaliper, coverCaliper, opening } = doc.build
  const alike = productType(doc.type).form === type.form
  const next: ProductDoc = alike ? { ...plain, paper: doc.paper, insidePaper: doc.insidePaper, rtl: plain.rtl || doc.rtl, pose: doc.pose, views: doc.views, build: { ...plain.build, insideCaliper, coverCaliper, opening } } : plain
  const roles = surfacesOf(type)
  const surfaces = Object.fromEntries(Object.entries(doc.surfaces).filter(([role]) => role === 'mask' || roles.includes(role as SurfaceRole)))
  const holds = roles.includes('inside')
  return { ...next, source: doc.source, finishings: doc.finishings, simulate: doc.simulate, underprint: doc.underprint, surfaces, inside: holds ? doc.inside : null, insideShown: holds ? doc.insideShown : [null, null], fit: doc.fit, live: doc.live, studio: doc.studio, revision: doc.revision, revisedAt: doc.revisedAt, revisedAs: doc.revisedAs }
}

/* ------------------------------ what a document offers ------------------------------ */

/** A page or an element that can go on a surface. */
export interface SourcePart {
  view: string
  label: string
  /** The page it is, or is on. */
  page: string
  stamp: string
  /** Millimetres. */
  width: number
  height: number
  on: PlaceOnPage | null
  /** Not artwork: it says where the finish of this name goes. */
  finishing?: string
}

export interface SourceDocument {
  documentId: string
  documentKind: string
  title: string
  modifiedAt: number
  /** Millimetres to one of its own units. */
  mm: number
  pages: readonly SourcePart[]
  elements: readonly SourcePart[]
}

/** The finishes drawn on the page a part is, or is on: their names, and the things each is made of. */
export function finishesOn(source: SourceDocument, page: string): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const e of source.elements) if (e.finishing && e.page === page) out.set(e.finishing, [...(out.get(e.finishing) ?? []), e.view])
  return out
}

export const linkTo = (source: SourceDocument, part: SourcePart, blobId = '', finishing: readonly FinishingPlate[] = []): SurfaceLink => ({
  documentId: source.documentId,
  documentKind: source.documentKind,
  view: part.view,
  label: part.label,
  page: part.page,
  seenAt: source.modifiedAt,
  stamp: part.stamp,
  blobId,
  width: part.width,
  height: part.height,
  on: part.on,
  finishing,
})

/** What a finish is when nobody has said: what its name says, or a varnish. */
export const finishingFor = (doc: Pick<ProductDoc, 'finishings'>, name: string): FinishingId =>
  doc.finishings[name] ?? (/\b(oro|gold)\b/i.test(name) ? 'foilGold' : /\b(argento|silver)\b/i.test(name) ? 'foilSilver' : 'spotVarnish')

/** The finishes drawn in the document that are on the product, by name. */
export const finishingsOn = (doc: ProductDoc): string[] => [...new Set(linksOf(doc).flatMap((p) => p.link.finishing.map((f) => f.name)))].sort()

/** Where a picture goes on what is under it: at `x`, `y` of an area of this size. Millimetres of the source. */
export interface Register {
  width: number
  height: number
  x: number
  y: number
  /** The picture's own size in that area. */
  of: { width: number; height: number }
}

/**
 * How a mask or a cut line lies on the artwork: where it is on the page the
 * artwork is, or is on; on a page of its own otherwise. Null when its place is
 * not known, and it is laid as any artwork is.
 */
export function registerOn(over: SurfaceLink, under: SurfaceLink | undefined): Register | null {
  if (!over.on) return null
  const of = { width: over.width, height: over.height }
  if (under?.on && under.documentId === over.documentId && under.page === over.page) return { width: under.width, height: under.height, x: over.on.x - under.on.x, y: over.on.y - under.on.y, of }
  return { width: over.on.pageWidth, height: over.on.pageHeight, x: over.on.x, y: over.on.y, of }
}

/**
 * How many pairs a book opens at. They are the publication's own spreads: with
 * page 1 for the cover, 2 and 3 are side by side, so 2 lies on the inside of the
 * cover, and what is drawn across a spread is not cut in two.
 */
export const pairsIn = (pages: number): number => Math.max(1, Math.ceil(pages / 2))
/** The pair the page at this place among those inside is of. */
export const pairWith = (index: number): number => Math.floor(index / 2)

/** The pages of the pair, left and right as they are looked at. */
export function pairAt(inside: InsidePages, rtl: boolean): [string | null, string | null] {
  const { pages, openAt } = inside
  const first = pages[openAt * 2]?.view ?? null
  const second = pages[openAt * 2 + 1]?.view ?? null
  return rtl ? [second, first] : [first, second]
}

/** The pages of a document on the surfaces of a product, as they fall: the first in front, the last behind, the rest inside. */
export function assignPages(doc: ProductDoc, source: SourceDocument): ProductDoc {
  const type = productType(doc.type)
  const { pages } = source
  const roles = surfacesOf(type)
  const surfaces: ProductDoc['surfaces'] = {}
  const first = pages[0]
  if (first) surfaces.front = linkTo(source, first)
  const last = type.form === 'book' ? pages[pages.length - 1] : pages[1]
  if (roles.includes('back') && last && last !== first) surfaces.back = linkTo(source, last)
  let next: ProductDoc = { ...doc, source: { documentId: source.documentId, documentKind: source.documentKind, title: source.title }, surfaces, inside: null, insideShown: [null, null] }
  if (roles.includes('inside') && pages.length > 2) {
    const inner = pages.slice(1, -1)
    const inside: InsidePages = { documentId: source.documentId, documentKind: source.documentKind, pages: inner.map(({ view, label }) => ({ view, label })), openAt: Math.min(1, pairsIn(inner.length) - 1) }
    next = openPair({ ...next, inside }, source, inside.openAt)
  }
  return next
}

/** Open a book at another pair of its pages. */
export function openPair(doc: ProductDoc, source: SourceDocument | null, openAt: number): ProductDoc {
  if (!doc.inside) return doc
  const inside = { ...doc.inside, openAt: Math.max(0, Math.min(pairsIn(doc.inside.pages.length) - 1, Math.round(openAt))) }
  const known = new Map(doc.insideShown.flatMap((l) => (l ? [[l.view, l] as const] : [])))
  const shown = pairAt(inside, doc.rtl).map((view) => {
    if (!view) return null
    const part = source?.pages.find((p) => p.view === view)
    return known.get(view) ?? (source && part ? linkTo(source, part) : null)
  }) as [SurfaceLink | null, SurfaceLink | null]
  return { ...doc, inside, insideShown: shown }
}

/** A paper of the catalogue under the cover, or the whole, or under the pages: a sheet is as thick as that paper is. Null goes back to the material. */
export function withPaper(doc: ProductDoc, of: 'paper' | 'insidePaper', paper: PaperChoice | null): ProductDoc {
  const next = { ...doc, [of]: paper, ...(of === 'paper' ? { materialColor: null } : {}) }
  const caliper = paper && caliperOf(paper)
  if (!caliper) return next
  const { form } = productType(doc.type)
  if (of === 'insidePaper') return { ...next, build: { ...next.build, insideCaliper: caliper } }
  if (form === 'book') return { ...next, build: { ...next.build, coverCaliper: caliper } }
  return form === 'rollup' || form === 'counter' || form === 'floor' || form === 'totem' ? next : { ...next, build: { ...next.build, thickness: caliper / 1000 } }
}

/* ------------------------------ how its sources stand ------------------------------ */

export type LinkState = 'linked' | 'changed' | 'missing' | 'forbidden' | 'empty'

/** What is known of a document: 'missing' and 'forbidden' are never the same word (25.5). */
export type SourceAnswer = { state: 'here'; source: SourceDocument } | { state: 'missing' } | { state: 'forbidden' }

export function linkState(link: SurfaceLink | null | undefined, answer: SourceAnswer | undefined): LinkState {
  if (!link) return 'empty'
  if (!answer) return 'linked'
  if (answer.state !== 'here') return answer.state
  const part = partOf(answer.source, link.view)
  if (!part) return 'missing'
  if (!link.blobId || (part.stamp && !link.stamp)) return 'changed'
  // a document that says nothing of its parts is compared as a whole
  return part.stamp ? (part.stamp === link.stamp ? 'linked' : 'changed') : answer.source.modifiedAt > link.seenAt ? 'changed' : 'linked'
}

/** A surface somebody said and nobody has taken yet, or one that is to be taken again: an agent has no way to draw it (`agent/product.ts`). */
export const isWanted = ({ link }: PlacedLink, answer: SourceAnswer | undefined): boolean => {
  if (answer?.state !== 'here') return false
  const part = partOf(answer.source, link.view)
  return !!part && (!link.blobId || (!!part.stamp && !link.stamp))
}

/** It is a whole page: its picture is without the paper, which is white where nothing else is said. */
export const isSheet = (link: Pick<SurfaceLink, 'view' | 'page'> | null | undefined): boolean => !!link && link.view === link.page

export const partOf = (source: SourceDocument, view: string): SourcePart | undefined => source.pages.find((p) => p.view === view) ?? source.elements.find((p) => p.view === view)

/**
 * The product taking its artwork from another document, where the one it had is
 * gone. A page is the same page by its id or by its name; when none is, the new
 * document's pages go where they fall.
 */
export function relink(doc: ProductDoc, from: string, source: SourceDocument): ProductDoc {
  const find = (l: { view: string; label: string }) => partOf(source, l.view) ?? [...source.pages, ...source.elements].find((p) => p.label === l.label)
  const mine = linksOf(doc).filter((p) => p.link.documentId === from)
  const head = { documentId: source.documentId, documentKind: source.documentKind, title: source.title }
  if (!mine.some((p) => find(p.link))) return assignPages(doc, source)
  let next = doc.source?.documentId === from ? { ...doc, source: head } : doc
  if (next.inside?.documentId === from) {
    const pages = next.inside.pages.flatMap((p) => find(p) ?? []).map(({ view, label }) => ({ view, label }))
    next = { ...next, inside: pages.length ? { ...next.inside, documentId: source.documentId, documentKind: source.documentKind, pages, openAt: Math.min(next.inside.openAt, pairsIn(pages.length) - 1) } : null }
  }
  for (const placed of mine) {
    const part = find(placed.link)
    // the picture there was stays until the new one is taken: its mark is another, so it is
    next = withLink(next, placed, part ? { ...linkTo(source, part, placed.link.blobId), stamp: '', seenAt: 0 } : null)
  }
  return next
}

export interface PlacedLink {
  role: SurfaceRole
  /** Which of the pair, for the inside. */
  at?: 0 | 1
  link: SurfaceLink
}

/** Every link that has a picture on the product, in one list. */
export function linksOf(doc: ProductDoc): PlacedLink[] {
  const out: PlacedLink[] = []
  for (const role of ['front', 'back', 'cut', 'mask'] as const) {
    const link = doc.surfaces[role]
    if (link) out.push({ role, link })
  }
  doc.insideShown.forEach((link, i) => link && out.push({ role: 'inside', at: i as 0 | 1, link }))
  return out
}

/** The pictures a link names: its artwork, and the finishes on it. */
export const picturesIn = (link: Pick<SurfaceLink, 'blobId' | 'finishing'>): string[] => [link.blobId, ...link.finishing.map((f) => f.blobId)].filter(Boolean)
export const picturesOf = (doc: ProductDoc): string[] => [...new Set(linksOf(doc).flatMap((p) => picturesIn(p.link)))]

export function withLink(doc: ProductDoc, placed: Omit<PlacedLink, 'link'>, link: SurfaceLink | null): ProductDoc {
  if (placed.role === 'inside') {
    const shown = [...doc.insideShown] as [SurfaceLink | null, SurfaceLink | null]
    shown[placed.at ?? 0] = link
    return { ...doc, insideShown: shown }
  }
  const surfaces = { ...doc.surfaces }
  if (link) surfaces[placed.role] = link
  else delete surfaces[placed.role]
  return { ...doc, surfaces }
}

/** The documents a product takes artwork from. */
export function sourcesOf(doc: ProductDoc): { documentId: string; documentKind: string }[] {
  const out = new Map<string, { documentId: string; documentKind: string }>()
  const add = (s: { documentId: string; documentKind: string } | null) => s && out.set(s.documentId, { documentId: s.documentId, documentKind: s.documentKind })
  add(doc.source)
  add(doc.inside)
  for (const { link } of linksOf(doc)) add(link)
  return [...out.values()]
}

export interface SourceHealth {
  state: LinkState
  /** How many surfaces are waiting to be taken again. */
  changed: PlacedLink[]
  missing: PlacedLink[]
  forbidden: PlacedLink[]
}

/** How a product's artwork stands, all of it: the worst of its surfaces is what is said. */
export function healthOf(doc: ProductDoc, answers: ReadonlyMap<string, SourceAnswer>): SourceHealth {
  const by = (state: LinkState) => linksOf(doc).filter((p) => linkState(p.link, answers.get(p.link.documentId)) === state)
  const [changed, missing, forbidden] = [by('changed'), by('missing'), by('forbidden')]
  const state: LinkState = forbidden.length ? 'forbidden' : missing.length ? 'missing' : changed.length ? 'changed' : linksOf(doc).length ? 'linked' : 'empty'
  return { state, changed, missing, forbidden }
}

/* ------------------------------ revisions ------------------------------ */

/** What of a product a picture of it depends on, as one string. The camera is not of the product: each picture has its own. */
export function looksLike(doc: ProductDoc): string {
  const { revision: _r, revisedAt: _a, revisedAs: _s, views: _v, live: _l, source: _d, inside: _i, ...rest } = doc
  const pictures = linksOf(doc).map((p) => [p.link.blobId, ...p.link.finishing.map((f) => f.blobId)])
  return JSON.stringify({ ...rest, surfaces: pictures, insideShown: null })
}

/** The product as something a picture can be held against: one revision for each thing it has been. */
export function revise(doc: ProductDoc, now: number): ProductDoc {
  const as = looksLike(doc)
  if (doc.revisedAs === as) return doc
  return { ...doc, revision: doc.revisedAs ? doc.revision + 1 : doc.revision, revisedAt: now, revisedAs: as }
}

/* ------------------------------ how large it is ------------------------------ */

/** Sheets in the book: two pages to a sheet, and at least a few to have a block at all. */
export const sheetsIn = (doc: ProductDoc): number => Math.max(4, Math.ceil((doc.inside?.pages.length ?? 0) / 2))

/** The page block's thickness, in millimetres. */
export const blockThickness = (doc: ProductDoc): number => (sheetsIn(doc) * doc.build.insideCaliper) / 1000

/** Whether the finish needs to be told where it goes, and has not been. */
export const maskWanted = (doc: ProductDoc): boolean => !coversAll(doc.finish) && !doc.surfaces.mask

/* ------------------------------ reading ------------------------------ */

type Raw = Record<string, unknown>
const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {})
const num = (v: unknown, min: number, max: number, or: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : or)
const str = (v: unknown, or = ''): string => (typeof v === 'string' ? v : or)
const bool = (v: unknown, or: boolean): boolean => (typeof v === 'boolean' ? v : or)
const one = <T extends string>(v: unknown, of: readonly T[], or: T): T => (of.includes(v as T) ? (v as T) : or)
const color = (v: unknown): string | null => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : null)

function readLink(v: unknown): SurfaceLink | null {
  const r = obj(v)
  if (!str(r.documentId) || !str(r.documentKind) || !str(r.view)) return null
  return {
    documentId: str(r.documentId),
    documentKind: str(r.documentKind),
    view: str(r.view),
    label: str(r.label),
    page: str(r.page),
    seenAt: num(r.seenAt, 0, Number.MAX_SAFE_INTEGER, 0),
    stamp: str(r.stamp),
    blobId: str(r.blobId),
    width: num(r.width, 0.1, 20000, 100),
    height: num(r.height, 0.1, 20000, 100),
    on: readPlace(r.on),
    finishing: (Array.isArray(r.finishing) ? r.finishing : []).map(obj).flatMap((f) => (str(f.name) && str(f.blobId) ? [{ name: str(f.name), blobId: str(f.blobId) }] : [])),
  }
}

function readPlace(v: unknown): PlaceOnPage | null {
  const r = obj(v)
  if (typeof r.pageWidth !== 'number' || typeof r.pageHeight !== 'number') return null
  return { x: num(r.x, -20000, 20000, 0), y: num(r.y, -20000, 20000, 0), pageWidth: num(r.pageWidth, 0.1, 20000, 100), pageHeight: num(r.pageHeight, 0.1, 20000, 100) }
}

function readPaper(v: unknown): PaperChoice | null {
  const r = obj(v)
  return str(r.range) && str(r.shade) ? { range: str(r.range), shade: str(r.shade), grams: num(r.grams, 10, 3000, 100) } : null
}

function readInside(v: unknown): InsidePages | null {
  const r = obj(v)
  if (!str(r.documentId) || !str(r.documentKind) || !Array.isArray(r.pages)) return null
  const pages = r.pages.map(obj).filter((p) => str(p.view)).map((p) => ({ view: str(p.view), label: str(p.label) }))
  if (!pages.length) return null
  return { documentId: str(r.documentId), documentKind: str(r.documentKind), pages, openAt: Math.round(num(r.openAt, 0, pairsIn(pages.length) - 1, 0)) }
}

function readPose(v: unknown): CameraPose | null {
  const r = obj(v)
  if (typeof r.yaw !== 'number') return null
  return { yaw: num(r.yaw, -3600, 3600, 0), pitch: num(r.pitch, -89, 89, 0), zoom: num(r.zoom, 0.1, 12, 1), panX: num(r.panX, -4, 4, 0), panY: num(r.panY, -4, 4, 0) }
}

/** A stored product, or null for what is not one. */
export function normalizeProduct(raw: unknown): ProductDoc | null {
  const r = obj(raw)
  if (!str(r.type)) return null
  const type = productType(str(r.type))
  const d = createProduct(type.id)
  const [b, p, s, src, sur] = [obj(r.build), obj(r.pose), obj(r.studio), obj(r.source), obj(r.surfaces)]
  const surfaces: ProductDoc['surfaces'] = {}
  for (const role of ['front', 'back', 'cut', 'mask'] as const) {
    const link = readLink(sur[role])
    if (link) surfaces[role] = link
  }
  const shown = Array.isArray(r.insideShown) ? r.insideShown : []
  const inside = readInside(r.inside)
  return {
    version: PRODUCT_VERSION,
    // a product this build does not know keeps its name, and is shown as the one it knows best
    type: str(r.type),
    rtl: bool(r.rtl, d.rtl),
    width: num(r.width, 5, 10000, d.width),
    height: num(r.height, 5, 10000, d.height),
    binding: type.bindings.length ? one(r.binding, BINDINGS, d.binding ?? type.bindings[0]) : null,
    material: one(r.material, MATERIAL_IDS, d.material),
    materialColor: color(r.materialColor),
    roughness: num(r.roughness, 0, 1, d.roughness),
    finish: one(r.finish, FINISHES, 'none'),
    finishings: Object.fromEntries(Object.entries(obj(r.finishings)).flatMap(([name, v]) => (FINISHINGS.includes(v as FinishingId) ? [[name, v as FinishingId]] : []))),
    paper: readPaper(r.paper),
    insidePaper: readPaper(r.insidePaper),
    simulate: bool(r.simulate, true),
    underprint: bool(r.underprint, false),
    relief: num(r.relief, 0, 1, d.relief),
    source: str(src.documentId) && str(src.documentKind) ? { documentId: str(src.documentId), documentKind: str(src.documentKind), title: str(src.title) } : null,
    surfaces,
    inside,
    insideShown: inside ? [readLink(shown[0]), readLink(shown[1])] : [null, null],
    fit: one(r.fit, ['fill', 'fit', 'stretch'] as const, 'fill'),
    live: bool(r.live, false),
    build: {
      insideCaliper: num(b.insideCaliper, 30, 600, d.build.insideCaliper),
      coverCaliper: num(b.coverCaliper, 80, 5000, d.build.coverCaliper),
      opening: num(b.opening, 0, 180, d.build.opening),
      thickness: num(b.thickness, 0.05, 60, d.build.thickness),
      corner: num(b.corner, 0, 200, d.build.corner),
      curl: num(b.curl, 0, 1, d.build.curl),
      margin: num(b.margin, 0, 500, d.build.margin),
      cut: one(b.cut, ['artwork', 'ellipse', 'rounded', 'rectangle'] as const, d.build.cut),
      showParts: bool(b.showParts, true),
      onWall: bool(b.onWall, false),
    },
    pose: { x: num(p.x, -10000, 10000, 0), y: num(p.y, -10000, 10000, 0), z: num(p.z, -10000, 10000, 0), yaw: num(p.yaw, -360, 360, 0), pitch: num(p.pitch, -360, 360, 0), roll: num(p.roll, -360, 360, 0), scale: num(p.scale, 0.05, 20, 1) },
    views: Object.fromEntries(VIEW_IDS.map((id) => [id, readPose(obj(r.views)[id]) ?? DEFAULT_VIEWS[id]])) as Record<ViewId, CameraPose>,
    projection: one(r.projection, ['perspective', 'orthographic'] as const, 'perspective'),
    focal: num(r.focal, 12, 300, 50),
    studio: {
      light: one(s.light, ['soft', 'side', 'top'] as const, 'soft'),
      intensity: num(s.intensity, 0, 4, 1),
      rotation: num(s.rotation, -360, 360, 45),
      exposure: num(s.exposure, -5, 5, 0),
      contactShadow: bool(s.contactShadow, true),
      ground: bool(s.ground, true),
      background: color(s.background),
    },
    revision: Math.round(num(r.revision, 1, 1e9, 1)),
    revisedAt: num(r.revisedAt, 0, Number.MAX_SAFE_INTEGER, 0),
    revisedAs: str(r.revisedAs),
  }
}
