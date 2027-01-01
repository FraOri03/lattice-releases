import type { Matrix } from '../../../object/transform'
import type { ColorEngine } from '../../../services/colorManagement'
import type { FidelityNote } from '../../../services/exportPipeline'
import type { ImagePixels } from '../../../services/images'
import { encodeRaster, RasterEncodeError, type RasterColorSpace, type RasterFormat } from '../../../services/rasterEncode'
import type { Palette } from '../../../services/swatches'
import type { TracePayload } from '../model/types'
import type { DisplayNode, RGBA } from '../render/displayList'
import { rasterScaleOf } from '../render/exportRender'
import type { ColorResolver } from '../render/paint'
import { softRender } from '../render/softRaster'
import { ensureImages } from './exportPrep'
import { MAX_RASTER_PIXELS, rasterSize, rasterTargets } from './notes'
import { notesForTargets } from './fidelity'

/**
 * PNG, JPEG and WebP from a Trace drawing (26.12): an artboard — or the whole
 * drawing — at a stated resolution, in sRGB or Display P3, drawn by the
 * reference rasteriser the canvas is held to. Raster effects are computed at
 * the document's own raster resolution (26.6), so an export is the same on
 * every machine whatever its size.
 *
 * An image up to `ONE_PIECE` pixels a side is drawn in one piece. A larger
 * one is drawn in tiles, each with a margin as wide as the widest effect
 * reaches, so a blur crossing a tile's edge is the blur it would have been in
 * one piece — and each tile placed on the raster effects' own pixel grid
 * (tile and margin a whole number of effect pixels), so the effects are
 * resampled alike in every tile and no seam shows. Display P3 is drawn in
 * P3: colours resolve into it, and blending happens there, as a P3 canvas
 * blends.
 */

export interface RasterExportInput {
  payload: TracePayload
  target?: string | null
  format: RasterFormat
  /** Pixels per inch: 72 is one pixel per point. */
  ppi: number
  colorSpace: RasterColorSpace
  /** JPEG is always on white; PNG and WebP keep transparency unless asked. */
  background?: 'transparent' | 'white'
  quality?: number
  palette?: Palette
  documentId?: string | null
  signal?: AbortSignal
  progress?: (fraction: number) => void
}

export interface RasterExportResult {
  bytes: Uint8Array
  width: number
  height: number
  notes: FidelityNote[]
}

const ONE_PIECE = 2048
const TILE = 1024
const WHITE: RGBA = { r: 1, g: 1, b: 1, a: 1 }

/** sRGB's tone curve undone, per 8-bit value. */
const SRGB_LINEAR = Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
})
const encodeSrgb = (l: number) => {
  const c = l <= 0 ? 0 : l >= 1 ? 1 : l
  return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255)
}
const P3_IMAGES = new WeakMap<ImagePixels, ImagePixels>()

/** A placed image's sRGB pixels in Display P3's own numbers: the same colours, said in P3. */
function imageInP3(image: ImagePixels): ImagePixels {
  let out = P3_IMAGES.get(image)
  if (out) return out
  const src = image.data
  const data = new Uint8ClampedArray(src.length)
  for (let i = 0; i < src.length; i += 4) {
    const r = SRGB_LINEAR[src[i]]
    const g = SRGB_LINEAR[src[i + 1]]
    const b = SRGB_LINEAR[src[i + 2]]
    // linear sRGB to linear Display P3 (both D65)
    data[i] = encodeSrgb(0.8224621 * r + 0.177538 * g)
    data[i + 1] = encodeSrgb(0.0331941 * r + 0.9668058 * g)
    data[i + 2] = encodeSrgb(0.0170827 * r + 0.0723974 * g + 0.9105199 * b)
    data[i + 3] = src[i + 3]
  }
  P3_IMAGES.set(image, (out = { width: image.width, height: image.height, data }))
  return out
}

/** Colours resolved into Display P3's own components, for drawing in P3. */
function p3Resolver(engine: ColorEngine): ColorResolver {
  return {
    key: `p3:${engine.key}`,
    engine,
    resolveImage: imageInP3,
    resolve(color) {
      let c = color
      try {
        c = engine.convert(color, 'display-p3')
      } catch {
        c = { space: 'display-p3', components: [0, 0, 0], alpha: color.alpha }
      }
      const k = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v)
      return { r: k(c.components[0]), g: k(c.components[1]), b: k(c.components[2]), a: k(color.alpha) }
    },
  }
}

/** How far any raster effect in a list reaches beyond what it filters, in document units. */
function effectReach(nodes: readonly DisplayNode[]): number {
  let reach = 0
  for (const n of nodes) {
    if (n.kind !== 'layer') continue
    for (const f of n.filters ?? []) reach = Math.max(reach, 3 * f.sigma + ('dx' in f ? Math.hypot(f.dx, f.dy) : 0))
    reach = Math.max(reach, effectReach(n.children))
  }
  return reach
}

export { MAX_RASTER_PIXELS, rasterNotes, rasterSize } from './notes'

/**
 * The smallest number of image pixels that is a whole number of raster-effect
 * pixels, when the two resolutions are `f` apart: tiles and margins in
 * multiples of it share one effect grid.
 */
export function effectGridUnit(f: number): number {
  for (let u = 1; u <= 512; u++) if (Math.abs(u * f - Math.round(u * f)) < 1e-6) return u
  return 1
}

export async function exportRaster(input: RasterExportInput): Promise<RasterExportResult> {
  await ensureImages(input.payload)
  const [prep] = rasterTargets(input)
  const region = prep.trim
  const { width, height } = rasterSize(region.width, region.height, input.ppi)
  if (width * height > MAX_RASTER_PIXELS) throw new RasterEncodeError('too-large')
  const engine = prep.resolver.engine
  const nodes = input.colorSpace === 'display-p3' ? prep.compileWith(p3Resolver(engine)) : prep.nodes
  const k = input.ppi / 72
  const rasterScale = rasterScaleOf(input.payload)
  const background = input.format === 'jpeg' || input.background === 'white' ? WHITE : undefined
  const onePiece = width <= ONE_PIECE && height <= ONE_PIECE
  const unit = effectGridUnit(rasterScale / k)
  const tile = onePiece ? Math.max(width, height) : Math.max(unit, Math.floor(TILE / unit) * unit)
  const margin = onePiece ? 0 : Math.ceil((Math.ceil(effectReach(nodes) * k) + 2) / unit) * unit
  const out = new Uint8Array(width * height * 4)
  const tiles = onePiece ? 1 : Math.ceil(width / tile) * Math.ceil(height / tile)
  let done = 0
  for (let ty = 0; ty < height; ty += tile) {
    for (let tx = 0; tx < width; tx += tile) {
      if (input.signal?.aborted) throw new DOMException('cancelled', 'AbortError')
      const tw = Math.min(tile, width - tx)
      const th = Math.min(tile, height - ty)
      // every tile's surface is the full tile and its margins, so its effect grid is the image's
      const sw = onePiece ? width : tile + 2 * margin
      const sh = onePiece ? height : tile + 2 * margin
      const view: Matrix = [k, 0, 0, k, -region.x * k - tx + margin, -region.y * k - ty + margin]
      const surface = softRender(nodes, view, sw, sh, background, { rasterScale })
      for (let y = 0; y < th; y++) {
        for (let x = 0; x < tw; x++) {
          const s = ((y + margin) * sw + x + margin) * 4
          const d = ((ty + y) * width + tx + x) * 4
          const a = surface.data[s + 3]
          out[d + 3] = Math.round(Math.min(1, a) * 255)
          if (a > 0) {
            out[d] = Math.round(Math.min(1, surface.data[s] / a) * 255)
            out[d + 1] = Math.round(Math.min(1, surface.data[s + 1] / a) * 255)
            out[d + 2] = Math.round(Math.min(1, surface.data[s + 2] / a) * 255)
          }
        }
      }
      input.progress?.(++done / tiles)
      await new Promise<void>((r) => setTimeout(r, 0))
    }
  }
  const bytes = await encodeRaster(out, width, height, { format: input.format, colorSpace: input.colorSpace, quality: input.quality, ppi: input.ppi })
  return { bytes, width, height, notes: notesForTargets(input.payload, [prep], { kind: 'raster', profile: input.colorSpace === 'display-p3' ? 'Display P3' : 'sRGB' }) }
}
