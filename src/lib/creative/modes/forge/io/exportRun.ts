import { rgbDisplayProfile } from '../../../services/iccWrite'
import { encodeRaster, rasterProfile, type RasterColorSpace } from '../../../services/rasterEncode'
import { to8, type PixelRect, type TilePixels } from '../raster/tiles'
import { webpWithMetadata } from './containers'
import { convertExact } from './color'
import { exportBytes, fileDepth, fileSize, fileSpace, MAX_EXPORT_BYTES, resamplingFor, type DepthChoice, type ResamplingChoice, type SpaceChoice } from './exportChoices'
import { ExportEngine } from './exportClient'
import { DOCUMENT_TARGET, isolateLayer, isSliceTarget, SELECTION_TARGET, selectionBounds, sliceOf } from './exportScope'
import { splitVectors } from './exportVectors'
import type { ForgeExportSource, ForgeRasterFormat } from './exportFormats'
import { exifSegment, jpegInsert, MAX_JPEG_XMP, xmpSegment } from './jpeg'
import { exportMetadata, type MetadataPolicy } from './metadata'
import { encodePdfRaster } from './pdfRaster'
import { PictureUnreadable, readPicture } from './pictureBlocks'
import { pngChunk, pngInsert, xmpChunk } from './png'

/**
 * Making a file of the image (28.12, 28.13): the picture read a block of pixels at
 * a time (`pictureBlocks.ts`) so a long export can say how far it is and stop, then
 * the encoder of the chosen format, then the metadata the chosen policy allows
 * written into the file.
 *
 * Six formats, three of them with **16 bits** (PNG, TIFF, PDF) when the document
 * has them and the person has not asked for 8; every one in the document's own
 * colour space with its **profile embedded**, or converted to another the person
 * chose, with the conversion said before it runs (`forgeExportNotes`). AVIF is
 * the one exception: the browser's encoder writes it in sRGB, so it is converted
 * there, and said.
 *
 * The picture can be written at a **size** other than its own (a quarter to four
 * times), resampled once, in the document's own values, by the resampler Image size
 * uses; the file then says the resolution that keeps the physical size.
 */

export interface ExportRun {
  format: ForgeRasterFormat
  policy: MetadataPolicy
  background: 'transparent' | 'white'
  /** 0..1, for JPEG, WebP and AVIF. */
  quality: number
  /** The colour space of the file: the document's own (the default), or one to convert to. */
  space?: SpaceChoice
  /** `auto` (the default): the document's depth where the format has 16 bits; `8`: always 8. */
  depth?: DepthChoice
  /** TIFF's; Deflate by default. */
  compression?: 'none' | 'deflate'
  /** The picture's size in the file as a multiple of its own: 1 (the default) writes it as it is. */
  scale?: number
  /** How a size other than 1 is resampled: `auto` (the default) is Lanczos reducing and bicubic enlarging, as Image size does. */
  resampling?: ResamplingChoice
  /** What of the document: the whole picture (the default), the selection's box, or one layer or group by its id. */
  target?: string
  /** PDF: text and shapes over the picture drawn as vectors (the default) or into its pixels. */
  vectors?: boolean
  /** HarfBuzz's subsetter, for the PDF's text. */
  subsetWasm?: () => Promise<ArrayBuffer>
  /** Only this rectangle of what would be exported, in its own pixels: a sample, to estimate the file's size by. */
  window?: PixelRect
  signal: AbortSignal
  progress?: (fraction: number) => void
}

const abort = () => new DOMException('aborted', 'AbortError')
const tilesError = (missing: number) => Object.assign(new Error(`${missing} tiles could not be read`), { messageKey: 'forge.export.error.tiles' })

/** A JPEG's JFIF header says the resolution: the document's, whatever the metadata policy (it is not metadata). */
function withDensity(jpeg: Uint8Array, ppi: number): Uint8Array {
  if (jpeg[2] !== 0xff || jpeg[3] !== 0xe0 || jpeg[6] !== 0x4a) return jpeg
  const density = Math.max(1, Math.min(65535, Math.round(ppi)))
  const out = jpeg.slice()
  out[13] = 1
  out[14] = density >> 8
  out[15] = density & 0xff
  out[16] = density >> 8
  out[17] = density & 0xff
  return out
}

let srgbBytes: Uint8Array | null = null
/** The profile a TIFF or a PDF carries: sRGB has one here, where a PNG says it another way, because neither format has another. */
function profileBytes(space: RasterColorSpace): Uint8Array {
  const own = rasterProfile(space)
  if (own) return own.bytes
  srgbBytes ??= rgbDisplayProfile('srgb', 'sRGB')
  return srgbBytes
}

export async function exportRaster(source: ForgeExportSource, run: ExportRun): Promise<Uint8Array> {
  const { store } = source
  let payload = source.payload
  if (run.signal.aborted) throw abort()
  // what of the document is being exported
  let crop: PixelRect = { x: 0, y: 0, width: payload.canvas.width, height: payload.canvas.height }
  const target = run.target ?? DOCUMENT_TARGET
  // a target that is gone since the dialogue offered it is a failure said so, never the whole picture under another name
  if (target === SELECTION_TARGET) {
    const box = await selectionBounds(payload.selection, store, payload.canvas)
    if (!box) throw Object.assign(new Error('no selection'), { messageKey: 'forge.export.error.selection' })
    crop = box
  } else if (isSliceTarget(target)) {
    const slice = sliceOf(payload, target)
    if (!slice) throw Object.assign(new Error('no such slice'), { messageKey: 'forge.export.error.slice' })
    crop = { x: slice.x, y: slice.y, width: slice.width, height: slice.height }
  } else if (target !== DOCUMENT_TARGET) {
    const alone = isolateLayer(payload, target)
    if (!alone) throw Object.assign(new Error('no such layer'), { messageKey: 'forge.export.error.target' })
    payload = alone
  }
  if (run.window) crop = { ...run.window, x: crop.x + run.window.x, y: crop.y + run.window.y }
  const split = run.format === 'pdf' && run.vectors !== false ? splitVectors(payload) : null
  const scale = run.scale && run.scale > 0 ? run.scale : 1
  const { width, height } = fileSize(crop.width, crop.height, scale)
  // the physical size is kept: more pixels at a higher resolution, fewer at a lower
  const ppi = payload.canvas.ppi * scale
  const depth = fileDepth(run.format, payload.depth, run.depth ?? 'auto')
  const space = fileSpace(run.format, payload.color.rgb, run.space ?? 'document')
  // refused before anything is made, in the person's words, and not found out by a tab that stops
  if (exportBytes(width, height, depth) > MAX_EXPORT_BYTES) throw Object.assign(new Error('too large to make'), { messageKey: 'forge.export.error.big' })
  const max = depth === 16 ? 65535 : 255
  const converts = space !== payload.color.rgb
  const pixels: TilePixels = depth === 16 ? new Uint16Array(width * height * 4) : new Uint8ClampedArray(width * height * 4)
  const matte = run.background === 'white' || run.format === 'jpeg'
  let alpha = false

  /** A block of the file's picture: to the file's depth, then to its colour space, then into place — over white where that is asked. */
  const emit = (at: PixelRect, block: TilePixels) => {
    let px: TilePixels = block
    if (depth === 8 && px instanceof Uint16Array) px = to8(px)
    if (converts) {
      px = px instanceof Uint16Array ? Uint16Array.from(px) : Uint8ClampedArray.from(px)
      convertExact(px, payload.color.rgb, space)
    }
    for (let row = 0; row < at.height; row++) {
      const s = row * at.width * 4
      const o = ((at.y + row) * width + at.x) * 4
      for (let i = 0; i < at.width * 4; i += 4) {
        const a = px[s + i + 3]
        if (matte) {
          // over white, in the encoded values the file will hold
          if (a === max) {
            pixels[o + i] = px[s + i]
            pixels[o + i + 1] = px[s + i + 1]
            pixels[o + i + 2] = px[s + i + 2]
          } else {
            // rounded: a Uint16Array truncates what it is given, which would bias every blended 16-bit value low
            const k = a / max
            pixels[o + i] = Math.round(px[s + i] * k + max * (1 - k))
            pixels[o + i + 1] = Math.round(px[s + i + 1] * k + max * (1 - k))
            pixels[o + i + 2] = Math.round(px[s + i + 2] * k + max * (1 - k))
          }
          pixels[o + i + 3] = max
        } else {
          pixels[o + i] = px[s + i]
          pixels[o + i + 1] = px[s + i + 1]
          pixels[o + i + 2] = px[s + i + 2]
          pixels[o + i + 3] = a
          if (a < max) alpha = true
        }
      }
    }
  }

  const engine = new ExportEngine(run.signal)
  try {
    // nothing under the vectors: there is no picture to read
    const empty = !!split && !Object.keys(split.raster.tree.objects).length
    try {
      // the compositing is most of the work: the encoder gets the rest of the bar
      if (!empty) await readPicture({ payload: split?.raster ?? payload, store }, crop, { width, height }, resamplingFor(run.resampling ?? 'auto', scale), emit, { signal: run.signal, resample: (op) => engine.run(op), progress: (f) => run.progress?.(f * 0.8) })
    } catch (error) {
      if (error instanceof PictureUnreadable) throw tilesError(error.missing)
      throw error
    }
    run.progress?.(0.8)
    if (run.signal.aborted) throw abort()
    const context = { width, height, ppi, space }
    const meta = exportMetadata(payload.metadata, run.policy, context)
    // what names the software is metadata like the rest: the policies that remove "software" (none, copyright) leave it out, and
    // the ones that keep what was read and edited write that this was made here
    const names = run.policy === 'all' || run.policy === 'allButLocation'
    let out: Uint8Array
    if (run.format === 'tiff') {
      out = await engine.run({ op: 'tiff', options: { pixels, width, height, depth, alpha, ppi, compression: run.compression ?? 'deflate', icc: profileBytes(space), xmp: meta.xmp, software: names ? 'Lattice Forge' : undefined } })
    } else if (run.format === 'pdf') {
      const from = payload.color.rgb
      const color = (hex: string) => {
        const n = parseInt(hex.slice(1), 16)
        const px = Uint16Array.from([n >> 16, (n >> 8) & 255, n & 255, 255], (v) => v * 257)
        convertExact(px, from, space)
        return [...px.subarray(0, 3)].map((v) => v / 65535)
      }
      out = await encodePdfRaster({ ...(split?.vectors.length ? { vectors: { layers: split.vectors, crop, color, subsetWasm: run.subsetWasm }, empty } : {}), pixels, width, height, depth, ppi, icc: profileBytes(space), title: run.policy === 'none' ? undefined : payload.metadata?.title || undefined, producer: names ? 'Lattice Forge' : undefined })
    } else {
      const options = { format: run.format, colorSpace: space, quality: run.quality, ppi, depth }
      const encoded = run.format === 'png' ? await engine.run({ op: 'png', pixels, width, height, options }) : await encodeRaster(pixels, width, height, options)
      run.progress?.(0.95)
      if (run.format === 'jpeg') {
        const segments: Uint8Array[] = []
        // one APP1 holds at most 64 KB: past that, a shorter block rather than a broken file
        if (meta.exif && meta.exif.length <= 0xffff - 8) segments.push(exifSegment(meta.exif))
        let xmp = meta.xmp
        if (xmp && new TextEncoder().encode(xmp).length > MAX_JPEG_XMP) xmp = exportMetadata(payload.metadata && { ...payload.metadata, xmp: undefined }, run.policy, context).xmp
        if (xmp && new TextEncoder().encode(xmp).length <= MAX_JPEG_XMP) segments.push(xmpSegment(xmp))
        out = jpegInsert(withDensity(encoded, ppi), segments)
      } else if (run.format === 'png') {
        out = pngInsert(encoded, [...(meta.exif ? [pngChunk('eXIf', meta.exif)] : []), ...(meta.xmp ? [xmpChunk(meta.xmp)] : [])])
      } else if (run.format === 'webp') {
        out = webpWithMetadata(encoded, meta, width, height, alpha)
      } else {
        // AVIF keeps its metadata in boxes this does not write: said in the note, and not hidden
        out = encoded
      }
    }
    run.progress?.(1)
    return out
  } finally {
    engine.dispose()
  }
}

/** The largest a picture is made whole just to say how large its file will be; past it, samples of it are. */
const ESTIMATE_WHOLE = 1_000_000
const SAMPLE = 256

/**
 * About how large the file will be, in bytes (28.13): the file itself where that is
 * quick, or four samples of the picture encoded the same way, and the rest taken to
 * be like them.
 */
export async function estimateExport(source: ForgeExportSource, run: ExportRun): Promise<number> {
  const { payload, store } = source
  const target = run.target ?? DOCUMENT_TARGET
  const box = target === SELECTION_TARGET ? await selectionBounds(payload.selection, store, payload.canvas) : isSliceTarget(target) ? sliceOf(payload, target) : payload.canvas
  if (!box) throw new Error('nothing to estimate')
  const scale = run.scale && run.scale > 0 ? run.scale : 1
  if (box.width * box.height * Math.max(1, scale * scale) <= ESTIMATE_WHOLE) return (await exportRaster(source, run)).length
  const width = Math.min(box.width, SAMPLE)
  const height = Math.min(box.height, SAMPLE)
  let bytes = 0
  const places = [0.2, 0.4, 0.6, 0.8]
  for (let i = 0; i < places.length; i++) {
    // spread over the picture, not along a diagonal of it
    const window = { x: Math.round((box.width - width) * places[i]), y: Math.round((box.height - height) * [0.6, 0.2, 0.8, 0.4][i]), width, height }
    bytes += (await exportRaster(source, { ...run, policy: 'none', window })).length
  }
  return Math.round((bytes * box.width * box.height) / (places.length * width * height))
}
