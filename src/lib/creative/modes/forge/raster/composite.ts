import {
  blendColor,
  compositePixel,
  dissolveThreshold,
  type GroupBlendMode,
  type RasterBlendMode,
} from '../../../services/blendModes'
import { linearToSrgb, srgbToLinear } from '../../../services/color'
import { childrenBottomUp } from '../model/document'
import { drawAdjustment } from '../adjust/apply'
import type { FilterEnv } from '../filters/evaluate'
import type { SourceTile } from '../computed/types'
import { isTiledLayer, type ForgeLayer, type ForgePayload, type TileMap } from '../model/types'
import { ownTile, styleDraws } from '../styles/evaluate'
import { hasStyles } from '../styles/stack'
import { featheredTile } from './maskFeather'
import { maxValue, parseTileId, TILE, tileKey, type Channels, type Depth, type TilePixels } from './tiles'

/**
 * The reference compositor (28.1): the layer stack of one tile, in software.
 *
 * The GPU compositor (`render/compositor.ts`) is what draws the screen; this is
 * what everything that needs *numbers* reads — export, the histogram, sampling
 * a merged colour, a magic wand on all layers — and what the GPU path is
 * checked against (`__forge.parity()` in a development build, and the fixture
 * tests here). The two are the same algorithm written twice, as the vector
 * environment's renderer and its software rasteriser are; the blend formulas
 * themselves are one module (`services/blendModes.ts`) with both spellings.
 *
 * ## The algorithm
 *
 * Bottom to top, premultiplied float RGBA, per tile:
 *
 * - a **pixel layer** is source-over with its blend mode, at opacity × fill ×
 *   mask;
 * - a **group** that is not pass-through composites its children into a
 *   transparent buffer and blends that like a layer (isolation); a
 *   pass-through group composites its children onto what is below, and its
 *   opacity and mask fade between the two;
 * - a **clipping group** — an unclipped layer and the clipped layers directly
 *   above it — composites the clipped layers *atop* the base (they show only
 *   where it has pixels, by its alpha), then blends the result with the
 *   base's mode and opacity, which is what "blend clipped layers as a group"
 *   means in the reference editors and their default;
 * - kinds added by later subphases (adjustment layers, 28.8) register a drawer
 *   in `LAYER_DRAWERS` rather than editing this switch.
 *
 * Pixels outside the canvas are left transparent: a uniform tile names its
 * value for all 256 × 256 pixels, and the canvas edge is where it stops.
 */

export interface TileResolver {
  /** The pixels of a tile id, or null when they are not here (yet). */
  pixels(id: string): TilePixels | null
}

export interface CompositeTarget {
  /** Tile coordinates at `level`. */
  tx: number
  ty: number
  /** Mip level: 0 is full resolution, each level halves it. */
  level?: number
}

export interface CompositeContext {
  readonly depth: Depth
  readonly max: number
  readonly linear: boolean
  readonly tx: number
  readonly ty: number
  readonly level: number
  /** Pixels of this tile inside the canvas (the rest stay transparent). */
  readonly validW: number
  readonly validH: number
  /** The tile id a map holds for this tile at this level; `undefined` when it cannot be known yet. */
  idAt(map: TileMap, channels: Channels): string | null | undefined
  pixels(id: string): TilePixels | null
  /** Tiles that were wanted and not here — the composite is incomplete when this is above zero. */
  missing: number
  /** Decode a stored channel value to the working value (linear light when the document blends there). */
  readonly decode: Float32Array
  /** The canvas at full resolution (28.9: a filter reads around a tile). */
  readonly canvas?: { width: number; height: number }
  /** Any tile of a map at this level — what a filter's margin reads; level 0 reads the map itself. */
  readonly tileIdAt?: (map: TileMap, tx: number, ty: number, channels: Channels, background: number | null) => string | null | undefined
}

/** What a filter needs from a compositing context. */
function filterEnv(ctx: CompositeContext): FilterEnv {
  return {
    depth: ctx.depth,
    linear: ctx.linear,
    canvas: ctx.canvas ?? { width: ctx.validW, height: ctx.validH },
    resolver: { pixels: (id) => ctx.pixels(id) },
    levels: false,
    idAt: (map, tx, ty, level, channels, background) => (ctx.tileIdAt ? ctx.tileIdAt(map, tx, ty, channels, background) : level === 0 ? (map[tileKey(tx, ty)] ?? null) : undefined),
  }
}

/** Draws one layer onto `dst` (premultiplied). `k` is the layer's opacity × fill. */
export type LayerDrawer = (layer: ForgeLayer, dst: Float32Array, ctx: CompositeContext, k: number, stack: StackRenderer) => void

export interface StackRenderer {
  renderChildren(parentId: string | null, dst: Float32Array): void
  maskValues(layer: ForgeLayer): Float32Array | number
}

/** Drawers for layer kinds outside this module, by domain type. */
export const LAYER_DRAWERS = new Map<string, LayerDrawer>()

const PX = TILE * TILE

/* ------------------------------------------------------------------ */
/* Decoding tables                                                     */
/* ------------------------------------------------------------------ */

const DECODE_TABLES = new Map<string, Float32Array>()

/** Stored value → working value, for every value a depth can hold. */
export function decodeTable(depth: Depth, linear: boolean): Float32Array {
  const key = `${depth}:${linear}`
  let table = DECODE_TABLES.get(key)
  if (!table) {
    const max = maxValue(depth)
    table = new Float32Array(max + 1)
    for (let v = 0; v <= max; v++) table[v] = linear ? srgbToLinear(v / max) : v / max
    DECODE_TABLES.set(key, table)
  }
  return table
}

/* ------------------------------------------------------------------ */
/* Masks                                                               */
/* ------------------------------------------------------------------ */

function maskOf(layer: ForgeLayer, ctx: CompositeContext): Float32Array | number {
  const mask = layer.domain.mask
  if (!mask || !mask.enabled) return 1
  const density = mask.density
  // a feathered mask is drawn blurred, from its stored tiles and their neighbours (28.4)
  if (mask.feather > 0) {
    const env = filterEnv(ctx)
    const blurred = featheredTile(mask, ctx.tx, ctx.ty, ctx.level, ctx.depth, env.canvas, env.resolver, env.idAt)
    if (blurred === undefined) {
      ctx.missing++
      return 1 - density * (1 - mask.background)
    }
    if (blurred) {
      const max = maxValue(ctx.depth)
      const out = new Float32Array(PX)
      for (let i = 0; i < PX; i++) out[i] = 1 - density * (1 - blurred[i] / max)
      return out
    }
  }
  const id = ctx.idAt(mask.tiles, 1)
  if (id === undefined) ctx.missing++
  if (!id) return 1 - density * (1 - mask.background)
  const info = parseTileId(id)
  if (!info) return 1
  if (info.uniform) return 1 - density * (1 - (info.value?.[0] ?? 0) / maxValue(info.depth))
  const px = ctx.pixels(id)
  if (!px) {
    ctx.missing++
    return 1 - density * (1 - mask.background)
  }
  const max = maxValue(info.depth)
  const out = new Float32Array(PX)
  for (let i = 0; i < PX; i++) out[i] = 1 - density * (1 - px[i] / max)
  return out
}

/* ------------------------------------------------------------------ */
/* Pixel layers                                                        */
/* ------------------------------------------------------------------ */

/**
 * A layer's own pixels onto `dst`: stored tiles, a fill's or a smart object's
 * made ones (28.3), and a filtered layer's filtered tile (28.9), all through
 * `ownTile` — made by the same code the GPU's preview uses.
 */
function drawPixels(layer: ForgeLayer, dst: Float32Array, ctx: CompositeContext, k: number, mask: Float32Array | number): void {
  const d = layer.domain
  if (!isTiledLayer(layer) || k <= 0) return
  const tile = ownTile(layer, ctx.tx, ctx.ty, ctx.level, filterEnv(ctx))
  if (tile === undefined) {
    ctx.missing++
    return
  }
  if (!tile) return
  drawTile(tile, (d as { blend: RasterBlendMode }).blend, dst, ctx, k, mask)
}

/** One tile, stored or made, onto `dst` with a blend mode, at `k` times the mask. */
function drawTile(tile: NonNullable<SourceTile>, mode: RasterBlendMode, dst: Float32Array, ctx: CompositeContext, k: number, mask: Float32Array | number): void {
  const decode = ctx.decode
  const span = 1 << ctx.level
  const baseX = ctx.tx * TILE * span
  const baseY = ctx.ty * TILE * span
  const uniformMask = typeof mask === 'number'
  if ('uniform' in tile) {
    const v = tile.uniform
    const max = ctx.max
    const r = decode[v[0]]
    const g = decode[v[1]]
    const b = decode[v[2]]
    const a0 = (v[3] / max) * k
    for (let y = 0; y < ctx.validH; y++) {
      for (let x = 0; x < ctx.validW; x++) {
        const p = y * TILE + x
        let a = uniformMask ? a0 * (mask as number) : a0 * (mask as Float32Array)[p]
        if (mode === 'dissolve') a = dissolveThreshold(baseX + x * span, baseY + y * span) < a ? 1 : 0
        if (a > 0) compositePixel(mode, dst, p * 4, r, g, b, a)
      }
    }
    return
  }
  const px = tile.pixels
  const inv = 1 / ctx.max
  for (let y = 0; y < ctx.validH; y++) {
    for (let x = 0; x < ctx.validW; x++) {
      const p = y * TILE + x
      const i = p * 4
      const alpha = px[i + 3]
      if (alpha === 0) continue
      let a = alpha * inv * k * (uniformMask ? (mask as number) : (mask as Float32Array)[p])
      if (mode === 'dissolve') a = dissolveThreshold(baseX + x * span, baseY + y * span) < a ? 1 : 0
      if (a > 0) compositePixel(mode, dst, i, decode[px[i]], decode[px[i + 1]], decode[px[i + 2]], a)
    }
  }
}

/* ------------------------------------------------------------------ */
/* Buffers onto buffers                                                */
/* ------------------------------------------------------------------ */

/** Blend a premultiplied buffer onto another, as a layer with `mode`, at `k` × mask. */
export function blendBuffer(src: Float32Array, dst: Float32Array, mode: RasterBlendMode, k: number, mask: Float32Array | number, ctx: CompositeContext): void {
  const uniformMask = typeof mask === 'number'
  const span = 1 << ctx.level
  const baseX = ctx.tx * TILE * span
  const baseY = ctx.ty * TILE * span
  for (let y = 0; y < ctx.validH; y++) {
    for (let x = 0; x < ctx.validW; x++) {
      const p = y * TILE + x
      const i = p * 4
      const sa = src[i + 3]
      if (sa <= 0) continue
      let a = sa * k * (uniformMask ? (mask as number) : (mask as Float32Array)[p])
      if (mode === 'dissolve') a = dissolveThreshold(baseX + x * span, baseY + y * span) < a ? 1 : 0
      if (a > 0) compositePixel(mode, dst, i, src[i] / sa, src[i + 1] / sa, src[i + 2] / sa, a)
    }
  }
}

/** Fade `dst` towards `after` by `k` × mask: how a pass-through group's opacity works. */
function fadeTowards(dst: Float32Array, after: Float32Array, k: number, mask: Float32Array | number): void {
  const uniformMask = typeof mask === 'number'
  for (let p = 0; p < PX; p++) {
    const t = k * (uniformMask ? (mask as number) : (mask as Float32Array)[p])
    if (t <= 0) continue
    const i = p * 4
    dst[i] += (after[i] - dst[i]) * t
    dst[i + 1] += (after[i + 1] - dst[i + 1]) * t
    dst[i + 2] += (after[i + 2] - dst[i + 2]) * t
    dst[i + 3] += (after[i + 3] - dst[i + 3]) * t
  }
}

/**
 * Composite `src` atop `dst`: blended where `dst` has pixels, never beyond them
 * — the clipped layer of a clipping group. `dst`'s alpha does not change.
 */
function atop(src: Float32Array, dst: Float32Array, mode: RasterBlendMode, ctx: CompositeContext): void {
  for (let y = 0; y < ctx.validH; y++) {
    for (let x = 0; x < ctx.validW; x++) {
      const i = (y * TILE + x) * 4
      const ab = dst[i + 3]
      const as = src[i + 3]
      if (ab <= 0 || as <= 0) continue
      const cb: [number, number, number] = [dst[i] / ab, dst[i + 1] / ab, dst[i + 2] / ab]
      const cs: [number, number, number] = [src[i] / as, src[i + 1] / as, src[i + 2] / as]
      const mixed = mode === 'normal' || mode === 'dissolve' ? cs : blendColor(mode, cb, cs)
      const a = mode === 'dissolve' ? (as >= 0.5 ? 1 : 0) : as
      dst[i] = (cb[0] + (mixed[0] - cb[0]) * a) * ab
      dst[i + 1] = (cb[1] + (mixed[1] - cb[1]) * a) * ab
      dst[i + 2] = (cb[2] + (mixed[2] - cb[2]) * a) * ab
    }
  }
}

/* ------------------------------------------------------------------ */
/* The stack                                                           */
/* ------------------------------------------------------------------ */

function visible(layer: ForgeLayer): boolean {
  return !layer.flags.hidden
}

class Stack implements StackRenderer {
  constructor(
    private readonly payload: ForgePayload,
    private readonly ctx: CompositeContext,
  ) {}

  maskValues(layer: ForgeLayer): Float32Array | number {
    return maskOf(layer, this.ctx)
  }

  /** One layer onto `dst`, by its kind. */
  drawLayer(layer: ForgeLayer, dst: Float32Array, forceNormal = false): void {
    const d = layer.domain
    const k = d.opacity * d.fill
    if (isTiledLayer(layer)) {
      this.drawStyled(layer, dst, forceNormal)
      return
    }
    if (d.type === 'forge.group') {
      this.drawGroup(layer, dst, d.blend, k, forceNormal)
      return
    }
    if (d.type === 'forge.adjustment') {
      // what is below, changed in place (28.8)
      drawAdjustment(dst, d.adjustment, this.ctx.linear, forceNormal ? 'normal' : d.blend, forceNormal ? d.fill : k, this.maskValues(layer), this.ctx.validW, this.ctx.validH, TILE)
      return
    }
    const drawer = LAYER_DRAWERS.get((d as { type: string }).type)
    if (drawer) drawer(layer, dst, this.ctx, forceNormal ? 1 : k, this)
  }

  /**
   * A layer with tiles, and what its styles draw around it (28.3): the effects
   * below it, the layer, then the effects above it. Each effect is drawn as a
   * layer is — its own blend mode, the layer's opacity times its own — and the
   * layer's fill opacity affects the pixels and not the effects.
   */
  private drawStyled(layer: ForgeLayer, dst: Float32Array, forceNormal: boolean): void {
    const d = layer.domain
    const mask = this.maskValues(layer)
    const lo = forceNormal ? 1 : d.opacity
    let fx = null as ReturnType<typeof styleDraws>
    // a clipped layer's effects are not drawn: it shows only where its base does
    if (hasStyles(d.styles) && !d.clip) {
      fx = styleDraws(layer, this.ctx.tx, this.ctx.ty, this.ctx.level, filterEnv(this.ctx))
      if (fx === undefined) {
        this.ctx.missing++
        fx = null
      }
    }
    const fxMask = d.styles?.maskHidesEffects ? mask : 1
    if (fx) for (const e of fx.below) drawTile({ pixels: e.pixels }, e.blend, dst, this.ctx, lo * e.opacity, fxMask)
    if (forceNormal) {
      // a clipping base, drawn alone: its mode and opacity apply to the whole group later
      drawPixels({ ...layer, domain: { ...d, blend: 'normal' } as ForgeLayer['domain'] }, dst, this.ctx, d.fill, mask)
    } else drawPixels(layer, dst, this.ctx, d.opacity * d.fill, mask)
    if (fx) for (const e of fx.above) drawTile({ pixels: e.pixels }, e.blend, dst, this.ctx, lo * e.opacity, fxMask)
  }

  private drawGroup(group: ForgeLayer, dst: Float32Array, blend: GroupBlendMode, k: number, forceNormal: boolean): void {
    const mask = this.maskValues(group)
    if (blend === 'pass-through' && !forceNormal) {
      if (k >= 1 && mask === 1) {
        this.renderChildren(group.id, dst)
        return
      }
      const after = dst.slice()
      this.renderChildren(group.id, after)
      fadeTowards(dst, after, k, mask)
      return
    }
    const inner = new Float32Array(PX * 4)
    this.renderChildren(group.id, inner)
    blendBuffer(inner, dst, forceNormal || blend === 'pass-through' ? 'normal' : blend, forceNormal ? group.domain.fill : k, mask, this.ctx)
  }

  renderChildren(parentId: string | null, dst: Float32Array): void {
    const kids = childrenBottomUp(this.payload.tree, parentId)
    let i = 0
    while (i < kids.length) {
      const base = kids[i]
      let j = i + 1
      while (j < kids.length && kids[j].domain.clip) j++
      if (!visible(base)) {
        // a hidden base hides what is clipped to it
        i = j
        continue
      }
      const clipped = kids.slice(i + 1, j).filter(visible)
      if (!clipped.length) {
        this.drawLayer(base, dst)
        i = j
        continue
      }
      // the clipping group: the base alone, the clipped layers atop it, then onto what is below
      const group = new Float32Array(PX * 4)
      this.drawLayer(base, group, true)
      for (const layer of clipped) {
        const own = new Float32Array(PX * 4)
        const d = layer.domain
        if (isTiledLayer(layer)) {
          drawPixels({ ...layer, domain: { ...d, blend: 'normal' } as ForgeLayer['domain'] }, own, this.ctx, d.opacity * d.fill, this.maskValues(layer))
          atop(own, group, d.blend as RasterBlendMode, this.ctx)
        } else if (d.type === 'forge.group') {
          this.drawGroup(layer, own, 'normal', d.opacity * d.fill, true)
          atop(own, group, d.blend === 'pass-through' ? 'normal' : d.blend, this.ctx)
        } else {
          // an adjustment (28.8) clipped to the base changes the base only: drawn onto the group's buffer
          this.drawLayer(layer, group)
        }
      }
      const bd = base.domain
      const mode: RasterBlendMode = bd.type === 'forge.group' ? (bd.blend === 'pass-through' ? 'normal' : bd.blend) : bd.blend
      blendBuffer(group, dst, mode, bd.opacity, 1, this.ctx)
      i = j
    }
  }
}

/** The level-0 tile id resolver: a map's own entry. */
export function levelZeroIds(tx: number, ty: number): (map: TileMap) => string | null {
  const key = tileKey(tx, ty)
  return (map) => map[key] ?? null
}

/**
 * Composite one tile of the document: premultiplied RGBA floats, 256 × 256,
 * in the working space (linear when the document blends in linear light).
 * `idAt` resolves a map to its tile at the target's level; the default reads
 * level 0. `missing` in the result counts tiles that were wanted and not here.
 */
export function compositeTile(
  payload: ForgePayload,
  resolver: TileResolver,
  target: CompositeTarget,
  idAt?: (map: TileMap, channels: Channels) => string | null | undefined,
  tileIdAt?: CompositeContext['tileIdAt'],
): { pixels: Float32Array; missing: number } {
  const level = target.level ?? 0
  const span = TILE << level
  const levelW = Math.ceil(payload.canvas.width / (1 << level))
  const levelH = Math.ceil(payload.canvas.height / (1 << level))
  const validW = Math.max(0, Math.min(TILE, levelW - target.tx * TILE))
  const validH = Math.max(0, Math.min(TILE, levelH - target.ty * TILE))
  const dst = new Float32Array(PX * 4)
  if (validW <= 0 || validH <= 0 || span <= 0) return { pixels: dst, missing: 0 }
  const zero = levelZeroIds(target.tx, target.ty)
  const ctx: CompositeContext = {
    depth: payload.depth,
    max: maxValue(payload.depth),
    linear: payload.color.linearBlend,
    tx: target.tx,
    ty: target.ty,
    level,
    validW,
    validH,
    canvas: payload.canvas,
    tileIdAt,
    idAt: idAt ?? ((map) => zero(map)),
    pixels: (id) => resolver.pixels(id),
    missing: 0,
    decode: decodeTable(payload.depth, payload.color.linearBlend),
  }
  new Stack(payload, ctx).renderChildren(null, dst)
  return { pixels: dst, missing: ctx.missing }
}

/** Premultiplied working floats → straight stored values at a depth (encoding back from linear light when needed). */
export function toStored(premultiplied: Float32Array, depth: Depth, linear: boolean): TilePixels {
  const max = maxValue(depth)
  const out = depth === 16 ? new Uint16Array(premultiplied.length) : new Uint8ClampedArray(premultiplied.length)
  for (let i = 0; i < premultiplied.length; i += 4) {
    const a = premultiplied[i + 3]
    if (a <= 0) continue
    let r = premultiplied[i] / a
    let g = premultiplied[i + 1] / a
    let b = premultiplied[i + 2] / a
    if (linear) {
      r = linearToSrgb(r)
      g = linearToSrgb(g)
      b = linearToSrgb(b)
    }
    out[i] = Math.round(Math.min(1, Math.max(0, r)) * max)
    out[i + 1] = Math.round(Math.min(1, Math.max(0, g)) * max)
    out[i + 2] = Math.round(Math.min(1, Math.max(0, b)) * max)
    out[i + 3] = Math.round(Math.min(1, a) * max)
  }
  return out
}

/**
 * The flattened picture of a whole rectangle, straight RGBA at the document's
 * depth — what export, a merged sample and the histogram read. Composited
 * tile by tile, so it never holds more than one tile's floats at a time.
 */
export function compositeRegion(
  payload: ForgePayload,
  resolver: TileResolver,
  rect: { x: number; y: number; width: number; height: number },
): { pixels: TilePixels; missing: number } {
  const { depth } = payload
  const out = depth === 16 ? new Uint16Array(rect.width * rect.height * 4) : new Uint8ClampedArray(rect.width * rect.height * 4)
  let missing = 0
  const tx0 = Math.max(0, Math.floor(rect.x / TILE))
  const ty0 = Math.max(0, Math.floor(rect.y / TILE))
  const tx1 = Math.floor((rect.x + rect.width - 1) / TILE)
  const ty1 = Math.floor((rect.y + rect.height - 1) / TILE)
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const tile = compositeTile(payload, resolver, { tx, ty })
      missing += tile.missing
      const stored = toStored(tile.pixels, depth, payload.color.linearBlend)
      const x0 = Math.max(rect.x, tx * TILE)
      const y0 = Math.max(rect.y, ty * TILE)
      const x1 = Math.min(rect.x + rect.width, (tx + 1) * TILE)
      const y1 = Math.min(rect.y + rect.height, (ty + 1) * TILE)
      for (let y = y0; y < y1; y++) {
        const srcRow = ((y - ty * TILE) * TILE + (x0 - tx * TILE)) * 4
        const dstRow = ((y - rect.y) * rect.width + (x0 - rect.x)) * 4
        out.set(stored.subarray(srcRow, srcRow + (x1 - x0) * 4), dstRow)
      }
    }
  }
  return { pixels: out, missing }
}
