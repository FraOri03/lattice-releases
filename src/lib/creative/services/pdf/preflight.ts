import { PDFX, type PdfxStandard } from './pdfx'
import { nameOf, parseContent, PdfDocument, PdfReadError, PStream, latin1, textOf, type PDict, type PObj } from './pdfReader'

/**
 * Preflight (26.12): does a PDF meet what its print profile promises? #156
 * asks that a print-ready PDF pass a preflight check for the declared
 * profile; this is that check, for PDF/X-4, X-1a and X-3 — read back from the file's
 * bytes, the way a printer's preflight reads it, not from what the writer
 * meant to write.
 *
 * Rules checked (each a finding with the rule's id; errors fail the file):
 *
 * - `version` — PDF 1.6 or later (X-4 is based on 1.6);
 * - `encrypted` — no encryption;
 * - `pdfx-version` — the Info dictionary's `GTS_PDFXVersion` is PDF/X-4, and
 *   the XMP metadata says so too (`pdfx-xmp`);
 * - `trapped` — `Trapped` is True or False, never Unknown;
 * - `output-intent` — a GTS_PDFX output intent with an embedded ICC profile,
 *   for the declared colour space (four components for CMYK), and — when the
 *   caller names it — the declared profile (`output-profile`);
 * - `boxes` — every page has a trim box (or an art box), inside its bleed box
 *   and its media box;
 * - `fonts` — every font is embedded;
 * - `device-rgb` — for a CMYK output intent, no device RGB colour in any
 *   content, image or separation alternate;
 * - `transparency` — in X-1a and X-3, nothing see-through: no opacity under
 *   one, no blend mode, no soft mask, no transparency group;
 * - `annotation` — no link or note inside a page's bleed.
 *
 * It is the suite's own reading of the rules, not a certified checker's.
 */

export interface PreflightFinding {
  rule: string
  severity: 'error' | 'warning'
  page?: number
  detail?: string
}

export interface PreflightResult {
  ok: boolean
  findings: PreflightFinding[]
}

export interface PreflightExpectation {
  /** The output condition the file was made for: its ICC profile's own description. */
  profileName?: string
  /** Its bytes — the strictest check: the embedded profile is these bytes. */
  profileBytes?: Uint8Array
  components?: number
}

const within = (inner: number[], outer: number[], tolerance = 0.01) =>
  inner.length === 4 && outer.length === 4 && inner[0] >= outer[0] - tolerance && inner[1] >= outer[1] - tolerance && inner[2] <= outer[2] + tolerance && inner[3] <= outer[3] + tolerance

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** The ICC profile's description, read the way `icc.ts` reads it, without importing the engine. */
function iccDescription(bytes: Uint8Array): string {
  if (bytes.length < 132) return ''
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = v.getUint32(128)
  for (let i = 0; i < count && 132 + i * 12 + 12 <= bytes.length; i++) {
    const at = 132 + i * 12
    if (latin1(bytes.subarray(at, at + 4)) !== 'desc') continue
    const off = v.getUint32(at + 4)
    const type = latin1(bytes.subarray(off, off + 4))
    if (type === 'desc') {
      const n = v.getUint32(off + 8)
      return latin1(bytes.subarray(off + 12, off + 12 + n)).replace(/\0.*$/, '').trim()
    }
    if (type === 'mluc') {
      const len = v.getUint32(off + 20)
      const sOff = v.getUint32(off + 24)
      let s = ''
      for (let k = 0; k + 1 < len; k += 2) s += String.fromCharCode(v.getUint16(off + sOff + k))
      return s.replace(/\0.*$/, '').trim()
    }
  }
  return ''
}

export const preflightPdfX4 = (bytes: Uint8Array, expected: PreflightExpectation = {}): Promise<PreflightResult> => preflightPdfx(bytes, 'x4', expected)

export async function preflightPdfx(bytes: Uint8Array, standard: PdfxStandard, expected: PreflightExpectation = {}): Promise<PreflightResult> {
  const rules = PDFX[standard]
  const findings: PreflightFinding[] = []
  const error = (rule: string, detail?: string, page?: number) => findings.push({ rule, severity: 'error', ...(detail ? { detail } : {}), ...(page !== undefined ? { page } : {}) })
  let doc: PdfDocument
  try {
    doc = await PdfDocument.open(bytes)
  } catch (e) {
    error(e instanceof PdfReadError && e.reason === 'encrypted' ? 'encrypted' : 'damaged', (e as Error).message)
    return { ok: false, findings }
  }
  // X-4 is made on 1.6 and may be later; the older two may not be later than 1.4
  if (rules.transparency ? Number(doc.version) < 1.6 : Number(doc.version) > 1.4) error('version', doc.version)

  const info = await doc.info()
  const pdfx = textOf(info.get('GTS_PDFXVersion') as PObj)
  if (!pdfx.startsWith(rules.name)) error('pdfx-version', pdfx || 'missing')
  const trapped = nameOf(info.get('Trapped') as PObj)
  if (trapped !== 'True' && trapped !== 'False') error('trapped', trapped ?? 'missing')

  const catalog = await doc.catalog()
  const meta = await doc.get(catalog.get('Metadata'))
  if (!(meta instanceof PStream)) error('pdfx-xmp', 'no metadata')
  else {
    const xmp = new TextDecoder().decode(await doc.decode(meta))
    // X-1a and X-3 say it in the information dictionary alone
    if (standard === 'x4' && !/pdfxid:GTS_PDFXVersion[^>]*>\s*PDF\/X-4|pdfxid:GTS_PDFXVersion="PDF\/X-4/.test(xmp)) error('pdfx-xmp', 'no PDF/X-4 identification')
  }

  // the output intent, and its profile
  const intents = await doc.get(catalog.get('OutputIntents'))
  let components = 0
  let found = false
  for (const i of Array.isArray(intents) ? intents : []) {
    const intent = await doc.dict(i)
    if (nameOf(intent.get('S')) !== 'GTS_PDFX') continue
    found = true
    const profile = await doc.get(intent.get('DestOutputProfile'))
    if (!(profile instanceof PStream)) {
      error('output-intent', 'no embedded profile')
      continue
    }
    components = Number(profile.dict.get('N') ?? 0)
    const want = expected.components ?? 4
    if (components !== want) error('output-intent', `${components} components, not ${want}`)
    const data = await doc.decode(profile)
    if (expected.profileBytes && !sameBytes(data, expected.profileBytes)) error('output-profile', 'a different profile is embedded')
    if (expected.profileName && iccDescription(data) !== expected.profileName) error('output-profile', iccDescription(data) || 'unnamed')
  }
  if (!found) error('output-intent', 'none')

  // pages: boxes, fonts, colour
  const pages = await doc.pages()
  const fontsSeen = new Set<PDict>()
  for (let p = 0; p < pages.length; p++) {
    const page = pages[p]
    const trim = page.trimBox ?? (page.dict.has('ArtBox') ? await doc.numbers(page.dict.get('ArtBox')) : null)
    if (!trim || trim.length !== 4) error('boxes', 'no trim box', p + 1)
    else {
      const bleed = page.bleedBox ?? page.cropBox
      if (!within(trim, bleed)) error('boxes', 'the trim box is outside the bleed box', p + 1)
      if (!within(bleed, page.mediaBox)) error('boxes', 'the bleed box is outside the media box', p + 1)
    }
    if (!rules.transparency && page.dict.has('Group')) error('transparency', 'a page is a transparency group', p + 1)
    const notes = await doc.get(page.dict.get('Annots'))
    if (Array.isArray(notes) && notes.length) error('annotation', undefined, p + 1)
    await checkResources(doc, page.resources, p + 1, components === 4, error, fontsSeen, 0)
    if (!rules.transparency) await checkOpaque(doc, page.resources, p + 1, error, 0)
    if (components === 4) {
      const ops = parseContent(await doc.pageContent(page))
      for (const op of ops) {
        if (op.op === 'rg' || op.op === 'RG') {
          error('device-rgb', 'an RGB colour in the content', p + 1)
          break
        }
        if ((op.op === 'cs' || op.op === 'CS') && nameOf(op.args[0]) === 'DeviceRGB') {
          error('device-rgb', 'an RGB colour space in the content', p + 1)
          break
        }
      }
    }
  }
  return { ok: !findings.some((f) => f.severity === 'error'), findings }
}

/** Nothing a page draws with lets anything be seen through it. */
async function checkOpaque(doc: PdfDocument, resources: PDict, page: number, error: (rule: string, detail?: string, page?: number) => void, depth: number): Promise<void> {
  if (depth > 8) return
  for (const [, g] of await doc.dict(resources.get('ExtGState'))) {
    const gs = await doc.dict(g)
    for (const key of ['ca', 'CA']) if (gs.has(key) && Number(await doc.get(gs.get(key))) < 1) error('transparency', `${key} under one`, page)
    const mode = nameOf(await doc.get(gs.get('BM')))
    if (mode && mode !== 'Normal' && mode !== 'Compatible') error('transparency', `blend mode ${mode}`, page)
    if (gs.has('SMask') && nameOf(await doc.get(gs.get('SMask'))) !== 'None') error('transparency', 'a soft mask', page)
  }
  for (const [, x] of await doc.dict(resources.get('XObject'))) {
    const xo = await doc.get(x)
    if (!(xo instanceof PStream)) continue
    if (xo.dict.has('SMask')) error('transparency', 'an image with a soft mask', page)
    if (xo.dict.has('Group')) error('transparency', 'a transparency group', page)
    if (nameOf(xo.dict.get('Subtype')) === 'Form') await checkOpaque(doc, await doc.dict(xo.dict.get('Resources')), page, error, depth + 1)
  }
}

async function checkResources(
  doc: PdfDocument,
  resources: PDict,
  page: number,
  cmyk: boolean,
  error: (rule: string, detail?: string, page?: number) => void,
  fontsSeen: Set<PDict>,
  depth: number,
): Promise<void> {
  if (depth > 8) return
  const fonts = await doc.dict(resources.get('Font'))
  for (const [, f] of fonts) {
    const font = await doc.dict(f)
    if (fontsSeen.has(font)) continue
    fontsSeen.add(font)
    let descriptor = await doc.dict(font.get('FontDescriptor'))
    if (nameOf(font.get('Subtype')) === 'Type0') {
      const kids = await doc.get(font.get('DescendantFonts'))
      const cid = Array.isArray(kids) ? await doc.dict(kids[0]) : new Map()
      descriptor = await doc.dict(cid.get('FontDescriptor'))
    }
    if (nameOf(font.get('Subtype')) === 'Type3') continue
    if (!descriptor.has('FontFile') && !descriptor.has('FontFile2') && !descriptor.has('FontFile3')) error('fonts', `${nameOf(font.get('BaseFont')) ?? 'a font'} is not embedded`, page)
  }
  if (cmyk) {
    const spaces = await doc.dict(resources.get('ColorSpace'))
    for (const [, cs] of spaces) {
      const space = await doc.get(cs)
      if (nameOf(space) === 'DeviceRGB') error('device-rgb', 'an RGB colour space resource', page)
      if (Array.isArray(space) && nameOf(space[0]) === 'Separation' && nameOf(await doc.get(space[2])) === 'DeviceRGB') error('device-rgb', 'a separation with an RGB alternate', page)
    }
  }
  const xobjects = await doc.dict(resources.get('XObject'))
  for (const [, x] of xobjects) {
    const xo = await doc.get(x)
    if (!(xo instanceof PStream)) continue
    const sub = nameOf(xo.dict.get('Subtype'))
    if (sub === 'Image' && cmyk && nameOf(await doc.get(xo.dict.get('ColorSpace'))) === 'DeviceRGB') error('device-rgb', 'an RGB image', page)
    if (sub === 'Form') await checkResources(doc, await doc.dict(xo.dict.get('Resources')), page, cmyk, error, fontsSeen, depth + 1)
  }
  const patterns = await doc.dict(resources.get('Pattern'))
  for (const [, pt] of patterns) {
    const pat = await doc.get(pt)
    if (pat instanceof PStream) await checkResources(doc, await doc.dict(pat.dict.get('Resources')), page, cmyk, error, fontsSeen, depth + 1)
  }
}
