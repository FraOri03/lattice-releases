import { name, PdfWriter, ref, type PdfValue } from './pdfWriter'

/**
 * Fonts in a PDF (26.12): a TrueType face embedded — whole or cut to the
 * glyphs used — as a CID font addressed by glyph id, with a ToUnicode map so
 * the text can be selected, searched and read aloud.
 *
 * Embedding is the font's licence's to allow: its OS/2 table says (`fsType`).
 * A face that forbids embedding (restricted licence, or bitmap only) is not
 * embedded; the caller draws its text as outlines and says so.
 */

export interface FontTables {
  unitsPerEm: number
  ascent: number
  descent: number
  bbox: [number, number, number, number]
  /** Advance width per glyph id, font units. */
  advances: number[]
  postscriptName: string
  embedding: FontEmbedding
  /** PostScript outlines (a `CFF ` table) rather than TrueType ones. */
  cff: boolean
}

export interface FontEmbedding {
  /** The OS/2 `fsType` bits, 0 when the table has none. */
  fsType: number
  /** May the face be embedded at all? */
  embeddable: boolean
  /** May it be cut to the glyphs used? */
  subsettable: boolean
}

function tableDirectory(view: DataView): Map<string, { offset: number; length: number }> {
  const out = new Map<string, { offset: number; length: number }>()
  const count = view.getUint16(4)
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 16
    const tag = String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3))
    out.set(tag, { offset: view.getUint32(at + 8), length: view.getUint32(at + 12) })
  }
  return out
}

/**
 * What the font says about embedding (OS/2 `fsType`): bit 1 restricted
 * licence — no embedding; bit 9 bitmap only — no outline embedding; bit 8 no
 * subsetting. Installable (0), print-and-preview (bit 2) and editable (bit 3)
 * all allow a PDF to carry the face.
 */
export function embeddingOf(fsType: number): FontEmbedding {
  const restricted = (fsType & 0x000f) === 0x0002
  const bitmapOnly = (fsType & 0x0200) !== 0
  return { fsType, embeddable: !restricted && !bitmapOnly, subsettable: (fsType & 0x0100) === 0 }
}

/** One table of a face, as its bytes. */
function fontTable(bytes: Uint8Array, tag: string): Uint8Array | null {
  const at = tableDirectory(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)).get(tag)
  return at ? bytes.subarray(at.offset, at.offset + at.length) : null
}

/** The tables a PDF needs from a TrueType or OpenType face. */
export function readFontTables(bytes: Uint8Array): FontTables {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const dir = tableDirectory(view)
  const head = dir.get('head')
  const hhea = dir.get('hhea')
  const hmtx = dir.get('hmtx')
  const maxp = dir.get('maxp')
  if (!head || !hhea || !maxp) throw new Error('not a font this export can embed')
  const unitsPerEm = view.getUint16(head.offset + 18) || 1000
  const bbox: [number, number, number, number] = [view.getInt16(head.offset + 36), view.getInt16(head.offset + 38), view.getInt16(head.offset + 40), view.getInt16(head.offset + 42)]
  const ascent = view.getInt16(hhea.offset + 4)
  const descent = view.getInt16(hhea.offset + 6)
  const metrics = view.getUint16(hhea.offset + 34)
  const glyphs = view.getUint16(maxp.offset + 4)
  const advances: number[] = []
  if (hmtx) {
    let last = 0
    for (let g = 0; g < glyphs; g++) {
      if (g < metrics) last = view.getUint16(hmtx.offset + g * 4)
      advances.push(last)
    }
  }
  const os2 = dir.get('OS/2')
  const fsType = os2 && os2.length >= 10 ? view.getUint16(os2.offset + 8) : 0
  return { unitsPerEm, ascent, descent, bbox, advances, postscriptName: readPostscriptName(view, dir) ?? 'Font', embedding: embeddingOf(fsType), cff: dir.has('CFF ') }
}

function readPostscriptName(view: DataView, dir: Map<string, { offset: number; length: number }>): string | null {
  const t = dir.get('name')
  if (!t) return null
  const count = view.getUint16(t.offset + 2)
  const strings = t.offset + view.getUint16(t.offset + 4)
  for (let i = 0; i < count; i++) {
    const r = t.offset + 6 + i * 12
    const platform = view.getUint16(r)
    const nameId = view.getUint16(r + 6)
    if (nameId !== 6) continue
    const length = view.getUint16(r + 8)
    const offset = view.getUint16(r + 10)
    let s = ''
    if (platform === 3 || platform === 0) for (let k = 0; k + 1 < length; k += 2) s += String.fromCharCode(view.getUint16(strings + offset + k))
    else for (let k = 0; k < length; k++) s += String.fromCharCode(view.getUint8(strings + offset + k))
    const clean = s.replace(/[^A-Za-z0-9-]/g, '')
    if (clean) return clean
  }
  return null
}

/** A subset's name prefix: six capitals, as PDF expects (`ABCDEF+Name`). */
export function subsetTag(seed: string): string {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0
  let s = ''
  for (let i = 0; i < 6; i++) {
    s += String.fromCharCode(65 + (h % 26))
    h = Math.floor(h / 26) + i * 7919
  }
  return s
}

function hex4(n: number): string {
  return n.toString(16).padStart(4, '0').toUpperCase()
}

function utf16Hex(s: string): string {
  let out = ''
  for (let i = 0; i < s.length; i++) out += hex4(s.charCodeAt(i))
  return out
}

/** A ToUnicode CMap: glyph id to the text it stands for. */
export function toUnicodeCMap(map: ReadonlyMap<number, string>): string {
  const entries = [...map].filter(([, t]) => t.length > 0).sort((a, b) => a[0] - b[0])
  const blocks: string[] = []
  for (let i = 0; i < entries.length; i += 100) {
    const chunk = entries.slice(i, i + 100)
    blocks.push(`${chunk.length} beginbfchar\n${chunk.map(([g, t]) => `<${hex4(g)}> <${utf16Hex(t)}>`).join('\n')}\nendbfchar`)
  }
  return [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0000> <FFFF>',
    'endcodespacerange',
    ...blocks,
    'endcmap',
    'CMapName currentdict /CMap defineresource pop',
    'end',
    'end',
  ].join('\n')
}

/**
 * Write a face into `writer` as a Type0 font over a CIDFontType2 addressed by
 * glyph id. `bytes` is the program embedded — whole, or a subset that kept
 * glyph ids; `used` maps each glyph id drawn to the text it stands for. With
 * `id`, the font dictionary fills that reserved object — what the pages'
 * resources already name.
 */
export function writeType0Font(writer: PdfWriter, bytes: Uint8Array, used: ReadonlyMap<number, string>, options: { subset: boolean; seed: string; id?: number; bare?: boolean }): number {
  const t = readFontTables(bytes)
  const scale = 1000 / t.unitsPerEm
  const baseName = `${options.subset ? `${subsetTag(options.seed)}+` : ''}${t.postscriptName}`
  // TrueType outlines are a FontFile2; PostScript ones travel as the whole OpenType file, or for a reader older than that as their table alone
  const outlines = t.cff && options.bare ? fontTable(bytes, 'CFF ') : null
  const file = outlines ? writer.stream({ Subtype: name('CIDFontType0C') }, outlines) : t.cff ? writer.stream({ Subtype: name('OpenType') }, bytes) : writer.stream({ Length1: bytes.length }, bytes)
  const descriptor = writer.add({
    Type: name('FontDescriptor'),
    FontName: name(baseName),
    Flags: 4,
    FontBBox: t.bbox.map((v) => Math.round(v * scale)),
    ItalicAngle: 0,
    Ascent: Math.round(t.ascent * scale),
    Descent: Math.round(t.descent * scale),
    CapHeight: Math.round(t.ascent * scale * 0.7),
    StemV: 80,
    ...(t.cff ? { FontFile3: ref(file) } : { FontFile2: ref(file) }),
  })
  // widths of the glyphs drawn, in thousandths of an em
  const gids = [...used.keys()].sort((a, b) => a - b)
  const widths: PdfValue[] = []
  for (const g of gids) widths.push(g, [Math.round((t.advances[g] ?? t.unitsPerEm) * scale)])
  const cid = writer.add({
    Type: name('Font'),
    Subtype: name(t.cff ? 'CIDFontType0' : 'CIDFontType2'),
    BaseFont: name(baseName),
    CIDSystemInfo: { Registry: 'Adobe', Ordering: 'Identity', Supplement: 0 },
    FontDescriptor: ref(descriptor),
    DW: 1000,
    W: widths,
    // a CFF face that is not CID-keyed is addressed by glyph index already
    ...(t.cff ? {} : { CIDToGIDMap: name('Identity') }),
  })
  const cmap = writer.stream({}, toUnicodeCMap(used))
  return writer.add(
    {
      Type: name('Font'),
      Subtype: name('Type0'),
      BaseFont: name(baseName),
      Encoding: name('Identity-H'),
      DescendantFonts: [ref(cid)],
      ToUnicode: ref(cmap),
    },
    options.id,
  )
}
