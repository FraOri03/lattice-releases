import { linearToSrgb } from '../../../services/color'
import type { ForgeLayer } from '../model/types'
import { compositeTile } from '../raster/composite'
import { whenResident } from '../raster/compositeLoaded'
import { TILE } from '../raster/tiles'
import type { ForgeEditor } from './editor'

/**
 * A layer's thumbnail (2026-12-31): the layer by itself — its pixels, its filters
 * and its mask — drawn at the size a row of the Layers panel has for it, so a
 * layer is recognised by what is on it and not only by its name.
 *
 * It is one composite of one tile, at the mip level where the whole canvas
 * fits in it: the levels the canvas already draws from, so a thumbnail of a
 * large image costs what a small one does. One at a time, in the order they
 * were asked for, because a document of a hundred layers opening is a hundred
 * of them. A layer is a new object when it changes, so the object is the key:
 * nothing is drawn twice, and a layer that is gone takes its thumbnail along.
 */

/** The longer side of a thumbnail, in its own pixels: twice what a row draws, for a dense screen. */
export const THUMB = 48

export interface LayerThumbnail {
  width: number
  height: number
  /** Straight display RGBA. */
  data: Uint8ClampedArray
}

const MADE = new WeakMap<ForgeLayer, LayerThumbnail>()
let queue: Promise<unknown> = Promise.resolve()

/** The size a canvas is drawn at in a thumbnail. */
export function thumbnailSize(canvas: { width: number; height: number }, side = THUMB): { width: number; height: number } {
  const k = side / Math.max(canvas.width, canvas.height, 1)
  return { width: Math.max(1, Math.round(canvas.width * k)), height: Math.max(1, Math.round(canvas.height * k)) }
}

/** The thumbnail already made of a layer as it is now, or null. */
export function knownThumbnail(layer: ForgeLayer): LayerThumbnail | null {
  return MADE.get(layer) ?? null
}

async function make(editor: ForgeEditor, layerId: string): Promise<LayerThumbnail | null> {
  const p = editor.payload
  const layer = p?.tree.objects[layerId]
  if (!p || !layer || editor.isDisposed) return null
  const known = MADE.get(layer)
  if (known) return known
  let level = 0
  while (Math.ceil(Math.max(p.canvas.width, p.canvas.height) / (1 << level)) > TILE && level < 10) level++
  const alone = editor.isolatedLayer(p, layer)
  const idAt = level ? (map: Parameters<typeof editor.pyramid.idAt>[0], channels: 1 | 4) => editor.pyramid.idAt(map, 0, 0, level, p.depth, channels, null) : undefined
  const tileIdAt = level ? (map: Parameters<typeof editor.pyramid.idAt>[0], x: number, y: number, channels: 1 | 4, background: number | null) => editor.pyramid.idAt(map, x, y, level, p.depth, channels, background) : undefined
  const { pixels, missing } = await whenResident(editor.store, () => compositeTile(alone, editor.pyramid, { tx: 0, ty: 0, level }, idAt, tileIdAt))
  if (missing) return null
  const { width, height } = thumbnailSize(p.canvas)
  const w = p.canvas.width / (1 << level)
  const h = p.canvas.height / (1 << level)
  const data = new Uint8ClampedArray(width * height * 4)
  const encode = (v: number) => (p.color.linearBlend ? linearToSrgb(Math.min(1, Math.max(0, v))) : v) * 255
  for (let y = 0; y < height; y++) {
    // every pixel of the level a thumbnail pixel covers, averaged: a thin line is faint, not lost
    const y0 = Math.floor((y * h) / height)
    const y1 = Math.max(y0 + 1, Math.min(TILE, Math.floor(((y + 1) * h) / height)))
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * w) / width)
      const x1 = Math.max(x0 + 1, Math.min(TILE, Math.floor(((x + 1) * w) / width)))
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let j = y0; j < y1; j++) {
        for (let i = x0; i < x1; i++) {
          const s = (j * TILE + i) * 4
          r += pixels[s]
          g += pixels[s + 1]
          b += pixels[s + 2]
          a += pixels[s + 3]
        }
      }
      if (a <= 0) continue
      const d = (y * width + x) * 4
      data[d] = encode(r / a)
      data[d + 1] = encode(g / a)
      data[d + 2] = encode(b / a)
      data[d + 3] = (a / ((y1 - y0) * (x1 - x0))) * 255
    }
  }
  const out = { width, height, data }
  // the layer it was drawn from, which is the one asked for unless it changed meanwhile
  MADE.set(layer, out)
  return out
}

/** A layer's thumbnail, after those asked for before it. Null when its pixels cannot be had. */
export function layerThumbnail(editor: ForgeEditor, layerId: string): Promise<LayerThumbnail | null> {
  const next = queue.then(() => make(editor, layerId)).catch(() => null)
  queue = next
  return next
}
