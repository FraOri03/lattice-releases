import { creativeFonts, fontBytes, registerBundledFaces, SHAPING_FALLBACK, type FontFaceRecord } from '../../../services/fonts'
import { creativeImages } from '../../../services/images'
import { readImageInfo, type ImageFileInfo } from '../../../services/imageInfo'
import { familiesIn } from '../layout/fonts'
import { saveFolio } from '../model/serialize'
import type { FolioEditor } from './editor'
import type { FolioLink } from './links'
import { documentPdf, documentPixels } from './live'

/**
 * Collecting a publication (29.8): the document, every file it places and the
 * fonts it is set in, in one archive with a report of what is in it — and of
 * what is not.
 *
 * ## What is collected of a linked file
 *
 * The bytes the pages show: the version placed, not the library's newest. A
 * package is what was approved, and a file changed since is named in the report
 * as changed rather than slipped in.
 *
 * ## Fonts
 *
 * The faces the app ships are free to pass on. A font added to the project is
 * included unless its own file forbids embedding (`OS/2` `fsType`), and the
 * report asks for its licence to be checked either way: a file cannot say what
 * was bought.
 */

export interface CollectOptions {
  links: boolean
  fonts: boolean
  report: boolean
}

export interface CollectedFile {
  name: string
  /** In the archive; empty when it could not be collected. */
  path: string
  bytes: number
  link: FolioLink
  info: ImageFileInfo | null
}

export interface CollectedFont {
  family: string
  path: string
  bytes: number
  /** `free`: one of the app's; `check`: its licence is for a person to know; `restricted`: its file forbids it; `missing`: not here. */
  state: 'free' | 'check' | 'restricted' | 'missing'
}

export interface Package {
  title: string
  pages: number
  files: CollectedFile[]
  fonts: CollectedFont[]
  /** What the report has to say could not be collected, files and fonts alike. */
  missing: string[]
  bytes: number
}

export type ReportWords = {
  title: (name: string) => string
  pages: (n: number) => string
  files: string
  fonts: string
  missing: string
  none: string
  onPages: (pages: string) => string
  ppi: (n: number, own: number | null) => string
  notNewest: (placed: number, latest: number) => string
  below: (min: number) => string
  vector: string
  changedSince: string
  states: Record<CollectedFont['state'], string>
  nothingMissing: string
}

/** A name a file can have on any system. */
export const fileName = (name: string): string => {
  // eslint-disable-next-line no-control-regex -- control characters are what must not be in a file's name
  const clean = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/, '').trim()
  return clean || 'file'
}

const EXTENSION: Record<string, string> = { png: '.png', jpeg: '.jpg', webp: '.webp', gif: '.gif', bmp: '.bmp', avif: '.avif', unknown: '' }

/** Two files of one name are kept apart by a number, whatever the case they are written in. */
class Names {
  private readonly taken = new Set<string>()
  take(name: string): string {
    const dot = name.lastIndexOf('.')
    const [stem, end] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
    let out = name
    for (let n = 2; this.taken.has(out.toLowerCase()); n++) out = `${stem} (${n})${end}`
    this.taken.add(out.toLowerCase())
    return out
  }
}

/** Whether a font's file forbids it to be passed on: the restricted-licence bit of `OS/2`'s `fsType`. */
export function fontRestricted(buffer: ArrayBuffer): boolean {
  const v = new DataView(buffer)
  if (v.byteLength < 12) return false
  const count = v.getUint16(4)
  for (let i = 0; i < count && 12 + i * 16 + 16 <= v.byteLength; i++) {
    const at = 12 + i * 16
    if (v.getUint32(at) !== 0x4f532f32) continue
    const table = v.getUint32(at + 8)
    return table + 10 <= v.byteLength && (v.getUint16(table + 8) & 0x000f) === 0x0002
  }
  return false
}

const fontFile = (f: FontFaceRecord) => fileName(`${f.family}${f.italic ? ' Italic' : ''}${f.weightRange ? '' : ` ${f.weight}`}.ttf`)

/** A live document as a file (29.9): a drawing as PDF, a picture as its own pixels. Null when its environment cannot draw it as it was placed. */
async function drawnFile(link: FolioLink): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
  if (link.row.status !== 'current' || !link.document) return null
  try {
    const pdf = await documentPdf(link.document)
    if (pdf) return { bytes: pdf.bytes, mimeType: 'application/pdf' }
    const png = await documentPixels(link.pictures[0].image, Infinity, 1)
    return png && { bytes: png, mimeType: 'image/png' }
  } catch {
    return null
  }
}

/** Read everything the publication needs, a file at a time; `take` is handed each one's bytes and keeps what it wants of them. */
async function gather(editor: FolioEditor, options: CollectOptions, take: (path: string, bytes: Uint8Array | ArrayBuffer) => void, signal?: AbortSignal): Promise<Package> {
  const p = editor.payload!
  const names = new Names()
  const files: CollectedFile[] = []
  const missing: string[] = []
  const stop = () => {
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError')
  }
  for (const link of options.links ? editor.files() : []) {
    stop()
    const name = link.row.name ?? link.pictures[0].image.name
    const file = (link.document && (await drawnFile(link))) || (await creativeImages.original(link.blobId).catch(() => null))
    if (!file) {
      missing.push(name)
      files.push({ name, path: '', bytes: 0, link, info: null })
      continue
    }
    const info = readImageInfo(file.bytes)
    const pdf = file.mimeType === 'application/pdf'
    const path = `Links/${names.take(fileName(!link.document && /\.[a-z0-9]{2,5}$/i.test(name) ? name : name + (pdf ? '.pdf' : EXTENSION[info.format])))}`
    take(path, file.bytes)
    files.push({ name, path, bytes: file.bytes.length, link, info })
  }
  const fonts: CollectedFont[] = []
  registerBundledFaces()
  const families = familiesIn(p)
  // text that names no family is set in the app's own
  if (Object.values(p.stories).some((s) => s.content.some((x) => x.insert.trim() && !x.attributes?.family))) families.add(SHAPING_FALLBACK)
  for (const family of families) {
    stop()
    const faces = creativeFonts.available().filter((f) => f.family === family)
    if (!faces.length) {
      fonts.push({ family, path: '', bytes: 0, state: 'missing' })
      missing.push(family)
      continue
    }
    for (const face of options.fonts ? faces : []) {
      const bytes = await fontBytes.load(face)
      const state = !bytes ? 'missing' : face.source === 'bundled' ? 'free' : fontRestricted(bytes) ? 'restricted' : 'check'
      const kept = !!bytes && state !== 'restricted'
      const path = kept ? `Fonts/${names.take(fontFile(face))}` : ''
      if (kept) take(path, bytes)
      else missing.push(family)
      fonts.push({ family, path, bytes: kept ? bytes.byteLength : 0, state })
    }
  }
  return { title: editor.title, pages: Object.values(p.tree.objects).filter((o) => o.domain.type === 'folio.page' && o.parentId === null).length, files, fonts, missing: [...new Set(missing)], bytes: [...files, ...fonts].reduce((n, f) => n + f.bytes, 0) }
}

/** What a package would hold, without making it. */
export const checkPackage = (editor: FolioEditor, options: CollectOptions, signal?: AbortSignal): Promise<Package> => gather(editor, options, () => {}, signal)

/** Each file with the pages it is on, how finely it prints, and what is wrong with it. */
export function reportText(pack: Package, minPpi: number, w: ReportWords): string {
  const lines = [w.title(pack.title), w.pages(pack.pages), '', w.files]
  if (!pack.files.length) lines.push(`- ${w.none}`)
  for (const f of pack.files) {
    const { link, info } = f
    const pages = [...new Set(link.pictures.map((q) => q.page))].join(', ')
    lines.push(
      `- ${[
        f.path || f.name,
        w.onPages(pages),
        ...(info?.width ? [`${info.width} × ${info.height} px`] : []),
        Number.isFinite(link.ppi) ? w.ppi(Math.round(link.ppi), info?.ppi ? Math.round(info.ppi) : null) : w.vector,
        ...(info ? [[info.colorMode.toUpperCase(), info.profile].filter(Boolean).join(' · ')] : []),
        ...(link.row.status === 'stale' ? [link.document ? w.changedSince : w.notNewest(link.placed, link.latest)] : []),
        ...(Math.round(link.ppi) < minPpi ? [w.below(minPpi)] : []),
      ].join(' — ')}`,
    )
  }
  lines.push('', w.fonts)
  if (!pack.fonts.length) lines.push(`- ${w.none}`)
  for (const f of pack.fonts) lines.push(`- ${f.path || f.family} — ${w.states[f.state]}`)
  lines.push('', w.missing, ...(pack.missing.length ? pack.missing.map((m) => `- ${m}`) : [`- ${w.nothingMissing}`]))
  return lines.join('\r\n') + '\r\n'
}

/** The archive, with a folder of its own inside; `pdf` makes the publication's own file, when it goes in too. */
export async function makePackage(editor: FolioEditor, options: CollectOptions, words: ReportWords, signal?: AbortSignal, pdf?: () => Promise<Uint8Array>): Promise<{ blob: Blob; pack: Package; name: string }> {
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const name = fileName(editor.title)
  const folder = zip.folder(name)!
  // the document as it was when this began: it may be edited while its files are read
  const p = editor.payload!
  folder.file(`${name}.folio.json`, JSON.stringify(saveFolio(p)))
  // pictures are compressed already
  const pack = await gather(editor, options, (path, bytes) => void folder.file(path, bytes, { compression: 'STORE' }), signal)
  if (pdf) folder.file(`${name}.pdf`, await pdf(), { compression: 'STORE' })
  if (options.report) {
    folder.file('Report.txt', '\uFEFF' + reportText(pack, p.setup.minPpi, words))
    // for a program: which file of the archive each picture of the document is
    const files = pack.files.map((f) => ({ name: f.name, path: f.path || null, blobId: f.link.blobId, version: f.link.placed || null, latest: f.link.latest || null, status: f.link.row.status, ppi: Math.round(f.link.ppi), pages: [...new Set(f.link.pictures.map((q) => q.page))] }))
    folder.file('Report.json', JSON.stringify({ title: pack.title, pages: pack.pages, files, fonts: pack.fonts, missing: pack.missing }, null, 2))
  }
  if (signal?.aborted) throw new DOMException('aborted', 'AbortError')
  return { blob: await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }), pack, name: `${name}.zip` }
}
