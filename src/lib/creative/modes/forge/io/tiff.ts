import { inflate } from '../../../services/pdf/pdfWriter'
import { text, Truncated } from './bytes'
import { ImportError, type FormatRef } from './formats'
import { read8bim } from './jpeg'
import { TiffFile, type Ifd } from './tiffIfd'

/**
 * TIFF images, read by Forge (28.12): baseline and the common extensions —
 * strips or tiles, chunky or planar, 1, 8 or 16 bits, grey, RGB or palette,
 * with or without alpha, uncompressed, LZW, Deflate or PackBits, with the
 * horizontal predictor. A 16-bit TIFF opens at 16 bits.
 *
 * What it does not read it refuses by name (JPEG-compressed, CMYK, Lab,
 * floating point); the importer then offers the file to the browser, which
 * on some platforms reads more, and says the refusal if that fails too.
 */

export interface DecodedTiff {
  width: number
  height: number
  depth: 8 | 16
  pixels: Uint8ClampedArray | Uint16Array
  file: TiffFile
  /** The directory the picture came from. */
  ifd: Ifd
  /** Full-size pages in the file. */
  pages: number
  orientation: number
  ppi?: number
  icc?: Uint8Array
  xmp?: string
  iptc?: Uint8Array
  /** Channels beyond colour and alpha, left out. */
  extraDropped: boolean
  /** A Photoshop layered TIFF: its layers were not read. */
  layered: boolean
}

/** The file holds sensor data — a DNG, or a raw file under a TIFF name — and goes to the raw importer. */
export class SensorData extends Error {
  constructor() {
    super('sensor data')
    this.name = 'SensorData'
  }
}

const COMPRESSION_NAMES: Record<number, string> = {
  2: 'CCITT RLE',
  3: 'CCITT Group 3',
  4: 'CCITT Group 4',
  6: 'JPEG (old-style)',
  7: 'JPEG',
  34712: 'JPEG 2000',
  34925: 'LZMA',
  50000: 'Zstandard',
  50001: 'WebP',
  32809: 'ThunderScan',
  34676: 'SGI Log',
  34677: 'SGI Log24',
}

/* ------------------------------------------------------------------ */
/* Decompression                                                       */
/* ------------------------------------------------------------------ */

/** TIFF's LZW: codes most significant bit first, widened one code early, as libtiff writes them. */
export function lzwDecode(input: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected)
  const start = new Int32Array(4096)
  const len = new Int32Array(4096)
  const totalBits = input.length * 8
  let bitPos = 0
  let codeLen = 9
  let next = 258
  let prevStart = -1
  let prevLen = 0
  let op = 0
  // a string's bytes are already in the output: an entry is where they are and how many
  while (op < expected) {
    if (bitPos + codeLen > totalBits) break
    const b = bitPos >> 3
    const window = (input[b] << 16) | ((input[b + 1] ?? 0) << 8) | (input[b + 2] ?? 0)
    const code = (window >> (24 - (bitPos & 7) - codeLen)) & ((1 << codeLen) - 1)
    bitPos += codeLen
    if (code === 257) break
    if (code === 256) {
      codeLen = 9
      next = 258
      prevStart = -1
      continue
    }
    let s: number
    let l: number
    if (code < 256) {
      out[op] = code
      s = op
      l = 1
    } else if (code < next && prevStart >= 0) {
      l = Math.min(len[code], expected - op)
      out.copyWithin(op, start[code], start[code] + l)
      s = op
    } else if (code === next && prevStart >= 0) {
      // the string just made: the previous one and its own first byte
      l = Math.min(prevLen + 1, expected - op)
      out.copyWithin(op, prevStart, prevStart + Math.min(prevLen, l))
      if (l > prevLen) out[op + prevLen] = out[prevStart]
      s = op
    } else {
      break
    }
    op += l
    if (prevStart >= 0 && next < 4096) {
      start[next] = prevStart
      len[next] = prevLen + 1
      next++
      if (next >= (1 << codeLen) - 1 && codeLen < 12) codeLen++
    }
    prevStart = s
    prevLen = l
  }
  return out
}

export function packBitsDecode(input: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected)
  let i = 0
  let o = 0
  while (i < input.length && o < expected) {
    const n = (input[i++] << 24) >> 24
    if (n >= 0) {
      const count = Math.min(n + 1, expected - o, input.length - i)
      out.set(input.subarray(i, i + count), o)
      i += n + 1
      o += count
    } else if (n !== -128) {
      const v = input[i++]
      const count = Math.min(1 - n, expected - o)
      out.fill(v, o, o + count)
      o += count
    }
  }
  return out
}

async function decompress(compression: number, data: Uint8Array, expected: number, format: FormatRef): Promise<Uint8Array> {
  switch (compression) {
    case 1: {
      const out = new Uint8Array(expected)
      out.set(data.subarray(0, Math.min(expected, data.length)))
      return out
    }
    case 5:
      // old-style LZW (pre-TIFF 5) starts with the codes reversed
      if (data[0] === 0 && (data[1] & 1) === 1) throw new ImportError(format, 'compression', { method: 'LZW (old-style)' })
      return lzwDecode(data, expected)
    case 8:
    case 32946: {
      let raw: Uint8Array
      try {
        raw = await inflate(data)
      } catch {
        throw new ImportError(format, 'damaged', { part: 'image data' })
      }
      if (raw.length >= expected) return raw.subarray(0, expected)
      const out = new Uint8Array(expected)
      out.set(raw)
      return out
    }
    case 32773:
      return packBitsDecode(data, expected)
    default:
      throw new ImportError(format, 'compression', { method: COMPRESSION_NAMES[compression] ?? `#${compression}` })
  }
}

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

/** The directory holding the full-size picture: the first not marked as a reduced copy. */
function pictureIfd(file: TiffFile, chain: Ifd[]): Ifd {
  return chain.find((ifd) => ((file.get(ifd, 254) ?? 0) & 1) === 0) ?? chain[0]
}

export async function decodeTiff(bytes: Uint8Array, format: FormatRef = { id: 'tiff' }): Promise<DecodedTiff> {
  let file: TiffFile
  let chain: Ifd[]
  try {
    file = new TiffFile(bytes)
    chain = file.chain()
  } catch {
    throw new ImportError(format, 'damaged', { part: 'header' })
  }
  if (!chain.length) throw new ImportError(format, 'damaged', { part: 'header' })
  if (chain[0].entries.has(50706)) throw new SensorData()
  const ifd = pictureIfd(file, chain)
  const get = (tag: number, fallback: number) => file.get(ifd, tag) ?? fallback
  const width = get(256, 0)
  const height = get(257, 0)
  if (!width || !height) throw new ImportError(format, 'damaged', { part: 'header' })
  const photometric = get(262, -1)
  if (photometric === 32803 || photometric === 34892) throw new SensorData()
  const spp = get(277, 1)
  const bitsList = file.getAll(ifd, 258) ?? [1]
  const bits = bitsList[0]
  const sampleFormat = get(339, 1)
  const compression = get(259, 1)
  if (![1, 5, 8, 32946, 32773].includes(compression)) throw new ImportError(format, 'compression', { method: COMPRESSION_NAMES[compression] ?? `#${compression}` })
  if (photometric === 5) throw new ImportError(format, 'cmyk')
  if (photometric === 8 || photometric === 9 || photometric === 10) throw new ImportError(format, 'lab')
  if (photometric === 6 || photometric === 4 || photometric === 32844 || photometric === 32845) throw new ImportError(format, 'colorMode', { mode: photometric === 6 ? 'YCbCr' : photometric === 4 ? 'mask' : 'LogLuv' })
  if (sampleFormat === 3) throw new ImportError(format, 'float')
  if (![1, 8, 16].includes(bits) || bitsList.some((b) => b !== bits) || sampleFormat === 2) throw new ImportError(format, 'depth', { bits })
  if (bits === 1 && !(photometric === 0 || photometric === 1)) throw new ImportError(format, 'depth', { bits })
  const grey = photometric === 0 || photometric === 1 || (photometric === -1 && spp <= 2)
  const palette = photometric === 3
  const colour = photometric === 2 || (photometric === -1 && spp >= 3)
  if (!grey && !palette && !colour) throw new ImportError(format, 'colorMode', { mode: String(photometric) })
  const base = grey || palette ? 1 : 3
  if (spp < base) throw new ImportError(format, 'damaged', { part: 'samples' })
  const extra = file.getAll(ifd, 338) ?? []
  // the first extra sample is transparency when it says so (1 premultiplied, 2 straight)
  const alphaKind = spp > base ? (extra[0] ?? 0) : -1
  const hasAlpha = alphaKind === 1 || alphaKind === 2
  const used = base + (hasAlpha ? 1 : 0)
  const planar = get(284, 1) === 2
  const predictor = get(317, 1)
  if (predictor === 3) throw new ImportError(format, 'float')
  const tiled = ifd.entries.has(322)
  const blockW = tiled ? get(322, 0) : width
  const blockH = tiled ? get(323, 0) : Math.min(height, get(278, height) || height)
  const offsets = file.getAll(ifd, tiled ? 324 : 273)
  const counts = file.getAll(ifd, tiled ? 325 : 279)
  if (!offsets || !counts || !blockW || !blockH) throw new ImportError(format, 'damaged', { part: 'strips' })
  const planes = planar ? spp : 1
  const perBlock = planar ? 1 : spp
  const across = tiled ? Math.ceil(width / blockW) : 1
  const down = Math.ceil(height / blockH)
  const perPlane = across * down
  if (offsets.length < perPlane * planes || counts.length < perPlane * planes) throw new ImportError(format, 'damaged', { part: 'strips' })

  const samples = bits === 16 ? new Uint16Array(width * height * spp) : new Uint8Array(width * height * spp)
  const little = file.little
  for (let plane = 0; plane < planes; plane++) {
    for (let b = 0; b < perPlane; b++) {
      const bx = b % across
      const by = Math.floor(b / across)
      const rows = tiled ? blockH : Math.min(blockH, height - by * blockH)
      const rowSamples = blockW * perBlock
      const rowBytes = Math.ceil((rowSamples * bits) / 8)
      const off = offsets[plane * perPlane + b]
      const cnt = counts[plane * perPlane + b]
      if (off + cnt > bytes.length) throw new ImportError(format, 'damaged', { part: 'image data' })
      const data = await decompress(compression, bytes.subarray(off, off + cnt), rowBytes * rows, format)
      if (bits === 16) {
        const v = new Uint16Array(rowSamples * rows)
        const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
        for (let i = 0; i < v.length; i++) v[i] = view.getUint16(i * 2, little)
        if (predictor === 2) for (let r = 0; r < rows; r++) for (let x = perBlock; x < rowSamples; x++) v[r * rowSamples + x] = (v[r * rowSamples + x] + v[r * rowSamples + x - perBlock]) & 0xffff
        for (let r = 0; r < rows; r++) {
          const y = by * blockH + r
          if (y >= height) break
          for (let x = 0; x < blockW; x++) {
            const X = bx * blockW + x
            if (X >= width) break
            const o = (y * width + X) * spp
            for (let s = 0; s < perBlock; s++) samples[o + (planar ? plane : s)] = v[r * rowSamples + x * perBlock + s]
          }
        }
      } else {
        if (predictor === 2 && bits === 8) for (let r = 0; r < rows; r++) for (let x = perBlock; x < rowSamples; x++) data[r * rowBytes + x] = (data[r * rowBytes + x] + data[r * rowBytes + x - perBlock]) & 0xff
        for (let r = 0; r < rows; r++) {
          const y = by * blockH + r
          if (y >= height) break
          for (let x = 0; x < blockW; x++) {
            const X = bx * blockW + x
            if (X >= width) break
            const o = (y * width + X) * spp
            if (bits === 1) {
              samples[o] = (data[r * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1
              continue
            }
            for (let s = 0; s < perBlock; s++) samples[o + (planar ? plane : s)] = data[r * rowBytes + x * perBlock + s]
          }
        }
      }
    }
  }

  const depth: 8 | 16 = bits === 16 && !palette ? 16 : 8
  const max = depth === 16 ? 65535 : 255
  const pixels = depth === 16 ? new Uint16Array(width * height * 4) : new Uint8ClampedArray(width * height * 4)
  const cmap = palette ? file.getAll(ifd, 320) : undefined
  if (palette && (!cmap || cmap.length < 3 << bits)) throw new ImportError(format, 'damaged', { part: 'palette' })
  const n = 1 << bits
  for (let i = 0, p = 0; i < width * height; i++, p += spp) {
    const o = i * 4
    let a = hasAlpha ? samples[p + base] : max
    if (bits === 1) a = max
    if (palette) {
      const k = samples[p]
      pixels[o] = cmap![k] >> 8
      pixels[o + 1] = cmap![n + k] >> 8
      pixels[o + 2] = cmap![2 * n + k] >> 8
    } else if (grey) {
      let g = bits === 1 ? samples[p] * 255 : samples[p]
      if (photometric === 0) g = max - g
      pixels[o] = pixels[o + 1] = pixels[o + 2] = g
    } else {
      pixels[o] = samples[p]
      pixels[o + 1] = samples[p + 1]
      pixels[o + 2] = samples[p + 2]
    }
    if (alphaKind === 1 && a > 0 && a < max) {
      // premultiplied: back to straight colour
      for (let c = 0; c < 3; c++) pixels[o + c] = Math.min(max, Math.round((pixels[o + c] * max) / a))
    }
    pixels[o + 3] = a
  }

  const resolution = file.get(ifd, 282)
  const unit = file.get(ifd, 296) ?? 2
  const ppi = resolution && resolution > 0 ? Math.round(unit === 3 ? resolution * 2.54 : unit === 1 ? 0 : resolution) || undefined : undefined
  const raw = (tag: number) => {
    const e = ifd.entries.get(tag)
    return e ? file.raw(e) : undefined
  }
  let icc = raw(34675)
  const xmpBytes = raw(700)
  let iptc = raw(33723)
  const ps = raw(34377)
  if (ps) {
    const res = read8bim(ps)
    iptc ??= res.get(0x0404)
    icc ??= res.get(0x040f)
  }
  const pages = chain.filter((d) => ((file.get(d, 254) ?? 0) & 1) === 0).length
  return {
    width,
    height,
    depth,
    pixels,
    file,
    ifd,
    pages,
    orientation: file.get(ifd, 274) ?? 1,
    ...(ppi ? { ppi } : {}),
    ...(icc ? { icc } : {}),
    ...(xmpBytes ? { xmp: text(xmpBytes) } : {}),
    ...(iptc ? { iptc } : {}),
    extraDropped: spp > used,
    layered: ifd.entries.has(37724),
  }
}

export { Truncated }
