import { maxValue, parseTileId, TILE, tileKey } from '../raster/tiles'
import type { ForgeEditor } from './editor'

/**
 * A mask's thumbnail (28.4): the mask sampled on a grid across the whole canvas,
 * as grey RGBA — what the layers panel draws beside the layer, so a mask is
 * seen and not just known to be there.
 *
 * Sampled, not averaged: a thumbnail of a few hundred pixels needs a few
 * hundred reads, however large the canvas is, and a mask's edges are what it
 * is for. Null while a tile the grid lands on has not arrived; the panel asks
 * again when tiles do.
 */
export function maskThumbnail(editor: ForgeEditor, layerId: string, size = 24): Uint8ClampedArray | null {
  const p = editor.payload
  const mask = p?.tree.objects[layerId]?.domain.mask
  if (!p || !mask) return null
  const max = maxValue(p.depth)
  const out = new Uint8ClampedArray(size * size * 4)
  for (let j = 0; j < size; j++) {
    const y = Math.min(p.canvas.height - 1, Math.floor(((j + 0.5) * p.canvas.height) / size))
    for (let i = 0; i < size; i++) {
      const x = Math.min(p.canvas.width - 1, Math.floor(((i + 0.5) * p.canvas.width) / size))
      const id = mask.tiles[tileKey(Math.floor(x / TILE), Math.floor(y / TILE))]
      let v: number
      if (!id) v = mask.background * max
      else {
        const info = parseTileId(id)
        if (info?.uniform) v = info.value?.[0] ?? 0
        else {
          const px = editor.store.pixels(id)
          if (!px) return null
          v = px[(y % TILE) * TILE + (x % TILE)]
        }
      }
      const g = Math.round((v / max) * 255)
      const o = (j * size + i) * 4
      out[o] = g
      out[o + 1] = g
      out[o + 2] = g
      out[o + 3] = 255
    }
  }
  return out
}
