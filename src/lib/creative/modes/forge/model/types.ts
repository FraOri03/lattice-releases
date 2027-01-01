import type { ForgeSlice } from './slices'
import type { CreativeObject, DomainPayload } from '../../../object/node'
import type { CreativeTree } from '../../../object/tree'
import type { RgbWorkingSpace } from '../../../services/colorManagement'
import type { GroupBlendMode, RasterBlendMode } from '../../../services/blendModes'
import type { CreativeReference } from '../../../core/document'
import type { PictureOrigin } from '../../../interop/pictureOrigin'
import type { Depth } from '../raster/tiles'
import type { Homography } from '../raster/transform'
import type { Adjustment } from '../adjust/types'
import type { FilterStack } from '../filters/registry'
import type { LayerStyles } from '../styles/registry'
import type { FillSpec } from './fill'
import type { FillRule, PathGeometry } from '../../trace/geometry/path'
import type { PathTextOptions } from '../../trace/geometry/textOnPath'
import type { StrokeGeometryStyle } from '../../trace/geometry/stroke'
import type { Matrix } from '../../../object/transform'
import type { RichText } from '../../../services/richText'
import type { TypeStyles } from '../../../services/typeStyles'

/**
 * The Forge document model (28.1).
 *
 * A Forge document is the Core's object tree (25.4) — layers are objects —
 * whose pixel layers, masks and saved selections hold **tile maps**: tile
 * coordinates to tile ids (`raster/tiles.ts`). The payload is therefore small
 * structured data however large the picture is: an 8000 × 8000 layer is at
 * most 1,024 short strings, and the pixels themselves are blobs in the
 * project's storage (`raster/tileStore.ts`).
 *
 * ## Order
 *
 * Siblings are ordered by the Core's fractional index, **bottom to top**:
 * the first child is painted first. The layers panel shows them reversed, top
 * first, as every image editor does.
 *
 * ## Layers stay in document space
 *
 * A pixel layer's tiles are aligned to the document's tile grid and its
 * transform is always the identity. Moving a layer re-tiles it — an exact
 * copy for whole pixels — rather than carrying an offset every reader would
 * have to apply. The compositor then reads tile (x, y) of every layer for
 * tile (x, y) of the picture, which is what keeps compositing a tile one pass
 * per layer, on the GPU and in the reference alike.
 */

export const FORGE_MODE_ID = 'forge'
export const FORGE_DOCUMENT_KIND = 'forge.document'

/** Payload schema this build writes. 1 is the first tiled document (28.1). */
export const FORGE_PAYLOAD_SCHEMA = 1

/** The largest canvas side Forge accepts, in pixels. Twice the 25.7 target, with room for a crop. */
export const MAX_CANVAS_SIDE = 30000

/** Tile coordinates (`"tx,ty"`) to tile ids. Absent is transparent (or, in a mask, its background). */
export type TileMap = Readonly<Record<string, string>>

/** What a layer refuses to have changed, short of being locked altogether. */
export interface LayerLocks {
  /** Its pixels cannot be painted or filtered. */
  pixels: boolean
  /** It cannot be moved or transformed. */
  position: boolean
  /** Painting keeps every pixel's transparency: only where it already has colour is changed. */
  alpha: boolean
}

export const NO_LOCKS: LayerLocks = { pixels: false, position: false, alpha: false }

/**
 * A layer mask: a single-channel tile map at the document's depth, white where
 * the layer shows. Its *background* is the value of every tile the map does
 * not name — a "reveal all" mask is empty and white, a "hide all" one empty
 * and black — so a fresh mask on an 8000 × 8000 layer costs nothing.
 */
export interface LayerMask {
  /** What the mask holds, tile by tile; for a vector mask, what the path draws (28.4). */
  tiles: TileMap
  /** 0..1: the value of an absent tile. */
  background: 0 | 1
  enabled: boolean
  /** 0..1: how strongly the mask hides; 0.5 lets half of what it hides through. */
  density: number
  /** Pixels of feather applied when compositing, non-destructively. */
  feather: number
  /** Moves with the layer when the layer is moved. */
  linked: boolean
  /**
   * The path the tiles are drawn from, for a vector mask (28.4). The tiles are
   * made again whenever it changes, so the mask is one representation to
   * everything that draws it; it cannot be painted until it is rasterised.
   */
  vector?: VectorMaskSource
}

/** A path as the source of a mask: the shared vector geometry, the rule it is filled by, and whether the outside is shown instead. */
export interface VectorMaskSource {
  geometry: PathGeometry
  rule: FillRule
  invert: boolean
}

/** The colours a layer can be labelled with, to find it among hundreds (28.3). Named, so a label is never only a colour. */
export const LAYER_LABELS = ['red', 'orange', 'yellow', 'green', 'blue', 'violet', 'gray'] as const
export type LayerLabel = (typeof LAYER_LABELS)[number]

interface LayerCommon {
  /** A colour label, shown beside the name with the colour's name (28.3). */
  label?: LayerLabel
  /** Effects drawn around, over and under the layer's pixels (28.3): re-editable, never written into them. */
  styles?: LayerStyles
  opacity: number
  /** Fill opacity: the pixels' own opacity, separate from the layer's (and from its effects, when there are any). */
  fill: number
  /** Clipped to the nearest unclipped layer below: shows only where that layer has pixels. */
  clip: boolean
  locks: LayerLocks
  mask: LayerMask | null
}

/** A pixel layer: tiles at the document's depth, RGBA, straight alpha. */
export interface ForgePixelDomain extends DomainPayload, LayerCommon {
  readonly type: 'forge.pixel'
  blend: RasterBlendMode
  tiles: TileMap
  /** Filters applied when the layer is drawn, never to its pixels (28.9): re-editable, reorderable, masked. */
  filters?: FilterStack
}

/** A group: its children composited together, then onto what is below (or straight through, when pass-through). */
export interface ForgeGroupDomain extends DomainPayload, LayerCommon {
  readonly type: 'forge.group'
  blend: GroupBlendMode
  /** Collapsed in the layers panel. Not an edit: a preference saved with the document. */
  collapsed: boolean
}

/**
 * An adjustment layer (28.8): no pixels of its own — it changes what is below
 * it (in its group, or only its clipping base when clipped) by an adjustment,
 * live and re-editable, through its mask, at its opacity and blend mode.
 */
export interface ForgeAdjustmentDomain extends DomainPayload, LayerCommon {
  readonly type: 'forge.adjustment'
  blend: RasterBlendMode
  adjustment: Adjustment
}

/**
 * A fill layer (28.3): a solid colour, a gradient or a pattern over the whole
 * canvas — no pixels of its own, drawn from tiles made on demand, so it costs
 * nothing to store and stays sharp at any canvas size. Re-editable; rasterised
 * only when asked.
 */
export interface ForgeFillDomain extends DomainPayload, LayerCommon {
  readonly type: 'forge.fill'
  blend: RasterBlendMode
  paint: FillSpec
}

/** Where a smart object's content lives (28.3): inside the document, or in another document or file of the project. */
export type SmartSource =
  | {
      kind: 'embedded'
      name: string
      /** The content, a document of its own: its layers stay layers, and can be edited and returned. */
      content: ForgePayload
    }
  | {
      kind: 'linked'
      /** The link (25.6): what it points at, and when it last looked. */
      ref: CreativeReference
      /** The kind of what it points at (`trace.drawing`, `forge.document`, or `asset`), so the right provider renders it. */
      documentKind: string
      /** What it was called when last read, for when it cannot be read now. */
      title: string
      /** Device pixels per source unit the rendition was made at. */
      resolution: number
      /**
       * What the rendition's colours went through to be in this document (28.14,
       * 25.6): each conversion, by the names of what it was from and to — a source's
       * own, and this document's — so a link never changes a colour without saying so.
       * Absent: nothing was converted.
       */
      converted?: readonly { from: string; to: string }[]
    }

/**
 * What a smart object holds (28.3): its source, a **rendition** of that source
 * at its own resolution — tiles, so opening a document does not render it
 * again — and the matrix that places the rendition in the document.
 *
 * The transform is non-destructive because the rendition is never resampled
 * into the document: the layer draws it through `matrix` when it is drawn, so a
 * hundred nudges are one matrix and the original is always what is resampled.
 */
export interface SmartSpec {
  source: SmartSource
  raster: TileMap
  /** The rendition's size in its own pixels. */
  width: number
  height: number
  /** Rendition pixels to document pixels. */
  matrix: Homography
  /** Content was edited, or the link changed, since the rendition was made. */
  dirty?: boolean
}

/** A smart object (28.3): content that stays what it is, placed and transformed without being resampled. */
export interface ForgeSmartDomain extends DomainPayload, LayerCommon {
  readonly type: 'forge.smart'
  blend: RasterBlendMode
  smart: SmartSpec
  /** Smart filters (28.9): the same stack a pixel layer has, applied to what the object shows. */
  filters?: FilterStack
}

/** A shape's outline stroke (28.11): a paint, and the shared stroke geometry's style — width, caps, joins, miter limit, dashes. */
export interface ShapeStroke {
  paint: FillSpec
  style: StrokeGeometryStyle
  /** Where the width goes: astride the outline (absent), or all of it inside or outside. */
  align?: 'inside' | 'outside'
}

/**
 * What a shape layer holds (28.11): **the shared vector geometry** (`trace/geometry/path.ts`,
 * the Core's path model — the very representation Trace's paths are, so a path
 * moves between them with nothing to convert), the rule it is filled by, a fill
 * and a stroke, and the matrix that places it in the document.
 */
export interface ShapeSpec {
  geometry: PathGeometry
  rule: FillRule
  fill: FillSpec | null
  stroke: ShapeStroke | null
  /** Geometry coordinates to document pixels. */
  matrix: Matrix
}

/**
 * A shape layer (28.11): a vector shape in a raster document, drawn from its
 * definition at whatever resolution it is asked at, so it is sharp at any zoom
 * and any canvas size, and costs nothing to store. Re-editable; rasterised only
 * when asked.
 */
export interface ForgeShapeDomain extends DomainPayload, LayerCommon {
  readonly type: 'forge.shape'
  blend: RasterBlendMode
  shape: ShapeSpec
}

/**
 * What a text layer holds (28.11): the **shared content model** — spans with
 * character attributes, paragraph attributes on the line ends — which is what
 * Trace's text objects hold, laid out by the shared engine. A point's text runs
 * from where it is placed; an area's is set in a box.
 */
export interface TextSpec {
  content: RichText
  mode: 'point' | 'area' | 'path'
  /** What a path's text runs along, in the text's own space (28.11); only with `mode: 'path'`. */
  path?: PathTextOptions
  /** An area's box, in the text's own space; unused by a point's text. */
  width: number
  height: number
  /** Where the text's origin is in the document: the top left of its box or line, and its turn in degrees. */
  x: number
  y: number
  rotation: number
  /** What the characters are painted with where they set no colour of their own. */
  paint: FillSpec
  /** The project's character and paragraph styles the content may name. */
  styles?: TypeStyles
}

/**
 * A text layer (28.11): live, re-editable text drawn by the suite's text engine
 * at the resolution it is asked at; rasterised only when asked, once, undoably.
 */
export interface ForgeTextDomain extends DomainPayload, LayerCommon {
  readonly type: 'forge.text'
  blend: RasterBlendMode
  text: TextSpec
}

export type ForgeLayerDomain = ForgePixelDomain | ForgeGroupDomain | ForgeAdjustmentDomain | ForgeFillDomain | ForgeSmartDomain | ForgeShapeDomain | ForgeTextDomain

export type ForgeLayer = CreativeObject<ForgeLayerDomain>
export type ForgeTree = CreativeTree<ForgeLayerDomain>

/** A saved selection — an alpha channel — named by the person who saved it. */
export interface ForgeChannel {
  id: string
  name: string
  tiles: TileMap
}

export interface ForgeColorSettings {
  /** The working RGB space the pixels are encoded in — the Core's (`colorManagement.ts`). */
  rgb: RgbWorkingSpace
  /**
   * Blend in linear light rather than in the encoded values. Off by default,
   * as in the reference raster editors: blend modes are defined, and expected,
   * on gamma-encoded values; linear blending is more physical and different
   * from what the same file shows anywhere else.
   */
  linearBlend: boolean
}

export interface ForgeCanvas {
  width: number
  height: number
  /** Pixels per inch: what printing at "actual size" means. Changing it resamples nothing. */
  ppi: number
  /**
   * The bleed — pagina al vivo, the Core's (`services/bleed.ts`) — in pixels,
   * top, right, bottom, left, *inside* the canvas: the canvas's edge is the
   * bleed's, and the trim is the canvas less this. Absent: none, the trim is
   * the canvas.
   */
  bleed?: readonly [number, number, number, number]
}

/** What one layer was when a comp was saved: the states a comp keeps (28.3). Position is not one: layers stay in document space. */
export interface LayerCompState {
  hidden: boolean
  opacity: number
  fill: number
  blend: string
  /** Its styles were on. */
  styles: boolean
}

/** A layer comp (28.3): a named set of layer states a person can return to, and choose in a placement. */
export interface LayerComp {
  id: string
  name: string
  comment: string
  layers: Readonly<Record<string, LayerCompState>>
}

/**
 * What a photograph says about itself (28.12): the fields a person edits —
 * written to XMP and EXIF on export, as the export's policy allows — the
 * facts read on import, shown and never edited, and the blocks as read, kept
 * so an export can write them back (`io/metadata.ts`).
 */
export interface ForgeMetadata {
  title: string
  /** People, separated by semicolons (XMP's dc:creator is a sequence). */
  creator: string
  copyright: string
  description: string
  keywords: string[]
  camera?: string
  lens?: string
  exposure?: { time?: number; fNumber?: number; iso?: number; focalLength?: number }
  /** When it was taken, `YYYY-MM-DDTHH:MM:SS`, local to the camera. */
  taken?: string
  location?: { lat: number; lon: number; alt?: number }
  software?: string
  /** EXIF as a TIFF structure, base64: IFD0's descriptive tags, the EXIF, GPS and interoperability directories. */
  exif?: string
  /** The XMP packet, as read. */
  xmp?: string
  /** The file it was opened from. */
  source?: { name: string; format: string; bits?: number; profile?: string }
  /** The document of another environment it was made from (30.12): a frame of a film. */
  from?: PictureOrigin
}

export interface ForgePayload {
  canvas: ForgeCanvas
  depth: Depth
  color: ForgeColorSettings
  tree: ForgeTree
  channels: readonly ForgeChannel[]
  /** The layer being worked on when the document was last saved. */
  activeLayerId: string | null
  /**
   * The active selection (28.2): a one-channel tile map at the document's
   * depth, absent tiles not selected — or null for no selection. In the
   * document so that selecting is an undoable step, as in the reference
   * editors' history, and so a reopened image has the selection it was left
   * with.
   */
  selection: TileMap | null
  /** EXIF, IPTC and XMP, read on import and edited in the Document panel (28.12). Absent for an image made in Forge until someone types into it. */
  metadata?: ForgeMetadata
  /** Named rectangles of the picture, exported as files of their own (28.13). */
  slices?: readonly ForgeSlice[]
  /** Saved layer states (28.3). */
  comps?: readonly LayerComp[]
  /** Fields a newer build wrote that this one does not know, kept as they are (25.8's round trip). */
  extra?: Readonly<Record<string, unknown>>
}

export function isPixelLayer(o: CreativeObject<ForgeLayerDomain> | undefined): o is CreativeObject<ForgePixelDomain> {
  return o?.domain.type === 'forge.pixel'
}

export function isGroupLayer(o: CreativeObject<ForgeLayerDomain> | undefined): o is CreativeObject<ForgeGroupDomain> {
  return o?.domain.type === 'forge.group'
}

export function isAdjustmentLayer(o: CreativeObject<ForgeLayerDomain> | undefined): o is CreativeObject<ForgeAdjustmentDomain> {
  return o?.domain.type === 'forge.adjustment'
}

export function isFillLayer(o: CreativeObject<ForgeLayerDomain> | undefined): o is CreativeObject<ForgeFillDomain> {
  return o?.domain.type === 'forge.fill'
}

export function isSmartLayer(o: CreativeObject<ForgeLayerDomain> | undefined): o is CreativeObject<ForgeSmartDomain> {
  return o?.domain.type === 'forge.smart'
}

export function isShapeLayer(o: CreativeObject<ForgeLayerDomain> | undefined): o is CreativeObject<ForgeShapeDomain> {
  return o?.domain.type === 'forge.shape'
}

export function isTextLayer(o: CreativeObject<ForgeLayerDomain> | undefined): o is CreativeObject<ForgeTextDomain> {
  return o?.domain.type === 'forge.text'
}

/** A layer whose pixels are a function of its definition rather than stored: drawn from tiles made on demand. */
export function isComputedLayer(o: CreativeObject<ForgeLayerDomain> | undefined): o is CreativeObject<ForgeFillDomain | ForgeSmartDomain | ForgeShapeDomain | ForgeTextDomain> {
  const t = o?.domain.type
  return t === 'forge.fill' || t === 'forge.smart' || t === 'forge.shape' || t === 'forge.text'
}

/** A layer that has pixels to show, stored or computed: what filters, styles and a layer's mask apply to. */
export function isTiledLayer(o: CreativeObject<ForgeLayerDomain> | undefined): o is CreativeObject<ForgePixelDomain | ForgeFillDomain | ForgeSmartDomain | ForgeShapeDomain | ForgeTextDomain> {
  const t = o?.domain.type
  return t === 'forge.pixel' || t === 'forge.fill' || t === 'forge.smart' || t === 'forge.shape' || t === 'forge.text'
}
