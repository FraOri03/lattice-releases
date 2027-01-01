import { useStore } from '@/store/useStore'
import { digestOf } from '@/lib/creative/modes/folio/model/tables'
import { cellKey, displayValueOf, formatCell, normalizeBody, parseRef, type SheetData } from '@/lib/sheet/sheetModel'
import { storage } from '@/lib/storage/StorageProvider'
import type { SheetValues, TableSources } from '@/lib/creative/modes/folio/editor/tableSource'

/** The project's spreadsheets, as Folio's linked tables read them (29.10): the values a sheet shows, in its own formats. */
export function projectSheets(projectId: string): TableSources {
  return {
    list: () => Object.values(useStore.getState().sheetDocs).filter((d) => d.projectId === projectId).sort((a, b) => a.title.localeCompare(b.title)).map((d) => ({ id: d.id, title: d.title, tabs: d.sheetNames, modifiedAt: d.updatedAt })),
    read: async (id, tab, range) => {
      if (useStore.getState().sheetDocs[id]?.projectId !== projectId) return null
      const raw = await storage.getDocument(id)
      const { sheets } = normalizeBody(raw)
      const sheet = raw ? (sheets.find((s) => s.name === tab) ?? (tab ? undefined : sheets[0])) : undefined
      return sheet ? valuesOf(sheet, range) : null
    },
    subscribe: (changed) => useStore.subscribe((s, before) => s.sheetDocs !== before.sheetDocs && changed()),
  }
}

/** What a sheet shows in a range, or in all of it that is used. */
export function valuesOf(sheet: SheetData, range: string): SheetValues {
  const [a, b] = range.trim().split(':')
  const from = a ? parseRef(a.toUpperCase()) : null
  const to = b ? parseRef(b.toUpperCase()) : from
  let last = { r: -1, c: -1 }
  if (from && to) last = { r: Math.max(from.r, to.r), c: Math.max(from.c, to.c) }
  else for (const [key, cell] of Object.entries(sheet.cells)) {
    if (!formatCell(cell)) continue
    const [r, c] = key.split(':').map(Number)
    last = { r: Math.max(last.r, r), c: Math.max(last.c, c) }
  }
  const first = from && to ? { r: Math.min(from.r, to.r), c: Math.min(from.c, to.c) } : { r: 0, c: 0 }
  // a range that goes past the sheet holds what the sheet has
  last = { r: Math.min(last.r, sheet.rows - 1), c: Math.min(last.c, sheet.cols - 1) }
  const cells = Array.from({ length: Math.max(0, last.r - first.r + 1) }, (_, r) => Array.from({ length: Math.max(0, last.c - first.c + 1) }, (_, c) => sheet.cells[cellKey(first.r + r, first.c + c)]))
  return {
    grid: cells.map((r) => r.map(formatCell)),
    digest: digestOf(cells.map((r) => r.map((c) => (c ? JSON.stringify([displayValueOf(c), c.s?.fmt ?? null]) : '')))),
  }
}
