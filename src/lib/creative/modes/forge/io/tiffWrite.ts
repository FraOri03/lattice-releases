import { deflate } from '../../../services/pdf/pdfWriter'
import type { TilePixels } from '../raster/tiles'

/**
 * TIFF, written (28.13): the one raster format a photographer's pipeline reads at
 * 16 bits with its colour profile attached.
 *
 * Baseline, little-endian, chunky RGB or RGBA at 8 or 16 bits a channel, in
 * strips of a few hundred kilobytes, uncompressed or **Deflate** (compression 8,
 * the zlib stream every reader since libtiff 3.5 takes) with the horizontal
 * predictor, which is what makes a photograph's strips compress. Alpha is
 * **unassociated** (straight), as Forge's pixels are, and said so with
 * `ExtraSamples`. The profile is the `ICCProfile` tag, the resolution a pair of
 * rationals in inches, and the XMP packet — what carries title, credit and
 * description — the `XMLPacket` tag.
 *
 * Verified by reading it back with Forge's own decoder, at 8 and 16 bits, with and
 * without alpha, compressed and not, in one strip and in several
 * (`exportWriters.test.ts`); no other reader has been run on it here, and the
 * tags written are the baseline ones every other reader looks for.
 */

export interface TiffOptions {
  /** Straight RGBA pixels, `width × height × 4` values. */
  pixels: TilePixels
  width: number
  height: number
  depth: 8 | 16
  /** Write RGBA, else RGB (the alpha is dropped: the caller has composed over a background). */
  alpha: boolean
  ppi: number
  compression: 'none' | 'deflate'
  icc?: Uint8Array | null
  xmp?: string | null
  software?: string
}

const SHORT = 3
const LONG = 4
const RATIONAL = 5
const BYTE = 1
const ASCII = 2
const UNDEFINED = 7

interface Entry {
  tag: number
  type: number
  count: number
  /** The value bytes: inline (≤ 4 bytes) or placed after the strips. */
  data: Uint8Array
}

const u16 = (v: number) => new Uint8Array([v & 255, v >> 8])
const u32 = (v: number) => new Uint8Array([v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255])
const shorts = (values: number[]) => {
  const out = new Uint8Array(values.length * 2)
  values.forEach((v, i) => out.set(u16(v), i * 2))
  return out
}
const longs = (values: number[]) => {
  const out = new Uint8Array(values.length * 4)
  values.forEach((v, i) => out.set(u32(v), i * 4))
  return out
}

/** The pixels as the file holds them: little-endian samples, RGB or RGBA, the predictor applied where asked. */
function rowsOf(options: TiffOptions, from: number, rows: number, predictor: boolean): Uint8Array {
  const { pixels, width, depth, alpha } = options
  const channels = alpha ? 4 : 3
  const bytes = depth === 16 ? 2 : 1
  const rowBytes = width * channels * bytes
  const out = new Uint8Array(rowBytes * rows)
  for (let r = 0; r < rows; r++) {
    const y = from + r
    // the samples of this row, then differenced against the pixel to the left when the predictor is on
    const samples = new Uint16Array(width * channels)
    for (let x = 0; x < width; x++) for (let c = 0; c < channels; c++) samples[x * channels + c] = pixels[(y * width + x) * 4 + c]
    if (predictor) for (let i = samples.length - 1; i >= channels; i--) samples[i] = (samples[i] - samples[i - channels]) & (depth === 16 ? 0xffff : 0xff)
    const o = r * rowBytes
    if (depth === 16) for (let i = 0; i < samples.length; i++) {
      out[o + i * 2] = samples[i] & 255
      out[o + i * 2 + 1] = samples[i] >> 8
    }
    else for (let i = 0; i < samples.length; i++) out[o + i] = samples[i]
  }
  return out
}

export async function encodeTiff(options: TiffOptions): Promise<Uint8Array> {
  const { width, height, depth, alpha } = options
  const channels = alpha ? 4 : 3
  const rowBytes = width * channels * (depth === 16 ? 2 : 1)
  const rowsPerStrip = Math.max(1, Math.min(height, Math.floor(262144 / rowBytes)))
  const predictor = options.compression === 'deflate'
  const strips: Uint8Array[] = []
  for (let y = 0; y < height; y += rowsPerStrip) {
    const raw = rowsOf(options, y, Math.min(rowsPerStrip, height - y), predictor)
    strips.push(options.compression === 'deflate' ? await deflate(raw) : raw)
  }
  const ppi = Math.max(1, Math.round(options.ppi))
  // everything after the 8-byte header: the strips, then what the tags point to, then the directory
  let at = 8
  const stripOffsets: number[] = []
  for (const s of strips) {
    stripOffsets.push(at)
    at += s.length + (s.length & 1)
  }
  const entries: Entry[] = [
    { tag: 256, type: LONG, count: 1, data: u32(width) },
    { tag: 257, type: LONG, count: 1, data: u32(height) },
    { tag: 258, type: SHORT, count: channels, data: shorts(new Array(channels).fill(depth)) },
    { tag: 259, type: SHORT, count: 1, data: u16(options.compression === 'deflate' ? 8 : 1) },
    { tag: 262, type: SHORT, count: 1, data: u16(2) },
    { tag: 273, type: LONG, count: strips.length, data: longs(stripOffsets) },
    { tag: 277, type: SHORT, count: 1, data: u16(channels) },
    { tag: 278, type: LONG, count: 1, data: u32(rowsPerStrip) },
    { tag: 279, type: LONG, count: strips.length, data: longs(strips.map((s) => s.length)) },
    { tag: 282, type: RATIONAL, count: 1, data: new Uint8Array([...u32(ppi), ...u32(1)]) },
    { tag: 283, type: RATIONAL, count: 1, data: new Uint8Array([...u32(ppi), ...u32(1)]) },
    { tag: 284, type: SHORT, count: 1, data: u16(1) },
    { tag: 296, type: SHORT, count: 1, data: u16(2) },
    ...(options.software ? [{ tag: 305, type: ASCII, count: options.software.length + 1, data: new Uint8Array([...new TextEncoder().encode(options.software), 0]) }] : []),
    ...(predictor ? [{ tag: 317, type: SHORT, count: 1, data: u16(2) }] : []),
    // unassociated alpha: the colour is not multiplied by it
    ...(alpha ? [{ tag: 338, type: SHORT, count: 1, data: u16(2) }] : []),
    ...(options.xmp ? [{ tag: 700, type: BYTE, count: new TextEncoder().encode(options.xmp).length, data: new TextEncoder().encode(options.xmp) }] : []),
    ...(options.icc ? [{ tag: 34675, type: UNDEFINED, count: options.icc.length, data: options.icc }] : []),
  ]
  entries.sort((a, b) => a.tag - b.tag)
  // values longer than four bytes are placed after the strips, word-aligned
  const placed: { entry: Entry; offset: number }[] = []
  for (const e of entries) {
    if (e.data.length > 4) {
      placed.push({ entry: e, offset: at })
      at += e.data.length + (e.data.length & 1)
    }
  }
  const ifdAt = at
  const total = ifdAt + 2 + entries.length * 12 + 4
  const out = new Uint8Array(total)
  out.set([0x49, 0x49, 42, 0, ...u32(ifdAt)])
  strips.forEach((s, i) => out.set(s, stripOffsets[i]))
  for (const p of placed) out.set(p.entry.data, p.offset)
  out.set(u16(entries.length), ifdAt)
  entries.forEach((e, i) => {
    const o = ifdAt + 2 + i * 12
    out.set(u16(e.tag), o)
    out.set(u16(e.type), o + 2)
    out.set(u32(e.count), o + 4)
    const where = placed.find((p) => p.entry === e)
    if (where) out.set(u32(where.offset), o + 8)
    else out.set(e.data, o + 8)
  })
  // no further directory
  out.set(u32(0), ifdAt + 2 + entries.length * 12)
  return out
}
