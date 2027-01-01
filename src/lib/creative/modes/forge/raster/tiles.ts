/**
 * Tile geometry and tile ids (28.1).
 *
 * A Forge layer is not a bitmap. It is a sparse map from tile coordinates to
 * tile ids, each tile 256 × 256 pixels of the document grid, and a tile id
 * says what the tile *is* without loading it:
 *
 * ```
 *   c8x4:<32 hex>        content tile — 8 bits, 4 channels (RGBA), by hash
 *   c16x4:<32 hex>       content tile — 16 bits, RGBA
 *   c8x1:<32 hex>        content tile — 8 bits, one channel (a mask)
 *   u8x4:ffffffff        uniform tile — every pixel that RGBA
 *   u16x4:ffffffffffffffff
 *   u8x1:ff              uniform mask tile
 * ```
 *
 * A key absent from a layer's map is transparent (or, for a mask, the mask's
 * default). That is the sparse allocation #159 asks for: an empty layer of an
 * 8000 × 8000 document costs nothing, a white background costs one string per
 * tile and no pixels at all, and a retouching layer costs exactly the tiles a
 * brush touched.
 *
 * Content tiles are named by a hash of their bytes, so a tile is immutable —
 * an edit makes a new tile with a new id — and that single property gives the
 * engine three things at once: undo is a swap of ids (the old tile still
 * exists), the GPU's texture cache is keyed by id and can never show a stale
 * tile, and two identical tiles in a document are stored once.
 */

export const TILE = 256
export const TILE_SHIFT = 8

/** Bits per channel the engine stores. 32-bit float is out of scope in writing (forge.md). */
export type Depth = 8 | 16
export type Channels = 4 | 1

export type TilePixels = Uint8ClampedArray | Uint16Array

export interface PixelRect {
  x: number
  y: number
  width: number
  height: number
}

export const EMPTY_PIXEL_RECT: PixelRect = { x: 0, y: 0, width: 0, height: 0 }

export function tileKey(tx: number, ty: number): string {
  return `${tx},${ty}`
}

export function parseTileKey(key: string): [number, number] {
  const comma = key.indexOf(',')
  return [Number(key.slice(0, comma)), Number(key.slice(comma + 1))]
}

/** How many tiles cover `size` pixels at a mip level (level 0 is full resolution). */
export function tilesAcross(size: number, level = 0): number {
  const span = TILE << level
  return Math.max(0, Math.ceil(size / span))
}

/** The document-pixel rectangle a tile covers, at a mip level. */
export function rectOfTile(tx: number, ty: number, level = 0): PixelRect {
  const span = TILE << level
  return { x: tx * span, y: ty * span, width: span, height: span }
}

export function isEmptyRect(r: PixelRect): boolean {
  return r.width <= 0 || r.height <= 0
}

export function intersectRect(a: PixelRect, b: PixelRect): PixelRect {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const r = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  if (r <= x || bottom <= y) return EMPTY_PIXEL_RECT
  return { x, y, width: r - x, height: bottom - y }
}

export function unionRect(a: PixelRect, b: PixelRect): PixelRect {
  if (isEmptyRect(a)) return b
  if (isEmptyRect(b)) return a
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y }
}

/** The integer pixel rectangle that covers a fractional one. */
export function outwardRect(x: number, y: number, width: number, height: number): PixelRect {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  return { x: x0, y: y0, width: Math.ceil(x + width) - x0, height: Math.ceil(y + height) - y0 }
}

/** Every tile a pixel rectangle touches, at a mip level, row by row. */
export function tilesInRect(rect: PixelRect, level = 0): { tx: number; ty: number }[] {
  if (isEmptyRect(rect)) return []
  const span = TILE << level
  const tx0 = Math.max(0, Math.floor(rect.x / span))
  const ty0 = Math.max(0, Math.floor(rect.y / span))
  const tx1 = Math.floor((rect.x + rect.width - 1) / span)
  const ty1 = Math.floor((rect.y + rect.height - 1) / span)
  const out: { tx: number; ty: number }[] = []
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) out.push({ tx, ty })
  return out
}

export function maxValue(depth: Depth): number {
  return depth === 16 ? 65535 : 255
}

export function newTilePixels(depth: Depth, channels: Channels): TilePixels {
  const n = TILE * TILE * channels
  return depth === 16 ? new Uint16Array(n) : new Uint8ClampedArray(n)
}

/* ------------------------------------------------------------------ */
/* Tile ids                                                            */
/* ------------------------------------------------------------------ */

export interface TileIdInfo {
  uniform: boolean
  depth: Depth
  channels: Channels
  /** For a uniform tile, its one pixel, channel by channel, in the tile's own depth. */
  value: readonly number[] | null
}

const ID_RE = /^([cu])(8|16)x([14]):([0-9a-f]+)$/

export function parseTileId(id: string): TileIdInfo | null {
  const m = ID_RE.exec(id)
  if (!m) return null
  const depth = Number(m[2]) as Depth
  const channels = Number(m[3]) as Channels
  if (m[1] === 'c') return { uniform: false, depth, channels, value: null }
  const digits = depth === 16 ? 4 : 2
  if (m[4].length !== digits * channels) return null
  const value: number[] = []
  for (let c = 0; c < channels; c++) value.push(parseInt(m[4].slice(c * digits, (c + 1) * digits), 16))
  return { uniform: true, depth, channels, value }
}

export function uniformTileId(depth: Depth, channels: Channels, value: readonly number[]): string {
  const digits = depth === 16 ? 4 : 2
  let hex = ''
  for (let c = 0; c < channels; c++) hex += Math.max(0, Math.min(maxValue(depth), Math.round(value[c] ?? 0))).toString(16).padStart(digits, '0')
  return `u${depth}x${channels}:${hex}`
}

export function contentTileId(depth: Depth, channels: Channels, hash: string): string {
  return `c${depth}x${channels}:${hash}`
}

export function isUniformId(id: string): boolean {
  return id.charCodeAt(0) === 117 /* u */
}

/**
 * Is this tile one value everywhere? Returns the value, or null. A tile whose
 * every alpha is zero is reported as transparent `[0,0,0,0]` whatever its colour
 * bytes say — they are invisible, and a layer map keeps no key for them.
 */
export function uniformValue(px: TilePixels, channels: Channels): number[] | null {
  const n = px.length
  if (channels === 4) {
    let allClear = true
    for (let i = 3; i < n; i += 4) {
      if (px[i] !== 0) {
        allClear = false
        break
      }
    }
    if (allClear) return [0, 0, 0, 0]
    const r = px[0]
    const g = px[1]
    const b = px[2]
    const a = px[3]
    for (let i = 4; i < n; i += 4) {
      if (px[i] !== r || px[i + 1] !== g || px[i + 2] !== b || px[i + 3] !== a) return null
    }
    return [r, g, b, a]
  }
  const v = px[0]
  for (let i = 1; i < n; i++) if (px[i] !== v) return null
  return [v]
}

/** A tile filled with one value — what a uniform id means, made concrete. */
export function fillTile(depth: Depth, channels: Channels, value: readonly number[]): TilePixels {
  const px = newTilePixels(depth, channels)
  if (channels === 1) {
    px.fill(value[0] ?? 0)
    return px
  }
  const [r, g, b, a] = [value[0] ?? 0, value[1] ?? 0, value[2] ?? 0, value[3] ?? 0]
  if (r === 0 && g === 0 && b === 0 && a === 0) return px
  for (let i = 0; i < px.length; i += 4) {
    px[i] = r
    px[i + 1] = g
    px[i + 2] = b
    px[i + 3] = a
  }
  return px
}

/* ------------------------------------------------------------------ */
/* Depth conversion                                                    */
/* ------------------------------------------------------------------ */

/** 8 → 16 bits: the exact expansion (×257), so 255 is 65535 and a round trip is lossless. */
export function to16(px: Uint8ClampedArray | Uint8Array): Uint16Array {
  const out = new Uint16Array(px.length)
  for (let i = 0; i < px.length; i++) out[i] = px[i] * 257
  return out
}

/** 16 → 8 bits, rounded to nearest — the only conversion that loses anything, and it says so in the UI. */
export function to8(px: Uint16Array): Uint8ClampedArray {
  const out = new Uint8ClampedArray(px.length)
  // a clamped array rounds to nearest on assignment: v / 257 is the exact scale
  for (let i = 0; i < px.length; i++) out[i] = px[i] / 257
  return out
}
