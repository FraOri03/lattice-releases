import type { RasterBlendMode } from '../../../services/blendModes'
import { linearToSrgb } from '../../../services/color'
import { baseKey, baseTile, computedBounds, computedSourceIds } from '../computed/source'
import type { SourceTile } from '../computed/types'
import { filteredKey, filteredTile, hasFilters, type FilterEnv } from '../filters/evaluate'
import type { ForgeLayer } from '../model/types'
import { hashString } from '../raster/hash'
import { contentBounds } from '../raster/region'
import { maxValue, newTilePixels, TILE, tileKey, type Depth, type PixelRect, type TilePixels } from '../raster/tiles'
import { activeEffects } from './stack'
import { styleDefinition, type LayerStyles, type StyleContext, type StylePlacement } from './registry'

/**
 * Layer styles, one tile at a time (28.3).
 *
 * The silhouette of a layer — its own pixels, with its filters, before its fill
 * opacity and its mask — is read over the tile and the margin the styles
 * reach; each effect turns it into the images it draws; and each image comes
 * out as an ordinary stored tile, so the GPU compositor and the reference
 * compositor draw a layer's effects with the code they draw layers with, and
 * cannot disagree: one implementation for the preview and the final render,
 * as for filters (28.9).
 *
 * Zoomed out, the same styles run on the mip level's pixels with their
 * lengths scaled: a proxy, said so in the panel.
 *
 * The region repeats the canvas's edge pixels past the canvas, so a layer that
 * reaches the edge does not grow an inner shadow there from the nothing beyond.
 */

/** The most a style may reach beyond a tile, in the pixels of its level: past it the effect is cut off. */
const MAX_MARGIN = 384

/** A layer's own tile before its styles: its pixels with their filters. */
export function ownTile(layer: ForgeLayer, tx: number, ty: number, level: number, env: FilterEnv): SourceTile {
  if (hasFilters(layer)) {
    const px = filteredTile(layer, tx, ty, level, env)
    return px === undefined ? undefined : px ? { pixels: px } : null
  }
  return baseTile(layer, tx, ty, level, env)
}

/** What names that tile: the tile's id or key, or a filtered tile's key. */
export function ownKey(layer: ForgeLayer, tx: number, ty: number, level: number, env: FilterEnv): string | null | undefined {
  return hasFilters(layer) ? filteredKey(layer, tx, ty, level, env) : baseKey(layer, tx, ty, level, env)
}

const KEYS = new WeakMap<LayerStyles, string>()

/** A short name for a stack's state: part of a styled tile's key. */
export function stylesStackKey(styles: LayerStyles): string {
  let k = KEYS.get(styles)
  if (!k) {
    k = hashString(JSON.stringify(styles))
    KEYS.set(styles, k)
  }
  return k
}

/** How far the active styles reach from the silhouette, in document pixels. */
export function styleReach(styles: LayerStyles | undefined): number {
  let reach = 0
  for (const e of activeEffects(styles)) reach = Math.max(reach, styleDefinition(e.style)?.reach(e.params) ?? 0)
  return reach
}

function marginAt(styles: LayerStyles, level: number): number {
  return Math.min(MAX_MARGIN, Math.ceil(styleReach(styles) / (1 << level)) + 1)
}

/** The stored tiles a styled tile reads at full size: what to have in memory before asking for it. */
export function styleApronIds(layer: ForgeLayer, tx: number, ty: number, canvas: { width: number; height: number }): string[] {
  const d = layer.domain
  if (!d.styles || !activeEffects(d.styles).length) return []
  const m = Math.ceil(marginAt(d.styles, 0) / TILE)
  const out: string[] = []
  const across = Math.ceil(canvas.width / TILE)
  const down = Math.ceil(canvas.height / TILE)
  for (let y = Math.max(0, ty - m); y <= Math.min(down - 1, ty + m); y++) {
    for (let x = Math.max(0, tx - m); x <= Math.min(across - 1, tx + m); x++) {
      if (d.type === 'forge.pixel') {
        const id = d.tiles[tileKey(x, y)]
        if (id && id.charCodeAt(0) === 99) out.push(id)
      } else for (const id of computedSourceIds(layer, x, y, 0)) out.push(id)
    }
  }
  return out
}

/**
 * What a styled tile is made of, as a string: the stack and what the layer is
 * in the tile and its margin. Null when the layer has nothing there to style;
 * undefined while a tile it reads cannot be named yet.
 */
export function stylesKey(layer: ForgeLayer, tx: number, ty: number, level: number, env: FilterEnv): string | null | undefined {
  const d = layer.domain
  if (!d.styles || !activeEffects(d.styles).length) return null
  const m = Math.ceil(marginAt(d.styles, level) / TILE)
  const span = 1 << level
  const across = Math.ceil(Math.ceil(env.canvas.width / span) / TILE)
  const down = Math.ceil(Math.ceil(env.canvas.height / span) / TILE)
  const ids: string[] = []
  let any = false
  for (let y = Math.max(0, ty - m); y <= Math.min(down - 1, ty + m); y++) {
    for (let x = Math.max(0, tx - m); x <= Math.min(across - 1, tx + m); x++) {
      const id = ownKey(layer, x, y, level, env)
      if (id === undefined) return undefined
      if (id) any = true
      ids.push(id ?? '-')
    }
  }
  if (!any) return null
  return `st:${stylesStackKey(d.styles)}|${env.depth}|${env.linear ? 1 : 0}|${level}|${tx},${ty}|${ids.join(',')}`
}

/** One image an effect draws, as a stored tile, with how it is blended. */
export interface StyleTileDraw {
  effectId: string
  pixels: TilePixels
  blend: RasterBlendMode
  /** The effect's opacity times the draw's own. */
  opacity: number
}

export interface StyleTileDraws {
  below: StyleTileDraw[]
  above: StyleTileDraw[]
}

const RESULTS = new Map<string, StyleTileDraws | null>()
const RESULT_BYTES = 64 * 1024 * 1024
let resultBytes = 0
const sizeOf = (r: StyleTileDraws | null) => (r ? [...r.below, ...r.above].reduce((t, d) => t + d.pixels.byteLength, 0) : 0)

function remember(key: string, value: StyleTileDraws | null): void {
  const old = RESULTS.get(key)
  if (old !== undefined) resultBytes -= sizeOf(old)
  RESULTS.delete(key)
  RESULTS.set(key, value)
  resultBytes += sizeOf(value)
  while (resultBytes > RESULT_BYTES && RESULTS.size > 1) {
    const first = RESULTS.keys().next().value as string
    resultBytes -= sizeOf(RESULTS.get(first) ?? null)
    RESULTS.delete(first)
  }
}

/** Forget every styled tile kept: a test of what styles make starts from nothing. */
export function clearStyleResults(): void {
  RESULTS.clear()
  resultBytes = 0
}

/** A styled tile already made, by its key. */
export function knownStyleResult(key: string): StyleTileDraws | null | undefined {
  if (!RESULTS.has(key)) return undefined
  const r = RESULTS.get(key) as StyleTileDraws | null
  RESULTS.delete(key)
  RESULTS.set(key, r)
  return r
}

function layerBounds(layer: ForgeLayer, level: number, env: FilterEnv): PixelRect {
  const d = layer.domain
  const span = 1 << level
  let b: PixelRect | null
  if (d.type === 'forge.pixel') b = contentBounds(d.tiles, env.depth, env.resolver)
  else b = computedBounds(layer, env.canvas)
  if (!b || !b.width) b = { x: 0, y: 0, width: env.canvas.width, height: env.canvas.height }
  return { x: b.x / span, y: b.y / span, width: b.width / span, height: b.height / span }
}

function seedOf(id: string): number {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619)
  return h >>> 0
}

/** Premultiplied working-space floats, cropped to the tile, as a stored straight-alpha tile. Null when nothing is drawn. */
function toStored(rgba: Float32Array, width: number, margin: number, validW: number, validH: number, depth: Depth, linear: boolean): TilePixels | null {
  const max = maxValue(depth)
  const out = newTilePixels(depth, 4) as TilePixels
  let any = false
  for (let y = 0; y < validH; y++) {
    for (let x = 0; x < validW; x++) {
      const i = ((y + margin) * width + x + margin) * 4
      const a = rgba[i + 3]
      if (a <= 0) continue
      const o = (y * TILE + x) * 4
      for (let c = 0; c < 3; c++) {
        const v = Math.min(1, Math.max(0, rgba[i + c] / a))
        out[o + c] = Math.round((linear ? linearToSrgb(v) : v) * max)
      }
      out[o + 3] = Math.round(Math.min(1, a) * max)
      any = true
    }
  }
  return any ? out : null
}

/**
 * The images a layer's active styles draw over one tile, below and above its
 * content. Null when it draws nothing there; undefined while a tile it reads
 * is not in memory (the caller loads and asks again).
 */
export function styleDraws(layer: ForgeLayer, tx: number, ty: number, level: number, env: FilterEnv): StyleTileDraws | null | undefined {
  const key = stylesKey(layer, tx, ty, level, env)
  if (key === undefined) return undefined
  if (key === null) return null
  const known = knownStyleResult(key)
  if (known !== undefined) return known
  const d = layer.domain
  const effects = activeEffects(d.styles)
  if (!d.styles || !effects.length) return null

  const span = 1 << level
  const lw = Math.ceil(env.canvas.width / span)
  const lh = Math.ceil(env.canvas.height / span)
  const validW = Math.min(TILE, lw - tx * TILE)
  const validH = Math.min(TILE, lh - ty * TILE)
  if (validW <= 0 || validH <= 0) return null
  const m = marginAt(d.styles, level)
  const w = TILE + 2 * m
  const h = TILE + 2 * m
  const x0 = tx * TILE - m
  const y0 = ty * TILE - m
  const max = maxValue(env.depth)

  // the silhouette over the region, read tile by tile; what lies past the canvas repeats its edge
  const alpha = new Float32Array(w * h)
  const cx0 = Math.max(0, x0)
  const cy0 = Math.max(0, y0)
  const cx1 = Math.min(lw, x0 + w)
  const cy1 = Math.min(lh, y0 + h)
  for (let sty = Math.floor(cy0 / TILE); sty <= Math.floor((cy1 - 1) / TILE); sty++) {
    for (let stx = Math.floor(cx0 / TILE); stx <= Math.floor((cx1 - 1) / TILE); stx++) {
      const tile = ownTile(layer, stx, sty, level, env)
      if (tile === undefined) return undefined
      if (!tile) continue
      const ox = stx * TILE
      const oy = sty * TILE
      for (let y = Math.max(cy0, oy); y < Math.min(cy1, oy + TILE); y++) {
        for (let x = Math.max(cx0, ox); x < Math.min(cx1, ox + TILE); x++) {
          alpha[(y - y0) * w + (x - x0)] = ('uniform' in tile ? tile.uniform[3] : tile.pixels[((y - oy) * TILE + (x - ox)) * 4 + 3]) / max
        }
      }
    }
  }
  if (x0 < 0 || y0 < 0 || x0 + w > lw || y0 + h > lh) {
    for (let y = 0; y < h; y++) {
      const sy = Math.min(lh - 1, Math.max(0, y0 + y)) - y0
      for (let x = 0; x < w; x++) {
        const sx = Math.min(lw - 1, Math.max(0, x0 + x)) - x0
        if (sy !== y || sx !== x) alpha[y * w + x] = alpha[sy * w + sx]
      }
    }
  }
  let any = false
  for (let i = 0; i < alpha.length && !any; i++) any = alpha[i] > 0
  if (!any) {
    remember(key, null)
    return null
  }

  const bounds = layerBounds(layer, level, env)
  const below: { rank: number; n: number; draw: StyleTileDraw }[] = []
  const above: { rank: number; n: number; draw: StyleTileDraw }[] = []
  const seed = seedOf(layer.id)
  effects.forEach((effect, n) => {
    const def = styleDefinition(effect.style)
    if (!def) return
    const ctx: StyleContext = {
      alpha,
      width: w,
      height: h,
      originX: x0,
      originY: y0,
      canvasWidth: lw,
      canvasHeight: lh,
      bounds,
      scale: 1 / span,
      params: effect.params,
      ...(effect.gradient ? { gradient: effect.gradient } : {}),
      linear: env.linear,
      seed,
      blend: effect.blend,
      opacity: effect.opacity,
    }
    const list = (def.placement as StylePlacement) === 'below' ? below : above
    for (const draw of def.run(ctx)) {
      const pixels = toStored(draw.rgba, w, m, validW, validH, env.depth, env.linear)
      if (pixels) list.push({ rank: def.rank, n, draw: { effectId: effect.id, pixels, blend: draw.blend, opacity: effect.opacity * draw.opacity } })
    }
  })
  const order = (a: { rank: number; n: number }, b: { rank: number; n: number }) => a.rank - b.rank || a.n - b.n
  below.sort(order)
  above.sort(order)
  const result: StyleTileDraws | null = below.length || above.length ? { below: below.map((e) => e.draw), above: above.map((e) => e.draw) } : null
  remember(key, result)
  return result
}
