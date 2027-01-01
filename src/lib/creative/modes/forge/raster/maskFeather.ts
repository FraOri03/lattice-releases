import { hashString } from './hash'
import { gaussianBlur } from './blur'
import { maxValue, parseTileId, TILE, tileKey, tilesAcross, type Channels, type Depth, type TilePixels } from './tiles'
import type { LayerMask, TileMap } from '../model/types'

/**
 * A mask's feather (28.4): a Gaussian blur of the mask when it is drawn, never
 * of the tiles it is stored in. The tiles stay as they were painted, so the
 * feather can be changed, or switched off, at any time and loses nothing; and a
 * layer moved, resized or transformed carries the sharp mask with it.
 *
 * It is made per tile from the tile and its eight neighbours — the margin a
 * blur reads — by the one function both compositors call, so the screen and an
 * export agree. Outside the canvas the mask repeats its edge, so a feather does
 * not fade a mask that reaches the edge towards the background there.
 *
 * `feather` is the blur radius in document pixels (the reference editors'
 * word), i.e. σ = feather / 2; a zoomed-out view blurs by the same distance on
 * the picture, so its σ is the level's share of it.
 */

/** The most a mask can be feathered: past it the margin would need more than a tile on each side. */
export const MAX_FEATHER = 170

export type MaskIdAt = (map: TileMap, tx: number, ty: number, level: number, channels: Channels, background: number | null) => string | null | undefined

/** σ, in the pixels of a mip level. */
export function featherSigma(feather: number, level: number): number {
  return (Math.min(MAX_FEATHER, Math.max(0, feather)) / 2) / (1 << level)
}

/** How far a feathered tile reads beyond itself, in the pixels of its level. */
export function featherMargin(feather: number, level: number): number {
  return Math.min(TILE, Math.ceil(featherSigma(feather, level) * 3) + 1)
}

/** The ids of a tile and its eight neighbours at a level, row by row; undefined while one cannot be known. */
function neighbourhood(mask: LayerMask, tx: number, ty: number, level: number, canvas: { width: number; height: number }, idAt: MaskIdAt): (string | null)[] | undefined {
  const across = Math.max(1, tilesAcross(canvas.width, level))
  const down = Math.max(1, tilesAcross(canvas.height, level))
  const ids: (string | null)[] = []
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const id = idAt(mask.tiles, Math.min(across - 1, Math.max(0, tx + dx)), Math.min(down - 1, Math.max(0, ty + dy)), level, 1, mask.background)
      if (id === undefined) return undefined
      ids.push(id)
    }
  }
  return ids
}

/** A plain neighbourhood: one value everywhere, so the feather changes nothing. */
function plain(ids: readonly (string | null)[]): boolean {
  const first = ids[0]
  if (!ids.every((id) => id === first)) return false
  return first === null || !!parseTileId(first)?.uniform
}

/**
 * What a feathered tile is made of, as a string: null when it is not feathered
 * (no feather, or nothing to blur), undefined while a tile it reads cannot be
 * named. A signature for a cache, and for the compositor's tile signature.
 */
export function featherKey(mask: LayerMask, tx: number, ty: number, level: number, canvas: { width: number; height: number }, idAt: MaskIdAt): string | null | undefined {
  if (mask.feather <= 0 || featherSigma(mask.feather, level) < 0.3) return null
  const ids = neighbourhood(mask, tx, ty, level, canvas, idAt)
  if (!ids) return undefined
  if (plain(ids)) return null
  return `${mask.feather}:${level}:${mask.background}:${ids.map((id) => id ?? '-').join(',')}`
}

/** A mask tile as floats 0..1 for the region of a blur: a stored tile, a value, or the background. */
interface Source {
  uniform?: number
  px?: TilePixels
}

/**
 * The feathered tile: stored values at `depth`, one channel. Null when the tile
 * is not feathered (use the stored one); undefined while a tile it reads has not
 * arrived. Pure in the ids it reads, so it can be cached by `featherKey`.
 */
export function featheredTile(
  mask: LayerMask,
  tx: number,
  ty: number,
  level: number,
  depth: Depth,
  canvas: { width: number; height: number },
  resolver: { pixels(id: string): TilePixels | null },
  idAt: MaskIdAt,
): TilePixels | null | undefined {
  if (mask.feather <= 0) return null
  const sigma = featherSigma(mask.feather, level)
  if (sigma < 0.3) return null
  const ids = neighbourhood(mask, tx, ty, level, canvas, idAt)
  if (!ids) return undefined
  if (plain(ids)) return null
  const max = maxValue(depth)
  const sources: Source[] = []
  for (const id of ids) {
    if (!id) {
      sources.push({ uniform: mask.background * max })
      continue
    }
    const info = parseTileId(id)
    if (info?.uniform) {
      sources.push({ uniform: info.value?.[0] ?? 0 })
      continue
    }
    const px = resolver.pixels(id)
    if (!px) return undefined
    sources.push({ px })
  }
  const m = featherMargin(mask.feather, level)
  const size = TILE + 2 * m
  const wl = Math.max(1, Math.ceil(canvas.width / (1 << level)))
  const hl = Math.max(1, Math.ceil(canvas.height / (1 << level)))
  // the region's columns and rows, each to the neighbour it falls in and its place there (clamped to the canvas)
  const colTile = new Int32Array(size)
  const colAt = new Int32Array(size)
  const rowTile = new Int32Array(size)
  const rowAt = new Int32Array(size)
  for (let i = 0; i < size; i++) {
    const gx = Math.min(wl - 1, Math.max(0, tx * TILE - m + i))
    const gy = Math.min(hl - 1, Math.max(0, ty * TILE - m + i))
    colTile[i] = Math.min(2, Math.max(0, Math.floor(gx / TILE) - tx + 1))
    colAt[i] = gx - Math.floor(gx / TILE) * TILE
    rowTile[i] = Math.min(2, Math.max(0, Math.floor(gy / TILE) - ty + 1))
    rowAt[i] = gy - Math.floor(gy / TILE) * TILE
  }
  const region = new Float32Array(size * size)
  const inv = 1 / max
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const s = sources[rowTile[j] * 3 + colTile[i]]
      region[j * size + i] = (s.px ? s.px[rowAt[j] * TILE + colAt[i]] : (s.uniform as number)) * inv
    }
  }
  const blurred = gaussianBlur(region, size, size, 1, sigma)
  const out: TilePixels = depth === 16 ? new Uint16Array(TILE * TILE) : new Uint8ClampedArray(TILE * TILE)
  for (let y = 0; y < TILE; y++) {
    const row = (y + m) * size + m
    for (let x = 0; x < TILE; x++) out[y * TILE + x] = Math.round(Math.min(1, Math.max(0, blurred[row + x])) * max)
  }
  return out
}

/**
 * A mask's values for one full-resolution tile as the compositors draw them:
 * `1 - density × (1 - v)`, feathered. A number when the whole tile is one value;
 * undefined while a tile it reads has not arrived.
 */
export function effectiveMask(mask: LayerMask, tx: number, ty: number, depth: Depth, canvas: { width: number; height: number }, resolver: { pixels(id: string): TilePixels | null }): Float32Array | number | undefined {
  const idAt: MaskIdAt = (map, x, y) => map[tileKey(x, y)] ?? null
  const max = maxValue(depth)
  const density = mask.density
  let px: TilePixels | null | undefined = featheredTile(mask, tx, ty, 0, depth, canvas, resolver, idAt)
  if (px === undefined) return undefined
  if (!px) {
    const id = mask.tiles[tileKey(tx, ty)]
    if (!id) return 1 - density * (1 - mask.background)
    const info = parseTileId(id)
    if (!info) return 1
    if (info.uniform) return 1 - density * (1 - (info.value?.[0] ?? 0) / max)
    px = resolver.pixels(id)
    if (!px) return undefined
  }
  const out = new Float32Array(TILE * TILE)
  for (let i = 0; i < out.length; i++) out[i] = 1 - density * (1 - px[i] / max)
  return out
}

/** A short name for a feathered tile's signature: hashed, since a signature joins many. */
export function featherSignature(key: string): string {
  return hashString(key)
}
