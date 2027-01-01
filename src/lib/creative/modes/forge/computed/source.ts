import { hashString } from '../raster/hash'
import type { ForgeLayer } from '../model/types'
import { parseTileId, TILE, tileKey, type PixelRect, type TilePixels } from '../raster/tiles'
import type { FilterEnv } from '../filters/evaluate'
import { fillKey, fillTile } from './fillTiles'
import { smartBounds, smartKey, smartSourceIds, smartTile } from './smartTile'
import { shapeBounds, shapeKey, shapeTile, textBounds, textKey, textTile } from './vectorLayers'
import type { SourceTile } from './types'

/**
 * A layer's own pixels, whatever makes them (28.3): the one place that knows a
 * pixel layer's are stored tiles and a fill's or a smart object's are made from
 * a definition. Filters, styles and both compositors ask for a layer's tile
 * here and treat the answer alike — which is what keeps a fill layer, a smart
 * object and (28.11) a text layer as ordinary to composite as a painted one,
 * with the same filters, styles, masks and clipping.
 *
 * A computed tile is kept by what it was made from, so painting nothing, or
 * painting elsewhere, makes none of it again.
 */

const COMPUTED = new Map<string, SourceTile>()
const COMPUTED_LIMIT = 96

function remember(key: string, tile: SourceTile): SourceTile {
  COMPUTED.delete(key)
  COMPUTED.set(key, tile)
  while (COMPUTED.size > COMPUTED_LIMIT) COMPUTED.delete(COMPUTED.keys().next().value as string)
  return tile
}

/** Forget every computed tile: a test of what a layer makes starts from nothing. */
export function clearComputedTiles(): void {
  COMPUTED.clear()
}

function insideCanvas(env: FilterEnv, tx: number, ty: number, level: number): boolean {
  const span = 1 << level
  return tx >= 0 && ty >= 0 && tx * TILE < Math.ceil(env.canvas.width / span) && ty * TILE < Math.ceil(env.canvas.height / span)
}

/**
 * What names a layer's tile at (tx, ty) of `level`: a stored tile's id, or, for
 * a computed layer, a key made of its definition. `null` where the layer has
 * nothing; `undefined` where it cannot be known yet.
 */
export function baseKey(layer: ForgeLayer, tx: number, ty: number, level: number, env: FilterEnv): string | null | undefined {
  const d = layer.domain
  if (d.type === 'forge.pixel') return env.idAt(d.tiles, tx, ty, level, 4, null)
  if (!insideCanvas(env, tx, ty, level)) return null
  if (d.type === 'forge.fill') {
    if (d.paint.kind === 'solid' && d.paint.alpha <= 0) return null
    return `fill:${hashString(fillKey(d.paint))}|${env.depth}|${level}|${tx},${ty}`
  }
  if (d.type === 'forge.smart') {
    const b = smartBounds(d.smart)
    const span = 1 << level
    if (b.x >= (tx + 1) * TILE * span || b.y >= (ty + 1) * TILE * span || b.x + b.width <= tx * TILE * span || b.y + b.height <= ty * TILE * span) return null
    return `smart:${hashString(smartKey(d.smart))}|${env.depth}|${level}|${tx},${ty}`
  }
  if (d.type === 'forge.shape' || d.type === 'forge.text') {
    // a vector layer (28.11): named by its definition, and empty where its rings do not reach
    const b = d.type === 'forge.shape' ? shapeBounds(d.shape) : textBounds(d.text)
    // text whose engine has not arrived cannot be known yet
    if (b === undefined) return undefined
    const span = 1 << level
    if (!b || b[0] >= (tx + 1) * TILE * span || b[1] >= (ty + 1) * TILE * span || b[2] <= tx * TILE * span || b[3] <= ty * TILE * span) return null
    return `${d.type === 'forge.shape' ? `shape:${shapeKey(d.shape)}` : `text:${textKey(d.text)}`}|${env.depth}|${level}|${tx},${ty}`
  }
  return null
}

/** A layer's tile as it is stored or made, before its filters and styles. */
export function baseTile(layer: ForgeLayer, tx: number, ty: number, level: number, env: FilterEnv): SourceTile {
  const d = layer.domain
  if (d.type === 'forge.pixel') {
    const id = env.idAt(d.tiles, tx, ty, level, 4, null)
    if (id === undefined) return undefined
    if (!id) return null
    const info = parseTileId(id)
    if (!info) return null
    if (info.uniform) return { uniform: info.value ?? [0, 0, 0, 0] }
    const px = env.resolver.pixels(id)
    if (px) return { pixels: px }
    // a tile that cannot be had at all is drawn as absent; one on its way is waited for
    return env.gone?.(id) ? null : undefined
  }
  const key = baseKey(layer, tx, ty, level, env)
  if (key === undefined) return undefined
  if (key === null) return null
  if (COMPUTED.has(key)) {
    const known = COMPUTED.get(key) as SourceTile
    COMPUTED.delete(key)
    COMPUTED.set(key, known)
    return known
  }
  let tile: SourceTile
  if (d.type === 'forge.fill') tile = fillTile(d.paint, tx, ty, level, env)
  else if (d.type === 'forge.smart') tile = smartTile(d.smart, tx, ty, level, env)
  else if (d.type === 'forge.shape') tile = shapeTile(d.shape, tx, ty, level, env)
  else if (d.type === 'forge.text') tile = textTile(d.text, tx, ty, level, env)
  else tile = null
  // one still waiting for a tile of its rendition is asked again next time, not remembered as empty
  return tile === undefined ? undefined : remember(key, tile)
}

/** The pixels of a source tile as an array: a uniform one made, when something needs to read it as pixels. */
export function sourcePixels(tile: SourceTile, make: () => TilePixels): TilePixels | null | undefined {
  if (tile === undefined) return undefined
  if (tile === null) return null
  if ('pixels' in tile) return tile.pixels
  const px = make()
  for (let i = 0; i < px.length; i += 4) {
    px[i] = tile.uniform[0]
    px[i + 1] = tile.uniform[1]
    px[i + 2] = tile.uniform[2]
    px[i + 3] = tile.uniform[3]
  }
  return px
}

/** The stored tiles a computed layer reads for one of its tiles: what to have in memory before asking. */
export function computedSourceIds(layer: ForgeLayer, tx: number, ty: number, level: number): string[] {
  const d = layer.domain
  return d.type === 'forge.smart' ? smartSourceIds(d.smart, tx, ty, level) : []
}

/** Where a computed layer reaches, in document pixels: a fill is the canvas, a smart object its placed rendition, a shape or a text its ink. */
export function computedBounds(layer: ForgeLayer, canvas: { width: number; height: number }): PixelRect | null {
  const d = layer.domain
  if (d.type === 'forge.fill') return d.paint.kind === 'solid' && d.paint.alpha <= 0 ? null : { x: 0, y: 0, width: canvas.width, height: canvas.height }
  if (d.type === 'forge.smart') {
    const b = smartBounds(d.smart)
    const x0 = Math.max(0, b.x)
    const y0 = Math.max(0, b.y)
    const x1 = Math.min(canvas.width, b.x + b.width)
    const y1 = Math.min(canvas.height, b.y + b.height)
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null
  }
  if (d.type === 'forge.shape' || d.type === 'forge.text') {
    const b = d.type === 'forge.shape' ? shapeBounds(d.shape) : textBounds(d.text)
    if (!b) return null
    const x0 = Math.max(0, Math.floor(b[0]))
    const y0 = Math.max(0, Math.floor(b[1]))
    const x1 = Math.min(canvas.width, Math.ceil(b[2]))
    const y1 = Math.min(canvas.height, Math.ceil(b[3]))
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null
  }
  return null
}

export { tileKey }
