import type { FolioLong, Generated } from './longTypes'
import type { FolioPrint } from './print'
import type { RasterBlendMode } from '../../../services/blendModes'
import type { PathGeometry } from '../../trace/geometry/path'
import type { CreativeObject } from '../../../object/node'
import type { CreativeTree } from '../../../object/tree'
import type { Gradient } from '../../../services/gradients'
import type { CreativeColor } from '../../../services/color'
import type { DocumentColor } from '../../../services/colorManagement'
import type { ImageSource } from '../../../services/images'
import type { RichText } from '../../../services/richText'
import type { FolioStructure } from './structure'
import type { TypeStyles } from '../../../services/typeStyles'
import type { CellStyle, FolioTable, TableStyle } from './tableTypes'

/**
 * The Folio document (29.1–29.3).
 *
 * ## One unit is a point
 *
 * Every length in the model is in points; millimetres are how a person reads
 * and types them (`services/rulers`). A page of 210 × 280 mm is stored as
 * 595.2756 × 793.7008.
 *
 * ## Pages are objects, and nothing stores where they are
 *
 * A page is an object of the Core's tree, ordered among its siblings by a
 * fractional key — which is what makes two people reordering pages at once
 * converge. Where a page sits on the pasteboard is *derived* from the order
 * (`spreads.ts`), never stored, and a page's contents are its children in
 * **the page's own coordinates**: inserting a page at the front of a book of
 * five hundred moves no object at all.
 *
 * ## Text is not in frames
 *
 * A story is a text of its own; a frame points at one and holds its place in
 * the thread by another fractional key. Deleting a frame from the middle of a
 * thread therefore loses no word, and two frames threaded at once both end up
 * in the thread.
 */

export const FOLIO_MODE_ID = 'folio'
export const FOLIO_DOCUMENT_KIND = 'folio.document'
export const FOLIO_PAYLOAD_SCHEMA = 1

export const MM = 72 / 25.4

/** Top, inside, bottom, outside — the order every four-sided page measure is written in. Inside is left on a document without facing pages. */
export interface PageSides {
  top: number
  inside: number
  bottom: number
  outside: number
}

export interface ColumnGrid {
  count: number
  gutter: number
}

export interface BaselineGrid {
  start: number
  step: number
  relativeTo: 'page' | 'margin'
  /** Below this zoom (1 = 100%) the lines are not drawn: they would be a grey field. */
  threshold: number
  visible: boolean
}

export interface DocumentGrid {
  spacing: number
  subdivisions: number
  visible: boolean
}

export type PageNumbering = 'decimal' | 'decimal2' | 'decimal3' | 'upperRoman' | 'lowerRoman' | 'upperAlpha' | 'lowerAlpha'
export const PAGE_NUMBERINGS: readonly PageNumbering[] = ['decimal', 'decimal2', 'decimal3', 'upperRoman', 'lowerRoman', 'upperAlpha', 'lowerAlpha']

/** What a section says from the page it starts on until the next one. */
export interface PageSection {
  name: string
  prefix: string
  numbering: PageNumbering
  /** `null`: carry on from the page before. */
  start: number | null
  marker: string
}

export interface PageGuide {
  id: string
  /** `x` is a vertical guide, at a distance from the page's left; `y` a horizontal one. */
  axis: 'x' | 'y'
  at: number
  locked: boolean
  /** Drawn across the whole spread rather than the page alone. */
  spread: boolean
}

export interface GuideView {
  visible: boolean
  locked: boolean
  snap: boolean
  /** Drawn behind the frames rather than over them. */
  behind: boolean
}

/** The document-wide setup a page takes what it does not set itself from. */
export interface FolioSetup {
  width: number
  height: number
  facing: boolean
  /** Which edge the pages are bound on: `right` for books read right to left. */
  binding: 'left' | 'right'
  /** The number of the first page, when no section says otherwise; an odd one starts on a right-hand page. */
  startNumber: number
  margins: PageSides
  columns: ColumnGrid
  bleed: PageSides
  slug: PageSides
  baseline: BaselineGrid
  grid: DocumentGrid
  guides: GuideView
  /** Pixels an inch under which a picture is said to be too coarse for the size it is printed at. */
  minPpi: number
  /** Straight quotes become the language's own as they are typed. */
  smartQuotes: boolean
}

/* ------------------------------------------------------------------ */
/* Domains                                                             */
/* ------------------------------------------------------------------ */

export interface PageDomain {
  type: 'folio.page'
  /** `null`: the document's. */
  width: number | null
  height: number | null
  margins: PageSides | null
  columns: ColumnGrid | null
  /** The master applied; always `null` on a master's own pages. */
  masterId: string | null
  /** The master's items are not drawn on this page. */
  hideMaster: boolean
  /** Keeps to the spread of the page before it: a gatefold, a spread of three. */
  join: boolean
  section: PageSection | null
  guides: readonly PageGuide[]
}

export interface MasterDomain {
  type: 'folio.master'
  prefix: string
  basedOn: string | null
}

export type FrameContent = 'graphic' | 'text' | 'image'
export type FrameShape = 'rect' | 'ellipse' | 'path'
export type CornerKind = 'round' | 'bevel' | 'inverse' | 'inset'

export interface FrameShadow {
  color: CreativeColor
  opacity: number
  x: number
  y: number
  blur: number
}

/**
 * How a frame stands in a text. `inline`, it takes room in its line like a
 * letter, `shift` above the baseline. `custom`, it takes none: its `x` and `y`
 * edges are put on the same edges of what `overX` and `overY` name, and moved.
 */
export interface FrameAnchor {
  mode: 'inline' | 'custom'
  shift: number
  x: 'left' | 'center' | 'right'
  y: 'top' | 'center' | 'bottom'
  overX: 'character' | 'column' | 'frame' | 'page'
  overY: 'line' | 'column' | 'frame' | 'page'
  dx: number
  dy: number
}
export type VerticalAlign = 'top' | 'center' | 'bottom' | 'justify'
export type FirstBaseline = 'ascent' | 'capHeight' | 'leading' | 'fixed'
export type WrapMode = 'none' | 'box' | 'contour' | 'jump' | 'column'
export type ImageFit = 'fill' | 'fit' | 'stretch' | 'center' | 'none'

export interface FrameText {
  storyId: string
  /** The frame's place in its story's thread, a fractional key. */
  thread: string
  columns: number
  gutter: number
  insets: PageSides
  align: VerticalAlign
  firstBaseline: FirstBaseline
  /** The least distance of the first baseline from the inset; the distance itself when `fixed`. */
  firstBaselineMin: number
  /** Not pushed aside by other frames' wrap. */
  ignoreWrap: boolean
}

/** The edge of what a picture shows: what text runs round, and what the picture can be cut out by. */
export interface ImageOutline {
  from: 'alpha' | 'path'
  /** The path's name in the file. */
  name: string
  /** Opacity, 0–1, from which a pixel counts as part of the picture. */
  threshold: number
  /** Text runs inside it and not round it. */
  invert: boolean
  /** Its points were moved by hand: it is no longer what the file says. */
  edited?: true
  /** Closed rings, `[x, y, …]`, each a fraction of the picture's width and height. */
  rings: readonly (readonly number[])[]
}

/**
 * Another document of the project, placed live (29.9). `blobId` is how it looked
 * when it was last looked at — the picture a page shows while the source is being
 * drawn again, has changed, or is not here any more — so a page never goes blank.
 */
export interface DocumentSource {
  kind: 'document'
  documentId: string
  /** What sort of document it is: whose render provider draws it. */
  documentKind: string
  /** When what is shown had last been changed. */
  seenAt: number
  blobId: string
  /** One of its pages, saved states or symbols; null for all of it. */
  view: string | null
  viewName: string
  /** The only layers shown, or null for every one that shows in the source. */
  layers: readonly string[] | null
  /** Made of lines: printed as sharp as the printer is, at any size. */
  vector: boolean
  /** The spot inks it prints with. */
  spots: readonly string[]
}

export type FrameSource = ImageSource | DocumentSource

export interface FrameImage {
  source: FrameSource
  name: string
  /** The file's pixels. */
  width: number
  height: number
  /** Where the picture is inside the frame: its top-left and scale, points per pixel. */
  x: number
  y: number
  scaleX: number
  scaleY: number
  /** Refit when the frame is resized. */
  autoFit: ImageFit
  alt: string
  outline: ImageOutline | null
  /** Only what is inside the outline is printed. */
  clipped: boolean
}

/** Which side of what it goes round text may be on. */
export type WrapSide = 'both' | 'left' | 'right' | 'largest'

export interface FrameWrap {
  mode: WrapMode
  offsets: PageSides
  side: WrapSide
}

/** What of a master's item a page has changed; the rest stays the master's. */
export type OverrideKey = 'style' | 'transform' | 'size' | 'shape' | 'fill' | 'stroke' | 'opacity' | 'text' | 'story' | 'image' | 'wrap' | 'effects' | 'flags' | 'name'

export interface FrameOverride {
  itemId: string
  keys: readonly OverrideKey[]
  /** The page does without the item. */
  removed: boolean
}

export interface FrameDomain {
  type: 'folio.frame'
  /** Its object style. The frame keeps its own look: what differs from the style's is what it has changed. */
  style: string | null
  content: FrameContent
  shape: FrameShape
  width: number
  height: number
  cornerRadius: number
  corner: CornerKind
  /** A radius for each corner, from the top left clockwise, in place of `cornerRadius`. */
  corners: readonly [number, number, number, number] | null
  /** A free shape's edge, in fractions of the frame. */
  path: PathGeometry | null
  fill: CreativeColor | null
  /** Painted instead of the fill, when it has one (`model/gradient.ts`). */
  gradient: Gradient | null
  stroke: CreativeColor | null
  strokeWidth: number
  opacity: number
  /** What it paints is laid over the inks beneath instead of clearing them (29.12): its fill and its text, its stroke. */
  overprint: { fill: boolean; stroke: boolean }
  /** On the page to be worked with, never printed (29.12). */
  nonprinting: boolean
  blend: RasterBlendMode
  shadow: FrameShadow | null
  text: FrameText | null
  image: FrameImage | null
  wrap: FrameWrap
  override: FrameOverride | null
  /** It stands in a text, and is on no page of its own. */
  anchor: FrameAnchor | null
}

/** How a frame looks, apart from where it is, what is in it and what shape it is. */
export interface FrameLook extends Pick<FrameDomain, 'fill' | 'gradient' | 'stroke' | 'strokeWidth' | 'cornerRadius' | 'corner' | 'corners' | 'opacity' | 'blend' | 'shadow' | 'wrap'>, Omit<FrameText, 'storyId' | 'thread'> {
  /** How its picture is fitted. */
  fit: ImageFit
}

export interface ObjectStyle {
  id: string
  name: string
  basedOn: string | null
  group?: string
  look: Partial<FrameLook>
}

export type FolioDomain = PageDomain | MasterDomain | FrameDomain
export type FolioObject = CreativeObject<FolioDomain>
export type FolioPage = CreativeObject<PageDomain>
export type FolioMaster = CreativeObject<MasterDomain>
export type FolioFrame = CreativeObject<FrameDomain>
export type FolioTree = CreativeTree<FolioDomain>

export interface FolioStory {
  id: string
  name: string
  content: RichText
  /** It is made from the rest of the publication (29.11). */
  generated?: Generated
  /** It is a table, whose cells are stories of their own; its own words are none (29.10). */
  table?: FolioTable
}

export interface FolioPayload {
  setup: FolioSetup
  tree: FolioTree
  stories: Readonly<Record<string, FolioStory>>
  styles: TypeStyles
  objectStyles: readonly ObjectStyle[]
  tableStyles: readonly TableStyle[]
  cellStyles: readonly CellStyle[]
  color: DocumentColor
  print: FolioPrint
  long: FolioLong
  structure: FolioStructure
  /** What a newer build wrote beside the fields this one knows, kept as it was. */
  extra?: Readonly<Record<string, unknown>>
}

export const isPage = (o: FolioObject | undefined): o is FolioPage => o?.domain.type === 'folio.page'
export const isMaster = (o: FolioObject | undefined): o is FolioMaster => o?.domain.type === 'folio.master'
export const isFrame = (o: FolioObject | undefined): o is FolioFrame => o?.domain.type === 'folio.frame'

/**
 * Characters that stand for something the page decides, in the private use area
 * so no typed text can be mistaken for one. They are ordinary characters to the
 * text engine's editing; `variables.ts` replaces them before a page is laid out.
 */
export const VAR_PAGE_NUMBER = '\uE0F1'
export const VAR_SECTION_MARKER = '\uE0F2'
export const VAR_PAGE_COUNT = '\uE0F3'
