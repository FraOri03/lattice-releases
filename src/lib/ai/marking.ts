import { escapeMarkup as escapeXml } from '@/lib/escapeMarkup'

/**
 * Marking a generated image as generated, in a form a machine can read
 * (Phase 21.9, #269).
 *
 * ## This reverses 21.5, and the reason it does is one distinction
 *
 * 21.5 decided the export carries nothing, on three grounds: an unsigned
 * C2PA manifest proves nothing, re-encoding changes bytes the user paid
 * for, and the record is safe inside the app anyway. The first two conflate
 * **marking** with **proof**, and they are not the same obligation.
 *
 *  - *Proof* is a claim about who made something, and it needs a signing
 *    certificate this project does not have. That argument still stands, and
 *    nothing here is signed or claims to be.
 *  - *Marking* is a claim that the file is synthetic. It needs no
 *    certificate, and it is what a detection tool actually looks for. It is
 *    strippable — anybody may delete a metadata chunk — and that does not
 *    make writing it pointless, in the same way an unlocked door is not an
 *    argument against having a door.
 *  - *Re-encoding* is not what happens here. A PNG `iTXt` chunk and a JPEG
 *    `APP1` segment are container metadata: the compressed image data is
 *    copied byte for byte and the decoded pixels are identical. The user
 *    receives the image they paid for, plus a few hundred bytes of label.
 *
 * ## And the legal position moved, which is why it was re-asked
 *
 * The EU AI Act's Article 50 transparency duties became applicable on **2
 * August 2026**. Article 50(2) requires providers of AI systems generating
 * synthetic image, audio, video or text to mark the output in a
 * machine-readable format detectable as artificially generated. The Digital
 * Omnibus (Regulation (EU) 2026/1744) left Article 50 itself alone and gave
 * generative systems already on the market a grace period to **2 December
 * 2026** for the marking requirement specifically.
 *
 * That is a date, not an opinion, and this file is not one either — see
 * `docs/architecture/ai.md` for what was checked, when, against what, and
 * what still needs counsel rather than a commit. What the engineering can
 * settle is that the mechanism exists and works before the date rather than
 * after it.
 *
 * ## Written when the asset is made, not when it is exported
 *
 * The marking goes into the bytes in `persistAiResult`, so it is in the
 * stored blob from the first moment. Every path that copies those bytes
 * therefore carries it without knowing anything about AI, and the paths that
 * do not carry it are the ones that re-render rather than copy — which is a
 * fact about them rather than an omission here. {@link AI_EXPORT_PATHS} is
 * the list, and `marking.test.ts` asserts both halves: present where the
 * table says present, and absent where it says absent.
 *
 * ## The vocabulary is IPTC's, deliberately
 *
 * {@link AI_DIGITAL_SOURCE_TYPE} is the IPTC `DigitalSourceType` term for
 * media created by a generative model. It is what the tools that look for
 * this actually read. Inventing a Lattice-shaped key instead would produce
 * a marking that is machine-readable only by us, which is a marking that
 * satisfies nobody's detector and therefore nobody's obligation.
 */

/** The IPTC term for "made by a generative model". The part detectors read. */
export const AI_DIGITAL_SOURCE_TYPE =
  'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia'

const XMP_NS = 'https://lattice.app/ns/ai/1.0/'
const IPTC_EXT_NS = 'http://iptc.org/std/Iptc4xmpExt/2008-02-29/'
const XMP_HEADER = 'http://ns.adobe.com/xap/1.0/'
const PNG_XMP_KEYWORD = 'XML:com.adobe.xmp'

/** What the marking says. A subset of provenance — never the prompt. */
export interface AiMarking {
  readonly actionId: string
  /** Where it ran, in the disclosure's vocabulary. */
  readonly backend: 'device' | 'deployment' | 'third-party'
  /** `workflow@version`, when a pinned graph produced it. */
  readonly workflow?: string
  readonly vendor?: string
  readonly traceId?: string
  readonly createdAt: number
}

/**
 * Why a file was not marked, when it was not.
 *
 * Named rather than a boolean, because the three have different meanings for
 * the product: a format nobody can label without re-encoding is a limitation
 * to disclose, a file that already carries a marking is a success, and a
 * malformed one is a bug worth seeing.
 */
export type AiMarkingSkip =
  | 'unsupported-format'
  | 'already-marked'
  | 'malformed'
  /** The bytes could not be read at all — see {@link markImageBlob}. */
  | 'unreadable'

export type AiMarkingResult =
  | { readonly marked: true; readonly bytes: Uint8Array }
  | { readonly marked: false; readonly reason: AiMarkingSkip; readonly bytes: Uint8Array }

/** The image types whose container can take a marking without re-encoding. */
export const AI_MARKABLE_MIME: readonly string[] = ['image/png', 'image/jpeg']

/* ---------------- the packet ---------------- */

function attr(name: string, value: string | undefined): string {
  return value ? `\n   lattice:${name}="${escapeXml(value)}"` : ''
}

/**
 * The XMP packet, as a standard rdf:Description with attribute-form
 * properties.
 *
 * Attribute form rather than element form because it is what every reader
 * accepts and what keeps the packet under a kilobyte — a JPEG `APP1` segment
 * has a hard 64 KB ceiling, and a marking that could overflow it would be a
 * marking that silently stops being written on some file one day.
 */
export function buildXmpPacket(marking: AiMarking): string {
  return `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
   xmlns:Iptc4xmpExt="${IPTC_EXT_NS}"
   xmlns:lattice="${XMP_NS}"
   Iptc4xmpExt:DigitalSourceType="${AI_DIGITAL_SOURCE_TYPE}"
   lattice:generator="Lattice"${attr('action', marking.actionId)}${attr(
     'backend',
     marking.backend,
   )}${attr('workflow', marking.workflow)}${attr('vendor', marking.vendor)}${attr(
     'traceId',
     marking.traceId,
   )}
   lattice:createdAt="${new Date(marking.createdAt).toISOString()}"/>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`
}

function readPacket(xmp: string): AiMarking | null {
  if (!xmp.includes(AI_DIGITAL_SOURCE_TYPE)) return null
  const read = (name: string): string | undefined => {
    const found = new RegExp(`lattice:${name}="([^"]*)"`).exec(xmp)
    return found?.[1] ? unescapeXml(found[1]) : undefined
  }
  const actionId = read('action')
  const backend = read('backend')
  if (!actionId || (backend !== 'device' && backend !== 'deployment' && backend !== 'third-party')) {
    return null
  }
  const createdAt = Date.parse(read('createdAt') ?? '')
  return {
    actionId,
    backend,
    workflow: read('workflow'),
    vendor: read('vendor'),
    traceId: read('traceId'),
    createdAt: Number.isFinite(createdAt) ? createdAt : 0,
  }
}

const unescapeXml = (value: string): string =>
  value
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')

/* ---------------- bytes ---------------- */

const utf8 = new TextEncoder()
const latin1 = (text: string): Uint8Array =>
  Uint8Array.from(text, (ch) => ch.codePointAt(0) ?? 0)

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function u32(value: number): Uint8Array {
  return new Uint8Array([
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ])
}

/* ---------------- PNG ---------------- */

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]

function isPng(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((byte, i) => bytes[i] === byte)
}

/**
 * Walk a PNG's chunks, calling back with each one's type and payload range.
 *
 * Written as a walker rather than a parser because nothing here wants a
 * decoded image: reading needs one chunk's text and writing needs one
 * offset. A PNG whose lengths do not add up stops the walk instead of
 * throwing — a corrupt file is a `malformed` answer, not an exception on a
 * download path.
 */
function walkPngChunks(
  bytes: Uint8Array,
  visit: (type: string, start: number, length: number, chunkStart: number) => boolean | void,
): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let at = 8
  while (at + 8 <= bytes.length) {
    const length = view.getUint32(at)
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7])
    const dataStart = at + 8
    if (dataStart + length + 4 > bytes.length) return false
    if (visit(type, dataStart, length, at) === true) return true
    at = dataStart + length + 4
  }
  return true
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typed = concat([latin1(type), data])
  return concat([u32(data.length), typed, u32(crc32(typed))])
}

function markPng(bytes: Uint8Array, marking: AiMarking): AiMarkingResult {
  let insertAt = -1
  let already = false
  const ok = walkPngChunks(bytes, (type, start, length, chunkStart) => {
    if (type === 'IHDR') insertAt = chunkStart + 8 + length + 4
    if (type === 'iTXt' && keywordOf(bytes, start, length) === PNG_XMP_KEYWORD) {
      already = true
      return true
    }
    if (type === 'IDAT') return true
  })
  if (!ok) return { marked: false, reason: 'malformed', bytes }
  if (already) return { marked: false, reason: 'already-marked', bytes }
  if (insertAt < 0) return { marked: false, reason: 'malformed', bytes }

  /*
   * iTXt, and its five leading fields: keyword, a compression flag, a
   * compression method, a language tag and a translated keyword. Compression
   * is off — a packet this size does not benefit, and an uncompressed chunk
   * is one any reader handles without a zlib implementation.
   */
  const data = concat([
    latin1(PNG_XMP_KEYWORD),
    new Uint8Array([0, 0, 0, 0, 0]),
    utf8.encode(buildXmpPacket(marking)),
  ])
  return {
    marked: true,
    bytes: concat([
      bytes.subarray(0, insertAt),
      pngChunk('iTXt', data),
      bytes.subarray(insertAt),
    ]),
  }
}

function keywordOf(bytes: Uint8Array, start: number, length: number): string {
  const end = bytes.indexOf(0, start)
  if (end < 0 || end > start + length) return ''
  return String.fromCharCode(...bytes.subarray(start, end))
}

function readPngMarking(bytes: Uint8Array): AiMarking | null {
  let found: AiMarking | null = null
  walkPngChunks(bytes, (type, start, length) => {
    if (type !== 'iTXt') return
    if (keywordOf(bytes, start, length) !== PNG_XMP_KEYWORD) return
    // keyword + NUL + flag + method + language NUL + translated NUL
    const afterKeyword = bytes.indexOf(0, start) + 3
    const afterLanguage = bytes.indexOf(0, afterKeyword) + 1
    const textStart = bytes.indexOf(0, afterLanguage) + 1
    if (textStart <= 0 || textStart > start + length) return
    found = readPacket(new TextDecoder().decode(bytes.subarray(textStart, start + length)))
    return true
  })
  return found
}

/* ---------------- JPEG ---------------- */

function isJpeg(bytes: Uint8Array): boolean {
  return bytes[0] === 0xff && bytes[1] === 0xd8
}

/**
 * Where a new `APP1` goes, and where any existing XMP one is.
 *
 * After the leading `APPn` run rather than immediately after `SOI`, because
 * a JFIF `APP0` is required to come first and a reader that checks will
 * reject a file where it does not. Scanning stops at the first non-`APPn`
 * marker: everything past that is quantisation tables and entropy-coded
 * data, which this file never touches.
 */
function jpegAppSpan(bytes: Uint8Array): { insertAt: number; existing: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let at = 2
  let existing = -1
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1]
    if (marker < 0xe0 || marker > 0xef) break
    const length = view.getUint16(at + 2)
    if (length < 2 || at + 2 + length > bytes.length) return null
    if (marker === 0xe1 && headerAt(bytes, at + 4) === XMP_HEADER) existing = at
    at += 2 + length
  }
  return { insertAt: at, existing }
}

function headerAt(bytes: Uint8Array, start: number): string {
  const end = bytes.indexOf(0, start)
  if (end < 0) return ''
  return String.fromCharCode(...bytes.subarray(start, end))
}

function markJpeg(bytes: Uint8Array, marking: AiMarking): AiMarkingResult {
  const span = jpegAppSpan(bytes)
  if (!span) return { marked: false, reason: 'malformed', bytes }
  if (span.existing >= 0) return { marked: false, reason: 'already-marked', bytes }

  const payload = concat([
    latin1(XMP_HEADER),
    new Uint8Array([0]),
    utf8.encode(buildXmpPacket(marking)),
  ])
  // The two length bytes count themselves; a segment cannot exceed 65 535.
  const length = payload.length + 2
  if (length > 0xffff) return { marked: false, reason: 'malformed', bytes }

  const segment = concat([
    new Uint8Array([0xff, 0xe1, (length >>> 8) & 0xff, length & 0xff]),
    payload,
  ])
  return {
    marked: true,
    bytes: concat([
      bytes.subarray(0, span.insertAt),
      segment,
      bytes.subarray(span.insertAt),
    ]),
  }
}

function readJpegMarking(bytes: Uint8Array): AiMarking | null {
  const span = jpegAppSpan(bytes)
  if (!span || span.existing < 0) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const length = view.getUint16(span.existing + 2)
  const start = span.existing + 4 + XMP_HEADER.length + 1
  const end = span.existing + 2 + length
  return readPacket(new TextDecoder().decode(bytes.subarray(start, end)))
}

/* ---------------- the entry points ---------------- */

/**
 * Mark these bytes, or say why not.
 *
 * Always returns bytes: an unmarkable image is still the image, and a
 * generation that failed to be labelled must not become a generation that
 * failed. The caller stores what it gets back and records which of the two
 * happened.
 */
export function markImageBytes(
  bytes: Uint8Array,
  mime: string,
  marking: AiMarking,
): AiMarkingResult {
  if (mime === 'image/png' || isPng(bytes)) {
    return isPng(bytes) ? markPng(bytes, marking) : { marked: false, reason: 'malformed', bytes }
  }
  if (mime === 'image/jpeg' || isJpeg(bytes)) {
    return isJpeg(bytes) ? markJpeg(bytes, marking) : { marked: false, reason: 'malformed', bytes }
  }
  return { marked: false, reason: 'unsupported-format', bytes }
}

/** The marking in these bytes, or null. Sniffs the format rather than trusting a label. */
export function readImageMarking(bytes: Uint8Array): AiMarking | null {
  if (isPng(bytes)) return readPngMarking(bytes)
  if (isJpeg(bytes)) return readJpegMarking(bytes)
  return null
}

/**
 * The blob form, for the callers that hold one.
 *
 * Never throws, and that is a contract rather than defensiveness: this sits
 * on the path that keeps a result somebody has already been billed for, and
 * a label that could not be written must not become a generation that failed.
 * Anything unreadable comes back as the original blob, unmarked, with a
 * reason — which the caller records, so the asset says "not marked" rather
 * than saying nothing.
 */
export async function markImageBlob(
  blob: Blob,
  marking: AiMarking,
): Promise<{ blob: Blob; marked: boolean; reason?: AiMarkingSkip }> {
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await blob.arrayBuffer())
  } catch {
    return { blob, marked: false, reason: 'unreadable' }
  }
  const result = markImageBytes(bytes, blob.type, marking)
  if (!result.marked) return { blob, marked: false, reason: result.reason }
  return {
    blob: new Blob([result.bytes as BlobPart], { type: blob.type }),
    marked: true,
  }
}

export async function readBlobMarking(blob: Blob): Promise<AiMarking | null> {
  try {
    return readImageMarking(new Uint8Array(await blob.arrayBuffer()))
  } catch {
    return null
  }
}

/* ---------------- every path out of the app ---------------- */

/**
 * Whether an export carries the marking, declared rather than discovered.
 *
 * The issue asks for the decision to be checked against every export path
 * and not only the common one, so every path is listed — including the ones
 * that carry nothing, because "we did not think about the spreadsheet
 * export" and "a spreadsheet has no image to mark" are indistinguishable in
 * an absence. `marking.test.ts` reads this table and asserts both
 * directions.
 */
export interface AiExportPath {
  readonly id: string
  /** Where it is implemented, so this list can be checked against the code. */
  readonly module: string
  readonly carries: boolean
  readonly why: string
}

export const AI_EXPORT_PATHS: readonly AiExportPath[] = [
  {
    id: 'asset-download-png',
    module: 'src/lib/assets/downloadAsset.ts',
    carries: true,
    why: 'The stored bytes are saved verbatim, and they were marked when the asset was made.',
  },
  {
    id: 'asset-download-jpeg',
    module: 'src/lib/assets/downloadAsset.ts',
    carries: true,
    why: 'As PNG: an APP1 segment written at generation time, copied out unchanged.',
  },
  {
    id: 'asset-download-other',
    module: 'src/lib/assets/downloadAsset.ts',
    carries: false,
    why: 'WebP, AVIF and GIF cannot take the marking without rewriting the container, which is the re-encoding this decision refuses. No backend in this build produces them; a future one that does would need the writer extended rather than the file quietly unmarked.',
  },
  {
    id: 'presentation-pptx',
    module: 'src/lib/present/presentPptx.ts',
    carries: true,
    why: 'Embedded images are decoded from their data URL and written into the package byte for byte, so a marking already in those bytes survives. The export writes none of its own.',
  },
  {
    id: 'presentation-pdf',
    module: 'src/lib/present/presentPdf.ts',
    carries: false,
    why: 'A PDF re-encodes every image it places. Marking it would mean a document-level claim about a file that may contain both generated and imported pictures, which is a different statement from the one this marking makes.',
  },
  {
    id: 'document-html',
    module: 'src/lib/export/ExportService.ts',
    carries: false,
    why: 'The HTML export serialises the document body and references images rather than embedding their bytes; there is nothing in the file to mark.',
  },
  {
    id: 'document-markdown',
    module: 'src/lib/export/ExportService.ts',
    carries: false,
    why: 'Plain text with image references. Same as HTML.',
  },
  {
    id: 'document-office',
    module: 'src/lib/convert/ConversionService.ts',
    carries: false,
    why: 'ODT, RTF and DOCX are re-serialised from the document body, which holds asset ids rather than bytes.',
  },
  {
    id: 'document-pdf',
    module: 'src/lib/export/ExportService.ts',
    carries: false,
    why: 'Printed by the browser from a standalone view. Nothing in that path can write file metadata.',
  },
  {
    id: 'spreadsheet',
    module: 'src/lib/sheet/SpreadsheetExportService.ts',
    carries: false,
    why: 'XLSX, CSV and JSON carry cell values. A sheet has no generated image in it to mark.',
  },
  {
    id: 'photo-set-json',
    module: 'src/components/photo/PhotoWorkspace.tsx',
    carries: false,
    why: 'A scene layout is structure rather than pixels. `design-set` output is marked in the app by its provenance and by the badge, and there is no image file to label.',
  },
  {
    id: 'vault-json',
    module: 'src/components/Sidebar.tsx',
    carries: false,
    why: 'The vault export is metadata, not binaries; the assets it describes stay where they are, marked.',
  },
]
