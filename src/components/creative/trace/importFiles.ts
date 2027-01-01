import { toast } from '@/components/ui/Toaster'
import type { Catalog } from '@/lib/i18n'
import { nextOrderIn } from '@/lib/creative/object/tree'
import type { FidelityNote } from '@/lib/creative/services/exportPipeline'
import { creativeImages, sniffImageType } from '@/lib/creative/services/images'
import { creativeSentence } from '@/lib/creative/tools/terminology'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import type { TraceCatalog } from '@/lib/creative/modes/trace/i18n/messages'
import { importEdit, placedImage, type ImportedArtwork } from '@/lib/creative/modes/trace/editor/importOps'
import { drawingParent } from '@/lib/creative/modes/trace/editor/pathOps'
import { applyTracePatch, batch, type TracePatch } from '@/lib/creative/modes/trace/model/patch'
import { objectSelection } from '@/lib/creative/modes/trace/model/selection'
import type { TracePayload } from '@/lib/creative/modes/trace/model/types'
import type { ImportFidelity } from '@/lib/creative/modes/trace/io/svgImport'
import { fileBytes } from '../paint/fileBytes'

/**
 * Bringing a file into a drawing — the Import dialogue (26.12) and a file
 * dropped on the canvas (37.22) read it the same way, here.
 *
 * What a file is comes from its bytes, never its name: an Illustrator file
 * with PDF content is a PDF, and a PNG named `.jpg` is a PNG. The importers
 * are loaded when a file arrives, not with the workbench.
 */

export type ImportKind = 'svg' | 'pdf' | 'image'

/** What the importer for a file is, by its first bytes — null when none reads it. */
export function importKindOf(bytes: Uint8Array): ImportKind | null {
  if (sniffImageType(bytes)) return 'image'
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024))
  if (head.includes('%PDF-') || head.startsWith('%!PS-Adobe')) return 'pdf'
  if (/<svg[\s>]/i.test(new TextDecoder().decode(bytes.subarray(0, 4096)))) return 'svg'
  return null
}

/** A file to import: its name, its bytes, the type the browser gave it, and what reads it. */
export interface ImportSource {
  name: string
  bytes: Uint8Array
  type: string
  kind: ImportKind
}

/** What the Import dialogue asks before it runs; a drop takes the dialogue's defaults. */
export interface ImportChoices {
  /** A PDF's pages, 1-based — the first when not said. */
  pages?: readonly number[]
  /** An image linked from the project's library rather than embedded — embedded when not said. */
  linked?: boolean
}

export interface ImportResult {
  imported: ImportedArtwork
  fidelity: ImportFidelity
  notes: FidelityNote[]
}

/** A file read by the importer for its kind, as artwork for `payload`, under `parentId`. */
export async function importArtwork(
  editor: TraceEditor,
  payload: TracePayload,
  file: ImportSource,
  parentId: string,
  choices: ImportChoices,
  pageName: (n: number) => string,
): Promise<ImportResult> {
  const order = nextOrderIn(payload.tree, parentId)
  const name = file.name.replace(/\.[A-Za-z0-9]+$/, '') || file.name
  if (file.kind === 'svg') {
    const { importSvg } = await import('@/lib/creative/modes/trace/io/svgImport')
    const r = await importSvg(new TextDecoder().decode(file.bytes), { name, parentId, order, images: creativeImages })
    return { imported: r, fidelity: r.fidelity, notes: r.notes }
  }
  if (file.kind === 'pdf') {
    const { importPdf } = await import('@/lib/creative/modes/trace/io/pdfImport')
    const pages = choices.pages?.length ? [...choices.pages].sort((a, b) => a - b) : [1]
    const r = await importPdf(file.bytes, { name, parentId, order, pages, images: creativeImages, engine: editor.colorEngine, pageName })
    return { imported: r, fidelity: r.fidelity, notes: r.notes }
  }
  const imported = await placedImage(payload, { bytes: file.bytes, name: file.name, type: file.type }, { parentId, projectId: editor.projectId, documentId: editor.documentId, linked: !!choices.linked, images: creativeImages })
  return { imported, fidelity: 'exact', notes: [] }
}

/** Why an importer refused a file, as the catalogue names it; `unknown` for anything else. */
export function refusalOf(error: unknown): string {
  const named = error as { name?: string; reason?: string } | null
  return named && ['PdfImportError', 'SvgImportError', 'ImageError'].includes(named.name ?? '') && named.reason ? named.reason : 'unknown'
}

/** How many pages a PDF has — one when it cannot say. */
export async function pdfPageCount(bytes: Uint8Array): Promise<number> {
  try {
    const { PdfDocument } = await import('@/lib/creative/services/pdf/pdfReader')
    return (await (await PdfDocument.open(bytes)).pages()).length
  } catch {
    return 1
  }
}

/** One dropped file, as it came in — or why it did not. */
export type DroppedFile =
  | { name: string; ok: true; fidelity: ImportFidelity; notes: FidelityNote[]; objects: number; pageCount: number }
  | { name: string; ok: false; reason: string }

/** How far apart, on screen, the files of one drop land: a stack of them can still be told apart. */
export const DROP_STAGGER = 24

/**
 * Files dropped on the canvas (37.22): each read by the importer for its
 * kind, with the Import dialogue's defaults — a PDF's first page, an image
 * embedded — centred where they were let go, one step a stagger further
 * along for each next file. All of them are one step, which one undo takes
 * back, and they are left selected; a file no importer reads is said so, and
 * the others still come in.
 */
export async function importDropped(
  editor: TraceEditor,
  files: readonly File[],
  at: { x: number; y: number },
  pageName: (n: number) => string,
): Promise<DroppedFile[]> {
  const start = editor.payload
  const parentId = start ? drawingParent(start, editor.selection) : null
  if (!start || !parentId) return files.map((f) => ({ name: f.name, ok: false, reason: 'unknown' }))
  // read first, every file: the importers wait on bytes, fonts and images, and
  // the drawing may move on meanwhile — the step is made against what it is after
  const read: { index: number; result: ImportResult; pageCount: number }[] = []
  const outcome: DroppedFile[] = files.map((f) => ({ name: f.name, ok: false, reason: 'unknown' }))
  for (const [index, file] of files.entries()) {
    try {
      const bytes = new Uint8Array(await fileBytes(file))
      const kind = importKindOf(bytes)
      if (!kind) continue
      const result = await importArtwork(editor, start, { name: file.name, bytes, type: file.type, kind }, parentId, {}, pageName)
      read.push({ index, result, pageCount: kind === 'pdf' ? await pdfPageCount(bytes) : 1 })
    } catch (error) {
      outcome[index] = { name: file.name, ok: false, reason: refusalOf(error) }
    }
  }
  let working = editor.payload
  const into = working && (working.tree.objects[parentId] ? parentId : drawingParent(working, editor.selection))
  if (!read.length || !working || !into) return outcome
  const stagger = DROP_STAGGER / (editor.viewport.scale || 1)
  const patches: TracePatch[] = []
  const roots: string[] = []
  read.forEach(({ result }, i) => {
    // each file's group goes on top of the one before it, in the layer it was let go in
    const order = nextOrderIn(working!.tree, into)
    const objects = result.imported.objects.map((o) => (o.id === result.imported.rootId ? { ...o, parentId: into, order } : o))
    const edit = importEdit(working!, { ...result.imported, objects }, { x: at.x + i * stagger, y: at.y + i * stagger })
    if (!edit.patch) return
    working = applyTracePatch(working!, edit.patch)
    patches.push(edit.patch)
    roots.push(result.imported.rootId)
  })
  const patch = batch(patches)
  if (!patch || !editor.applyEdit({ patch, selection: objectSelection(roots) }, editor.text.import.history)) return outcome
  for (const { index, result, pageCount } of read) {
    outcome[index] = { name: files[index].name, ok: true, fidelity: result.fidelity, notes: result.notes, objects: result.imported.objects.length, pageCount }
  }
  return outcome
}

/** The notes a drop's notice lists before it counts the rest. */
const NOTES_SHOWN = 3

/**
 * What a drop says (37.22). A file that came in as it was says nothing more —
 * it is there, selected, and the canvas names the selection. One that did not
 * come in says why; one that came in with changes says what they were, as
 * the Import dialogue's report does; a PDF with more pages says only its
 * first came in, and that Import chooses among the rest.
 */
export function reportDropped(outcome: readonly DroppedFile[], t: Catalog, tt: TraceCatalog): void {
  const w = tt.import
  for (const f of outcome) {
    if (!f.ok) {
      toast.error(w.dropRefused(f.name), (w.error as Record<string, string>)[f.reason] ?? w.error.unknown)
      continue
    }
    const pages = f.pageCount > 1 ? [w.dropPages(f.pageCount)] : []
    if (f.fidelity === 'exact' && !pages.length) continue
    const said = f.notes.map((n) => creativeSentence(t, n.key, n.count ?? 1, n.values))
    const lines = [...pages, ...said.slice(0, NOTES_SHOWN)]
    if (said.length > NOTES_SHOWN) lines.push(w.dropMore(said.length - NOTES_SHOWN))
    toast[f.fidelity === 'partial' ? 'warning' : 'info'](w.dropNamed(w.fidelity[f.fidelity], f.name), lines.join(' · '))
  }
}
