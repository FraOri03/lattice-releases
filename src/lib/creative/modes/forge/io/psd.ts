import { inflate } from '../../../services/pdf/pdfWriter'
import { ByteReader, hasAt, text, Truncated } from './bytes'
import { ImportError, type FormatRef } from './formats'
import { read8bim } from './jpeg'
import { packBitsDecode } from './tiff'

/**
 * PSD and PSB, read flattened (28.12): the composite image every PSD saved
 * with "Maximise compatibility" carries after its layers — greyscale, RGB,
 * indexed or bitmap, 8 or 16 bits — with its profile, resolution and
 * metadata resources. The layers themselves are not imported, and the
 * import says so; reading them is a layer-model translation (blend modes,
 * effects, smart objects) that belongs with 28.3 and 28.13, not here.
 */

export interface DecodedPsd {
  width: number
  height: number
  depth: 8 | 16
  pixels: Uint8ClampedArray | Uint16Array
  icc?: Uint8Array
  xmp?: string
  /** The EXIF block: a TIFF structure. */
  exif?: Uint8Array
  iptc?: Uint8Array
  ppi?: number
  layered: boolean
}

const MODE_NAMES: Record<number, string> = { 0: 'Bitmap', 1: 'Greyscale', 2: 'Indexed', 3: 'RGB', 4: 'CMYK', 7: 'Multichannel', 8: 'Duotone', 9: 'Lab' }

export async function decodePsd(bytes: Uint8Array): Promise<DecodedPsd> {
  const big = bytes[5] === 2
  const format: FormatRef = { id: big ? 'psb' : 'psd' }
  const damaged = (part: string) => new ImportError(format, 'damaged', { part })
  if (!hasAt(bytes, 0, '8BPS')) throw damaged('header')
  const r = new ByteReader(bytes)
  try {
    const channels = r.u16(12)
    const height = r.u32(14)
    const width = r.u32(18)
    const bits = r.u16(22)
    const mode = r.u16(24)
    if (!width || !height || !channels) throw damaged('header')
    if (mode === 4) throw new ImportError(format, 'cmyk')
    if (mode === 9) throw new ImportError(format, 'lab')
    if (![0, 1, 2, 3].includes(mode)) throw new ImportError(format, 'colorMode', { mode: MODE_NAMES[mode] ?? String(mode) })
    if (bits === 32) throw new ImportError(format, 'float')
    if (![1, 8, 16].includes(bits) || (bits === 1) !== (mode === 0)) throw new ImportError(format, 'depth', { bits })

    let at = 26
    const colorModeLength = r.u32(at)
    const colorModeData = r.slice(at + 4, colorModeLength)
    at += 4 + colorModeLength

    const resourcesLength = r.u32(at)
    const resources = read8bim(r.slice(at + 4, resourcesLength))
    at += 4 + resourcesLength

    // the layer and mask section: only how many layers, and whether the composite has transparency
    const sectionLength = big ? r.u64(at) : r.u32(at)
    const sectionStart = at + (big ? 8 : 4)
    let layerCount = 0
    if (sectionLength >= (big ? 10 : 6)) {
      const infoLength = big ? r.u64(sectionStart) : r.u32(sectionStart)
      if (infoLength >= 2) layerCount = r.i16(sectionStart + (big ? 8 : 4))
    }
    at = sectionStart + sectionLength

    const version = resources.get(0x0421)
    if (version && version.length >= 5 && version[4] === 0) throw new ImportError(format, 'noComposite')

    const compression = r.u16(at)
    at += 2
    const rowBytes = Math.ceil((width * bits) / 8)
    const planeBytes = rowBytes * height
    let planes: Uint8Array
    if (compression === 0) {
      planes = r.slice(at, planeBytes * channels)
    } else if (compression === 1) {
      const countSize = big ? 4 : 2
      const rowsTotal = channels * height
      let src = at + rowsTotal * countSize
      planes = new Uint8Array(planeBytes * channels)
      for (let row = 0; row < rowsTotal; row++) {
        const n = big ? r.u32(at + row * 4) : r.u16(at + row * 2)
        planes.set(packBitsDecode(r.slice(src, n), rowBytes), row * rowBytes)
        src += n
      }
    } else if (compression === 2 || compression === 3) {
      let raw: Uint8Array
      try {
        raw = await inflate(bytes.subarray(at))
      } catch {
        throw damaged('image data')
      }
      planes = new Uint8Array(planeBytes * channels)
      planes.set(raw.subarray(0, planes.length))
      if (compression === 3) {
        // deltas along each row: of bytes at 8 bits, of big-endian 16-bit values at 16
        for (let row = 0; row < channels * height; row++) {
          const o = row * rowBytes
          if (bits === 16) {
            for (let x = 1; x < width; x++) {
              const prev = (planes[o + (x - 1) * 2] << 8) | planes[o + (x - 1) * 2 + 1]
              const v = (((planes[o + x * 2] << 8) | planes[o + x * 2 + 1]) + prev) & 0xffff
              planes[o + x * 2] = v >> 8
              planes[o + x * 2 + 1] = v & 0xff
            }
          } else {
            for (let x = 1; x < rowBytes; x++) planes[o + x] = (planes[o + x] + planes[o + x - 1]) & 0xff
          }
        }
      }
    } else {
      throw new ImportError(format, 'compression', { method: `#${compression}` })
    }

    const base = mode === 3 ? 3 : 1
    if (channels < base) throw damaged('channels')
    // a negative layer count: the first channel after the colour is the composite's transparency
    const alpha = layerCount < 0 && channels > base ? base : -1
    const depth: 8 | 16 = bits === 16 ? 16 : 8
    const max = depth === 16 ? 65535 : 255
    const pixels = depth === 16 ? new Uint16Array(width * height * 4) : new Uint8ClampedArray(width * height * 4)
    const sample = (ch: number, i: number) => {
      const o = ch * planeBytes
      if (bits === 16) return (planes[o + i * 2] << 8) | planes[o + i * 2 + 1]
      return planes[o + i]
    }
    const transparentIndex = resources.get(0x0417)
    const clearIndex = transparentIndex && transparentIndex.length >= 2 ? (transparentIndex[0] << 8) | transparentIndex[1] : -1
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i++) {
        const o = i * 4
        if (mode === 0) {
          // bitmap: a set bit is black
          const v = (planes[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1 ? 0 : 255
          pixels[o] = pixels[o + 1] = pixels[o + 2] = v
          pixels[o + 3] = 255
          continue
        }
        if (mode === 2) {
          const k = sample(0, i)
          pixels[o] = colorModeData[k] ?? 0
          pixels[o + 1] = colorModeData[256 + k] ?? 0
          pixels[o + 2] = colorModeData[512 + k] ?? 0
          pixels[o + 3] = k === clearIndex ? 0 : 255
          continue
        }
        if (mode === 1) {
          const g = sample(0, i)
          pixels[o] = pixels[o + 1] = pixels[o + 2] = g
        } else {
          pixels[o] = sample(0, i)
          pixels[o + 1] = sample(1, i)
          pixels[o + 2] = sample(2, i)
        }
        pixels[o + 3] = alpha >= 0 ? sample(alpha, i) : max
      }
    }
    // Photoshop stores a transparent composite matted against white: take the white back out
    if (alpha >= 0) {
      for (let i = 0; i < width * height; i++) {
        const o = i * 4
        const a = pixels[o + 3]
        if (a <= 0 || a >= max) continue
        for (let c = 0; c < 3; c++) {
          const v = (pixels[o + c] - max + a) * max / a
          pixels[o + c] = Math.max(0, Math.min(max, Math.round(v)))
        }
      }
    }

    const res = resources.get(0x03ed)
    let ppi: number | undefined
    if (res && res.length >= 8) {
      const rr = new ByteReader(res)
      const h = rr.u32(0) / 65536
      const unit = rr.u16(4)
      ppi = Math.round(unit === 2 ? h * 2.54 : h) || undefined
    }
    const xmpBytes = resources.get(0x0424)
    return {
      width,
      height,
      depth,
      pixels,
      ...(resources.get(0x040f) ? { icc: resources.get(0x040f) } : {}),
      ...(xmpBytes ? { xmp: text(xmpBytes) } : {}),
      ...(resources.get(0x0422) ? { exif: resources.get(0x0422) } : {}),
      ...(resources.get(0x0404) ? { iptc: resources.get(0x0404) } : {}),
      ...(ppi ? { ppi } : {}),
      layered: layerCount !== 0,
    }
  } catch (e) {
    if (e instanceof Truncated) throw damaged('image data')
    throw e
  }
}
