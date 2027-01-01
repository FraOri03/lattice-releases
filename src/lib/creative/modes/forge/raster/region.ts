import type { TileMap } from '../model/types'
import {
  intersectRect,
  isEmptyRect,
  maxValue,
  newTilePixels,
  parseTileId,
  TILE,
  tileKey,
  tilesInRect,
  type Channels,
  type Depth,
  type PixelRect,
  type TilePixels,
} from './tiles'
import type { TileResolver } from './composite'

/**
 * Reading and writing rectangles of a tile map (28.1).
 *
 * Everything that changes pixels across tile edges — moving a layer, resizing
 * the canvas, resampling, a filter, a transform — reads a rectangle of the
 * layer as one buffer and writes one back. These two functions are the only
 * place the tile grid is crossed, so the copy-on-write rule lives here: a
 * write never changes a tile, it makes new ones and returns the map that names
 * them.
 */

export function newRegion(depth: Depth, channels: Channels, width: number, height: number): TilePixels {
  const n = width * height * channels
  return depth === 16 ? new Uint16Array(n) : new Uint8ClampedArray(n)
}

/**
 * The pixels of `rect` in a map: straight values at the map's depth, row by
 * row. An absent tile reads as `background` (transparent for a layer, the
 * mask's background for a mask). Returns `null` when a tile it needs is not
 * resident — the caller ensures them first.
 */
export function readRegion(
  map: TileMap,
  rect: PixelRect,
  depth: Depth,
  channels: Channels,
  resolver: TileResolver,
  background = 0,
): TilePixels | null {
  const out = newRegion(depth, channels, rect.width, rect.height)
  if (background) out.fill(background)
  for (const { tx, ty } of tilesInRect(rect)) {
    const id = map[tileKey(tx, ty)]
    if (!id) continue
    const tileRect = { x: tx * TILE, y: ty * TILE, width: TILE, height: TILE }
    const part = intersectRect(rect, tileRect)
    if (isEmptyRect(part)) continue
    const info = parseTileId(id)
    if (!info) continue
    if (info.uniform) {
      const v = info.value ?? []
      for (let y = part.y; y < part.y + part.height; y++) {
        let o = ((y - rect.y) * rect.width + (part.x - rect.x)) * channels
        for (let x = 0; x < part.width; x++) for (let c = 0; c < channels; c++) out[o++] = v[c] ?? 0
      }
      continue
    }
    const px = resolver.pixels(id)
    if (!px) return null
    for (let y = part.y; y < part.y + part.height; y++) {
      const s = ((y - ty * TILE) * TILE + (part.x - tx * TILE)) * channels
      const o = ((y - rect.y) * rect.width + (part.x - rect.x)) * channels
      out.set(px.subarray(s, s + part.width * channels), o)
    }
  }
  return out
}

/** Somewhere a written tile is named: the store's `intern`. */
export type TileInterner = (px: TilePixels, depth: Depth, channels: Channels) => string | null

/**
 * Write `pixels` (covering `rect`) into a map: the tiles it touches are made
 * again — the parts outside `rect` copied from the old tiles — and named. The
 * new map, and the keys whose ids changed. Tiles the old map names elsewhere
 * are untouched and shared.
 */
export function writeRegion(
  map: TileMap,
  rect: PixelRect,
  pixels: TilePixels,
  depth: Depth,
  channels: Channels,
  resolver: TileResolver,
  intern: TileInterner,
  background = 0,
): { map: TileMap; changed: string[] } | null {
  const next: Record<string, string> = { ...map }
  const changed: string[] = []
  for (const { tx, ty } of tilesInRect(rect)) {
    const key = tileKey(tx, ty)
    const tileRect = { x: tx * TILE, y: ty * TILE, width: TILE, height: TILE }
    const part = intersectRect(rect, tileRect)
    if (isEmptyRect(part)) continue
    let tile: TilePixels
    const whole = part.width === TILE && part.height === TILE
    if (whole) {
      tile = newTilePixels(depth, channels)
    } else {
      const old = readRegion(map, tileRect, depth, channels, resolver, background)
      if (!old) return null
      tile = old
    }
    for (let y = part.y; y < part.y + part.height; y++) {
      const s = ((y - rect.y) * rect.width + (part.x - rect.x)) * channels
      const o = ((y - ty * TILE) * TILE + (part.x - tx * TILE)) * channels
      tile.set(pixels.subarray(s, s + part.width * channels), o)
    }
    const id = intern(tile, depth, channels)
    const fill = channels === 1 ? background : null
    // a mask tile equal to the mask's background is the background: no key
    const absent = id === null || (fill !== null && isUniformValue(id, fill))
    if (absent) {
      if (key in next) {
        delete next[key]
        changed.push(key)
      }
    } else if (next[key] !== id) {
      next[key] = id as string
      changed.push(key)
    }
  }
  return { map: next, changed }
}

function isUniformValue(id: string, value: number): boolean {
  const info = parseTileId(id)
  return !!info?.uniform && info.channels === 1 && (info.value?.[0] ?? -1) === value
}

/**
 * Build a whole map tile by tile: `produce` makes the pixels of each tile in
 * `bounds` (or null for nothing there). What a resample, a canvas resize or a
 * filter writes when it replaces a layer outright.
 */
export function buildMap(bounds: PixelRect, depth: Depth, channels: Channels, produce: (tx: number, ty: number) => TilePixels | null, intern: TileInterner, background = 0): TileMap {
  const map: Record<string, string> = {}
  for (const { tx, ty } of tilesInRect(bounds)) {
    const px = produce(tx, ty)
    if (!px) continue
    const id = intern(px, depth, channels)
    if (id === null) continue
    if (channels === 1 && isUniformValue(id, background)) continue
    map[tileKey(tx, ty)] = id
  }
  return map
}

/** The tile ids among `keys` of a map — what a region read needs resident. */
export function idsIn(map: TileMap, rect: PixelRect): string[] {
  const out: string[] = []
  for (const { tx, ty } of tilesInRect(rect)) {
    const id = map[tileKey(tx, ty)]
    if (id && id.charCodeAt(0) === 99) out.push(id)
  }
  return out
}

/** The pixel bounds of what a map holds: the union of its tiles (a tight bound needs the pixels). */
export function mapBounds(map: TileMap): PixelRect {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const key of Object.keys(map)) {
    const comma = key.indexOf(',')
    const tx = Number(key.slice(0, comma))
    const ty = Number(key.slice(comma + 1))
    x0 = Math.min(x0, tx)
    y0 = Math.min(y0, ty)
    x1 = Math.max(x1, tx + 1)
    y1 = Math.max(y1, ty + 1)
  }
  if (!Number.isFinite(x0)) return { x: 0, y: 0, width: 0, height: 0 }
  return { x: x0 * TILE, y: y0 * TILE, width: (x1 - x0) * TILE, height: (y1 - y0) * TILE }
}

/**
 * `top` over `base`, source-over at full opacity, tile by tile: what a moved
 * selection's pixels land as. Tiles only one of the two names are taken as
 * they are. Every tile both name must be resident.
 */
export function overMaps(base: TileMap, top: TileMap, depth: Depth, resolver: TileResolver, intern: TileInterner): TileMap | null {
  const out: Record<string, string> = { ...base }
  const max = maxValue(depth)
  for (const [key, topId] of Object.entries(top)) {
    const baseId = base[key]
    if (!baseId) {
      out[key] = topId
      continue
    }
    const comma = key.indexOf(',')
    const rect = { x: Number(key.slice(0, comma)) * TILE, y: Number(key.slice(comma + 1)) * TILE, width: TILE, height: TILE }
    const b = readRegion(base, rect, depth, 4, resolver)
    const t = readRegion(top, rect, depth, 4, resolver)
    if (!b || !t) return null
    for (let i = 0; i < b.length; i += 4) {
      const ta = t[i + 3] / max
      if (ta <= 0) continue
      const ba = b[i + 3] / max
      const oa = ta + ba * (1 - ta)
      for (let c = 0; c < 3; c++) b[i + c] = Math.round(((t[i + c] / max) * ta + (b[i + c] / max) * ba * (1 - ta)) / oa * max)
      b[i + 3] = Math.round(oa * max)
    }
    const id = intern(b, depth, 4)
    if (id) out[key] = id
    else delete out[key]
  }
  return out
}

const BOUNDS = new WeakMap<TileMap, PixelRect>()

/**
 * The tight bounds of what a map holds: the pixels with any alpha. Read from
 * the tiles on its edge (a tile inside the union cannot move a bound), and
 * remembered per map value — maps are immutable, so a new edit is a new map.
 * Falls back to the tile bounds while edge tiles are not resident.
 */
export function contentBounds(map: TileMap, depth: Depth, resolver: TileResolver): PixelRect {
  const known = BOUNDS.get(map)
  if (known) return known
  const loose = mapBounds(map)
  if (loose.width === 0) return loose
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  let complete = true
  for (const [key, id] of Object.entries(map)) {
    const comma = key.indexOf(',')
    const tx = Number(key.slice(0, comma))
    const ty = Number(key.slice(comma + 1))
    const ox = tx * TILE
    const oy = ty * TILE
    const info = parseTileId(id)
    if (!info) continue
    if (info.uniform) {
      if ((info.value?.[3] ?? 0) === 0) continue
      x0 = Math.min(x0, ox)
      y0 = Math.min(y0, oy)
      x1 = Math.max(x1, ox + TILE)
      y1 = Math.max(y1, oy + TILE)
      continue
    }
    // a tile wholly inside what is already known cannot change a bound
    if (ox > x0 && oy > y0 && ox + TILE < x1 && oy + TILE < y1) continue
    const px = resolver.pixels(id)
    if (!px) {
      complete = false
      x0 = Math.min(x0, ox)
      y0 = Math.min(y0, oy)
      x1 = Math.max(x1, ox + TILE)
      y1 = Math.max(y1, oy + TILE)
      continue
    }
    for (let y = 0; y < TILE; y++) {
      const row = y * TILE * 4
      for (let x = 0; x < TILE; x++) {
        if (px[row + x * 4 + 3] === 0) continue
        if (ox + x < x0) x0 = ox + x
        if (ox + x + 1 > x1) x1 = ox + x + 1
        if (oy + y < y0) y0 = oy + y
        if (oy + y + 1 > y1) y1 = oy + y + 1
      }
    }
  }
  void depth
  const rect = Number.isFinite(x0) ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : { x: 0, y: 0, width: 0, height: 0 }
  if (complete) BOUNDS.set(map, rect)
  return rect
}

/**
 * Shift a map by whole pixels and crop it to `bounds`: the exact copy behind
 * moving a layer and resizing the canvas. Tile-aligned shifts move ids and
 * copy no pixels at all.
 */
export function shiftMap(
  map: TileMap,
  dx: number,
  dy: number,
  bounds: PixelRect,
  depth: Depth,
  channels: Channels,
  resolver: TileResolver,
  intern: TileInterner,
  background = 0,
): TileMap | null {
  if (dx % TILE === 0 && dy % TILE === 0) {
    const out: Record<string, string> = {}
    const ox = dx / TILE
    const oy = dy / TILE
    for (const [key, id] of Object.entries(map)) {
      const comma = key.indexOf(',')
      const tx = Number(key.slice(0, comma)) + ox
      const ty = Number(key.slice(comma + 1)) + oy
      if (tx < 0 || ty < 0) continue
      const r = { x: tx * TILE, y: ty * TILE, width: TILE, height: TILE }
      if (isEmptyRect(intersectRect(r, bounds))) continue
      out[tileKey(tx, ty)] = id
    }
    return out
  }
  let ok = true
  const result = buildMap(
    bounds,
    depth,
    channels,
    (tx, ty) => {
      if (!ok) return null
      const src = { x: tx * TILE - dx, y: ty * TILE - dy, width: TILE, height: TILE }
      const got = clampToPositive(src)
      // wholly left of or above the grid: nothing comes from there
      if (got.width <= 0 || got.height <= 0) return null
      const px = readRegion(map, got, depth, channels, resolver, background)
      if (!px) {
        ok = false
        return null
      }
      return placeAt(px, got, src, depth, channels, background)
    },
    intern,
    background,
  )
  return ok ? result : null
}

/** Negative tile coordinates do not exist: a read left or above the grid is the background. */
function clampToPositive(r: PixelRect): PixelRect {
  const x = Math.max(0, r.x)
  const y = Math.max(0, r.y)
  return { x, y, width: Math.max(0, r.x + r.width - x), height: Math.max(0, r.y + r.height - y) }
}

/** Put a read rectangle back where it belongs inside a full tile-sized one. */
function placeAt(px: TilePixels, got: PixelRect, wanted: PixelRect, depth: Depth, channels: Channels, background: number): TilePixels {
  if (got.x === wanted.x && got.y === wanted.y && got.width === wanted.width && got.height === wanted.height) return px
  const out = newRegion(depth, channels, wanted.width, wanted.height)
  if (background) out.fill(background)
  for (let y = 0; y < got.height; y++) {
    const s = y * got.width * channels
    const o = ((got.y - wanted.y + y) * wanted.width + (got.x - wanted.x)) * channels
    out.set(px.subarray(s, s + got.width * channels), o)
  }
  return out
}
