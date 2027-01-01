import { EMPTY_RECT, inflate, intersects, isEmpty, union, type Rect } from '../../../object/bounds'
import { childrenOf } from '../../../object/tree'
import { compose, invert, type Matrix } from '../../../object/transform'
import type { CreativeColor } from '../../../services/color'
import { engineFor, spotTint } from '../../../services/colorManagement'
import type { Gradient } from '../../../services/gradients'
import { creativeImages, type ImagePixels } from '../../../services/images'
import { resolveSwatch, type Palette } from '../../../services/swatches'
import { compoundResult, painted } from '../model/compound'
import { textShapeIn } from '../model/text'
import { geometryBounds, rectGeometry, type FillRule, type PathGeometry } from '../geometry/path'
import { appearanceReach, geometryStrokeReach, paints, solid, strokeReach } from '../model/appearance'
import {
  expandByRaster,
  hasGeometricEffects,
  itemGeometry,
  NO_SCOPES,
  rasterEffects,
  type EffectScope,
} from '../model/effects'
import { isSimilarity } from '../model/scene'
import type { SceneEntry, SceneIndex } from '../model/scene'
import type {
  Appearance,
  BlendMode,
  ImageDomain,
  Paint,
  RasterEffect,
  SpotUse,
  StrokeProps,
  TraceObject,
  TracePattern,
  TracePayload,
} from '../model/types'
import {
  documentToFrame,
  documentToUnit,
  displayResolver,
  freeformGridOf,
  paintBox,
  rampOf,
  resolveColor,
  type ColorResolver,
  type PaintUse,
  type GradientShape,
  type RGBA,
} from './paint'

export { resolveColor, type RGBA } from './paint'
export { flattenOps, tileOffset, tilesCovering } from './displayOps'
export type { ColorResolver, PaintUse } from './paint'

/**
 * The display list (26.1): what the renderer is asked to draw, as data.
 *
 * Compiling the scene to a list of draw operations and compositing layers is
 * the seam that makes the renderer testable without a GPU — the 25.8 decision
 * this subphase inherits. The WebGL2 renderer and the deterministic software
 * rasteriser both consume *this*, so a regression fixture that renders the same
 * list the same way on every run is a test of everything above the shader:
 * which objects are drawn, in what order, with what paint, clipped by what,
 * composited how.
 *
 * ## When an object needs its own layer
 *
 * Opacity is not distributive. A path with a fill and a stroke at 50% object
 * opacity must look like the finished path faded to half — not like a
 * half-transparent fill with a half-transparent stroke over it, where the
 * overlap is darker. So an object whose appearance paints more than one item
 * and has opacity below one is composed in a **layer** and faded as a whole;
 * one with a single painting item gets the opacity folded into that item,
 * which is exact and costs nothing. Groups follow the same rule over their
 * children. This is the isolation-group semantics of the PDF and SVG
 * transparency models, which is where Trace's output goes.
 *
 * ## Blend modes, isolation and knockout (26.5)
 *
 * A blend mode needs what is beneath, so anything blended — an item, an
 * object, a group — is a layer composited with its mode. A layer is isolated
 * by construction: its contents blend with each other, then the result blends
 * with the backdrop. A group without opacity, blend or the Isolate switch is
 * not a layer at all, so its children blend straight onto what is beneath
 * the group — which is what a non-isolated group means. A **knockout** group
 * is a layer whose children each composite against the group's initial
 * backdrop rather than over their earlier siblings: transparent for an
 * isolated group, a copy of what is beneath otherwise.
 */

/**
 * Paint, resolved for drawing (26.5): a colour, or a function of position in
 * document space that both renderers evaluate the same way (`render/paint.ts`).
 */
export type ResolvedPaint =
  | { kind: 'solid'; color: RGBA }
  | {
      kind: 'gradient'
      shape: GradientShape
      /** Straight-alpha sRGB, `RAMP_SIZE` samples; the GPU uploads it as a texture. */
      ramp: Float32Array
      /** Document → the gradient's frame, where the ramp position is read. */
      toFrame: Matrix
      /** The texture cache's key. */
      source: Gradient
    }
  | {
      kind: 'freeform'
      grid: Float32Array
      /** Document → the unit square of the paint box. */
      toUnit: Matrix
      source: Gradient
    }
  | {
      kind: 'pattern'
      pattern: TracePattern
      /** The tile's artwork in pattern space, compiled like any artwork. */
      art: DisplayNode[]
      /** Pattern space → document. */
      toDocument: Matrix
    }
  | {
      /** A placed image's pixels (26.12), sampled like a freeform grid: smoothly, clamped at the edges. */
      kind: 'image'
      /** Straight-alpha RGBA in the resolver's space; the GPU's texture cache keys on the object. */
      image: ImagePixels
      /** Document → the unit square of the image, (0, 0) its top-left pixel's corner. */
      toUnit: Matrix
    }

/**
 * What a draw operation covers, and how its stencil counts. `inside` and
 * `outside` are aligned strokes (26.5): the doubled stroke, kept where the
 * path's fill is (inside) or is not (outside), by `clipRule`.
 */
export type CoverageRule = FillRule | 'union' | 'inside' | 'outside'

export interface DrawOp {
  kind: 'draw'
  objectId: string
  itemId: string
  coverage: 'fill' | 'stroke'
  rule: CoverageRule
  /** The fill rule an aligned stroke is clipped by. */
  clipRule?: FillRule
  geometry: PathGeometry
  world: Matrix
  stroke?: StrokeProps
  paint: ResolvedPaint
  opacity: number
  blend: BlendMode
  /** Document-space box of what this operation can paint. */
  bounds: Rect
}

/**
 * A raster effect, resolved (26.6): sizes in document units — the standard
 * deviation of a blur is half the radius a person types — and colours in the
 * display space. Both renderers apply these to a layer's pixels.
 */
export type Filter =
  | { kind: 'blur'; sigma: number }
  | { kind: 'dropShadow' | 'innerShadow'; dx: number; dy: number; sigma: number; color: RGBA; opacity: number; blend: BlendMode }
  | { kind: 'outerGlow' | 'innerGlow'; sigma: number; color: RGBA; opacity: number; blend: BlendMode }

export function resolveFilters(effects: readonly RasterEffect[], ctx: PaintContext = {}): Filter[] {
  const colorOf = (c: CreativeColor) => (ctx.color ? ctx.color.resolve(c) : resolveColor(c).rgba)
  return effects.map((e): Filter => {
    switch (e.type) {
      case 'blur':
        return { kind: 'blur', sigma: Math.max(0, e.radius) / 2 }
      case 'dropShadow':
      case 'innerShadow':
        return { kind: e.type, dx: e.dx, dy: e.dy, sigma: Math.max(0, e.blur) / 2, color: colorOf(e.color), opacity: e.opacity, blend: e.blend }
      case 'outerGlow':
      case 'innerGlow':
        return { kind: e.type, sigma: Math.max(0, e.blur) / 2, color: colorOf(e.color), opacity: e.opacity, blend: e.blend }
    }
  })
}

export interface LayerOp {
  kind: 'layer'
  objectId: string
  opacity: number
  blend: BlendMode
  children: DisplayNode[]
  bounds: Rect
  /**
   * Raster effects (26.6), applied in order to the layer's pixels: blurs
   * change them, shadows and outer glows go beneath, inner ones on top.
   */
  filters?: Filter[]
  /**
   * A clipping path (26.7): only what lies inside its fill shows. Applied to
   * the layer's own pixels before any filter, so a shadow of a clipped group
   * is the shadow of what shows.
   */
  clip?: { geometry: PathGeometry; world: Matrix; rule: FillRule }
  /**
   * An opacity mask (26.7): the artwork's luminance — over black when it
   * clips, over white when not — is the layer's opacity, inverted on request.
   */
  mask?: { nodes: DisplayNode[]; invert: boolean; clip: boolean }
  /** Children composite against the group's initial backdrop, not over each other. */
  knockout?: boolean
  /**
   * A non-isolated knockout group, or a non-isolated clipping or masked group
   * with something blended inside (26.7): the layer starts as a copy of what
   * is beneath it, and replaces it — where a clip or mask hides the layer,
   * that copy is what stays.
   */
  backdrop?: boolean
}

export type DisplayNode = DrawOp | LayerOp

/** What paint resolution needs beyond the paint itself. */
export interface PaintContext {
  palette?: Palette
  documentId?: string | null
  patterns?: readonly TracePattern[]
  /** Inside a pattern's own artwork: patterns there are not drawn, so a pattern cannot contain itself. */
  inPattern?: boolean
  /** Where colours become colours to draw (26.11): the document's engine, or a plate. */
  color?: ColorResolver
  /** The item being resolved overprints (26.11). */
  overprint?: boolean
}

/**
 * The spot ink a solid paint is (26.11): its spot swatch's — the live name
 * and alternate — when the palette has it, else the ink the paint carries.
 */
export function spotOf(paint: Extract<Paint, { type: 'solid' }>, ctx: PaintContext): SpotUse | null {
  if (paint.swatchId && ctx.palette) {
    const swatch = resolveSwatch(ctx.palette, { swatchId: paint.swatchId }, ctx.documentId ?? undefined)
    if (swatch?.spot) return { name: swatch.name, alternate: swatch.color, tint: paint.spot?.tint ?? 1 }
  }
  return paint.spot ?? null
}

/**
 * The colour a solid paint shows: its global swatch's, when it has one, else
 * its own; a spot ink's alternate at the paint's tint.
 */
export function solidColor(paint: Extract<Paint, { type: 'solid' }>, ctx: PaintContext) {
  const spot = spotOf(paint, ctx)
  if (spot) return spotTint(spot.alternate, spot.tint)
  if (paint.swatchId && ctx.palette) {
    const swatch = resolveSwatch(ctx.palette, { swatchId: paint.swatchId }, ctx.documentId ?? undefined)
    if (swatch && !swatch.gradient) return swatch.color
  }
  return paint.color
}

/** The gradient a gradient paint shows: its swatch's, when it has one, else its own. */
export function gradientOf(paint: Extract<Paint, { type: 'gradient' }>, ctx: PaintContext): Gradient {
  if (paint.swatchId && ctx.palette) {
    const swatch = resolveSwatch(ctx.palette, { swatchId: paint.swatchId }, ctx.documentId ?? undefined)
    if (swatch?.gradient) return swatch.gradient
  }
  return paint.gradient
}

/**
 * Resolve a paint for an object drawn with `world` over `geometry`. Null for
 * no paint, for a pattern the library does not have, and for a paint type
 * from a newer build — kept in the document, not drawn.
 */
export function resolvePaint(paint: Paint, geometry: PathGeometry, world: Matrix, ctx: PaintContext = {}): ResolvedPaint | null {
  switch (paint.type) {
    case 'solid': {
      const color = solidColor(paint, ctx)
      const use: PaintUse = { overprint: ctx.overprint, spot: spotOf(paint, ctx) }
      return { kind: 'solid', color: ctx.color ? ctx.color.resolve(color, use) : resolveColor(color).rgba }
    }
    case 'gradient': {
      const gradient = gradientOf(paint, ctx)
      const box = paintBox(geometry)
      if (gradient.kind === 'freeform') {
        const toUnit = documentToUnit(world, box)
        if (!toUnit || !gradient.points?.length) return null
        return { kind: 'freeform', grid: freeformGridOf(gradient, ctx.color, { overprint: ctx.overprint }), toUnit, source: gradient }
      }
      if (!gradient.stops.length) return null
      const toFrame = documentToFrame(world, box, paint)
      const ramp = rampOf(gradient, ctx.color, { overprint: ctx.overprint })
      if (!toFrame) {
        // the handles coincide: the ramp has no length, and shows its last colour
        const k = ramp.length - 4
        return { kind: 'solid', color: { r: ramp[k], g: ramp[k + 1], b: ramp[k + 2], a: ramp[k + 3] } }
      }
      return { kind: 'gradient', shape: gradient.kind, ramp, toFrame, source: gradient }
    }
    case 'pattern': {
      if (ctx.inPattern) return null
      const pattern = ctx.patterns?.find((p) => p.id === paint.patternId)
      if (!pattern) return null
      return { kind: 'pattern', pattern, art: patternArt(pattern, ctx), toDocument: compose(world, paint.transform) }
    }
    default:
      return null
  }
}

export interface CompileOptions {
  /** Only operations meeting this document-space rectangle are emitted. */
  cull?: Rect
  /** Leave out objects excluded from export (and hidden ones, always). */
  forExport?: boolean
  /** The project palette global swatches resolve through (26.5). */
  palette?: Palette
  documentId?: string | null
  /** Leave out non-printing layers and template layers too (26.7). */
  forPrint?: boolean
  /**
   * Where colours become colours to draw (26.11): absent, the document's own
   * colour engine — its CMYK through its profile. A separation passes a plate.
   */
  color?: ColorResolver
  /** What a mask's artwork resolves through: its luminance is the composite's, whatever plate is drawn. */
  maskColor?: ColorResolver
  /**
   * The group or layer being worked inside (26.7's isolation mode): the rest
   * of the drawing is drawn faded, so what can be edited is obvious.
   */
  isolate?: string | null
}

/** How far the rest of the drawing fades in isolation mode, and how a template layer shows. */
export const ISOLATION_FADE = 0.35
export const TEMPLATE_FADE = 0.5

interface Painted {
  objectId: string
  geometry: PathGeometry
  fillRule: FillRule
  world: Matrix
  geometric: Rect
  rendered: Rect
  /** The geometric effects of the groups above (26.6). */
  scopes?: readonly EffectScope[]
}

/**
 * The box an effected outline paints into, per outline, world and stroke —
 * computed once, since an unchanged object keeps its effected outline value
 * from one compile to the next.
 */
const EFFECTED_BOUNDS = new WeakMap<PathGeometry, { world: Matrix; stroke: StrokeProps | null; bounds: Rect }[]>()

function effectedBounds(geometry: PathGeometry, world: Matrix, stroke: StrokeProps | null): Rect {
  let list = EFFECTED_BOUNDS.get(geometry)
  const hit = list?.find((e) => e.stroke === stroke && e.world.every((v, i) => v === world[i]))
  if (hit) return hit.bounds
  const b = geometryBounds(geometry, world)
  let bounds = b
  if (stroke) {
    const scale = Math.max(Math.hypot(world[0], world[1]), Math.hypot(world[2], world[3]))
    const reach = isSimilarity(world) ? geometryStrokeReach(geometry, stroke) * scale : strokeReach(stroke) * scale
    bounds = inflate(b, reach)
  }
  if (!list) {
    list = []
    EFFECTED_BOUNDS.set(geometry, list)
  }
  if (list.length > 4) list.shift()
  list.push({ world, stroke, bounds })
  return bounds
}

/** What a scribbled fill is drawn as: round lines of the scribble's width. */
function scribbleStroke(width: number): StrokeProps {
  return { width, align: 'center', cap: 'round', join: 'round', miterLimit: 4, dash: [], dashOffset: 0 }
}

/**
 * One draw operation per painting item, each wrapped in a layer when it has a
 * blend mode or raster effects of its own. With geometric effects anywhere —
 * the item's, the object's, a group's — each item draws its own effected
 * outline, and its box is measured from that; paint is still laid out in the
 * object's own box, so a gradient does not move when a roughen moves the edge.
 */
function itemNodes(target: Painted, appearance: Appearance, ctx: PaintContext): DisplayNode[] {
  const out: DisplayNode[] = []
  const scopes = target.scopes ?? NO_SCOPES
  const effected = hasGeometricEffects(appearance, scopes)
  for (const item of appearance.items) {
    if (!paints(item)) continue
    const paint = resolvePaint(item.paint, target.geometry, target.world, item.overprint ? { ...ctx, overprint: true } : ctx)
    if (!paint) continue
    const g = effected
      ? itemGeometry({ geometry: target.geometry, fillRule: target.fillRule, world: target.world }, appearance, item, scopes)
      : { geometry: target.geometry, fillRule: target.fillRule, world: target.world }
    if (!g.geometry.subpaths.length) continue
    const scribbled = 'scribble' in g && g.scribble && item.kind === 'fill' ? scribbleStroke(g.scribble.width) : null
    const stroke = item.kind === 'stroke' ? item.stroke : scribbled
    const bounds = !effected ? (stroke ? target.rendered : target.geometric) : effectedBounds(g.geometry, g.world, stroke)
    const op: DrawOp = !stroke
      ? {
          kind: 'draw',
          objectId: target.objectId,
          itemId: item.id,
          coverage: 'fill',
          rule: g.fillRule,
          geometry: g.geometry,
          world: g.world,
          paint,
          opacity: item.opacity,
          blend: 'normal',
          bounds,
        }
      : {
          kind: 'draw',
          objectId: target.objectId,
          itemId: item.id,
          coverage: 'stroke',
          rule: stroke.align === 'center' ? 'union' : stroke.align,
          ...(stroke.align === 'center' ? {} : { clipRule: g.fillRule }),
          geometry: g.geometry,
          world: g.world,
          stroke,
          paint,
          opacity: item.opacity,
          blend: 'normal',
          // the scene's rendered box already accounts for the widest stroke and
          // for transforms that sharpen corners
          bounds,
        }
    const raster = rasterEffects(item.effects)
    if (item.blend !== 'normal' || raster.length) {
      out.push({
        kind: 'layer',
        objectId: target.objectId,
        opacity: 1,
        blend: item.blend,
        children: [op],
        bounds: expandByRaster(op.bounds, raster),
        ...(raster.length ? { filters: resolveFilters(raster, ctx) } : {}),
      })
    } else out.push(op)
  }
  return out
}

/**
 * An object's nodes under its appearance's opacity and blend mode: folded into
 * its one operation when that is exact, composed in a layer when it is not.
 */
function objectNodes(target: Painted, appearance: Appearance, ctx: PaintContext): DisplayNode[] {
  if (appearance.opacity <= 0) return []
  return underAppearance(target.objectId, itemNodes(target, appearance, ctx), appearance, ctx)
}

/** An image's rectangle, in its own space: what it fills, and what it is picked and measured by. */
const IMAGE_GEOMETRY = new WeakMap<ImageDomain, PathGeometry>()
export function imageGeometry(d: ImageDomain): PathGeometry {
  let g = IMAGE_GEOMETRY.get(d)
  if (!g) IMAGE_GEOMETRY.set(d, (g = rectGeometry(0, 0, d.width, d.height)))
  return g
}

/** What stands in for an image whose pixels are not here — loading, or gone: a pale rectangle where it would be. */
export const IMAGE_PLACEHOLDER: RGBA = { r: 0.85, g: 0.85, b: 0.85, a: 1 }

/**
 * A placed image (26.12): its rectangle filled with its pixels — through the
 * resolver, so a plate draws its ink — under its opacity, blend and effects.
 */
function imageNodes(target: Painted, d: ImageDomain, ctx: PaintContext): DisplayNode[] {
  if (d.appearance.opacity <= 0) return []
  const pixels = creativeImages.get(d.source.blobId)
  const toUnit = invert(compose(target.world, [d.width, 0, 0, d.height, 0, 0]))
  const paint: ResolvedPaint =
    pixels && toUnit ? { kind: 'image', image: ctx.color?.resolveImage?.(pixels) ?? pixels, toUnit } : { kind: 'solid', color: IMAGE_PLACEHOLDER }
  const op: DrawOp = {
    kind: 'draw',
    objectId: target.objectId,
    itemId: 'image',
    coverage: 'fill',
    rule: 'nonzero',
    geometry: target.geometry,
    world: target.world,
    paint,
    opacity: 1,
    blend: 'normal',
    bounds: target.geometric,
  }
  return underAppearance(target.objectId, [op], d.appearance, ctx)
}

/** Nodes under an appearance's opacity, blend mode and raster effects. */
function underAppearance(objectId: string, nodes: DisplayNode[], appearance: Appearance, ctx: PaintContext): DisplayNode[] {
  const opacity = appearance.opacity
  if (opacity <= 0 || !nodes.length) return []
  const raster = rasterEffects(appearance.effects)
  const layered = raster.length > 0 || appearance.blend !== 'normal' || (opacity < 1 && (nodes.length > 1 || nodes[0].kind === 'layer'))
  if (layered) {
    return [
      {
        kind: 'layer',
        objectId,
        opacity,
        blend: appearance.blend,
        children: nodes,
        bounds: expandByRaster(boundsOf(nodes), raster),
        ...(raster.length ? { filters: resolveFilters(raster, ctx) } : {}),
      },
    ]
  }
  if (opacity < 1) return [{ ...(nodes[0] as DrawOp), opacity: (nodes[0] as DrawOp).opacity * opacity }]
  return nodes
}

function boundsOf(nodes: readonly DisplayNode[]): Rect {
  let acc: Rect = EMPTY_RECT
  for (const n of nodes) acc = union(acc, n.bounds)
  return acc
}

const PATTERN_ART = new WeakMap<TracePattern, { palette: Palette | undefined; color: string; nodes: DisplayNode[] }>()

/**
 * A pattern's artwork as display nodes in pattern space — compiled once per
 * pattern value and palette, since its artwork may use global swatches too.
 */
export function patternArt(pattern: TracePattern, ctx: PaintContext = {}): DisplayNode[] {
  const cached = PATTERN_ART.get(pattern)
  const colorKey = ctx.color?.key ?? ''
  let nodes = cached && cached.palette === ctx.palette && cached.color === colorKey ? cached.nodes : null
  if (!nodes) {
    nodes = []
    const inner: PaintContext = { ...ctx, inPattern: true }
    pattern.art.forEach((art, k) => {
      if (!art.geometry.subpaths.length) return
      const geometric = geometryBounds(art.geometry, art.transform)
      const scale = Math.sqrt(Math.abs(art.transform[0] * art.transform[3] - art.transform[1] * art.transform[2])) || 1
      const reach = appearanceReach(art.appearance) * scale
      const target: Painted = {
        objectId: `pattern:${pattern.id}:${k}`,
        geometry: art.geometry,
        fillRule: art.fillRule,
        world: art.transform,
        geometric,
        rendered: reach > 0 ? inflate(geometric, reach) : geometric,
      }
      nodes!.push(...objectNodes(target, art.appearance, inner))
    })
    PATTERN_ART.set(pattern, { palette: ctx.palette, color: colorKey, nodes })
  }
  return nodes
}

/**
 * Compile the visible scene to display nodes, in paint order.
 *
 * Culling happens per leaf against the rendered bounds the scene index holds,
 * and whole subtrees are skipped when their box misses — culling runs down the
 * hierarchy, damage runs up (25.7).
 *
 * The walk is over the scene's expanded tree (26.9), so a symbol instance's
 * content is drawn like a group's children, from its definition.
 */
export function compileScene(
  payload: TracePayload,
  scene: SceneIndex,
  options: CompileOptions = {},
): DisplayNode[] {
  const tree = scene.tree
  const cull = options.cull
  const color = options.color ?? displayResolver(engineFor(payload.settings.color))
  const ctx: PaintContext = { palette: options.palette, documentId: options.documentId, patterns: payload.patterns, color }
  // a mask's luminance is the composite's: on a plate it is still the colours' look that masks
  const maskCtx: PaintContext = options.maskColor ? { ...ctx, color: options.maskColor } : ctx
  const leaf = (entry: SceneEntry, geometry: PathGeometry, fillRule: FillRule): Painted => ({
    objectId: entry.object.id,
    geometry,
    fillRule,
    world: entry.world,
    geometric: entry.geometric,
    rendered: entry.rendered,
    scopes: entry.scopes,
  })
  // isolation mode: the scope and what is in it are drawn as they are, its
  // ancestors are walked into, and everything else is faded
  const isolate = options.isolate && tree.objects[options.isolate] ? options.isolate : null
  const towards = new Set<string>()
  if (isolate) {
    let cur = tree.objects[isolate]?.parentId ?? null
    while (cur) {
      towards.add(cur)
      cur = tree.objects[cur]?.parentId ?? null
    }
  }
  // Siblings, in paint order. Outside the isolated object each run of
  // consecutive objects is faded as one layer — the rest of the drawing dims
  // as a whole, and fifty thousand objects are a handful of layers, not
  // fifty thousand. Export draws them as they are.
  // Culled to a region (26.14: one changed place, redrawn), the walk goes only
  // where the spatial grid says something paints: the leaves that meet the
  // region, and the groups and layers above them, each list in paint order. A
  // layer of fifty thousand paths is then a handful of children, not a walk of
  // fifty thousand to find them. Not culled, every child is walked as before.
  const only = cull ? reachingInto(scene, cull) : null
  const childrenFor = (id: string | null): readonly TraceObject[] => (only ? (only.get(id) ?? NO_OBJECTS) : childrenOf(tree, id))
  const visitAll = (list: readonly TraceObject[], inside: boolean): DisplayNode[] => {
    const out: DisplayNode[] = []
    let run: DisplayNode[] = []
    let runId = ''
    const flush = () => {
      if (run.length) out.push({ kind: 'layer', objectId: `fade:${runId}`, opacity: ISOLATION_FADE, blend: 'normal', children: run, bounds: boundsOf(run) })
      run = []
    }
    for (const object of list) {
      if (isolate && !inside && object.id !== isolate && !towards.has(object.id)) {
        const nodes = visitOwn(object, true)
        if (options.forExport) out.push(...nodes)
        else if (nodes.length) {
          if (!run.length) runId = object.id
          run.push(...nodes)
        }
        continue
      }
      flush()
      out.push(...visitOwn(object, inside || object.id === isolate))
    }
    flush()
    return out
  }
  const visitOwn = (object: TraceObject, inside: boolean): DisplayNode[] => {
    const entry = scene.get(object.id)
    if (!entry || entry.hidden) return []
    if (options.forExport && entry.excludeFromExport) return []
    if (cull && !isEmpty(entry.rendered) && !intersects(entry.rendered, cull)) return []
    const d = object.domain
    if (d.type === 'trace.layer' && (options.forExport || options.forPrint) && (d.template || (options.forPrint && !d.printable))) return []
    if (d.type === 'trace.path') return objectNodes(leaf(entry, d.geometry, d.fillRule), d.appearance, ctx)
    if (d.type === 'trace.image') return imageNodes(leaf(entry, imageGeometry(d), 'nonzero'), d, ctx)
    if (d.type === 'trace.text') {
      // the glyphs' outlines with the object's appearance (26.8); a run with a
      // colour of its own is its outlines with that colour as every fill
      const shape = textShapeIn(tree, d)
      // the ink's own box: a text's geometric box is its frame or its path,
      // and a glyph may reach past either (an ascender over a path, a swash)
      const inkBox = shape.ink.width || shape.ink.height ? transformBox(shape.ink, entry.world) : EMPTY_RECT
      const inked = (geometry: PathGeometry): Painted => ({ ...leaf(entry, geometry, 'nonzero'), geometric: inkBox })
      const nodes = shape.geometry.subpaths.length ? objectNodes(inked(shape.geometry), d.appearance, ctx) : []
      for (const run of shape.colored) {
        const recoloured = { ...d.appearance, items: d.appearance.items.map((i) => (i.kind === 'fill' ? { ...i, paint: solid(run.color) } : i)) }
        nodes.push(...objectNodes(inked(run.geometry), recoloured, ctx))
      }
      return nodes
    }
    if (d.type === 'trace.group' && d.boolean) {
      // a compound shape paints its result, once, in its topmost operand's paint
      const result = compoundResult(tree, object)
      if (!result || !result.geometry.subpaths.length) return []
      return objectNodes(leaf(entry, result.geometry, result.fillRule), result.appearance, ctx)
    }
    if (d.type === 'trace.group' && (d.clip || d.mask)) {
      // the topmost child clips or masks the rest, and paints nothing itself
      const kids = childrenOf(tree, object.id)
      const special = kids[kids.length - 1]
      const children: DisplayNode[] = []
      children.push(...visitAll(kids.slice(0, -1), inside))
      if (!children.length || !special) return children
      const appearance = d.appearance
      const opacity = appearance?.opacity ?? 1
      if (opacity <= 0) return []
      const raster = rasterEffects(appearance?.effects)
      let clip: LayerOp['clip']
      if (d.clip) {
        const p = painted(tree, special)
        const e = scene.get(special.id)
        if (p && e && p.geometry.subpaths.length) clip = { geometry: p.geometry, world: e.world, rule: p.fillRule }
      }
      let mask: LayerOp['mask']
      if (d.mask && !d.clip) mask = { nodes: visitMask(special), invert: d.mask.invert, clip: d.mask.clip }
      if (!clip && !mask) return children
      const blend = appearance?.blend ?? 'normal'
      const knockout = !!appearance?.knockout
      const isolated = opacity < 1 || blend !== 'normal' || !!appearance?.isolate || raster.length > 0
      // A clipping or masked group is not isolated by itself: a child that
      // multiplies still multiplies what is beneath the group. Only then does
      // the layer need to start from the backdrop; for anything else an
      // isolated layer composites to the same pixels, and costs less.
      const backdrop = !isolated && (knockout || blendsBelow(children))
      let bounds = boundsOf(children)
      if (clip) bounds = intersectRect(bounds, geometryBounds(clip.geometry, clip.world))
      else if (mask && mask.clip && !mask.invert) bounds = intersectRect(bounds, boundsOf(mask.nodes))
      return [
        {
          kind: 'layer',
          objectId: object.id,
          opacity,
          blend,
          children,
          bounds: expandByRaster(bounds, raster),
          ...(clip ? { clip } : {}),
          ...(mask ? { mask } : {}),
          ...(knockout ? { knockout: true } : {}),
          ...(backdrop ? { backdrop: true } : {}),
          ...(raster.length ? { filters: resolveFilters(raster, ctx) } : {}),
        },
      ]
    }
    if (d.type === 'trace.instance') {
      // an instance draws its definition, passing through like a plain group
      return visitAll(childrenFor(object.id), inside)
    }
    if (d.type === 'trace.layer' || d.type === 'trace.group') {
      const children: DisplayNode[] = []
      children.push(...visitAll(childrenFor(object.id), inside))
      if (!children.length) return []
      if (d.type === 'trace.layer' && d.template) {
        // a template layer is there to be traced over: faded, and never exported
        return [{ kind: 'layer', objectId: object.id, opacity: TEMPLATE_FADE, blend: 'normal', children, bounds: boundsOf(children) }]
      }
      const appearance = d.type === 'trace.group' ? d.appearance : null
      const opacity = appearance?.opacity ?? 1
      const blend = appearance?.blend ?? 'normal'
      if (opacity <= 0) return []
      const knockout = !!appearance?.knockout
      const raster = rasterEffects(appearance?.effects)
      // a raster effect filters the group's pixels, so it isolates the group too
      const isolated = opacity < 1 || blend !== 'normal' || !!appearance?.isolate || raster.length > 0
      if (isolated || knockout) {
        return [
          {
            kind: 'layer',
            objectId: object.id,
            opacity,
            blend,
            children,
            bounds: expandByRaster(boundsOf(children), raster),
            ...(knockout ? { knockout: true } : {}),
            ...(knockout && !isolated ? { backdrop: true } : {}),
            ...(raster.length ? { filters: resolveFilters(raster, ctx) } : {}),
          },
        ]
      }
      return children
    }
    // an object type from a newer build: kept in the document, not drawn
    return []
  }
  /** A mask's artwork: drawn as itself — hidden flags aside, it is not what is on show. */
  const visitMask = (object: TraceObject): DisplayNode[] => {
    const entry = scene.get(object.id)
    if (!entry) return []
    const d = object.domain
    if (d.type === 'trace.path') return objectNodes(leaf(entry, d.geometry, d.fillRule), d.appearance, maskCtx)
    if (d.type === 'trace.image') return imageNodes(leaf(entry, imageGeometry(d), 'nonzero'), d, maskCtx)
    if (d.type === 'trace.text') {
      const shape = textShapeIn(tree, d)
      return shape.geometry.subpaths.length ? objectNodes(leaf(entry, shape.geometry, 'nonzero'), d.appearance, maskCtx) : []
    }
    if (d.type === 'trace.group' && d.boolean) {
      const result = compoundResult(tree, object)
      return result && result.geometry.subpaths.length ? objectNodes(leaf(entry, result.geometry, result.fillRule), result.appearance, maskCtx) : []
    }
    return childrenOf(tree, object.id).flatMap(visitMask)
  }
  return visitAll(childrenFor(null), false)
}

const NO_OBJECTS: readonly TraceObject[] = []

/**
 * What a region's display list has to visit (26.14): every leaf the scene's
 * grid finds painting into `rect`, and every group, layer and instance above
 * one, by parent, in paint order. A clipping or masked group is visited whole —
 * its clipping path or mask is not in the grid, it paints nothing itself — and
 * so is a compound shape, which is in the grid as one object.
 */
function reachingInto(scene: SceneIndex, rect: Rect): Map<string | null, TraceObject[]> {
  const objects = scene.tree.objects
  const byParent = new Map<string | null, TraceObject[]>()
  const seen = new Set<string>()
  for (const hit of scene.queryRendered(rect)) {
    for (let o: TraceObject | undefined = hit.object; o && !seen.has(o.id); o = o.parentId ? objects[o.parentId] : undefined) {
      seen.add(o.id)
      const list = byParent.get(o.parentId)
      if (list) list.push(o)
      else byParent.set(o.parentId, [o])
    }
  }
  for (const list of byParent.values()) if (list.length > 1) list.sort((a, b) => scene.paintIndex(a.id) - scene.paintIndex(b.id))
  return byParent
}

/** Does anything in a list composite with other than source-over — so it reads what is beneath? */
function blendsBelow(nodes: readonly DisplayNode[]): boolean {
  for (const n of nodes) {
    if (n.blend !== 'normal') return true
    if (n.kind === 'layer' && n.backdrop && blendsBelow(n.children)) return true
  }
  return false
}

function intersectRect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return { x, y, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y) }
}

/** The axis-aligned box of a rectangle carried by a matrix. */
function transformBox(r: Rect, m: Matrix): Rect {
  const xs = [r.x, r.x + r.width, r.x, r.x + r.width]
  const ys = [r.y, r.y, r.y + r.height, r.y + r.height]
  const px = xs.map((x, i) => m[0] * x + m[2] * ys[i] + m[4])
  const py = xs.map((x, i) => m[1] * x + m[3] * ys[i] + m[5])
  const x = Math.min(...px)
  const y = Math.min(...py)
  return { x, y, width: Math.max(...px) - x, height: Math.max(...py) - y }
}
