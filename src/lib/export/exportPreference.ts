import { EXPORT_FORMATS, type ExportFormat } from './ExportService'

/**
 * The format a document is exported in, as last chosen (37.16): the
 * inspector's one export button exports in it, and the select under it
 * changes it. Per browser, as a preference — never part of a document.
 */

const KEY = 'lattice:doc-export-format'

const isFormat = (value: string | null): value is ExportFormat => EXPORT_FORMATS.some((f) => f.format === value)

/** The format last chosen — Markdown until one is. */
export function rememberedExportFormat(): ExportFormat {
  try {
    const stored = localStorage.getItem(KEY)
    return isFormat(stored) ? stored : 'markdown'
  } catch {
    // no storage (a private window, blocked site data): the default every time
    return 'markdown'
  }
}

export function rememberExportFormat(format: ExportFormat): void {
  try {
    localStorage.setItem(KEY, format)
  } catch {
    // remembered for this page only, by whoever holds it
  }
}
