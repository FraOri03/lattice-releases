import { name, pdfDate, ref, text, type PdfValue, type PdfWriter } from './pdfWriter'

/**
 * What makes a PDF a print file (26.12, 29.13): the condition it was made for,
 * with its profile in it, and the names a printer's software looks for. One
 * implementation for the suite; what each standard forbids is kept by whoever
 * draws the pages, and looked for afterwards by `preflight.ts`.
 *
 * - **X-4** (ISO 15930-7): PDF 1.6, transparency kept.
 * - **X-1a** (2003, ISO 15930-4): PDF 1.4, inks alone, nothing see-through.
 * - **X-3** (2003, ISO 15930-6): the same, and allows colour with a profile of
 *   its own. What is written here holds inks alone, which it also allows.
 */
export type PdfxStandard = 'x4' | 'x1a' | 'x3'

export const PDFX: Readonly<Record<PdfxStandard, { version: '1.4' | '1.6'; name: string; transparency: boolean }>> = {
  x4: { version: '1.6', name: 'PDF/X-4', transparency: true },
  x1a: { version: '1.4', name: 'PDF/X-1a:2003', transparency: false },
  x3: { version: '1.4', name: 'PDF/X-3:2003', transparency: false },
}

export interface PdfxInput {
  standard: PdfxStandard
  profile: { name: string; bytes: Uint8Array }
  title: string
  creator: string
  now: Date
}

/** Write the output intent and the metadata, and put their names in the file's catalogue and information. */
export function pdfx(w: PdfWriter, o: PdfxInput, catalog: Record<string, PdfValue>, info: Record<string, PdfValue>): void {
  const icc = w.stream({ N: 4 }, o.profile.bytes)
  catalog.OutputIntents = [{ Type: name('OutputIntent'), S: name('GTS_PDFX'), OutputConditionIdentifier: text(o.profile.name), Info: text(o.profile.name), DestOutputProfile: ref(icc) }]
  catalog.Metadata = ref(w.stream({ Type: name('Metadata'), Subtype: name('XML') }, xmp(o.title, o.now, o.creator, PDFX[o.standard].name), { compress: false }))
  info.Trapped = name('False')
  info.GTS_PDFXVersion = PDFX[o.standard].name
}

/** A file's metadata as XMP; with `standard`, the print standard it keeps to. */
export function xmp(title: string, at: Date, creator: string, standard?: string): string {
  const now = at.toISOString().replace(/\.\d{3}Z$/, 'Z')
  const id = uuid()
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return `<?xpacket begin="\u{feff}" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/" xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/">
<dc:format>application/pdf</dc:format>
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${esc(title)}</rdf:li></rdf:Alt></dc:title>
<xmp:CreateDate>${now}</xmp:CreateDate>
<xmp:ModifyDate>${now}</xmp:ModifyDate>
<xmp:MetadataDate>${now}</xmp:MetadataDate>
<xmp:CreatorTool>${esc(creator)}</xmp:CreatorTool>
<pdf:Producer>Lattice</pdf:Producer>
<pdf:Trapped>False</pdf:Trapped>
${standard ? `<pdfxid:GTS_PDFXVersion>${standard}</pdfxid:GTS_PDFXVersion>\n` : ''}<xmpMM:DocumentID>uuid:${id}</xmpMM:DocumentID>
<xmpMM:InstanceID>uuid:${id}</xmpMM:InstanceID>
<xmpMM:RenditionClass>default</xmpMM:RenditionClass>
<xmpMM:VersionID>1</xmpMM:VersionID>
</rdf:Description>
</rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`
}

/** A file's information, as every PDF of the suite says it. */
export const pdfInfo = (title: string, creator: string, now: Date): Record<string, PdfValue> => ({ Title: text(title), Producer: 'Lattice', Creator: creator, CreationDate: pdfDate(now), ModDate: pdfDate(now) })

function uuid(): string {
  const b = new Uint8Array(16)
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(b)
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
