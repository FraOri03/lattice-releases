import type { RasterBlendMode } from '../../../services/blendModes'
import type { Gradient } from '../../../services/gradients'
import { checkParams, paramValue, type ParamSpec, type ParamValue } from '../filters/registry'

/**
 * Layer styles (28.3): effects drawn around, over and under a layer's pixels —
 * a shadow, a glow, a stroke, an overlay, a bevel — as a re-editable stack on
 * the layer, never written into its pixels.
 *
 * Each is registered like a filter is (28.9): it declares its parameters and
 * its reach, and a function from the layer's silhouette to the images it
 * draws. The silhouette is the layer's own alpha — before its fill opacity,
 * which is why a layer at fill 0 can still show its stroke and shadow, and
 * before its mask, unless the stack says the mask hides the effects (the
 * reference editors' default, and the one Forge takes).
 *
 * Where each is drawn follows the reference editors' stacking: shadows and
 * outer glow *below* the layer, so they show only where the layer does not
 * cover them; overlays, inner shadow and glow, bevel and stroke *above* it,
 * the inner ones clipped to the silhouette.
 */

export type StylePlacement = 'below' | 'above'

/** What an effect draws, one image per entry, with its own blend mode: a bevel is a highlight and a shadow. */
export interface StyleDraw {
  /** Premultiplied working-space RGBA, `width × height`: the region the context was given. */
  rgba: Float32Array
  blend: RasterBlendMode
  /** Multiplies the effect's own opacity: a bevel's highlight and shadow have their own. */
  opacity: number
}

export interface StyleContext {
  /** The layer's silhouette, 0..1, `width × height` pixels of this level: the tile and its margin. */
  alpha: Float32Array
  width: number
  height: number
  /** Where the region's top-left pixel is, in the pixels of this level. */
  originX: number
  originY: number
  /** The canvas at this level. */
  canvasWidth: number
  canvasHeight: number
  /** The layer's visible bounds at this level (what a gradient overlay is laid across). */
  bounds: { x: number; y: number; width: number; height: number }
  /** 1 at full resolution, 1 / 2^level for a proxy: multiply lengths by it. */
  scale: number
  params: Readonly<Record<string, ParamValue>>
  gradient?: Gradient
  /** Colours are working-space: linear light when the document blends there. */
  linear: boolean
  seed: number
  /** The effect's own blend mode and opacity: an effect that draws once draws with them. */
  blend: RasterBlendMode
  opacity: number
}

export interface StyleDefinition {
  id: string
  /** Catalogue key under `forge.styles.names`. */
  nameKey: string
  placement: StylePlacement
  /** Where it sits in the stack from the bottom up: lower is drawn earlier, within its placement. */
  rank: number
  params: readonly ParamSpec[]
  defaultBlend: RasterBlendMode
  defaultOpacity: number
  /** Needs a gradient of its own (a gradient overlay). */
  gradient?: boolean
  /** The effect is clipped to the silhouette (inner effects, overlays) rather than free of it (a shadow, a stroke outside). */
  clipped: boolean
  /** How far from the silhouette, in document pixels, the effect reaches: the margin a tile is read with. */
  reach(params: Readonly<Record<string, ParamValue>>): number
  run(ctx: StyleContext): StyleDraw[]
}

const REGISTRY = new Map<string, StyleDefinition>()

export function registerStyle(def: StyleDefinition): void {
  if (REGISTRY.has(def.id)) throw new Error(`a layer style is already registered as ${def.id}`)
  REGISTRY.set(def.id, def)
}

export function styleDefinition(id: string): StyleDefinition | undefined {
  return REGISTRY.get(id)
}

export function registeredStyles(): StyleDefinition[] {
  return [...REGISTRY.values()]
}

/** An effect on a layer: which one, its parameters, how it is blended, how strongly. */
export interface StyleEffect {
  id: string
  style: string
  enabled: boolean
  opacity: number
  blend: RasterBlendMode
  params: Readonly<Record<string, ParamValue>>
  gradient?: Gradient
}

/** A layer's effects, in the order a person added them. Where each draws is the effect's own: see `StylePlacement`. */
export interface LayerStyles {
  effects: readonly StyleEffect[]
  /** The layer's mask hides its effects too. Off, as in the reference editors: effects follow the layer's shape, not its mask. */
  maskHidesEffects: boolean
}

export { checkParams, paramValue }
export type { ParamSpec, ParamValue }
