import type { CreativeObject } from '../../../object/node'
import type { CreativeTree } from '../../../object/tree'
import type { CreativeColor } from '../../../services/color'
import type { Gradient } from '../../../services/gradients'
import type { Matrix } from '../../../object/transform'
import type { GridSettings, Guide, SpatialUnit } from '../../../services/rulers'
import type { DocumentColor } from '../../../services/colorManagement'
import type { ImageSource } from '../../../services/images'
import type { FillRule, PathGeometry } from '../geometry/path'
import type { ShapeParams } from '../geometry/shapes'
import type { PathTextOptions } from '../geometry/textOnPath'
import type { BooleanOp } from '../geometry/boolean'
import type { LineCap, LineJoin } from '../geometry/stroke'
import type { TextSpan } from '../../../services/richText'
import type { CharacterAttributes, ParagraphAttributes, TypeStyles } from '../../../services/typeStyles'

/**
 * The Trace document model (26.1).
 *
 * A Trace document is a Creative Core tree (25.4) whose objects carry one of
 * the domain payloads below, plus the document furniture that is not an object
 * — artboards and settings.
 *
 * ## What the Core sees and what it does not
 *
 * The Core sees identity, hierarchy, fractional order, the transform, the four
 * flags and metadata. Everything under `domain` is Trace's: path geometry,
 * appearance, layer colour. The domain `type` strings are namespaced
 * (`trace.path`) so an object found anywhere names its owner.
 *
 * ## Additive evolution, on purpose
 *
 * The unions below grow in later subphases — gradients and patterns join
 * `Paint` in 26.5, effects join the appearance in 26.6, text and symbol
 * instances join `TraceDomain` in 26.8 and 26.9. Adding a member to a union
 * does not change the meaning of any document already written, so it needs no
 * schema bump; changing what an existing field *means* does, and goes through
 * `objectVersions` with a migration. That line is why the shapes here are
 * deliberately the final ones for the fields they do have.
 */

export const TRACE_MODE_ID = 'trace'
export const TRACE_DOCUMENT_KIND = 'trace.document'

/** Payload schema this build writes. */
export const TRACE_PAYLOAD_SCHEMA = 1

/* ------------------------------------------------------------------ */
/* Paint                                                               */
/* ------------------------------------------------------------------ */

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity'

export const BLEND_MODES: readonly BlendMode[] = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
]

export interface NoPaint {
  type: 'none'
}

/**
 * A flat colour. The colour is stored even when a global swatch supplies it:
 * `swatchId` says where it comes from and is resolved at paint time, and the
 * stored colour is what a document shows when the swatch is gone — a missing
 * swatch degrades to "the colour it last was", never to black.
 */
export interface SolidPaint {
  type: 'solid'
  color: CreativeColor
  swatchId?: string
  /**
   * A spot ink (26.11): its name, its alternate at full strength and the tint
   * painted. Kept on the paint itself — not only on the swatch — so the ink
   * survives wherever the paint goes: copied, placed, exported, opened where
   * the palette is not. `color` is the tinted alternate, what it falls back to.
   */
  spot?: SpotUse
}

/** A spot ink as a paint uses it (26.11). */
export interface SpotUse {
  /** The ink's name: what its plate is called, and what a printer mixes. */
  name: string
  /** What the ink looks like at full strength, in Lab or CMYK. */
  alternate: CreativeColor
  /** 0..1 of full strength. */
  tint: number
}

/** A point in the unit square of an object's geometric bounds, in its own space. */
export interface UnitPoint {
  x: number
  y: number
}

/**
 * A gradient (26.5). The ramp — stops, midpoints, the space it mixes in — is
 * the Core's shared definition; what Trace adds is where it lies on the object.
 *
 * The handles are stored in the **unit square of the object's geometric
 * bounds**, in its own space: (0, 0) is its top-left, (1, 1) its bottom-right.
 * That is what makes a gradient follow its object through a move, a transform,
 * a resize that folds into a live shape's parameters, and an edit that changes
 * the outline — the way every editor's gradients behave. The ramp itself is
 * measured in the object's own space, so a linear gradient's bands are
 * perpendicular to its axis on the object, whatever the box's proportions.
 */
export interface GradientPaint {
  type: 'gradient'
  gradient: Gradient
  /** Where the ramp starts (linear), or its centre (radial, conic). */
  origin: UnitPoint
  /** The far end of the main axis. */
  end: UnitPoint
  /**
   * The end of the second axis of a radial or conic gradient — an ellipse.
   * Absent: perpendicular to the main axis and as long, in the object's space.
   */
  cross?: UnitPoint
  /** A global gradient swatch this comes from; `gradient` is its last value. */
  swatchId?: string
}

/**
 * A pattern (26.5): the tile of a pattern in the document's library, repeated.
 * `transform` maps pattern space to the object's own space, and is the
 * pattern's **own** transform: scaling or rotating the pattern changes it and
 * not the object, and moving or transforming the object carries the pattern
 * with it, because the pattern lives in the object's space.
 */
export interface PatternPaint {
  type: 'pattern'
  patternId: string
  transform: Matrix
}

export type Paint = NoPaint | SolidPaint | GradientPaint | PatternPaint

export type PaintType = Paint['type']

/* ------------------------------------------------------------------ */
/* Appearance                                                          */
/* ------------------------------------------------------------------ */

export type StrokeAlign = 'center' | 'inside' | 'outside'

export interface StrokeProps {
  /** In document units, measured in document space — see `render/scene.ts`. */
  width: number
  align: StrokeAlign
  cap: LineCap
  join: LineJoin
  miterLimit: number
  dash: number[]
  dashOffset: number
  /**
   * `exact` (absent): the pattern runs on from the start of the path, as SVG
   * draws it. `corners`: each stretch between corners — and between the ends
   * of an open path — gets a whole number of patterns, stretched to fit, so a
   * dash sits centred on every corner and at every end (26.5).
   */
  dashAlign?: DashAlign
  /**
   * A variable width (26.5): the width at points along the path, as fractions
   * of its length and multiples of `width`, interpolated linearly between
   * them. Absent or empty is a uniform stroke.
   */
  profile?: WidthPoint[]
}

export type DashAlign = 'exact' | 'corners'

export interface WidthPoint {
  /** 0..1 of the path's length. */
  at: number
  /** A multiple of the stroke's width. */
  width: number
}

interface AppearanceItemBase {
  id: string
  paint: Paint
  opacity: number
  blend: BlendMode
  visible: boolean
  /**
   * Prints over what is beneath instead of knocking it out (26.11): the
   * plates this paint does not use keep their ink. Absent is knockout.
   */
  overprint?: boolean
  /**
   * Effects on this item alone (26.6) — roughen only the stroke, shadow only
   * the fill — applied in order to what the item paints.
   */
  effects?: Effect[]
}

export interface FillItem extends AppearanceItemBase {
  kind: 'fill'
}

export interface StrokeItem extends AppearanceItemBase {
  kind: 'stroke'
  stroke: StrokeProps
}

export type AppearanceItem = FillItem | StrokeItem

/**
 * What an object paints, as an ordered stack — **paint order, first item at
 * the bottom**. One fill and one stroke is the common case and the stack's
 * two-item form; 26.5 lets it hold several of each and 26.6 adds effects,
 * without changing what the two-item form means.
 */
export interface Appearance {
  items: AppearanceItem[]
  /** Object opacity, applied to the whole stack after it is composed. */
  opacity: number
  blend: BlendMode
  /**
   * An isolated group's children blend with each other only, not with what is
   * beneath the group (26.5). Opacity below 1 or a blend mode other than
   * normal isolate a group anyway, as they do in SVG and CSS.
   */
  isolate?: boolean
  /**
   * In a knockout group each child composites against what was beneath the
   * *group*, not over its earlier siblings: where they overlap, the later one
   * replaces the earlier (26.5).
   */
  knockout?: boolean
  /**
   * Effects on the whole object or group (26.6), applied in order: geometric
   * ones change the outline every item paints, raster ones filter the
   * composed result.
   */
  effects?: Effect[]
  /**
   * The graphic style this appearance was applied from (26.6). The appearance
   * itself is a copy; the id is what "redefine" and "detach" act on, and any
   * edit to the appearance detaches it.
   */
  styleId?: string
}

/* ------------------------------------------------------------------ */
/* Live effects (26.6)                                                 */
/* ------------------------------------------------------------------ */

interface EffectBase {
  id: string
  visible: boolean
}

/** Scale, move and rotate about the object's centre, and repeat: each copy transformed again. */
export interface TransformEffect extends EffectBase {
  type: 'transform'
  /** Percentages as fractions: 1 is unchanged. */
  scaleX: number
  scaleY: number
  moveX: number
  moveY: number
  /** Degrees, clockwise on a y-down page. */
  rotate: number
  /** Copies drawn besides the original, each one step further. */
  copies: number
}

/** Grow (positive) or shrink the outline — 26.4's offset core. */
export interface OffsetEffect extends EffectBase {
  type: 'offset'
  distance: number
  join: 'miter' | 'round' | 'bevel'
  miterLimit: number
}

export type WarpStyle = 'arc' | 'arch' | 'bulge' | 'flag' | 'wave' | 'rise' | 'inflate' | 'squeeze'

export const WARP_STYLES: readonly WarpStyle[] = ['arc', 'arch', 'bulge', 'flag', 'wave', 'rise', 'inflate', 'squeeze']

/** A named envelope over the object's box. `bend` −1..1; the distortions skew it, −1..1. */
export interface WarpEffect extends EffectBase {
  type: 'warp'
  style: WarpStyle
  bend: number
  horizontal: number
  vertical: number
  /** The axis the bend runs along. */
  axis: 'horizontal' | 'vertical'
}

/** Free distort: where the box's four corners go — top-left, top-right, bottom-right, bottom-left, in its unit square. */
export interface DistortEffect extends EffectBase {
  type: 'distort'
  corners: [UnitPoint, UnitPoint, UnitPoint, UnitPoint]
}

/**
 * Roughen: points along the outline, each moved at random by up to `size`.
 * The randomness is seeded and the seed stored, so a document looks the same
 * on every machine and every load.
 */
export interface RoughenEffect extends EffectBase {
  type: 'roughen'
  size: number
  /** Points per 100 units of length. */
  detail: number
  smooth: boolean
  seed: number
}

/** Zig-zag: ridges of `size` along every segment. */
export interface ZigzagEffect extends EffectBase {
  type: 'zigzag'
  size: number
  /** Ridges per segment. */
  ridges: number
  smooth: boolean
}

/** Round every corner where the outline turns. */
export interface RoundCornersEffect extends EffectBase {
  type: 'roundCorners'
  radius: number
}

/**
 * Scribble: the fill drawn as a pen scribbling back and forth across the shape
 * at `angle`, lines `spacing` apart and `width` wide.
 */
export interface ScribbleEffect extends EffectBase {
  type: 'scribble'
  angle: number
  spacing: number
  width: number
  /** How far the strokes overshoot the outline, in units; negative stops short. */
  overlap: number
  /** Randomness of spacing, 0..1. */
  variation: number
  seed: number
}

/** A shadow of the object's shape — beneath it (drop) or cut into it (inner). */
export interface ShadowEffect extends EffectBase {
  type: 'dropShadow' | 'innerShadow'
  dx: number
  dy: number
  /** The blur's radius, in document units. */
  blur: number
  color: CreativeColor
  opacity: number
  blend: BlendMode
}

/** A glow round the object's shape — outside it, or inside from its edge. */
export interface GlowEffect extends EffectBase {
  type: 'outerGlow' | 'innerGlow'
  blur: number
  color: CreativeColor
  opacity: number
  blend: BlendMode
}

/** A Gaussian blur of the whole object. */
export interface BlurEffect extends EffectBase {
  type: 'blur'
  /** Document units; the standard deviation is half of it. */
  radius: number
}

export type GeometricEffect =
  | TransformEffect
  | OffsetEffect
  | WarpEffect
  | DistortEffect
  | RoughenEffect
  | ZigzagEffect
  | RoundCornersEffect
  | ScribbleEffect

export type RasterEffect = ShadowEffect | GlowEffect | BlurEffect

export type Effect = GeometricEffect | RasterEffect

export type EffectType = Effect['type']

export const GEOMETRIC_EFFECTS: readonly GeometricEffect['type'][] = [
  'transform',
  'offset',
  'warp',
  'distort',
  'roughen',
  'zigzag',
  'roundCorners',
  'scribble',
]

export const RASTER_EFFECTS: readonly RasterEffect['type'][] = ['dropShadow', 'innerShadow', 'outerGlow', 'innerGlow', 'blur']

export function isRasterEffect(e: Effect): e is RasterEffect {
  return (RASTER_EFFECTS as readonly string[]).includes(e.type)
}

/**
 * A graphic style (26.6): a named appearance to apply, redefine and detach.
 * Kept in the document's library — and saved to the project's, from where
 * any document of the project can place it.
 */
export interface GraphicStyle {
  id: string
  /** User-authored, so not an i18n key. */
  name: string
  appearance: Appearance
}

/* ------------------------------------------------------------------ */
/* Domain payloads                                                     */
/* ------------------------------------------------------------------ */

/**
 * A layer. Layers are the top of the hierarchy: every object's ancestor chain
 * ends in one. `color` is the selection-highlight colour for its contents
 * (26.7) — a UI aid, never paint, and never the only way selection is shown.
 */
export interface LayerDomain {
  readonly type: 'trace.layer'
  color: string
  /** A template layer is dimmed, locked and not printed. */
  template: boolean
  /** Omitted from print output; still exported to screen formats. */
  printable: boolean
}

export interface GroupDomain {
  readonly type: 'trace.group'
  /** A group-level appearance (26.6), or `null` for a pass-through group. */
  appearance: Appearance | null
  /**
   * A compound shape (26.4): the group paints the boolean `op` of its
   * children, which stay editable, instead of the children themselves.
   * Absent for an ordinary group.
   */
  boolean?: BooleanOp
  /**
   * A clipping group (26.7): its topmost child is the clipping path — it
   * paints nothing, and only what lies inside its fill shows of the rest.
   */
  clip?: boolean
  /**
   * An opacity mask (26.7): the topmost child is the mask artwork, painting
   * nothing itself; its luminance is the opacity of the rest — white shows,
   * black hides.
   */
  mask?: OpacityMask
  /**
   * A main component (37.10): the group is, on the canvas, the definition of
   * this symbol. Its children are what every instance draws — in the group's
   * own space, which is the symbol's — and editing them in place is editing
   * the component. Absent for any other group.
   */
  component?: string
}

export interface OpacityMask {
  /** Dark shows and light hides instead. */
  invert: boolean
  /**
   * Outside the mask artwork is black — hidden — as when the artwork is a
   * shape on nothing; unchecked, outside is white and shows.
   */
  clip: boolean
  /**
   * Moving the masked content moves its mask. Unlinked, a transform of the
   * masked group moves the content and leaves the mask where it is.
   */
  linked: boolean
}

export interface PathDomain {
  readonly type: 'trace.path'
  geometry: PathGeometry
  fillRule: FillRule
  appearance: Appearance
  /**
   * A live shape's parameters (26.4). When present, `geometry` is derived from
   * them — see `geometry/shapes.ts` — and editing the geometry directly
   * expands the shape into a plain path.
   */
  shape?: ShapeParams
}

/**
 * Text (26.8). The content is styled text in the suite's model
 * (`services/richText.ts`), laid out by the shared engine and drawn as the
 * glyphs' outlines with the object's appearance — so a text object takes
 * every fill, stroke and effect a path does.
 */
export interface TextDomain {
  readonly type: 'trace.text'
  /**
   * `point`: one line per paragraph from the origin, never wrapping.
   * `area`: wraps in a frame from the origin, overflow held back.
   * `path`: set along `path.geometry`.
   */
  kind: 'point' | 'area' | 'path'
  content: TextSpan[]
  frame?: { width: number; height: number }
  path?: TextPathOptions
  appearance: Appearance
}

export type TextPathOptions = PathTextOptions

/**
 * A symbol instance (26.9): a placement of a symbol's definition, drawn as
 * the definition's objects under the instance's transform. The definition is
 * not copied into the instance — every instance of a symbol shows the
 * definition as it is now, which is what makes an edit to it reach them all.
 *
 * What an instance changes of its definition is kept **sparsely**, in
 * `overrides`: only the properties that differ, only for the objects they
 * differ on. Nothing about an unchanged object is stored.
 */
export interface InstanceDomain {
  readonly type: 'trace.instance'
  symbolId: string
  /**
   * Keyed by the object's path inside the definition — its id, or ids joined
   * with `/` through nested instances (`card/label`). Absent when there are none.
   */
  overrides?: Record<string, SymbolOverride>
  /**
   * The values this instance gives its component's properties (37.12), by
   * property id — only those it sets: one it has not follows the main.
   */
  properties?: Record<string, ComponentPropertyValue>
}

/**
 * A property a component declares (37.12), as Figma's component properties
 * are: what an instance changes by name, from Properties, instead of object by
 * object. Its default is what the main shows — the definition — so it is
 * changed by editing the main, and an instance that has not set it follows.
 */
export interface ComponentProperty {
  id: string
  /** User-authored, so not an i18n key. */
  name: string
  /**
   * `boolean`: its targets shown or hidden. `text`: a text's words. `swap`:
   * which component a nested instance shows.
   */
  kind: ComponentPropertyKind
  /** The definition's objects it drives — any object, a text, a nested instance — by id. */
  targets: string[]
}

export type ComponentPropertyKind = 'boolean' | 'text' | 'swap'

export const COMPONENT_PROPERTY_KINDS: readonly ComponentPropertyKind[] = ['boolean', 'text', 'swap']

/** A property's value: shown or not, words, or a component's id. */
export type ComponentPropertyValue = boolean | string

/**
 * A component that is a variant (37.12): which component set it belongs to,
 * the set's name — each variant carries it, and renaming the set renames it
 * in every one — and its value of each of the set's properties, as Figma
 * names a variant (*State=Default, Size=Large*).
 */
export interface VariantOf {
  set: string
  setName: string
  values: Record<string, string>
}

/**
 * What one instance changes of one object of its definition (26.9). Each
 * property is independent: it is set, or it follows the definition, and each
 * can be reset on its own.
 *
 * The rule when the definition changes too: **an override wins** over the
 * definition for the property it sets, and every other property follows the
 * definition. An override whose object the definition no longer has — or
 * whose object no longer has a fill for `fill` to replace — does nothing, is
 * kept (an undo of the definition's change brings it back to life) and is
 * reported as not applying, with a way to clear it.
 */
export interface SymbolOverride {
  /** Shown or hidden, whatever the definition says. */
  hidden?: boolean
  /** The paint of the object's topmost fill — 26.9's; 37.11 writes `items`, and reads this where a document has it. */
  fill?: Paint
  /** The paint of the object's topmost stroke — 26.9's, as `fill`. */
  stroke?: Paint
  /** A text's words with their type, in place of the definition's — 26.9's; 37.11 writes `words`. */
  content?: TextSpan[]
  /**
   * A text's words (37.11), set in the definition's type — its first run's
   * character attributes and its first paragraph's — so a change of the
   * main's type reaches words an instance changed.
   */
  words?: string
  /** The object's opacity (37.11). */
  opacity?: number
  /** The object's blend mode (37.11). */
  blend?: BlendMode
  /** What this instance changes of each fill and stroke (37.11), by the definition item's id. */
  items?: Record<string, ItemOverride>
  /** What this instance changes of each effect (37.11) — the object's or an item's — by the definition effect's id. */
  effects?: Record<string, EffectOverride>
  /** Character attributes laid over every character of a text (37.11). */
  character?: Partial<CharacterAttributes>
  /** Paragraph attributes laid over every paragraph of a text (37.11). */
  paragraph?: Partial<ParagraphAttributes>
  /** Which component a nested instance shows (37.12), in place of the definition's. */
  swap?: string
}

/**
 * What an instance changes of one fill or stroke of its definition (37.11):
 * each field set, or following the main. The stack itself — which items
 * there are, and their order — is the main's, as geometry is.
 */
export interface ItemOverride {
  paint?: Paint
  opacity?: number
  blend?: BlendMode
  visible?: boolean
  overprint?: boolean
  /** A stroke's weight and style: only the fields that differ. */
  stroke?: Partial<StrokeProps>
}

/**
 * What an instance changes of one effect (37.11): its visibility and any of
 * its own settings, by name — never its kind, which is the main's.
 */
export type EffectOverride = Readonly<Record<string, unknown>>

/** A property of the object itself that an instance can change (26.9, widened by 37.11). */
export type OverrideProperty = 'hidden' | 'fill' | 'stroke' | 'content' | 'words' | 'opacity' | 'blend' | 'character' | 'paragraph' | 'swap'

/**
 * One override of one object, as it is reset and reported (37.11): a property
 * of the object, or `item:<id>` — a fill or stroke, and `item:<id>:<field>`
 * one field of it — or `effect:<id>`, and `effect:<id>:<setting>`.
 */
export type OverrideAddress = OverrideProperty | `item:${string}` | `effect:${string}`

/**
 * A placed raster image (26.12). Its pixels are the project's, by reference
 * (`services/images.ts`): embedded — the document's own copy — or linked to a
 * version of a library asset. The image fills the rectangle `width × height`
 * of its own space, which its transform places, scales and turns.
 */
export interface ImageDomain {
  readonly type: 'trace.image'
  source: ImageSource
  /** The file's name when it was placed: what the Layers panel and a relink show. */
  fileName: string
  mimeType: string
  /** Its pixels across and down. */
  pixelWidth: number
  pixelHeight: number
  /** Its size in its own space: its pixels at 72 per inch, unless placed at a resolution. */
  width: number
  height: number
  /** Opacity, blend mode and effects. An image has no fills or strokes: its items are always empty. */
  appearance: Appearance
}

/** The object's own overridable properties, in the order a panel and a report list them. */
export const OVERRIDE_PROPERTIES: readonly OverrideProperty[] = ['hidden', 'opacity', 'blend', 'fill', 'stroke', 'content', 'words', 'character', 'paragraph', 'swap']

/**
 * Where a symbol lives (26.9): in this document's library, or in the
 * project's — from where every document of the project places it, and where
 * an edit made in any of them reaches all of them.
 */
export type SymbolScope = 'document' | 'project'

/**
 * A symbol: a named definition — objects in symbol space, roots with no
 * parent — placed any number of times as instances.
 *
 * A document keeps every symbol its instances use, project symbols included:
 * the project's library is what an instance of a project symbol shows, and the
 * document's copy is what it falls back to where the library is not (a
 * document exported or moved alone).
 */
export interface TraceSymbol {
  id: string
  /** User-authored, so not an i18n key. */
  name: string
  scope: SymbolScope
  objects: TraceObject[]
  /** When the definition last changed, in ms — the panel says it, and a copy is refreshed from a newer one. */
  updatedAt: number
  /**
   * The document a component's main is in (37.10) — where Go to main
   * component goes from the others. Absent for a symbol of 26.9, made before
   * mains were on the canvas.
   */
  home?: string
  /**
   * Where the main was when it was deleted (37.10): Restore main component
   * puts it back there. Absent while the main is on the canvas.
   */
  lastMain?: MainPlace
  /** The properties it declares (37.12), in the order Properties lists them. */
  properties?: ComponentProperty[]
  /** The component set it is a variant of (37.12), and its values there. */
  variantOf?: VariantOf
}

/** A main component's place in the tree: its parent, its order there, its transform. */
export interface MainPlace {
  parentId: string
  order: string
  transform: Matrix
}

export type TraceDomain = LayerDomain | GroupDomain | PathDomain | TextDomain | InstanceDomain | ImageDomain

export type TraceObject = CreativeObject<TraceDomain>
export type TraceTree = CreativeTree<TraceDomain>

export function isPath(o: TraceObject | undefined): o is CreativeObject<PathDomain> {
  return !!o && o.domain.type === 'trace.path'
}

export function isText(o: TraceObject | undefined): o is CreativeObject<TextDomain> {
  return !!o && o.domain.type === 'trace.text'
}

export function isGroup(o: TraceObject | undefined): o is CreativeObject<GroupDomain> {
  return !!o && o.domain.type === 'trace.group'
}

export function isInstance(o: TraceObject | undefined): o is CreativeObject<InstanceDomain> {
  return !!o && o.domain.type === 'trace.instance'
}

export function isImage(o: TraceObject | undefined): o is CreativeObject<ImageDomain> {
  return !!o && o.domain.type === 'trace.image'
}

export function isLayer(o: TraceObject | undefined): o is CreativeObject<LayerDomain> {
  return !!o && o.domain.type === 'trace.layer'
}

/** Containers hold children and paint nothing of their own geometry. */
export function isContainer(o: TraceObject | undefined): boolean {
  return !!o && (o.domain.type === 'trace.layer' || o.domain.type === 'trace.group')
}

/* ------------------------------------------------------------------ */
/* Document furniture                                                  */
/* ------------------------------------------------------------------ */

/**
 * An artboard: a page-like region of the canvas that is also a unit of
 * export (26.10, 26.12). Not an object in the layer tree — it frames the
 * artwork rather than being part of it, which is the arrangement every vector
 * editor has settled on.
 */
export interface Artboard {
  id: string
  name: string
  x: number
  y: number
  width: number
  height: number
  /** Fractional order key, like objects, so concurrent reordering converges. */
  order: string
  /** Top, right, bottom, left, in document units. */
  bleed: [number, number, number, number]
  /**
   * The slug (26.10): the area beyond the bleed for notes and marks, top,
   * right, bottom, left. Absent is none.
   */
  slug?: [number, number, number, number]
}

/**
 * A guide (26.10): the suite's guide (25.5) — `x` a vertical line at x = `at`,
 * `y` a horizontal one, lockable — across the document, or, with an
 * `artboardId`, across that artboard only, moving with it. Kept in document
 * space, so a guide stays where it was put whatever the ruler origin is.
 */
export interface TraceGuide extends Guide {
  artboardId: string | null
  /** A UI colour, never paint — and never the only thing that tells guides apart. */
  color: string
}

/** The colours a guide can be given; the first is every new guide's. */
export const GUIDE_COLORS: readonly string[] = ['#00a3c4', '#e5484d', '#30a46c', '#f5a524', '#8e4ec6']

/** The document grid (26.10) is the suite's (25.5): `settings.grid`. */
export { DEFAULT_GRID, type GridSettings } from '../../../services/rulers'

/**
 * How a pattern's tile repeats (26.5): a plain grid, or every other row (or
 * column) shifted by half a tile, as bricks are laid.
 */
export type PatternTiling = 'grid' | 'brick-rows' | 'brick-columns'

export const PATTERN_TILINGS: readonly PatternTiling[] = ['grid', 'brick-rows', 'brick-columns']

/** One painted outline of a pattern's artwork, in pattern space. */
export interface PatternArt {
  geometry: PathGeometry
  fillRule: FillRule
  appearance: Appearance
  transform: Matrix
}

/**
 * A pattern in the document's library (26.5): artwork, and the tile it
 * repeats in — `width × height` from the pattern-space origin. Made from
 * selected artwork; the artwork is copied, so editing the originals afterwards
 * does not change the pattern.
 */
export interface TracePattern {
  id: string
  /** User-authored, so not an i18n key. */
  name: string
  width: number
  height: number
  tiling: PatternTiling
  art: PatternArt[]
}

export interface TraceSettings {
  /** The unit every readout and numeric field shows. Storage is always document units. */
  unit: SpatialUnit
  /**
   * The resolution raster effects are computed at, in pixels per inch (26.6).
   * A document setting, not a machine's: export rasterises shadows, glows and
   * blurs at this resolution, so a document exports the same everywhere.
   */
  rasterPpi?: number
  /** The document's grid (26.10). Absent: the default one. */
  grid?: GridSettings
  /**
   * The document's colour (26.11): its mode, what its CMYK and grey numbers
   * mean, how colour that changes space does. Absent: RGB in sRGB.
   */
  color?: DocumentColor
}

export const DEFAULT_SETTINGS: TraceSettings = { unit: 'px' }

/** 26.6's default raster-effects resolution: screen resolution, as a new document's is in every editor. */
export const DEFAULT_RASTER_PPI = 72

export interface TracePayload {
  tree: TraceTree
  /** Bumped on every applied patch, so a view can tell "changed" from "same". */
  revision: number
  settings: TraceSettings
  artboards: Artboard[]
  /** The document's pattern library (26.5). Absent in documents that have none. */
  patterns?: TracePattern[]
  /** The document's graphic styles (26.6). Absent in documents that have none. */
  styles?: GraphicStyle[]
  /** The document's character and paragraph styles (26.8), in the suite's model. */
  typeStyles?: TypeStyles
  /** The symbols this document defines or places (26.9). Absent in documents that have none. */
  symbols?: TraceSymbol[]
  /** The document's guides (26.10). Absent in documents that have none. */
  guides?: TraceGuide[]
  /**
   * Top-level fields written by a newer build, carried untouched so that
   * saving here does not strip them (25.4's "unknown future fields").
   */
  unknown?: Record<string, unknown>
}
