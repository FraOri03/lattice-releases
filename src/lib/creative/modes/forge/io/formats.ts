import { hasAt, latin1 } from './bytes'

/**
 * What a file is (28.12), decided by its bytes and, where the bytes cannot
 * tell — a TIFF-shaped camera raw file — by its name; and the ways opening
 * one can fail or need saying, as data the interface puts in words.
 *
 * A refusal always names the format (#170: "never a generic error"): the
 * reason is a key, the format a reference the catalogue turns into "Canon
 * CR3 raw file" or "OpenEXR image" in the reader's language.
 */

export type FormatId =
  | 'jpeg'
  | 'png'
  | 'tiff'
  | 'bigtiff'
  | 'psd'
  | 'psb'
  | 'webp'
  | 'avif'
  | 'heif'
  | 'gif'
  | 'bmp'
  | 'ico'
  | 'jxl'
  | 'jp2'
  | 'exr'
  | 'hdr'
  | 'svg'
  | 'pdf'
  | 'eps'
  | 'ai'
  | 'raw'
  | 'unknown'

/** Camera raw families by extension: the maker and the format's own name, neither translated. */
export const RAW_FORMATS: Readonly<Record<string, { maker: string; name: string }>> = {
  dng: { maker: 'Adobe', name: 'DNG' },
  cr2: { maker: 'Canon', name: 'CR2' },
  cr3: { maker: 'Canon', name: 'CR3' },
  crw: { maker: 'Canon', name: 'CRW' },
  nef: { maker: 'Nikon', name: 'NEF' },
  nrw: { maker: 'Nikon', name: 'NRW' },
  arw: { maker: 'Sony', name: 'ARW' },
  sr2: { maker: 'Sony', name: 'SR2' },
  srf: { maker: 'Sony', name: 'SRF' },
  orf: { maker: 'Olympus', name: 'ORF' },
  rw2: { maker: 'Panasonic', name: 'RW2' },
  raw: { maker: 'Panasonic', name: 'RAW' },
  rwl: { maker: 'Leica', name: 'RWL' },
  pef: { maker: 'Pentax', name: 'PEF' },
  ptx: { maker: 'Pentax', name: 'PTX' },
  srw: { maker: 'Samsung', name: 'SRW' },
  raf: { maker: 'Fujifilm', name: 'RAF' },
  erf: { maker: 'Epson', name: 'ERF' },
  '3fr': { maker: 'Hasselblad', name: '3FR' },
  fff: { maker: 'Hasselblad', name: 'FFF' },
  iiq: { maker: 'Phase One', name: 'IIQ' },
  mos: { maker: 'Leaf', name: 'MOS' },
  mrw: { maker: 'Minolta', name: 'MRW' },
  x3f: { maker: 'Sigma', name: 'X3F' },
  dcr: { maker: 'Kodak', name: 'DCR' },
  kdc: { maker: 'Kodak', name: 'KDC' },
  mef: { maker: 'Mamiya', name: 'MEF' },
}

/** A format as a refusal or a note names it: a family, and which raw format when it is one. */
export interface FormatRef {
  id: FormatId
  /** A key of `RAW_FORMATS`, for a camera raw file. */
  raw?: string
}

export type RefusalReason =
  | 'empty'
  | 'unknown'
  | 'vector'
  | 'hdr'
  | 'rawNoPreview'
  | 'noDecoder'
  | 'cmyk'
  | 'lab'
  | 'colorMode'
  | 'depth'
  | 'float'
  | 'compression'
  | 'noComposite'
  | 'damaged'
  | 'tooLarge'
  /** A variant of a format Forge reads, which it does not (BigTIFF): `variant`. */
  | 'variant'

/** Why a file was not opened: its format, a reason, and what the sentence needs. */
export class ImportError extends Error {
  constructor(
    readonly format: FormatRef,
    readonly reason: RefusalReason,
    readonly values: Readonly<Record<string, string | number>> = {},
  ) {
    super(`${format.raw ?? format.id}: ${reason}${Object.keys(values).length ? ` ${JSON.stringify(values)}` : ''}`)
    this.name = 'ImportError'
  }
}

export type NoteKind =
  /** A raw file opened as its embedded preview: `width`, `height`. */
  | 'rawPreview'
  /** Converted from another RGB profile: `from`, `to` (a working space id). */
  | 'converted'
  /** The browser converted it (a CMYK JPEG, a profile Forge could not read): `to`. */
  | 'browserConverted'
  /** More than 8 bits in the file, 8 handed over by the browser: `bits`. */
  | 'reducedDepth'
  | 'firstFrame'
  /** `pages`: how many full-size pages the TIFF has. */
  | 'firstPage'
  /** A layered file (a PSD, a Photoshop TIFF): its flattened image, without the layers. */
  | 'flattened'
  | 'gammaIgnored'
  /** A profile that could not be read; the values were taken as sRGB: `name`. */
  | 'unknownProfile'
  | 'extraChannels'
  /** The camera maker's private notes were not kept. */
  | 'makerNote'

export interface ImportNote {
  kind: NoteKind
  values?: Readonly<Record<string, string | number>>
}

/** The extension of a file name, lower case, without the dot. */
export function extensionOf(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name)
  return m ? m[1].toLowerCase() : ''
}

/**
 * What the bytes say a file is. A TIFF whose name is a camera raw extension
 * is that raw format (most raw formats are TIFF-shaped); the decoder may
 * still find a DNG or a sensor-data TIFF under a plain `.tif` name.
 */
export function sniff(bytes: Uint8Array, name = ''): FormatRef {
  const ext = extensionOf(name)
  const rawByName = RAW_FORMATS[ext] ? ext : undefined
  if (hasAt(bytes, 0, [0xff, 0xd8, 0xff])) return { id: 'jpeg' }
  if (hasAt(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { id: 'png' }
  if (hasAt(bytes, 0, 'GIF87a') || hasAt(bytes, 0, 'GIF89a')) return { id: 'gif' }
  if (hasAt(bytes, 0, 'RIFF') && hasAt(bytes, 8, 'WEBP')) return { id: 'webp' }
  if (hasAt(bytes, 0, '8BPS')) return { id: bytes[5] === 2 ? 'psb' : 'psd' }
  // camera raw files with their own signatures
  if (hasAt(bytes, 0, 'FUJIFILMCCD-RAW')) return { id: 'raw', raw: 'raf' }
  if (hasAt(bytes, 0, [0x00, 0x4d, 0x52, 0x4d])) return { id: 'raw', raw: 'mrw' }
  if (hasAt(bytes, 0, 'FOVb')) return { id: 'raw', raw: 'x3f' }
  if (hasAt(bytes, 0, 'II') && hasAt(bytes, 6, 'HEAPCCDR')) return { id: 'raw', raw: 'crw' }
  if (hasAt(bytes, 0, 'IIRO') || hasAt(bytes, 0, 'IIRS') || hasAt(bytes, 0, 'MMOR')) return { id: 'raw', raw: 'orf' }
  if (hasAt(bytes, 0, [0x49, 0x49, 0x55, 0x00])) return { id: 'raw', raw: rawByName === 'rwl' || rawByName === 'raw' ? rawByName : 'rw2' }
  if (hasAt(bytes, 0, [0x49, 0x49, 0x2a, 0x00]) || hasAt(bytes, 0, [0x4d, 0x4d, 0x00, 0x2a])) {
    if (hasAt(bytes, 8, 'CR') && bytes[10] === 2) return { id: 'raw', raw: 'cr2' }
    return rawByName ? { id: 'raw', raw: rawByName } : { id: 'tiff' }
  }
  if (hasAt(bytes, 0, [0x49, 0x49, 0x2b, 0x00]) || hasAt(bytes, 0, [0x4d, 0x4d, 0x00, 0x2b])) return { id: 'bigtiff' }
  if (hasAt(bytes, 4, 'ftyp')) {
    const size = Math.min(bytes.length, ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0)
    const brands: string[] = []
    for (let at = 8; at + 4 <= size; at += 4) if (at !== 12) brands.push(latin1(bytes.subarray(at, at + 4)))
    if (brands.includes('crx ')) return { id: 'raw', raw: 'cr3' }
    if (brands.includes('avif') || brands.includes('avis')) return { id: 'avif' }
    if (brands.some((b) => ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'mif2'].includes(b))) return { id: 'heif' }
    if (brands.includes('jxl ')) return { id: 'jxl' }
    return { id: 'unknown' }
  }
  if (hasAt(bytes, 0, [0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20]) || hasAt(bytes, 0, [0xff, 0x0a])) return { id: 'jxl' }
  if (hasAt(bytes, 0, [0x00, 0x00, 0x00, 0x0c, 0x6a, 0x50, 0x20, 0x20]) || hasAt(bytes, 0, [0xff, 0x4f, 0xff, 0x51])) return { id: 'jp2' }
  if (hasAt(bytes, 0, [0x76, 0x2f, 0x31, 0x01])) return { id: 'exr' }
  if (hasAt(bytes, 0, '#?RADIANCE') || hasAt(bytes, 0, '#?RGBE')) return { id: 'hdr' }
  if (hasAt(bytes, 0, '%PDF')) return { id: ext === 'ai' ? 'ai' : 'pdf' }
  if (hasAt(bytes, 0, '%!PS') || hasAt(bytes, 0, [0xc5, 0xd0, 0xd3, 0xc6])) return { id: 'eps' }
  if (hasAt(bytes, 0, 'BM') && [12, 40, 52, 56, 64, 108, 124].includes(bytes[14] | (bytes[15] << 8))) return { id: 'bmp' }
  if (hasAt(bytes, 0, [0x00, 0x00, 0x01, 0x00]) && bytes[4] + (bytes[5] << 8) > 0) return { id: 'ico' }
  const head = latin1(bytes.subarray(0, 1024)).trimStart()
  if ((head.startsWith('<?xml') || head.startsWith('<svg') || head.startsWith('<!DOCTYPE svg')) && head.includes('<svg')) return { id: 'svg' }
  if (rawByName) return { id: 'raw', raw: rawByName }
  return { id: 'unknown' }
}

/** The MIME type a browser decoder is handed for a format it reads. */
export function mimeOf(id: FormatId): string {
  switch (id) {
    case 'jpeg':
    case 'raw':
      return 'image/jpeg'
    case 'png':
      return 'image/png'
    case 'gif':
      return 'image/gif'
    case 'webp':
      return 'image/webp'
    case 'avif':
      return 'image/avif'
    case 'heif':
      return 'image/heif'
    case 'bmp':
      return 'image/bmp'
    case 'ico':
      return 'image/x-icon'
    case 'jxl':
      return 'image/jxl'
    case 'jp2':
      return 'image/jp2'
    case 'tiff':
      return 'image/tiff'
    default:
      return 'application/octet-stream'
  }
}

/** The file picker's filter: everything Forge opens or names when refusing. */
export const IMPORT_ACCEPT = [
  'image/*',
  '.psd',
  '.psb',
  '.tif',
  '.tiff',
  '.heic',
  '.heif',
  '.avif',
  '.jxl',
  '.exr',
  '.hdr',
  ...Object.keys(RAW_FORMATS).map((e) => `.${e}`),
].join(',')
