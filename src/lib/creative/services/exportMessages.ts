import { onCatalog } from '@/lib/i18n'
import { catalogueExtension, extendCreativeCatalogue } from '../tools/terminology'

/**
 * The words of the shared export dialogue and its jobs (26.12).
 *
 * The dialogue is the Core's — every environment exports through it — so its
 * words are the suite's, registered as the `exportDialog` namespace of the
 * creative catalogue by the chunk that draws it, not bundled into the first
 * load. A format's own words (its options, what it changes) are its
 * environment's.
 */

export const exportDialogEn = {
  title: 'Export',
  format: 'Format',
  options: 'Options',
  preset: 'Preset',
  noPreset: 'None',
  presetHint: 'Presets belong to the project: everyone working in it can use them',
  savePreset: 'Save as a preset',
  presetName: 'Preset name',
  save: 'Save',
  deletePreset: 'Delete this preset',
  what: 'What to export',
  allTargets: (n: number) => (n === 1 ? 'The artboard' : `All ${n} artboards`),
  activeTarget: (name: string) => `Only “${name}”`,
  chosenTargets: 'These artboards',
  assets: (n: number) => (n === 1 ? 'The selected object, as its own file' : `The ${n} selected objects, each its own file`),
  whole: 'The whole drawing',
  naming: 'File names',
  namingHint: 'Write a name, or use {document}, {target}, {index}, {scale} and {date}',
  files: (n: number) => (n === 1 ? 'The file' : `The ${n} files`),
  archive: (name: string) => `Downloaded together as ${name}`,
  changes: 'What this export changes',
  nothingChanged: 'Nothing is changed or left out',
  preparing: 'Reading the document…',
  run: 'Export',
  cancel: 'Cancel',
  noFormats: 'This environment has nothing to export to yet',
  noTargets: 'Choose at least one artboard',
  also: 'Formats',
  estimate: (size: string) => `About ${size}`,
  estimating: 'Estimating the size…',
  jobs: 'Exports',
  jobRunning: (pct: number | null) => (pct === null ? 'Exporting…' : `${pct}%`),
  jobDone: 'Ready',
  jobFailed: (reason: string) => `Failed: ${reason}`,
  jobCancelled: 'Cancelled',
  download: 'Download',
  cancelJob: 'Cancel this export',
  clear: 'Clear finished',
  started: (label: string) => `${label}: exporting in the background`,
}

export type ExportDialogCatalog = typeof exportDialogEn

export const exportDialogIt: ExportDialogCatalog = {
  title: 'Esporta',
  format: 'Formato',
  options: 'Opzioni',
  preset: 'Preimpostazione',
  noPreset: 'Nessuna',
  presetHint: 'Le preimpostazioni appartengono al progetto: chiunque ci lavori può usarle',
  savePreset: 'Salva come preimpostazione',
  presetName: 'Nome della preimpostazione',
  save: 'Salva',
  deletePreset: 'Elimina questa preimpostazione',
  what: 'Cosa esportare',
  allTargets: (n: number) => (n === 1 ? 'La tavola da disegno' : `Tutte le ${n} tavole da disegno`),
  activeTarget: (name: string) => `Solo «${name}»`,
  chosenTargets: 'Queste tavole da disegno',
  assets: (n: number) => (n === 1 ? 'L’oggetto selezionato, in un file proprio' : `I ${n} oggetti selezionati, ciascuno in un file proprio`),
  whole: 'L’intero disegno',
  naming: 'Nomi dei file',
  namingHint: 'Scrivi un nome, o usa {document}, {target}, {index}, {scale} e {date}',
  files: (n: number) => (n === 1 ? 'Il file' : `I ${n} file`),
  archive: (name: string) => `Scaricati insieme come ${name}`,
  changes: 'Cosa cambia questa esportazione',
  nothingChanged: 'Nulla viene cambiato o escluso',
  preparing: 'Lettura del documento…',
  run: 'Esporta',
  cancel: 'Annulla',
  noFormats: 'Questo ambiente non ha ancora formati di esportazione',
  noTargets: 'Scegli almeno una tavola da disegno',
  also: 'Formati',
  estimate: (size: string) => `Circa ${size}`,
  estimating: 'Stima della dimensione…',
  jobs: 'Esportazioni',
  jobRunning: (pct: number | null) => (pct === null ? 'Esportazione…' : `${pct}%`),
  jobDone: 'Pronta',
  jobFailed: (reason: string) => `Non riuscita: ${reason}`,
  jobCancelled: 'Annullata',
  download: 'Scarica',
  cancelJob: 'Annulla questa esportazione',
  clear: 'Rimuovi le concluse',
  started: (label: string) => `${label}: esportazione in background`,
}

let registered = false

/** Register the dialogue's words in both catalogues. Idempotent. */
export function registerExportDialogCatalogue(): void {
  if (registered) return
  registered = true
  onCatalog('en', (c) => extendCreativeCatalogue(c, 'exportDialog', exportDialogEn))
  onCatalog('it', (c) => extendCreativeCatalogue(c, 'exportDialog', exportDialogIt))
}

/** The dialogue's words for the catalogue in use; English before registration. */
export function exportDialogText(catalog: object): ExportDialogCatalog {
  return catalogueExtension<ExportDialogCatalog>(catalog, 'exportDialog') ?? exportDialogEn
}
