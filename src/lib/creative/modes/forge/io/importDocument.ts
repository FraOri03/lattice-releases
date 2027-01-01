import { orderBetween } from '../../../object/node'
import { treeFromObjects } from '../../../object/tree'
import { newLayer, pixelDomain } from '../model/document'
import type { ForgeLayer, ForgePayload, ForgeTree, TileMap } from '../model/types'
import { TILE, tileKey, type Depth } from '../raster/tiles'
import type { TileStore } from '../raster/tileStore'
import { convertBetween, type WorkingSpace } from './color'
import type { DecodedImage } from './decode'

/**
 * A decoded image into Forge (28.12): its pixels cut into tiles at the
 * document's depth and interned in the editor's tile store — a fully
 * transparent tile is no tile, as everywhere in Forge — either as a new
 * document or as a layer placed into an open one.
 */

const yieldToPage = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function abortError(): Error {
  return Object.assign(new Error('import cancelled'), { name: 'AbortError' })
}

/**
 * Tiles holding `pixels` (straight RGBA, `width` × `height`, at `srcDepth`)
 * placed with their corner at (`x0`, `y0`), at `depth`, within a canvas of
 * `canvasW` × `canvasH` (what falls outside is left out). Yields to the page
 * between rows of tiles, and stops when `signal` is aborted.
 */
export async function tileMapOf(
  image: { pixels: Uint8ClampedArray | Uint16Array; width: number; height: number; depth: Depth },
  at: { x: number; y: number },
  depth: Depth,
  canvas: { width: number; height: number },
  store: TileStore,
  signal?: AbortSignal,
  progress?: (fraction: number) => void,
): Promise<TileMap> {
  const map: Record<string, string> = {}
  const x0 = Math.max(0, at.x)
  const y0 = Math.max(0, at.y)
  const x1 = Math.min(canvas.width, at.x + image.width)
  const y1 = Math.min(canvas.height, at.y + image.height)
  if (x1 <= x0 || y1 <= y0) return map
  const tx0 = Math.floor(x0 / TILE)
  const ty0 = Math.floor(y0 / TILE)
  const tx1 = Math.floor((x1 - 1) / TILE)
  const ty1 = Math.floor((y1 - 1) / TILE)
  const src = image.pixels
  const scale = image.depth === depth ? 1 : depth === 16 ? 257 : 1 / 257
  for (let ty = ty0; ty <= ty1; ty++) {
    if (signal?.aborted) throw abortError()
    for (let tx = tx0; tx <= tx1; tx++) {
      const px = depth === 16 ? new Uint16Array(TILE * TILE * 4) : new Uint8ClampedArray(TILE * TILE * 4)
      const gx0 = Math.max(x0, tx * TILE)
      const gy0 = Math.max(y0, ty * TILE)
      const gx1 = Math.min(x1, (tx + 1) * TILE)
      const gy1 = Math.min(y1, (ty + 1) * TILE)
      for (let y = gy0; y < gy1; y++) {
        let s = ((y - at.y) * image.width + (gx0 - at.x)) * 4
        let d = ((y - ty * TILE) * TILE + (gx0 - tx * TILE)) * 4
        for (let x = gx0; x < gx1; x++, s += 4, d += 4) {
          const a = src[s + 3]
          // a pixel nobody can see keeps no colour, so empty regions are no tiles at all
          if (a === 0) continue
          if (scale === 1) {
            px[d] = src[s]
            px[d + 1] = src[s + 1]
            px[d + 2] = src[s + 2]
            px[d + 3] = a
          } else {
            px[d] = Math.round(src[s] * scale)
            px[d + 1] = Math.round(src[s + 1] * scale)
            px[d + 2] = Math.round(src[s + 2] * scale)
            px[d + 3] = Math.round(a * scale)
          }
        }
      }
      const id = store.intern(px, depth, 4)
      if (id) map[tileKey(tx, ty)] = id
    }
    progress?.((ty - ty0 + 1) / (ty1 - ty0 + 1))
    await yieldToPage()
  }
  return map
}

/** A new document of the image: one layer, the canvas its size, its depth, space, resolution and metadata. */
export async function documentFromImage(image: DecodedImage, store: TileStore, layerName: string, signal?: AbortSignal, progress?: (fraction: number) => void): Promise<ForgePayload> {
  const tiles = await tileMapOf(image, { x: 0, y: 0 }, image.depth, image, store, signal, progress)
  const layer = newLayer(layerName, pixelDomain(tiles), orderBetween(null, null))
  return {
    canvas: { width: image.width, height: image.height, ppi: image.ppi && image.ppi > 0 ? image.ppi : 72 },
    depth: image.depth,
    color: { rgb: image.space, linearBlend: false },
    tree: treeFromObjects([layer]) as ForgeTree,
    channels: [],
    activeLayerId: layer.id,
    selection: null,
    metadata: image.metadata,
  }
}

/**
 * The image as a new layer for a document, centred on its canvas, in the
 * document's colour space and depth. Returns the layer (not yet inserted) and
 * whether its colours were converted.
 */
export async function layerFromImage(
  image: DecodedImage,
  doc: { canvas: { width: number; height: number }; depth: Depth; space: WorkingSpace },
  store: TileStore,
  name: string,
  where: { parentId: string | null; order: string },
  signal?: AbortSignal,
): Promise<{ layer: ForgeLayer; converted: boolean }> {
  let pixels = image.pixels
  const converted = image.space !== doc.space
  if (converted) {
    pixels = pixels.slice()
    convertBetween(pixels, image.space, doc.space)
  }
  const at = { x: Math.round((doc.canvas.width - image.width) / 2), y: Math.round((doc.canvas.height - image.height) / 2) }
  const tiles = await tileMapOf({ ...image, pixels }, at, doc.depth, doc.canvas, store, signal)
  return { layer: newLayer(name, pixelDomain(tiles), where.order, where.parentId), converted }
}
