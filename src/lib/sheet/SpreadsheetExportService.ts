/**
 * SpreadsheetExportService: SpreadsheetBody (canonical JSON) → CSV / XLSX /
 * JSON downloads. Loaded lazily with the rest of the sheet chunk so SheetJS
 * stays out of the main bundle.
 */

import * as XLSX from 'xlsx'
import type { SpreadsheetDocMeta } from '@/types/model'
import { handOver } from '@/lib/storage/handOver'
import { storage } from '@/lib/storage/StorageProvider'
import { downloadBlob, downloadText, slugify } from '@/lib/download'
import type { NumFmt, SheetData, SpreadsheetBody } from './sheetModel'
import { cellKey, displayValueOf, normalizeBody } from './sheetModel'

export type SheetExportFormat = 'xlsx' | 'csv' | 'json'

/**
 * The formats offered, in order. Their names and notes come from the catalog
 * at the call site (33.6): a list of English labels exported from a service is
 * a list nothing can translate.
 */
export const SHEET_EXPORT_FORMATS: SheetExportFormat[] = ['xlsx', 'csv', 'json']

const NUMFMT_TO_Z: Record<NumFmt, string | undefined> = {
  general: undefined,
  number: '#,##0.00',
  integer: '#,##0',
  date: 'yyyy-mm-dd',
  time: 'hh:mm:ss',
  datetime: 'yyyy-mm-dd hh:mm:ss',
  percent: '0.00%',
  currency: '#,##0.00 "€"',
}

/**
 * A sheet name XLSX will accept, unique within the workbook it is being added
 * to. Sanitisation alone is not enough: two distinct names can sanitise to
 * one, `book_append_sheet` throws on the repeat rather than disambiguating,
 * and the rejected promise costs the *whole* export -- every sheet, not the
 * colliding one. So uniqueness has to be a workbook-level pass, and `taken`
 * is the workbook.
 *
 * The suffix is ours rather than SheetJS's `roll` argument so the exported
 * name is predictable: `Q1  summary` twice gives `Q1  summary` and
 * `Q1  summary~2`, and the base is cut only when the suffix would not
 * otherwise fit in 31 characters.
 */
export function workbookSheetName(raw: string, taken: Set<string>): string {
  // XLSX sheet names: at most 31 chars, none of : \ / ? * [ ], and not blank.
  const base = raw.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31).trim() || 'Sheet'
  let name = base
  // Excel compares sheet names case-insensitively, so `taken` must too.
  for (let n = 2; taken.has(name.toLowerCase()); n++) {
    const suffix = `~${n}`
    name = base.slice(0, 31 - suffix.length).trim() + suffix
  }
  taken.add(name.toLowerCase())
  return name
}

function toWorksheet(sheet: SheetData): XLSX.WorkSheet {
  const ws: XLSX.WorkSheet = {}
  let maxR = 0
  let maxC = 0
  for (let r = 0; r < sheet.rows; r++) {
    for (let c = 0; c < sheet.cols; c++) {
      const cell = sheet.cells[cellKey(r, c)]
      if (!cell) continue
      const value = displayValueOf(cell)
      if (value === null && cell.f === undefined) continue
      maxR = Math.max(maxR, r)
      maxC = Math.max(maxC, c)
      const out: XLSX.CellObject = { t: 's', v: '' }
      if (typeof value === 'number') {
        out.t = 'n'
        out.v = value
      } else if (typeof value === 'boolean') {
        out.t = 'b'
        out.v = value
      } else {
        out.t = 's'
        out.v = value ?? ''
      }
      if (cell.f !== undefined) out.f = cell.f
      const z = cell.s?.fmt ? NUMFMT_TO_Z[cell.s.fmt] : undefined
      if (z) out.z = z
      ws[XLSX.utils.encode_cell({ r, c })] = out
    }
  }
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: maxR, c: maxC } })
  const cols: XLSX.ColInfo[] = []
  for (const [i, w] of Object.entries(sheet.colW)) cols[Number(i)] = { wpx: w }
  if (cols.length) ws['!cols'] = cols
  const rows: XLSX.RowInfo[] = []
  for (const [i, h] of Object.entries(sheet.rowH)) rows[Number(i)] = { hpx: h }
  if (rows.length) ws['!rows'] = rows
  return ws
}

async function loadBody(meta: SpreadsheetDocMeta): Promise<SpreadsheetBody> {
  // what was typed a moment ago is still the editor's
  await handOver()
  return normalizeBody(await storage.getDocument(meta.id))
}

/**
 * Export a spreadsheet document. `activeSheet` selects the sheet for CSV
 * (which is single-sheet by nature); XLSX/JSON always carry the whole
 * workbook.
 */
export async function exportSpreadsheet(
  meta: SpreadsheetDocMeta,
  format: SheetExportFormat,
  activeSheet = 0,
): Promise<void> {
  const body = await loadBody(meta)
  const name = slugify(meta.title)

  switch (format) {
    case 'xlsx': {
      const wb = XLSX.utils.book_new()
      const taken = new Set<string>()
      for (const sheet of body.sheets) {
        XLSX.utils.book_append_sheet(wb, toWorksheet(sheet), workbookSheetName(sheet.name, taken))
      }
      const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
      downloadBlob(
        `${name}.xlsx`,
        new Blob([out], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
      )
      return
    }
    case 'csv': {
      const sheet = body.sheets[activeSheet] ?? body.sheets[0]
      const csv = XLSX.utils.sheet_to_csv(toWorksheet(sheet))
      downloadText(`${name}.csv`, csv, 'text/csv')
      return
    }
    case 'json': {
      downloadText(`${name}.json`, JSON.stringify(body, null, 2), 'application/json')
      return
    }
  }
}
