import type { ForgeMetadata } from '../model/types'
import { MAX_CANVAS_SIDE } from '../model/types'
import { hasAt, indexOf } from './bytes'
import type { BrowserDecode } from './browserDecode'
import { convertPixels, judgeProfile, type ProfileVerdict, type WorkingSpace } from './color'
import { heifInfo, webpInfo, webpWithoutExif } from './containers'
import { ImportError, mimeOf, sniff, type FormatRef, type ImportNote } from './formats'
import { jpegMetadata, jpegWithoutExif } from './jpeg'
import { exifSourceOf, exifSourceOfTiff, readMetadata, type ExifSource, type MetadataSources } from './metadata'
import { orient } from './orient'
import { decodePngFile, pngHeader } from './png'
import { decodePsd } from './psd'
import { rawPreview } from './raw'
import { decodeTiff, SensorData } from './tiff'

/**
 * Opening a file (28.12): what it is, read by the right reader, its colour
 * honoured, its orientation applied, its metadata read — or a refusal that
 * names the format. The same function runs in the import worker and, where
 * there is no worker (a test), on the calling thread.
 */

export interface DecodedImage {
  width: number
  height: number
  depth: 8 | 16
  /** Straight RGBA at `depth`, upright, in `space`. */
  pixels: Uint8ClampedArray | Uint16Array
  space: WorkingSpace
  ppi?: number
  format: FormatRef
  metadata: ForgeMetadata
  notes: ImportNote[]
}

/** The most pixels one import holds at once. A 16-bit 100-megapixel image is 800 MB of RGBA. */
export const MAX_IMPORT_PIXELS = 100_000_000

export interface DecodeEnv {
  browserDecode?: BrowserDecode
}

function checkSize(format: FormatRef, width: number, height: number): void {
  if (width > MAX_CANVAS_SIDE || height > MAX_CANVAS_SIDE || width * height > MAX_IMPORT_PIXELS) throw new ImportError(format, 'tooLarge', { width, height })
}

interface Colour {
  space: WorkingSpace
  /** Convert after decoding, with this verdict's profile. */
  convert: Extract<ProfileVerdict, { kind: 'convert' }> | null
  /** Ask the browser to convert into this space instead. */
  browser: WorkingSpace | null
  notes: ImportNote[]
}

/** What to do about an embedded profile. Untagged is sRGB, as on the web. */
function colourOf(format: FormatRef, icc: Uint8Array | undefined, canBrowserConvert: boolean): Colour {
  if (!icc) return { space: 'srgb', convert: null, browser: null, notes: [] }
  const v = judgeProfile(icc)
  switch (v.kind) {
    case 'same':
      return { space: v.space, convert: null, browser: null, notes: [] }
    case 'convert':
      return { space: v.to, convert: v, browser: null, notes: [{ kind: 'converted', values: { from: v.name, to: v.to } }] }
    case 'cmyk':
      if (canBrowserConvert) return { space: 'srgb', convert: null, browser: 'srgb', notes: [{ kind: 'browserConverted', values: { from: v.name, to: 'srgb' } }] }
      throw new ImportError(format, 'cmyk')
    case 'lab':
      throw new ImportError(format, 'lab')
    default:
      if (canBrowserConvert) return { space: 'srgb', convert: null, browser: 'srgb', notes: [{ kind: 'browserConverted', values: { from: v.name || 'ICC', to: 'srgb' } }] }
      return { space: 'srgb', convert: null, browser: null, notes: [{ kind: 'unknownProfile', values: { name: v.name || 'ICC' } }] }
  }
}

function orientationOf(exif: ExifSource | null | undefined): number {
  const i0 = exif?.ifd0
  const o = i0 ? i0.file.get(i0.ifd, 274) : undefined
  return o && o >= 1 && o <= 8 ? o : 1
}

async function viaBrowser(env: DecodeEnv, format: FormatRef, bytes: Uint8Array, convertTo: WorkingSpace | null, refusal: ImportError) {
  const decoded = env.browserDecode ? await env.browserDecode(bytes, mimeOf(format.id), convertTo) : null
  if (!decoded) throw refusal
  return decoded
}

export async function decodeImage(bytes: Uint8Array, name: string, env: DecodeEnv = {}): Promise<DecodedImage> {
  if (!bytes.length) throw new ImportError({ id: 'unknown' }, 'empty', { name })
  let format = sniff(bytes, name)
  const notes: ImportNote[] = []
  const sources: MetadataSources = {}
  let pixels!: Uint8ClampedArray | Uint16Array
  let width!: number
  let height!: number
  let depth: 8 | 16 = 8
  let space: WorkingSpace = 'srgb'
  let ppi: number | undefined
  let orientation = 1
  let bits = 8
  let profileName: string | undefined

  const finishColour = (c: Colour) => {
    space = c.space
    notes.push(...c.notes)
    if (c.convert) {
      profileName = c.convert.name
      convertPixels(pixels, c.convert.profile, c.convert.to)
    }
  }

  const raw = async () => {
    const preview = rawPreview(bytes, format)
    checkSize(format, preview.width, preview.height)
    const own = jpegMetadata(preview.jpeg)
    const colour = colourOf(format, own.icc, true)
    const decoded = await viaBrowser(env, { id: 'jpeg' }, jpegWithoutExif(preview.jpeg), colour.browser, new ImportError(format, 'rawNoPreview'))
    pixels = decoded.rgba
    width = decoded.width
    height = decoded.height
    finishColour(colour)
    orientation = preview.orientation
    sources.exif = preview.exif
    notes.unshift({ kind: 'rawPreview', values: { width: decoded.width, height: decoded.height } })
  }

  switch (format.id) {
    case 'svg':
    case 'pdf':
    case 'eps':
    case 'ai':
      throw new ImportError(format, 'vector')
    case 'exr':
    case 'hdr':
      throw new ImportError(format, 'hdr')
    case 'bigtiff':
      throw new ImportError(format, 'variant', { variant: 'BigTIFF' })
    case 'unknown':
      throw new ImportError(format, 'unknown', { name })
    case 'raw':
      await raw()
      break
    case 'png': {
      const head = pngHeader(bytes)
      if (head) checkSize(format, head.width, head.height)
      const png = await decodePngFile(bytes)
      pixels = png.pixels
      width = png.width
      height = png.height
      depth = png.depth
      bits = png.fileBits
      ppi = png.ppi
      finishColour(colourOf(format, png.icc, false))
      if (!png.icc && png.gamma && !png.srgb) notes.push({ kind: 'gammaIgnored' })
      if (png.animated) notes.push({ kind: 'firstFrame' })
      sources.exif = png.exif ? exifSourceOf(png.exif) : null
      sources.xmp = png.xmp
      sources.text = png.text
      orientation = orientationOf(sources.exif)
      break
    }
    case 'tiff': {
      try {
        const t = await decodeTiff(bytes, format)
        checkSize(format, t.width, t.height)
        pixels = t.pixels
        width = t.width
        height = t.height
        depth = t.depth
        bits = t.depth
        ppi = t.ppi
        finishColour(colourOf(format, t.icc, false))
        if (t.pages > 1) notes.push({ kind: 'firstPage', values: { pages: t.pages } })
        if (t.extraDropped) notes.push({ kind: 'extraChannels' })
        if (t.layered) notes.push({ kind: 'flattened' })
        sources.exif = exifSourceOfTiff(t.file, t.ifd)
        sources.xmp = t.xmp
        sources.iptc = t.iptc
        orientation = t.orientation
      } catch (e) {
        if (e instanceof SensorData) {
          format = { id: 'raw', raw: format.raw ?? 'dng' }
          await raw()
          break
        }
        if (e instanceof ImportError && ['compression', 'cmyk', 'lab', 'colorMode'].includes(e.reason)) {
          // what Forge's reader refuses, a browser may read (Safari reads JPEG-compressed and CMYK TIFFs)
          const decoded = await viaBrowser(env, format, bytes, 'srgb', e)
          pixels = decoded.rgba
          width = decoded.width
          height = decoded.height
          notes.push({ kind: 'browserConverted', values: { from: '', to: 'srgb' } })
          break
        }
        throw e
      }
      break
    }
    case 'psd':
    case 'psb': {
      const p = await decodePsd(bytes)
      checkSize(format, p.width, p.height)
      pixels = p.pixels
      width = p.width
      height = p.height
      depth = p.depth
      bits = p.depth
      ppi = p.ppi
      finishColour(colourOf(format, p.icc, false))
      if (p.layered) notes.push({ kind: 'flattened' })
      sources.exif = p.exif ? exifSourceOf(p.exif) : null
      sources.xmp = p.xmp
      sources.iptc = p.iptc
      break
    }
    case 'jpeg': {
      const meta = jpegMetadata(bytes)
      if (meta.info) checkSize(format, meta.info.width, meta.info.height)
      if (meta.info && meta.info.precision !== 8) bits = meta.info.precision
      const colour = meta.cmyk ? { space: 'srgb' as const, convert: null, browser: 'srgb' as const, notes: [{ kind: 'browserConverted' as const, values: { from: 'CMYK', to: 'srgb' } }] } : colourOf(format, meta.icc, true)
      const decoded = await viaBrowser(env, format, jpegWithoutExif(bytes), colour.browser, new ImportError(format, 'damaged', { part: 'image data' }))
      pixels = decoded.rgba
      width = decoded.width
      height = decoded.height
      finishColour(colour)
      ppi = meta.ppi
      sources.exif = meta.exif ? exifSourceOf(meta.exif) : null
      sources.xmp = meta.xmp
      sources.iptc = meta.iptc
      orientation = orientationOf(sources.exif)
      break
    }
    case 'webp': {
      const info = webpInfo(bytes)
      const colour = colourOf(format, info.icc, true)
      const decoded = await viaBrowser(env, format, webpWithoutExif(bytes), colour.browser, new ImportError(format, 'noDecoder'))
      checkSize(format, decoded.width, decoded.height)
      pixels = decoded.rgba
      width = decoded.width
      height = decoded.height
      finishColour(colour)
      if (info.animated) notes.push({ kind: 'firstFrame' })
      sources.exif = info.exif ? exifSourceOf(info.exif) : null
      sources.xmp = info.xmp
      orientation = orientationOf(sources.exif)
      break
    }
    case 'avif':
    case 'heif': {
      const info = heifInfo(bytes)
      if (info.width && info.height) checkSize(format, info.width, info.height)
      let colour: Colour
      if (info.icc) colour = colourOf(format, info.icc, true)
      else if (info.nclx && info.nclx.primaries === 12 && (info.nclx.transfer === 13 || info.nclx.transfer === 1)) colour = { space: 'display-p3', convert: null, browser: null, notes: [] }
      else if (!info.nclx || info.nclx.primaries === 1 || info.nclx.primaries === 2) colour = { space: 'srgb', convert: null, browser: null, notes: [] }
      else colour = { space: 'display-p3', convert: null, browser: 'display-p3', notes: [{ kind: 'browserConverted', values: { from: `CICP ${info.nclx.primaries}/${info.nclx.transfer}`, to: 'display-p3' } }] }
      const decoded = await viaBrowser(env, format, bytes, colour.browser, new ImportError(format, 'noDecoder'))
      pixels = decoded.rgba
      width = decoded.width
      height = decoded.height
      finishColour(colour)
      if (info.bits && info.bits > 8) {
        bits = info.bits
        notes.push({ kind: 'reducedDepth', values: { bits: info.bits } })
      }
      sources.exif = info.exif ? exifSourceOf(info.exif) : null
      sources.xmp = info.xmp
      // irot and imir are part of the picture, and the browser applied them; EXIF's orientation is not
      break
    }
    default: {
      // GIF, BMP, ICO, JPEG XL, JPEG 2000: the browser's, or a refusal
      const missing = format.id === 'jxl' || format.id === 'jp2' ? new ImportError(format, 'noDecoder') : new ImportError(format, 'damaged', { part: 'image data' })
      const decoded = await viaBrowser(env, format, bytes, null, missing)
      checkSize(format, decoded.width, decoded.height)
      pixels = decoded.rgba
      width = decoded.width
      height = decoded.height
      if (format.id === 'gif' && indexOf(bytes, [...'NETSCAPE2.0'].map((c) => c.charCodeAt(0))) >= 0) notes.push({ kind: 'firstFrame' })
      if (format.id === 'ico' && hasAt(bytes, 0, [0, 0, 1, 0]) && bytes[4] > 1) notes.push({ kind: 'firstFrame' })
    }
  }

  // the pixels upright, whatever the file stored
  const upright = orient(pixels, width, height, orientation)
  const { metadata, makerNote } = readMetadata(sources)
  if (makerNote) notes.push({ kind: 'makerNote' })
  metadata.source = { name, format: format.raw ?? format.id, bits, ...(profileName ? { profile: profileName } : {}) }
  return {
    width: upright.width,
    height: upright.height,
    depth,
    pixels: upright.pixels,
    space,
    ...(ppi ? { ppi } : {}),
    format,
    metadata,
    notes,
  }
}
