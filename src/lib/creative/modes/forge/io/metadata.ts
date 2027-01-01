import type { ForgeMetadata } from '../model/types'
import { fromBase64, text, toBase64 } from './bytes'
import { asciiEntry, entryFrom, longEntry, shortEntry, T, TiffFile, typeSize, writeTiffStructure, type Ifd, type WriteEntry, type WriteTree } from './tiffIfd'

/**
 * A photograph's metadata (28.12): EXIF, IPTC and XMP read on import into the
 * fields the Document panel shows, the blocks kept as read so an export can
 * write them back, and what each export policy writes.
 *
 * ## What is kept, and what is not
 *
 * EXIF is kept as a TIFF structure Forge rewrites on import: IFD0's
 * descriptive tags, the EXIF, GPS and interoperability directories — and not
 * the thumbnail (IFD1), which would show the picture as it was, nor the
 * maker's private notes (MakerNote), which break when moved and can hold the
 * camera's serial number. XMP is kept as its packet. IPTC is read into the
 * fields and not kept: an export writes those fields as XMP, which carries
 * the same IPTC Core properties, so the two can never disagree.
 */

export interface DirRef {
  file: TiffFile
  ifd: Ifd
}

/** Where an image's EXIF is: IFD0, and the EXIF and GPS directories — possibly in different blocks (a CR3's). */
export interface ExifSource {
  ifd0: DirRef | null
  exif: DirRef | null
  gps: DirRef | null
}

export type MetadataPolicy = 'none' | 'copyright' | 'allButLocation' | 'all'
export const METADATA_POLICIES: readonly MetadataPolicy[] = ['none', 'copyright', 'allButLocation', 'all']
/** Stated in the export dialogue, and in `docs/architecture/forge.md`. */
export const DEFAULT_METADATA_POLICY: MetadataPolicy = 'copyright'

export function emptyMetadata(): ForgeMetadata {
  return { title: '', creator: '', copyright: '', description: '', keywords: [] }
}

/** EXIF in a TIFF structure, as a JPEG's APP1 or a PNG's eXIf holds it. */
export function exifSourceOf(block: Uint8Array): ExifSource | null {
  try {
    const file = new TiffFile(block)
    const ifd0 = file.chain(1)[0]
    if (!ifd0) return null
    const exif = file.child(ifd0, 34665)
    const gps = file.child(ifd0, 34853)
    return { ifd0: { file, ifd: ifd0 }, exif: exif ? { file, ifd: exif } : null, gps: gps ? { file, ifd: gps } : null }
  } catch {
    return null
  }
}

/** A TIFF image's own IFD0 is its EXIF IFD0. */
export function exifSourceOfTiff(file: TiffFile, ifd: Ifd): ExifSource {
  const exif = file.child(ifd, 34665)
  const gps = file.child(ifd, 34853)
  return { ifd0: { file, ifd }, exif: exif ? { file, ifd: exif } : null, gps: gps ? { file, ifd: gps } : null }
}

/* ------------------------------------------------------------------ */
/* EXIF                                                                */
/* ------------------------------------------------------------------ */

/** IFD0's descriptive tags — what is kept of IFD0; its image-structure tags describe the file it came from. */
const IFD0_KEPT = new Set([269, 270, 271, 272, 305, 306, 315, 316, 33432])
/** Rewritten on export from the document: pixel size, colour space, the interoperability pointer. */
const EXIF_REWRITTEN = new Set([37500, 40961, 40962, 40963, 40965])

function swapped(e: WriteEntry, toLittle: boolean, fromLittle: boolean): WriteEntry {
  if (toLittle === fromLittle) return e
  const size = typeSize(e.type)
  const unit = e.type === T.RATIONAL || e.type === T.SRATIONAL ? 4 : size
  if (unit <= 1) return e
  const data = e.data.slice()
  for (let i = 0; i + unit <= data.length; i += unit) data.subarray(i, i + unit).reverse()
  return { ...e, data }
}

function entriesOf(ref: DirRef | null, keep: (tag: number) => boolean, little: boolean): WriteEntry[] {
  if (!ref) return []
  const out: WriteEntry[] = []
  for (const e of ref.ifd.entries.values()) if (keep(e.tag)) out.push(swapped(entryFrom(ref.file, e), little, ref.file.little))
  return out
}

/** The EXIF Forge keeps, as a TIFF structure; null when there is nothing worth keeping. */
export function keptExif(source: ExifSource): { block: Uint8Array | null; makerNote: boolean } {
  const little = (source.ifd0 ?? source.exif ?? source.gps)?.file.little ?? true
  const interopRef = source.exif ? source.exif.file.child(source.exif.ifd, 40965) : null
  const tree: WriteTree = {
    little,
    ifd0: entriesOf(source.ifd0, (t) => IFD0_KEPT.has(t), little),
    exif: entriesOf(source.exif, (t) => !EXIF_REWRITTEN.has(t), little),
    gps: entriesOf(source.gps, () => true, little),
    interop: entriesOf(interopRef && source.exif ? { file: source.exif.file, ifd: interopRef } : null, () => true, little),
  }
  const makerNote = !!source.exif?.ifd.entries.has(37500)
  if (!tree.ifd0.length && !tree.exif.length && !tree.gps.length) return { block: null, makerNote }
  return { block: writeTiffStructure(tree), makerNote }
}

function rationals(ref: DirRef, tag: number): number[] | undefined {
  return ref.file.getAll(ref.ifd, tag)
}

function gpsDegrees(v: number[] | undefined, ref: string | undefined): number | undefined {
  if (!v || v.length < 1) return undefined
  const d = (v[0] ?? 0) + (v[1] ?? 0) / 60 + (v[2] ?? 0) / 3600
  if (!Number.isFinite(d)) return undefined
  return ref === 'S' || ref === 'W' ? -d : d
}

const exifDate = (s: string | undefined) => {
  const m = s && /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s)
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : undefined
}

/** The fields EXIF holds. */
function exifFields(source: ExifSource): Partial<ForgeMetadata> {
  const out: Partial<ForgeMetadata> = {}
  const i0 = source.ifd0
  if (i0) {
    const s = (tag: number) => i0.file.getStr(i0.ifd, tag)?.trim()
    const make = s(271)
    const model = s(272)
    if (make || model) out.camera = model && make && model.toLowerCase().startsWith(make.toLowerCase().split(' ')[0]) ? model : [make, model].filter(Boolean).join(' ')
    if (s(305)) out.software = s(305)
    if (s(270)) out.description = s(270)
    if (s(315)) out.creator = s(315)
    if (s(33432)) out.copyright = s(33432)
    const taken = exifDate(s(306))
    if (taken) out.taken = taken
  }
  const ex = source.exif
  if (ex) {
    const n = (tag: number) => ex.file.get(ex.ifd, tag)
    const exposure: NonNullable<ForgeMetadata['exposure']> = {}
    if (n(33434)) exposure.time = n(33434)
    if (n(33437)) exposure.fNumber = n(33437)
    if (n(34855)) exposure.iso = n(34855)
    if (n(37386)) exposure.focalLength = n(37386)
    if (Object.keys(exposure).length) out.exposure = exposure
    const lens = ex.file.getStr(ex.ifd, 42036)?.trim()
    if (lens) out.lens = lens
    const taken = exifDate(ex.file.getStr(ex.ifd, 36867))
    if (taken) out.taken = taken
  }
  const g = source.gps
  if (g) {
    const lat = gpsDegrees(rationals(g, 2), g.file.getStr(g.ifd, 1))
    const lon = gpsDegrees(rationals(g, 4), g.file.getStr(g.ifd, 3))
    if (lat !== undefined && lon !== undefined && (lat !== 0 || lon !== 0)) {
      const alt = g.file.get(g.ifd, 6)
      out.location = { lat, lon, ...(alt !== undefined ? { alt: g.file.get(g.ifd, 5) === 1 ? -alt : alt } : {}) }
    }
  }
  return out
}

/* ------------------------------------------------------------------ */
/* IPTC                                                                */
/* ------------------------------------------------------------------ */

export function iptcFields(bytes: Uint8Array): Partial<ForgeMetadata> {
  const raw: Record<string, Uint8Array[]> = {}
  let utf8 = false
  let at = 0
  while (at + 5 <= bytes.length && bytes[at] === 0x1c) {
    const record = bytes[at + 1]
    const dataset = bytes[at + 2]
    let size = (bytes[at + 3] << 8) | bytes[at + 4]
    at += 5
    if (size & 0x8000) {
      // an extended length: its own length in bytes, then the length
      const n = size & 0x7fff
      size = 0
      for (let i = 0; i < n; i++) size = size * 256 + bytes[at + i]
      at += n
    }
    if (at + size > bytes.length) break
    const value = bytes.subarray(at, at + size)
    at += size
    if (record === 1 && dataset === 90 && value[0] === 0x1b && value[1] === 0x25 && value[2] === 0x47) utf8 = true
    if (record === 2) (raw[dataset] ??= []).push(value)
  }
  const s = (d: number) => {
    const v = raw[d]?.[0]
    if (!v) return undefined
    return (utf8 ? new TextDecoder('utf-8').decode(v) : text(v)).trim() || undefined
  }
  const out: Partial<ForgeMetadata> = {}
  if (s(5)) out.title = s(5)
  if (s(80)) out.creator = raw[80].map((v) => (utf8 ? new TextDecoder('utf-8').decode(v) : text(v)).trim()).filter(Boolean).join('; ')
  if (s(116)) out.copyright = s(116)
  if (s(120)) out.description = s(120)
  if (raw[25]?.length) out.keywords = raw[25].map((v) => (utf8 ? new TextDecoder('utf-8').decode(v) : text(v)).trim()).filter(Boolean)
  return out
}

/* ------------------------------------------------------------------ */
/* XMP                                                                 */
/* ------------------------------------------------------------------ */

export function xmlUnescape(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e: string) => {
    const k = e.toLowerCase()
    if (k === 'amp') return '&'
    if (k === 'lt') return '<'
    if (k === 'gt') return '>'
    if (k === 'quot') return '"'
    if (k === 'apos') return "'"
    const code = k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10)
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m
  })
}

export function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A property's values: an Alt's default (or first), a Seq's or Bag's items, or a simple value; element or attribute form. */
export function xmpValues(packet: string, qname: string): string[] {
  const q = reEscape(qname)
  const el = new RegExp(`<${q}(?:\\s[^>]*)?>([\\s\\S]*?)</${q}>`).exec(packet)
  if (el) {
    const body = el[1]
    const items: { lang: string | null; value: string }[] = []
    const li = /<rdf:li(\s[^>]*)?>([\s\S]*?)<\/rdf:li>/g
    for (let m = li.exec(body); m; m = li.exec(body)) {
      const lang = m[1] ? /xml:lang\s*=\s*["']([^"']*)["']/.exec(m[1])?.[1] ?? null : null
      items.push({ lang, value: xmlUnescape(m[2].replace(/<[^>]+>/g, '')).trim() })
    }
    if (items.length) {
      if (/<rdf:Alt/.test(body)) {
        const preferred = items.find((i) => i.lang === 'x-default') ?? items[0]
        return preferred.value ? [preferred.value] : []
      }
      return items.map((i) => i.value).filter(Boolean)
    }
    const plain = xmlUnescape(body.replace(/<[^>]+>/g, '')).trim()
    return plain ? [plain] : []
  }
  const attr = new RegExp(`\\s${q}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(packet)
  if (attr) {
    const v = xmlUnescape(attr[1] ?? attr[2] ?? '').trim()
    return v ? [v] : []
  }
  return []
}

/** XMP's coordinate form: "45,30.1234N" or "45,30,7.4N". */
function xmpCoordinate(v: string | undefined): number | undefined {
  const m = v && /^\s*(\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?))?(?:,(\d+(?:\.\d+)?))?\s*([NSEW])\s*$/i.exec(v)
  if (!m) return undefined
  const d = parseFloat(m[1]) + (m[2] ? parseFloat(m[2]) / 60 : 0) + (m[3] ? parseFloat(m[3]) / 3600 : 0)
  return /[SW]/i.test(m[4]) ? -d : d
}

function xmpFields(packet: string): Partial<ForgeMetadata> {
  const one = (q: string) => xmpValues(packet, q)[0]
  const out: Partial<ForgeMetadata> = {}
  if (one('dc:title')) out.title = one('dc:title')
  const creators = xmpValues(packet, 'dc:creator')
  if (creators.length) out.creator = creators.join('; ')
  if (one('dc:rights')) out.copyright = one('dc:rights')
  if (one('dc:description')) out.description = one('dc:description')
  const subject = xmpValues(packet, 'dc:subject')
  if (subject.length) out.keywords = subject
  const lens = one('exifEX:LensModel') ?? one('aux:Lens')
  if (lens) out.lens = lens
  const tool = one('xmp:CreatorTool')
  if (tool) out.software = tool
  const taken = one('exif:DateTimeOriginal') ?? one('photoshop:DateCreated')
  if (taken && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(taken)) out.taken = taken.slice(0, 19)
  const lat = xmpCoordinate(one('exif:GPSLatitude'))
  const lon = xmpCoordinate(one('exif:GPSLongitude'))
  if (lat !== undefined && lon !== undefined) out.location = { lat, lon }
  return out
}

/* ------------------------------------------------------------------ */
/* Reading, all of it                                                  */
/* ------------------------------------------------------------------ */

export interface MetadataSources {
  exif?: ExifSource | null
  xmp?: string
  iptc?: Uint8Array
  /** A PNG's text chunks. */
  text?: Readonly<Record<string, string>>
}

/**
 * What an imported file says about itself. Where two blocks disagree, XMP
 * wins over IPTC over EXIF — the order the Metadata Working Group's
 * guidelines give for the fields they share.
 */
export function readMetadata(sources: MetadataSources): { metadata: ForgeMetadata; makerNote: boolean } {
  const m = emptyMetadata()
  let makerNote = false
  const layers: Partial<ForgeMetadata>[] = []
  if (sources.text) {
    const t = sources.text
    layers.push({
      ...(t.Title ? { title: t.Title } : {}),
      ...(t.Author ? { creator: t.Author } : {}),
      ...(t.Copyright ? { copyright: t.Copyright } : {}),
      ...(t.Description ? { description: t.Description } : {}),
      ...(t.Software ? { software: t.Software } : {}),
    })
  }
  if (sources.exif) {
    layers.push(exifFields(sources.exif))
    const kept = keptExif(sources.exif)
    makerNote = kept.makerNote
    if (kept.block) m.exif = toBase64(kept.block)
  }
  if (sources.iptc) layers.push(iptcFields(sources.iptc))
  if (sources.xmp && /<x:xmpmeta|<rdf:RDF/.test(sources.xmp)) {
    layers.push(xmpFields(sources.xmp))
    m.xmp = sources.xmp
  }
  for (const layer of layers) Object.assign(m, Object.fromEntries(Object.entries(layer).filter(([, v]) => v !== undefined && v !== '')))
  return { metadata: m, makerNote }
}

/* ------------------------------------------------------------------ */
/* Writing, by policy                                                  */
/* ------------------------------------------------------------------ */

export interface ExportContext {
  width: number
  height: number
  ppi: number
  /** The colour space the file is in: sRGB says so in EXIF's ColorSpace; any other is "uncalibrated", and the profile says the rest. */
  space: 'srgb' | 'display-p3' | 'adobe-rgb' | 'prophoto'
}

const PROPERTIES_WRITTEN = ['dc:title', 'dc:creator', 'dc:rights', 'dc:description', 'dc:subject']
/** Facts about the original file that the export's pixels no longer match. */
const PROPERTIES_STALE = ['tiff:Orientation', 'tiff:ImageWidth', 'tiff:ImageLength', 'exif:PixelXDimension', 'exif:PixelYDimension', 'tiff:XResolution', 'tiff:YResolution', 'tiff:ResolutionUnit', 'photoshop:ICCProfile', 'photoshop:ColorMode']
const LOCATION = /^(?:exif:GPS\w+|photoshop:(?:City|State|Country)|Iptc4xmpCore:(?:Location|CountryCode)|Iptc4xmpExt:Location(?:Shown|Created))$/

function removeProperty(body: string, qname: string): string {
  const q = reEscape(qname)
  return body
    .replace(new RegExp(`\\s*<${q}(?:\\s[^>]*)?>[\\s\\S]*?</${q}>`, 'g'), '')
    .replace(new RegExp(`\\s*<${q}(?:\\s[^>]*)?/>`, 'g'), '')
    .replace(new RegExp(`\\s${q}\\s*=\\s*(?:"[^"]*"|'[^']*')`, 'g'), '')
}

/** The original packet's descriptions, without what the export rewrites (and, asked, the location). */
function carriedDescriptions(packet: string, withLocation: boolean): string {
  const inner = /<rdf:RDF(?:\s[^>]*)?>([\s\S]*)<\/rdf:RDF>/.exec(packet)?.[1]
  if (!inner) return ''
  let body = inner
  for (const q of [...PROPERTIES_WRITTEN, ...PROPERTIES_STALE]) body = removeProperty(body, q)
  if (!withLocation) {
    const names = new Set<string>()
    for (const m of body.matchAll(/<\/?([A-Za-z][\w-]*:[\w-]+)|\s([A-Za-z][\w-]*:[\w-]+)\s*=/g)) {
      const name = m[1] ?? m[2]
      if (name && LOCATION.test(name)) names.add(name)
    }
    for (const q of names) body = removeProperty(body, q)
  }
  return body.trim()
}

function xmpPacket(fields: ForgeMetadata, carried: string): string {
  const alt = (v: string) => `<rdf:Alt><rdf:li xml:lang="x-default">${xmlEscape(v)}</rdf:li></rdf:Alt>`
  const props: string[] = []
  if (fields.title) props.push(`<dc:title>${alt(fields.title)}</dc:title>`)
  const creators = fields.creator.split(';').map((s) => s.trim()).filter(Boolean)
  if (creators.length) props.push(`<dc:creator><rdf:Seq>${creators.map((c) => `<rdf:li>${xmlEscape(c)}</rdf:li>`).join('')}</rdf:Seq></dc:creator>`)
  if (fields.copyright) props.push(`<dc:rights>${alt(fields.copyright)}</dc:rights>`)
  if (fields.description) props.push(`<dc:description>${alt(fields.description)}</dc:description>`)
  if (fields.keywords.length) props.push(`<dc:subject><rdf:Bag>${fields.keywords.map((k) => `<rdf:li>${xmlEscape(k)}</rdf:li>`).join('')}</rdf:Bag></dc:subject>`)
  if (!props.length && !carried) return ''
  const own = props.length ? `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">${props.join('')}</rdf:Description>` : ''
  return (
    '<?xpacket begin="\u{FEFF}" id="W5M0MpCehiHzreSzNTczkc9d"?>' +
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    own +
    carried +
    '</rdf:RDF></x:xmpmeta><?xpacket end="w"?>'
  )
}

function rationalEntry(tag: number, value: number, little: boolean): WriteEntry {
  const data = new Uint8Array(8)
  const view = new DataView(data.buffer)
  view.setUint32(0, Math.round(value * 100), little)
  view.setUint32(4, 100, little)
  return { tag, type: T.RATIONAL, count: 1, data }
}

/**
 * What an export writes under a policy: an EXIF block (a TIFF structure) and
 * an XMP packet, either null when there is nothing to write. The pixels are
 * the document's — upright, at its size, in its space — so orientation,
 * dimensions, resolution and colour space are rewritten, never copied.
 */
export function exportMetadata(meta: ForgeMetadata | undefined, policy: MetadataPolicy, ctx: ExportContext): { exif: Uint8Array | null; xmp: string | null } {
  if (policy === 'none') return { exif: null, xmp: null }
  const m = meta ?? emptyMetadata()
  const little = true
  const own: WriteEntry[] = []
  if (m.description) own.push(asciiEntry(270, m.description))
  if (m.creator) own.push(asciiEntry(315, m.creator))
  if (m.copyright) own.push(asciiEntry(33432, m.copyright))
  if (policy === 'copyright') {
    const exif = own.length ? writeTiffStructure({ little, ifd0: own, exif: [], gps: [], interop: [] }) : null
    const xmp = xmpPacket({ ...emptyMetadata(), title: m.title, creator: m.creator, copyright: m.copyright, description: m.description }, '')
    return { exif, xmp: xmp || null }
  }
  const withLocation = policy === 'all'
  let tree: WriteTree = { little, ifd0: [], exif: [], gps: [], interop: [] }
  const block = m.exif ? fromBase64(m.exif) : null
  const source = block ? exifSourceOf(block) : null
  if (source) {
    const l = source.ifd0?.file.little ?? little
    const interop = source.exif ? source.exif.file.child(source.exif.ifd, 40965) : null
    tree = {
      little: l,
      ifd0: entriesOf(source.ifd0, (t) => IFD0_KEPT.has(t) && t !== 270 && t !== 315 && t !== 33432, l),
      exif: entriesOf(source.exif, (t) => !EXIF_REWRITTEN.has(t), l),
      gps: withLocation ? entriesOf(source.gps, () => true, l) : [],
      interop: interop && source.exif ? entriesOf({ file: source.exif.file, ifd: interop }, () => true, l) : [],
    }
  }
  const l = tree.little
  tree.ifd0.push(...own.map((e) => e), shortEntry(274, 1, l), rationalEntry(282, ctx.ppi, l), rationalEntry(283, ctx.ppi, l), shortEntry(296, 2, l))
  tree.exif.push(shortEntry(40961, ctx.space === 'srgb' ? 1 : 0xffff, l), longEntry(40962, ctx.width, l), longEntry(40963, ctx.height, l))
  const exif = writeTiffStructure(tree)
  const carried = m.xmp ? carriedDescriptions(m.xmp, withLocation) : ''
  const xmp = xmpPacket(m, carried)
  return { exif, xmp: xmp || null }
}
