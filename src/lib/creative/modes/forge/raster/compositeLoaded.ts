import { computedSourceIds } from '../computed/source'
import { prepareText } from '../computed/textEngine'
import { apronTileIds } from '../filters/evaluate'
import { isGroupLayer, isTiledLayer } from '../model/types'
import { styleApronIds } from '../styles/evaluate'
import type { ForgePayload } from '../model/types'
import { compositeRegion } from './composite'
import { tileKey, TILE, type PixelRect, type TilePixels } from './tiles'
import type { TileStore } from './tileStore'

/**
 * Compositing what is not all in memory (28.15). A document can hold more tile
 * bytes than the tile budget, and at the 25.7 raster target it does: 1,700
 * tiles of 256 KB against a 192 MB budget. So whole-image work cannot load
 * everything first and then read it; it loads what one tile needs, composites
 * it, and goes on, and the budget lets go of what it has finished with.
 */

/** Read something that reports what it could not find, until it finds everything or nothing more is on its way. */
export async function whenResident<T extends { missing: number }>(store: TileStore, read: () => T): Promise<T> {
  let result = read()
  // reading sent for what was missing; a tile that cannot be had stays missing, with nothing in flight
  for (let attempts = 0; result.missing && store.pendingLoads > 0 && attempts < 16; attempts++) {
    await store.settled()
    result = read()
  }
  return result
}

/** The content tiles every layer reads at a tile position, a filter's surroundings included: what compositing it needs. */
export function tileIdsAt(payload: ForgePayload, tx: number, ty: number): Set<string> {
  const key = tileKey(tx, ty)
  const out = new Set<string>()
  const add = (id: string | undefined) => {
    if (id && id.charCodeAt(0) === 99) out.add(id)
  }
  for (const layer of Object.values(payload.tree.objects)) {
    const d = layer.domain
    if (!isGroupLayer(layer) && d.type === 'forge.pixel') {
      if (d.filters) for (const id of apronTileIds(layer, tx, ty, payload.canvas)) out.add(id)
      else add(d.tiles[key])
    } else if (d.type === 'forge.smart') {
      // a smart object reads its rendition where the matrix sends this tile (28.3)
      if (d.filters) for (const id of apronTileIds(layer, tx, ty, payload.canvas)) out.add(id)
      else for (const id of computedSourceIds(layer, tx, ty, 0)) add(id)
    }
    // and what its styles read around the tile
    if (isTiledLayer(layer) && d.styles) for (const id of styleApronIds(layer, tx, ty, payload.canvas)) add(id)
    add(d.mask?.tiles[key])
  }
  return out
}

/** One tile of the picture as stored pixels, loading what it needs first. `missing` is what could not be had. */
export async function compositeLoaded(payload: ForgePayload, store: TileStore, rect: PixelRect): Promise<{ pixels: TilePixels; missing: number }> {
  // a read of the whole picture does not draw a provisional frame of text (28.11)
  await prepareText(payload)
  await store.ensure(tileIdsAt(payload, Math.floor(rect.x / TILE), Math.floor(rect.y / TILE)))
  return whenResident(store, () => compositeRegion(payload, store, rect))
}

/**
 * Any rectangle of the picture as stored pixels — more than one tile of it — loading
 * what every tile it touches needs first (28.13: a resampled export reads the window
 * of the picture a block of the result comes from). The caller keeps the rectangle
 * to a few tiles: all of what they need is held at once.
 */
export async function compositeLoadedRect(payload: ForgePayload, store: TileStore, rect: PixelRect): Promise<{ pixels: TilePixels; missing: number }> {
  await prepareText(payload)
  const ids = new Set<string>()
  const tx1 = Math.floor((rect.x + rect.width - 1) / TILE)
  const ty1 = Math.floor((rect.y + rect.height - 1) / TILE)
  for (let ty = Math.floor(rect.y / TILE); ty <= ty1; ty++) {
    for (let tx = Math.floor(rect.x / TILE); tx <= tx1; tx++) for (const id of tileIdsAt(payload, tx, ty)) ids.add(id)
  }
  await store.ensure(ids)
  return whenResident(store, () => compositeRegion(payload, store, rect))
}
