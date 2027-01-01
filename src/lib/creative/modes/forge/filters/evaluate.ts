import { blendColor } from '../../../services/blendModes'
import { linearToSrgb, srgbToLinear } from '../../../services/color'
import { decodeTable, type TileResolver } from '../raster/composite'
import { hashString } from '../raster/hash'
import { maxValue, newTilePixels, parseTileId, TILE, tileKey, type Depth, type TilePixels } from '../raster/tiles'
import type { ForgeLayer, LayerMask, TileMap } from '../model/types'
import { baseKey, baseTile, computedSourceIds } from '../computed/source'
import { FILLS, registerCoreFilters } from './core'
import { filterDefinition, type FilterInstance, type FilterStack } from './registry'

/**
 * A layer's filters, evaluated one tile at a time (28.9).
 *
 * The tile is read with a margin as wide as the stack's reach, each filter
 * runs on what the one below it made, each result is blended over its input
 * at the filter's opacity and blend mode, and the stack's mask decides where
 * any of it shows. The tile then comes out as an ordinary stored tile — the
 * layer's depth, straight — which is why the GPU compositor, the reference
 * compositor and export can all draw it the same way: **one implementation,
 * for the preview and the final render** (#167).
 *
 * Zoomed out, the same stack runs on the mip level's pixels with its lengths
 * scaled: a proxy, fast and nearly right, and said so. At full resolution it
 * is the real thing. Results are kept by what they were made from — the
 * stack, the level, the tile and the ids of every source tile in the margin —
 * so painting a tile invalidates exactly the filtered tiles that read it.
 */

registerCoreFilters()

/** A canvas this large or larger is not filtered by a filter that reads anywhere (a twirl): the region would be the canvas. */
export const CANVAS_REACH_LIMIT = 16_000_000

export interface FilterEnv {
  depth: Depth
  linear: boolean
  /** The canvas at full resolution. */
  canvas: { width: number; height: number }
  resolver: TileResolver
  /**
   * `idAt` serves any mip level of a map, not only the one being composited:
   * true for the GPU compositor, false for the reference one, which has no
   * pyramid. A smart object (28.3) reads a mip level of its rendition when it is
   * shrunk, and without them averages several samples of the full-size one.
   */
  levels?: boolean
  /**
   * A tile that cannot be had at all, read as absent. Drawing asks this, so a damaged tile does not hold a view
   * back; applying filters does not, and refuses, rather than write the result over what it could not read.
   */
  gone?: (id: string) => boolean
  /** The id of a map's tile at (tx, ty) at `level`; undefined when it cannot be known yet. */
  idAt(map: TileMap, tx: number, ty: number, level: number, channels: 1 | 4, background: number | null): string | null | undefined
}

export function activeItems(stack: FilterStack | null | undefined): FilterInstance[] {
  return stack ? stack.items.filter((i) => i.enabled && i.opacity > 0 && !!filterDefinition(i.filter)) : []
}

export function hasFilters(layer: ForgeLayer): boolean {
  const d = layer.domain
  // a smart object takes the stack a pixel layer does: its smart filters (28.3)
  return (d.type === 'forge.pixel' || d.type === 'forge.smart') && activeItems(d.filters).length > 0
}

/** How far, in this level's pixels, the stack reads; `'canvas'` when a filter reads anywhere. */
export function stackReach(stack: FilterStack, level: number): number | 'canvas' {
  let total = 0
  const scale = 1 / (1 << level)
  for (const item of activeItems(stack)) {
    const r = filterDefinition(item.filter)!.reach(item.params)
    if (r === 'canvas') return 'canvas'
    total += Math.ceil(r * scale)
  }
  return total
}

/** Does the stack paint where the layer has nothing (a render filter)? */
export function stackFills(stack: FilterStack): boolean {
  return activeItems(stack).some((i) => FILLS.has(i.filter))
}

const KEYS = new WeakMap<object, string>()

/** A short name for a stack's state: part of a filtered tile's key and of a projection's signature. */
export function stackKey(stack: FilterStack): string {
  let k = KEYS.get(stack)
  if (!k) {
    k = hashString(JSON.stringify(stack))
    KEYS.set(stack, k)
  }
  return k
}

/** The tile range a filtered tile reads, at a level: the tile and its margin, inside the canvas. */
export function apronTiles(stack: FilterStack, tx: number, ty: number, level: number, canvas: { width: number; height: number }): { tx0: number; ty0: number; tx1: number; ty1: number; reach: number | 'canvas' } {
  const reach = stackReach(stack, level)
  const lw = Math.ceil(canvas.width / (1 << level))
  const lh = Math.ceil(canvas.height / (1 << level))
  const maxTx = Math.max(0, Math.ceil(lw / TILE) - 1)
  const maxTy = Math.max(0, Math.ceil(lh / TILE) - 1)
  if (reach === 'canvas') return { tx0: 0, ty0: 0, tx1: maxTx, ty1: maxTy, reach }
  const m = Math.ceil(reach / TILE)
  return { tx0: Math.max(0, tx - m), ty0: Math.max(0, ty - m), tx1: Math.min(maxTx, tx + m), ty1: Math.min(maxTy, ty + m), reach }
}

/**
 * The stored tiles a filtered tile reads at full size: what to have in memory
 * before asking for it. Asking for them as the filter finds it needs them
 * brings one at a time, and a small budget has let go of the first by the time
 * the last arrives.
 */
export function apronTileIds(layer: ForgeLayer, tx: number, ty: number, canvas: { width: number; height: number }): string[] {
  const d = layer.domain
  if ((d.type !== 'forge.pixel' && d.type !== 'forge.smart') || !d.filters) return []
  const a = apronTiles(d.filters, tx, ty, 0, canvas)
  const out: string[] = []
  const add = (id: string | undefined) => {
    if (id && id.charCodeAt(0) === 99) out.push(id)
  }
  for (let y = a.ty0; y <= a.ty1; y++) {
    for (let x = a.tx0; x <= a.tx1; x++) {
      // a pixel layer's stored tiles; a smart object's are those its rendition is read from
      if (d.type === 'forge.pixel') add(d.tiles[tileKey(x, y)])
      else for (const id of computedSourceIds(layer, x, y, 0)) add(id)
    }
  }
  if (d.filters.mask?.enabled) add(d.filters.mask.tiles[tileKey(tx, ty)])
  return out
}

/**
 * What a filtered tile is made of, as a string; undefined while a tile it
 * reads cannot be named. Null when the tile shows nothing — no source in its
 * margin and no render filter.
 */
export function filteredKey(layer: ForgeLayer, tx: number, ty: number, level: number, env: FilterEnv): string | null | undefined {
  const d = layer.domain
  if ((d.type !== 'forge.pixel' && d.type !== 'forge.smart') || !d.filters) return null
  const stack = d.filters
  const a = apronTiles(stack, tx, ty, level, env.canvas)
  const ids: string[] = []
  let any = stackFills(stack)
  for (let y = a.ty0; y <= a.ty1; y++) {
    for (let x = a.tx0; x <= a.tx1; x++) {
      const id = baseKey(layer, x, y, level, env)
      if (id === undefined) return undefined
      if (id) any = true
      ids.push(id ?? '-')
    }
  }
  if (stack.mask && stack.mask.enabled) {
    const m = env.idAt(stack.mask.tiles, tx, ty, level, 1, stack.mask.background)
    if (m === undefined) return undefined
    ids.push(`m${m ?? stack.mask.background}:${stack.mask.density}`)
  }
  if (!any) return null
  return `${stackKey(stack)}|${env.depth}|${env.linear ? 1 : 0}|${level}|${tx},${ty}|${ids.join(',')}`
}

/* ------------------------------------------------------------------ */
/* Results, kept                                                       */
/* ------------------------------------------------------------------ */

const RESULTS = new Map<string, TilePixels | null>()
const RESULT_LIMIT = 256

function remember(key: string, px: TilePixels | null): void {
  RESULTS.delete(key)
  RESULTS.set(key, px)
  while (RESULTS.size > RESULT_LIMIT) RESULTS.delete(RESULTS.keys().next().value as string)
}

/** A filtered tile already made, by its key. */
export function knownResult(key: string): TilePixels | null | undefined {
  if (!RESULTS.has(key)) return undefined
  const px = RESULTS.get(key) as TilePixels | null
  RESULTS.delete(key)
  RESULTS.set(key, px)
  return px
}

/* ------------------------------------------------------------------ */
/* Evaluating                                                          */
/* ------------------------------------------------------------------ */

function hexColor(v: unknown, linear: boolean, fallback: [number, number, number]): [number, number, number] {
  const m = typeof v === 'string' ? /^#([0-9a-f]{6})$/i.exec(v) : null
  if (!m) return fallback
  const n = parseInt(m[1], 16)
  const c = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255].map((x) => (linear ? srgbToLinear(x) : x))
  return [c[0], c[1], c[2]]
}

function seedOf(id: string): number {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619)
  return h >>> 0
}

/** The mask's value at a level's pixel, 0..1 (density applied). */
function maskReader(mask: LayerMask, level: number, env: FilterEnv): (x: number, y: number) => number {
  const cache = new Map<string, TilePixels | null>()
  const max = maxValue(env.depth)
  return (x, y) => {
    const tx = Math.floor(x / TILE)
    const ty = Math.floor(y / TILE)
    const key = `${tx},${ty}`
    let px = cache.get(key)
    if (px === undefined) {
      const id = env.idAt(mask.tiles, tx, ty, level, 1, mask.background)
      if (!id) px = null
      else {
        const info = parseTileId(id)
        px = info?.uniform ? newTilePixels(env.depth, 1).fill((info.value ?? [0])[0]) : env.resolver.pixels(id)
      }
      cache.set(key, px)
    }
    const v = px ? px[(y - ty * TILE) * TILE + (x - tx * TILE)] / max : mask.background
    return 1 - mask.density * (1 - v)
  }
}

/**
 * The filtered tile at (tx, ty) of `level`, at the layer's depth, straight.
 * Null when it shows nothing; undefined while a tile it reads is not in
 * memory (the caller loads and asks again).
 */
export function filteredTile(layer: ForgeLayer, tx: number, ty: number, level: number, env: FilterEnv): TilePixels | null | undefined {
  const key = filteredKey(layer, tx, ty, level, env)
  if (key === undefined) return undefined
  if (key === null) return null
  const known = knownResult(key)
  if (known !== undefined) return known
  const d = layer.domain
  if ((d.type !== 'forge.pixel' && d.type !== 'forge.smart') || !d.filters) return null
  const stack = d.filters
  const items = activeItems(stack)
  const scale = 1 / (1 << level)
  const lw = Math.ceil(env.canvas.width * scale)
  const lh = Math.ceil(env.canvas.height * scale)
  const reach = stackReach(stack, level)
  if (reach === 'canvas' && lw * lh >= CANVAS_REACH_LIMIT) return undefined
  // the region read: the tile and its margin, inside the canvas
  const r = reach === 'canvas' ? Math.max(lw, lh) : reach
  const x0 = Math.max(0, tx * TILE - r)
  const y0 = Math.max(0, ty * TILE - r)
  const x1 = Math.min(lw, tx * TILE + TILE + r)
  const y1 = Math.min(lh, ty * TILE + TILE + r)
  const w = x1 - x0
  const h = y1 - y0
  if (w <= 0 || h <= 0) return null
  const decode = decodeTable(env.depth, env.linear)
  const max = maxValue(env.depth)
  const src = new Float32Array(w * h * 4)
  for (let sty = Math.floor(y0 / TILE); sty <= Math.floor((y1 - 1) / TILE); sty++) {
    for (let stx = Math.floor(x0 / TILE); stx <= Math.floor((x1 - 1) / TILE); stx++) {
      // what the layer holds here, stored or made (28.3); a tile that cannot be had at all reads as absent
      const tile = baseTile(layer, stx, sty, level, env)
      if (tile === undefined) return undefined
      if (!tile) continue
      let px: TilePixels
      if ('pixels' in tile) px = tile.pixels
      else {
        px = newTilePixels(env.depth, 4)
        for (let i = 0; i < px.length; i += 4) px.set(tile.uniform, i)
      }
      const ox = stx * TILE
      const oy = sty * TILE
      for (let y = Math.max(y0, oy); y < Math.min(y1, oy + TILE); y++) {
        for (let x = Math.max(x0, ox); x < Math.min(x1, ox + TILE); x++) {
          const s = ((y - oy) * TILE + (x - ox)) * 4
          const a = px[s + 3] / max
          if (a <= 0) continue
          const o = ((y - y0) * w + (x - x0)) * 4
          src[o] = decode[px[s]] * a
          src[o + 1] = decode[px[s + 1]] * a
          src[o + 2] = decode[px[s + 2]] * a
          src[o + 3] = a
        }
      }
    }
  }
  const original = src.slice()
  let cur = src
  for (const item of items) {
    const def = filterDefinition(item.filter)!
    const fg = hexColor(item.params.foreground, env.linear, [0, 0, 0])
    const bg = hexColor(item.params.background, env.linear, [1, 1, 1])
    const out = def.run({ src: cur, width: w, height: h, originX: x0, originY: y0, canvasWidth: lw, canvasHeight: lh, scale, params: item.params, foreground: fg, background: bg, seed: seedOf(item.id) })
    // the filter's result over its input, at its opacity and blend mode
    const k = item.opacity
    if (item.blend === 'normal' || item.blend === 'dissolve') {
      if (k < 1) for (let i = 0; i < out.length; i++) out[i] = cur[i] + (out[i] - cur[i]) * k
    } else {
      for (let i = 0; i < out.length; i += 4) {
        const ab = cur[i + 3]
        const as = out[i + 3]
        if (as <= 0) {
          out[i] = cur[i]
          out[i + 1] = cur[i + 1]
          out[i + 2] = cur[i + 2]
          out[i + 3] = cur[i + 3]
          continue
        }
        const cs: [number, number, number] = [out[i] / as, out[i + 1] / as, out[i + 2] / as]
        const cb: [number, number, number] = ab > 0 ? [cur[i] / ab, cur[i + 1] / ab, cur[i + 2] / ab] : cs
        const m = ab > 0 ? blendColor(item.blend, cb, cs) : cs
        const a = ab + (as - ab) * k
        for (let c = 0; c < 3; c++) out[i + c] = Math.min(1, Math.max(0, cb[c] + (m[c] - cb[c]) * k)) * a
        out[i + 3] = a
      }
    }
    cur = out
  }
  // the stack's mask: where it is black the layer shows unfiltered
  const mask = stack.mask && stack.mask.enabled ? maskReader(stack.mask, level, env) : null
  const tile = newTilePixels(env.depth, 4)
  const tx0 = tx * TILE
  const ty0 = ty * TILE
  let any = false
  for (let y = 0; y < TILE; y++) {
    const gy = ty0 + y
    if (gy >= lh) break
    for (let x = 0; x < TILE; x++) {
      const gx = tx0 + x
      if (gx >= lw) break
      const o = ((gy - y0) * w + (gx - x0)) * 4
      const m = mask ? mask(gx, gy) : 1
      let a = original[o + 3] + (cur[o + 3] - original[o + 3]) * m
      if (a <= 0) continue
      a = Math.min(1, a)
      const t = (y * TILE + x) * 4
      for (let c = 0; c < 3; c++) {
        const v = (original[o + c] + (cur[o + c] - original[o + c]) * m) / a
        const e = Math.min(1, Math.max(0, v))
        tile[t + c] = Math.round((env.linear ? linearToSrgb(e) : e) * max)
      }
      tile[t + 3] = Math.round(a * max)
      any = true
    }
  }
  const result = any ? tile : null
  remember(key, result)
  return result
}
