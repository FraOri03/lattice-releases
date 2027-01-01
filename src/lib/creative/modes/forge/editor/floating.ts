import type { Matrix } from '../../../object/transform'
import type { Homography } from '../raster/transform'
import { mapBounds } from '../raster/region'
import { maxValue, parseTileId, TILE, tileKey, type Depth } from '../raster/tiles'
import type { TileStore } from '../raster/tileStore'
import type { TileMap } from '../model/types'

/**
 * A floating layer (28.1, used again by 28.2's transform): a layer's pixels
 * lifted into one texture so a gesture can move them every frame without
 * touching a tile. While it floats, the GPU compositor reads the layer from
 * this texture through `matrix` — exactly where the commit will put it — and
 * the tiles are rewritten once, on release, by the exact CPU path.
 *
 * The texture is at most `MAX_FLOAT_SIDE` on a side: a larger layer floats at
 * half (or a quarter…) resolution, which is what a preview needs and all a
 * GPU can be asked to hold for one gesture. The commit never uses it.
 */

export const MAX_FLOAT_SIDE = 2048

export interface FloatingSource {
  /** Identity of the content: a new key is a new texture. */
  key: string
  /** Where the lifted rectangle was, in document pixels. */
  origin: { x: number; y: number }
  /** Its size in document pixels. */
  docWidth: number
  docHeight: number
  /** The texture's size: `docWidth / factor`, rounded up. */
  width: number
  height: number
  factor: number
  /** Premultiplied RGBA floats, `width × height`. */
  pixels: Float32Array
}

export interface Floating {
  layerId: string
  source: FloatingSource
  /** Document → document: where the lifted pixels are shown. */
  matrix: Matrix
  /** The same, projective (a transform's distort and perspective); takes precedence over `matrix`. */
  homography?: Homography
}

let serial = 0

/**
 * Lift a layer's tiles into a floating source. Every tile must be resident.
 * Returns null for an empty layer.
 */
export function liftLayer(tiles: TileMap, depth: Depth, store: TileStore, canvas: { width: number; height: number }): FloatingSource | null {
  const bounds = mapBounds(tiles)
  // never larger than the canvas grid
  const x0 = Math.max(0, bounds.x)
  const y0 = Math.max(0, bounds.y)
  const x1 = Math.min(Math.ceil(canvas.width / TILE) * TILE, bounds.x + bounds.width)
  const y1 = Math.min(Math.ceil(canvas.height / TILE) * TILE, bounds.y + bounds.height)
  const docWidth = x1 - x0
  const docHeight = y1 - y0
  if (docWidth <= 0 || docHeight <= 0) return null
  let factor = 1
  while (Math.max(docWidth, docHeight) / factor > MAX_FLOAT_SIDE) factor *= 2
  const width = Math.ceil(docWidth / factor)
  const height = Math.ceil(docHeight / factor)
  const out = new Float32Array(width * height * 4)
  const max = maxValue(depth)
  const inv = 1 / max
  for (let ty = y0 / TILE; ty < y1 / TILE; ty++) {
    for (let tx = x0 / TILE; tx < x1 / TILE; tx++) {
      const id = tiles[tileKey(tx, ty)]
      if (!id) continue
      const info = parseTileId(id)
      if (!info) continue
      const px = info.uniform ? null : store.pixels(id)
      if (!info.uniform && !px) continue
      const v = info.value ?? [0, 0, 0, 0]
      for (let y = 0; y < TILE; y++) {
        const dy = ty * TILE + y - y0
        const oy = Math.floor(dy / factor)
        if (oy >= height) continue
        for (let x = 0; x < TILE; x++) {
          const dx = tx * TILE + x - x0
          const ox = Math.floor(dx / factor)
          if (ox >= width) continue
          let r: number
          let g: number
          let b: number
          let a: number
          if (px) {
            const i = (y * TILE + x) * 4
            a = px[i + 3] * inv
            r = px[i] * inv
            g = px[i + 1] * inv
            b = px[i + 2] * inv
          } else {
            a = v[3] * inv
            r = v[0] * inv
            g = v[1] * inv
            b = v[2] * inv
          }
          const o = oy * width + ox
          out[o * 4] += r * a
          out[o * 4 + 1] += g * a
          out[o * 4 + 2] += b * a
          out[o * 4 + 3] += a
        }
      }
    }
  }
  // averaged over the whole cell, empty texels counting as transparent
  const area = factor * factor
  if (area > 1) for (let i = 0; i < out.length; i++) out[i] /= area
  return { key: `float-${++serial}`, origin: { x: x0, y: y0 }, docWidth, docHeight, width, height, factor, pixels: out }
}
