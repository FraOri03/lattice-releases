import { batch, type FolioPatch } from '../model/patch'
import { fillTable, tableFrom, tablesOf } from '../model/tables'
import type { TableLink } from '../model/tableTypes'
import type { FolioEditor } from './editor'
import { activeTable, insertTable, tablePatch } from './tables'

/**
 * Tables filled from a spreadsheet of the project (29.10). A link is a mark of
 * what was taken in: the table is out of date when what is there now has another
 * mark, not when the spreadsheet was merely saved again. What is out of date is
 * said, and taken in when asked for, or by itself where the link says so.
 */

export interface SheetInfo {
  id: string
  title: string
  tabs: readonly string[]
  modifiedAt: number
}

export interface SheetValues {
  /** As the sheet shows them to whoever is reading: a decimal comma for one, a point for another. */
  grid: string[][]
  /** A mark of what they are, the same for everyone. */
  digest: string
}

/** The project's spreadsheets, as whoever holds them gives them. */
export interface TableSources {
  list(): readonly SheetInfo[]
  /** The values of a sheet; `null` when it, or its tab, is gone. */
  read(sheetId: string, tab: string, range: string): Promise<SheetValues | null>
  subscribe(changed: () => void): () => void
}

export type SourceState = 'current' | 'stale' | 'missing'

/** Fill a table from a spreadsheet and link it: the one being worked on, or with `fresh` a new one. */
export async function linkTable(editor: FolioEditor, link: Omit<TableLink, 'digest'>, fresh: boolean): Promise<boolean> {
  const target = fresh ? null : activeTable(editor)?.story.id
  const read = await editor.sheets?.read(link.sheetId, link.tab, link.range)
  const grid = read?.grid
  if (!read || !grid?.length) return editor.say(read ? 'emptySheet' : 'sheetGone'), false
  const linked: TableLink = { ...link, digest: read.digest }
  let ok: boolean
  if (fresh) ok = !!insertTable(editor, grid.length, 0, 0, (width) => tableFrom(grid, width, { headerRows: grid.length > 1 ? 1 : 0, link: linked }))
  else ok = !!target && take(editor, [{ id: target, grid, link: linked }])
  if (ok) await checkTables(editor, false)
  return ok
}

interface Taken {
  id: string
  grid: string[][]
  link: TableLink
}

function take(editor: FolioEditor, list: readonly Taken[]): boolean {
  const p = editor.payload
  if (!p) return false
  return editor.apply(batch(list.map(({ id, grid, link }): FolioPatch | null => {
    const table = p.stories[id]?.table
    const made = table && fillTable(table, grid, p.stories, undefined, true)
    return made ? tablePatch(p, id, { ...made, table: { ...made.table, link } }) : null
  })), editor.text.updateTable)
}

/** Look at what the linked tables are filled from, and take in what the links that follow it want. */
export async function checkTables(editor: FolioEditor, canEdit: boolean, now: readonly string[] = []): Promise<void> {
  const start = editor.payload
  if (!start || !editor.sheets) return
  const linked = tablesOf(start.stories).filter((s) => s.table!.link)
  const read = await Promise.all(linked.map(async (s) => ({ id: s.id, link: s.table!.link!, values: await editor.sheets!.read(s.table!.link!.sheetId, s.table!.link!.tab, s.table!.link!.range).catch(() => null) })))
  const p = editor.payload
  if (!p) return
  const states = new Map<string, SourceState>()
  const want: Taken[] = []
  for (const { id, link, values } of read) {
    // it may have been unlinked, or linked elsewhere, meanwhile
    if (p.stories[id]?.table?.link !== link) continue
    const digest = values?.grid.length ? values.digest : null
    states.set(id, !digest ? 'missing' : digest === link.digest ? 'current' : 'stale')
    if (digest && digest !== link.digest && canEdit && (link.follow || now.includes(id))) want.push({ id, grid: values!.grid, link: { ...link, digest } })
  }
  if (want.length && take(editor, want)) for (const w of want) states.set(w.id, 'current')
  const same = states.size === editor.tableSources.size && [...states].every(([id, s]) => editor.tableSources.get(id) === s)
  if (same) return
  editor.tableSources = states
  editor.sourcesChanged()
}

/** Take in all that is out of date. */
export function updateTables(editor: FolioEditor): Promise<void> {
  return checkTables(editor, true, editor.payload ? tablesOf(editor.payload.stories).map((s) => s.id) : [])
}
