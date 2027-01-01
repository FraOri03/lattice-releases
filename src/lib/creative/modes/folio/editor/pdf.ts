import { exportJobs, type ExportJobState } from '../../../services/exportJobs'
import { exportPresets, type ExportPreset } from '../../../services/exportPresets'
import { subsetWasm } from '../../../services/subsetWasm'
import { nid } from '@/lib/id'
import type { FidelityNote } from '../../../services/exportPipeline'
import { folioPdf } from '../io/formats'
import { pdfFidelity, pdfInput, presetSettings, readPdfSettings, type FolioSource, type PdfSettings } from '../io/settings'
import type { PdfTab } from '../i18n/pdf'
import { sourcesIn, type FolioBook } from './book'
import type { FolioProblem } from './checks'
import { fileName } from './collect'
import type { FolioEditor } from './editor'
import { hasPress } from './output'

/**
 * Making a PDF of a publication (29.13): how it was last asked for, what stands
 * in the way of it, and the job that makes it. The job is given the publication
 * as it is now and nothing of the editor: closing the publication, or going to
 * another environment, leaves it to finish.
 */

const CHOSEN = new WeakMap<FolioEditor, { settings: PdfSettings; name: string | null }>()

const chosen = (e: FolioEditor) => {
  let have = CHOSEN.get(e)
  // one that has no press to print through is most likely to be read
  if (!have) CHOSEN.set(e, (have = { settings: presetSettings(e.payload && hasPress(e.payload) ? 'x4' : 'reading'), name: null }))
  return have
}
export const pdfSettings = (e: FolioEditor): PdfSettings => chosen(e).settings
export function setPdf(e: FolioEditor, change: Partial<PdfSettings>): void {
  chosen(e).settings = { ...pdfSettings(e), ...change }
  e.touch()
}
/** The file's name, without its extension: the publication's, unless another was given. */
export const pdfName = (e: FolioEditor): string => chosen(e).name ?? fileName(e.title)
export function setPdfName(e: FolioEditor, name: string): void {
  chosen(e).name = name.trim() ? fileName(name.replace(/\.pdf$/i, '')) : null
  e.touch()
}

export function pdfSource(e: FolioEditor): FolioSource | null {
  const { facts } = e.layout.speech
  return e.payload && { documents: [{ payload: e.payload, title: e.title, facts }], title: e.title, language: facts.locale }
}

const DIALOG = new WeakMap<FolioEditor, PdfTab>()
/** Which part of the dialogue is open, if it is. */
export const pdfDialog = (e: FolioEditor): PdfTab | null => DIALOG.get(e) ?? null
export function openPdfDialog(e: FolioEditor, tab: PdfTab = 'general'): void {
  DIALOG.set(e, tab)
  e.touch()
}
export function closePdfDialog(e: FolioEditor): void {
  DIALOG.delete(e)
  e.touch()
}

export interface PdfGate {
  /** It cannot be made at all, as it is asked for. */
  refused: readonly FidelityNote[]
  /** Errors in the publication: it is not made with these unless someone says to. */
  blocking: readonly FolioProblem[]
  warnings: readonly FolioProblem[]
  /** What the file will not have, or will have otherwise. */
  notes: readonly FidelityNote[]
}

export function pdfGate(e: FolioEditor, settings = pdfSettings(e)): PdfGate {
  const source = pdfSource(e)
  const notes = source ? pdfFidelity(source, settings) : []
  const problems = e.problems()
  return { refused: notes.filter((n) => n.blocks), notes: notes.filter((n) => !n.blocks), blocking: problems.filter((p) => p.severity === 'error'), warnings: problems.filter((p) => p.severity === 'warning') }
}

/** Begin the file, in the background. Null when something stands in its way: `anyway` passes over what is wrong in the publication, never over what cannot be done. */
export function startPdf(e: FolioEditor, { anyway = false, settings = pdfSettings(e) }: { anyway?: boolean; settings?: PdfSettings } = {}): { id: string; done: Promise<ExportJobState> } | null {
  const source = pdfSource(e)
  const gate = pdfGate(e, settings)
  if (!source || gate.refused.length || (gate.blocking.length && !anyway)) return null
  return exportJobs.start({ descriptor: folioPdf, payload: source, options: { ...settings }, documentName: pdfName(e), autoDownload: true })
}

/** The whole book as one file: its publications in order, each as it is now. */
export async function startBookPdf(e: FolioEditor, book: Pick<FolioBook, 'title' | 'documents'>, settings = pdfSettings(e)): Promise<{ id: string; done: Promise<ExportJobState> } | null> {
  const sources = await sourcesIn(e, book)
  if (!sources.length) return null
  const source: FolioSource = { documents: sources.map((s) => ({ payload: s.payload, title: s.layout.speech.facts.title, facts: s.layout.speech.facts })), title: book.title, language: e.layout.speech.facts.locale }
  if (pdfFidelity(source, settings).some((n) => n.blocks)) return null
  return exportJobs.start({ descriptor: folioPdf, payload: source, options: { ...settings }, documentName: fileName(book.title), autoDownload: true })
}

/** The file itself, for whoever puts it somewhere: a package, the printer. */
export async function makePdf(e: FolioEditor, settings: PdfSettings, signal?: AbortSignal, progress?: (fraction: number) => void): Promise<Uint8Array> {
  const source = pdfSource(e)!
  const { exportFolioPdf } = await import('../io/pdfExport')
  return (await exportFolioPdf({ ...pdfInput(source, settings), subsetWasm, signal, progress })).bytes
}

/* ------------------------------ presets ------------------------------ */

export const pdfPresets = (list: readonly ExportPreset[]): ExportPreset[] => list.filter((p) => p.formatId === folioPdf.format.id)

/** Keep these settings for the project, for everybody in it. The pages chosen are this time's, not the preset's. */
export function savePdfPreset(e: FolioEditor, name: string, id = nid('preset')): string {
  exportPresets.save(e.projectId, { id, name: name.trim(), modeId: folioPdf.modeId, formatId: folioPdf.format.id, options: { ...pdfSettings(e), pages: '' }, targets: 'all', naming: '' })
  return id
}
export const takePreset = (e: FolioEditor, preset: Pick<ExportPreset, 'options'>): void => setPdf(e, { ...readPdfSettings(preset.options), pages: pdfSettings(e).pages })
