import type { RasterBlendMode } from '../../../services/blendModes'
import type { LayerMask } from '../model/types'

/**
 * The filter interface (28.9): what a filter declares to be registered, so
 * adding one — a core filter, or later a plugin's — is a registration and
 * nothing else (#167: "adding one requires no core changes").
 *
 * A filter is a function from pixels to pixels over a padded region:
 *
 *  - its **parameters**, declared (type, range, default, label key, unit),
 *    so the interface draws their controls, a preset stores them and Flux
 *    (30.12) can animate the numeric ones — every number is marked
 *    `animatable` unless it cannot be;
 *  - its **reach**: how far from a pixel, in document pixels, its output
 *    reads. That is the margin a tile is read with, and how far the filter
 *    grows the layer's visible bounds (a blur spreads content past its
 *    pixels: 25.4's bounds effect). `'canvas'` when it reads anywhere (a
 *    twirl about the centre);
 *  - `run`: premultiplied working-space floats in, the same size out. The
 *    same function draws the preview and the final render — at a mip level
 *    for a zoomed-out preview, with its lengths scaled (a proxy), at full
 *    resolution for export.
 */

export type ParamValue = number | boolean | string

export interface ParamSpec {
  key: string
  /** A colour is a hex string, sRGB: a render filter keeps the colours it was made with. */
  kind: 'number' | 'boolean' | 'choice' | 'color'
  default: ParamValue
  min?: number
  max?: number
  step?: number
  /** For a choice: the values, each labelled by `labelKey + '.' + value`. */
  choices?: readonly string[]
  /** A catalogue key under `forge.filters.params`. */
  labelKey: string
  unit?: 'px' | '%' | '°'
  /** A length in document pixels: scaled with the resolution of a proxy. */
  length?: boolean
  /** Flux (30.12) may animate it. */
  animatable?: boolean
}

export type FilterFamily = 'blur' | 'sharpen' | 'noise' | 'distort' | 'stylize' | 'render'
export const FILTER_FAMILIES: readonly FilterFamily[] = ['blur', 'sharpen', 'noise', 'distort', 'stylize', 'render']

export type FilterParams = Readonly<Record<string, ParamValue>>

export interface FilterContext {
  /** Premultiplied working-space RGBA, `width × height`, row by row: the region read. */
  src: Float32Array
  width: number
  height: number
  /** Where `src`'s top-left pixel is, in the pixels of this level. */
  originX: number
  originY: number
  /** The canvas at this level. */
  canvasWidth: number
  canvasHeight: number
  /** 1 at full resolution, 1 / 2^level for a proxy: multiply lengths by it. */
  scale: number
  params: FilterParams
  /** Foreground and background, working space (render filters paint with them). */
  foreground: readonly [number, number, number]
  background: readonly [number, number, number]
  /** A stable seed for filters that use chance (noise, clouds): the instance's id. */
  seed: number
}

export interface FilterDefinition {
  id: string
  family: FilterFamily
  /** Catalogue key under `forge.filters.names`. */
  nameKey: string
  params: readonly ParamSpec[]
  /** How far, in document pixels at full resolution, the output reads from; `'canvas'` for anywhere. */
  reach(params: FilterParams): number | 'canvas'
  /** Does it spread content beyond the layer's own pixels (a blur, a glow)? */
  grows?: boolean
  run(ctx: FilterContext): Float32Array
}

const REGISTRY = new Map<string, FilterDefinition>()

/** Register a filter. Registering the same id twice is refused: a plugin cannot replace a filter by accident. */
export function registerFilter(def: FilterDefinition): void {
  if (REGISTRY.has(def.id)) throw new Error(`a filter is already registered as ${def.id}`)
  REGISTRY.set(def.id, def)
}

export function filterDefinition(id: string): FilterDefinition | undefined {
  return REGISTRY.get(id)
}

export function registeredFilters(family?: FilterFamily): FilterDefinition[] {
  return [...REGISTRY.values()].filter((f) => !family || f.family === family)
}

/** A parameter's value, as declared: the default when missing or of the wrong kind, clamped to its range. */
export function paramValue(spec: ParamSpec, raw: unknown): ParamValue {
  if (spec.kind === 'number') {
    const v = typeof raw === 'number' && Number.isFinite(raw) ? raw : (spec.default as number)
    return Math.min(spec.max ?? Infinity, Math.max(spec.min ?? -Infinity, v))
  }
  if (spec.kind === 'boolean') return typeof raw === 'boolean' ? raw : (spec.default as boolean)
  if (spec.kind === 'color') return typeof raw === 'string' && /^#[0-9a-f]{6}$/i.test(raw) ? raw.toLowerCase() : (spec.default as string)
  return typeof raw === 'string' && spec.choices?.includes(raw) ? raw : (spec.default as string)
}

/** Every parameter of a filter, checked. */
export function checkParams(def: { readonly params: readonly ParamSpec[] }, raw: unknown): FilterParams {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const out: Record<string, ParamValue> = {}
  for (const spec of def.params) out[spec.key] = paramValue(spec, src[spec.key])
  return out
}

/** A filter on a layer: which filter, its parameters, and how its result is blended over its input. */
export interface FilterInstance {
  id: string
  filter: string
  params: FilterParams
  enabled: boolean
  opacity: number
  blend: RasterBlendMode
}

/** A layer's filters, applied bottom to top, and the mask they share (white shows them). */
export interface FilterStack {
  items: readonly FilterInstance[]
  mask: LayerMask | null
}
