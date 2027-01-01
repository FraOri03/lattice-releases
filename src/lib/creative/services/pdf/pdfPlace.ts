import { nameOf, PdfDocument, PName, PRef, PStream, type PDict, type PdfPage, type PObj } from './pdfReader'
import { name, PdfHex, ref, type PdfValue, type PdfWriter } from './pdfWriter'

/**
 * A page of one PDF put in another as artwork (29.13): its content as a form,
 * with everything it draws with copied beside it. Lines stay lines and a spot
 * ink stays that ink.
 */

export interface PlacedPdf {
  /** The form: its box is the unit square, y up, so that it stands where an image would. */
  form: number
  /** It holds something see-through: a print standard that has none cannot take it as it is. */
  transparent: boolean
  /** The spot inks it prints with. */
  spots: readonly string[]
}

/** A page read for placing: what is in it is known before anything of it is written. */
export interface PdfArtwork {
  doc: PdfDocument
  page: PdfPage
  transparent: boolean
  spots: readonly string[]
}

const PROCESS = new Set(['Cyan', 'Magenta', 'Yellow', 'Black', 'All', 'None'])

export async function readArtwork(bytes: Uint8Array): Promise<PdfArtwork | null> {
  const doc = await PdfDocument.open(bytes)
  const [page] = await doc.pages()
  if (!page) return null
  const spots = new Set<string>()
  let transparent = false
  const seen = new Set<PDict>()
  const look = async (r: PDict, depth: number): Promise<void> => {
    if (depth > 12 || seen.has(r)) return
    seen.add(r)
    for (const g of (await doc.dict(r.get('ExtGState'))).values()) {
      const s = await doc.dict(g)
      const opaque = (k: string) => !s.has(k) || Number(s.get(k)) >= 1
      const mode = nameOf(await doc.get(s.get('BM')))
      if (!opaque('ca') || !opaque('CA') || (mode && mode !== 'Normal' && mode !== 'Compatible') || (s.has('SMask') && nameOf(s.get('SMask')) !== 'None')) transparent = true
    }
    const space = async (v: PObj | undefined) => {
      const cs = await doc.get(v)
      if (!Array.isArray(cs)) return
      const kind = nameOf(cs[0])
      const names = kind === 'Separation' ? [cs[1]] : kind === 'DeviceN' ? await doc.get(cs[1]) : []
      for (const n of Array.isArray(names) ? names : []) {
        const ink = nameOf(n)
        if (ink && !PROCESS.has(ink)) spots.add(ink)
      }
    }
    for (const c of (await doc.dict(r.get('ColorSpace'))).values()) await space(c)
    for (const x of [...(await doc.dict(r.get('XObject'))).values(), ...(await doc.dict(r.get('Pattern'))).values()]) {
      const o = await doc.get(x)
      if (!(o instanceof PStream)) continue
      if (o.dict.has('SMask') || o.dict.has('Group')) transparent = true
      await space(o.dict.get('ColorSpace'))
      await look(await doc.dict(o.dict.get('Resources')), depth + 1)
    }
  }
  await look(page.resources, 0)
  return { doc, page, transparent, spots: [...spots] }
}

/** Write a page as a form of `w`. `plate` gives the ink one of its spots is printed with here. */
export async function placeArtwork(w: PdfWriter, art: PdfArtwork, plate: (ink: string) => string = (ink) => ink): Promise<PlacedPdf> {
  const { doc, page } = art
  const copied = new Map<number, number>()
  const value = async (v: PObj | undefined): Promise<PdfValue> => {
    if (v instanceof PRef) {
      const have = copied.get(v.num)
      if (have) return ref(have)
      const id = w.reserve()
      copied.set(v.num, id)
      const o = await doc.get(v)
      if (o instanceof PStream) w.stream(await dict(o.dict), o.raw, { compress: false, id })
      else w.add(await value(o), id)
      return ref(id)
    }
    if (v === undefined || v === null) return null
    if (typeof v === 'number' || typeof v === 'boolean') return v
    if (v instanceof PName) return name(v.name)
    if (v instanceof Uint8Array) return new PdfHex(v)
    if (v instanceof PStream) return ref(w.stream(await dict(v.dict), v.raw, { compress: false }))
    if (Array.isArray(v)) {
      const kind = nameOf(v[0])
      const inks = kind === 'Separation' ? v[1] : kind === 'DeviceN' ? await doc.get(v[1]) : null
      const named = (n: PObj): PdfValue => name(PROCESS.has(nameOf(n) ?? '') ? nameOf(n)! : plate(nameOf(n) ?? ''))
      const out: PdfValue[] = []
      for (let i = 0; i < v.length; i++) out.push(i === 1 && inks ? (Array.isArray(inks) ? inks.map(named) : named(inks)) : await value(v[i]))
      return out
    }
    return dict(v)
  }
  const dict = async (d: PDict): Promise<Record<string, PdfValue>> => {
    const out: Record<string, PdfValue> = {}
    for (const [k, v] of d) if (k !== 'Length' && k !== 'StructParent' && k !== 'StructParents') out[k] = await value(v)
    return out
  }
  const [x0, y0, x1, y1] = page.trimBox?.length === 4 ? page.trimBox : page.mediaBox
  const resources = await dict(page.resources)
  const content = await doc.pageContent(page)
  const form = w.stream(
    { Type: name('XObject'), Subtype: name('Form'), BBox: [x0, y0, x1, y1], Matrix: [1 / (x1 - x0), 0, 0, 1 / (y1 - y0), -x0 / (x1 - x0), -y0 / (y1 - y0)], ...(art.transparent ? { Group: { S: name('Transparency'), I: true } } : {}), Resources: resources },
    content,
  )
  return { form, transparent: art.transparent, spots: art.spots }
}
