import { applyToPoint, invert, type Point } from '../../../object/transform'
import { EMPTY_RICH, plainText } from '../../../services/richText'
import { FolioLayout, textBox } from '../layout/layout'
import type { PlacedCell } from '../layout/tableLayout'
import { INLINE, insertObject } from '../model/anchors'
import { newFrame, frameDomain, frameText } from '../model/document'
import { ownStory } from '../model/overrides'
import { applyFolioPatch, batch, textPatch, updateIn, type FolioPatch } from '../model/patch'
import { allStories, canMerge, cellOf, cellsIn, evenColumns, fillTable, fitWidth, gridOf, homeOf, insertColumns, insertRows, LEAST_COLUMN, LEAST_ROW, mergeCells, newTable, ownerAt, parseValues, removeColumns, removeRows, setBorders, setCells, setColumns, setHeads, setRows, sortRows, spanAt, splitCells, wholeRange, type BorderSet, type CellPlace, type TableEdit } from '../model/tables'
import type { CellLook, CellRange, FolioTable, TableColumn, TableLook, TableRow, TableStroke } from '../model/tableTypes'
import type { FolioPayload, FolioStory } from '../model/types'
import type { FolioEditor } from './editor'
import { frameFor, freeArea } from './frames'
import { editText } from './story'

/** Tables as they are worked with (29.10): which cells are chosen, and what is done to them. */

export interface CellSelection {
  tableId: string
  frameId: string
  /** Where the choice began, and where it has got to. */
  anchor: CellPlace
  focus: CellPlace
}

export interface ActiveTable {
  story: FolioStory
  table: FolioTable
  frameId: string
  /** The cells chosen, or the one being typed in; `null` when it is the table as a whole that is. */
  range: CellRange | null
}

export const rangeOf = (s: CellSelection): CellRange => ({ r0: s.anchor.row, c0: s.anchor.column, r1: s.focus.row, c1: s.focus.column })
const everything = (t: FolioTable): CellRange => ({ r0: 0, c0: 0, r1: t.rows.length - 1, c1: t.columns.length - 1 })

/** The table being worked on: the one with cells chosen, the one being typed in, or the one in the frame selected. */
export function activeTable(editor: FolioEditor, p: FolioPayload | null = editor.payload): ActiveTable | null {
  if (!p) return null
  if (editor.cells) {
    const story = p.stories[editor.cells.tableId]
    return story?.table ? { story, table: story.table, frameId: editor.cells.frameId, range: wholeRange(story.table, rangeOf(editor.cells)) } : null
  }
  if (editor.textEdit) {
    const home = homeOf(p.stories, editor.textEdit.storyId)
    const s = home && spanAt(home.table.table!, home.row, home.column)
    return home && s ? { story: home.table, table: home.table.table!, frameId: editor.textEdit.frameId, range: { r0: home.row, c0: home.column, r1: home.row + s.rows - 1, c1: home.column + s.columns - 1 } } : null
  }
  if (editor.selected.size !== 1) return null
  const [frameId] = editor.selected
  const story = p.stories[editor.locate(frameId)?.frame.domain.text?.storyId ?? '']
  return story?.table ? { story, table: story.table, frameId, range: null } : null
}

export function selectCells(editor: FolioEditor, frameId: string, tableId: string, anchor: CellPlace, focus: CellPlace = anchor): void {
  if (editor.textEdit) editor.setTextEdit(null)
  editor.selected = new Set([frameId])
  editor.contentOf = null
  editor.cells = { tableId, frameId, anchor, focus }
  editor.touch()
}

/** The step a change to a table makes: the table, the stories it made, and those no cell has any more. */
export function tablePatch(p: FolioPayload, storyId: string, edit: TableEdit): FolioPatch | null {
  const story = p.stories[storyId]
  if (!story?.table) return null
  const after: Record<string, FolioStory | null> = { ...edit.stories }
  if (edit.table !== story.table) {
    const kept = new Set(allStories(edit.table))
    for (const id of allStories(story.table)) if (!kept.has(id)) after[id] = null
    after[storyId] = { ...story, table: edit.table }
  }
  const ids = Object.keys(after)
  return ids.length ? { op: 'stories', before: Object.fromEntries(ids.map((id) => [id, p.stories[id] ?? null])), after } : null
}

type Change = (t: FolioTable, range: CellRange, stories: FolioPayload['stories']) => TableEdit | FolioTable | null

/** Change the table being worked on, as one step. A table a master lends is copied to the page first. */
export function editTable(editor: FolioEditor, change: Change, label: string = editor.text.table, merge?: string): boolean {
  const start = editor.payload
  const on = activeTable(editor)
  if (!start || !on) return false
  const own = ownStory(start, on.frameId)
  const p = own ? applyFolioPatch(start, own.patch) : start
  const id = own?.storyId ?? on.story.id
  const table = p.stories[id]?.table
  const made = table && change(table, on.range ?? everything(table), p.stories)
  if (!made) return false
  const patch = tablePatch(p, id, 'columns' in made ? { table: made, stories: {} } : made)
  if (!patch) return false
  if (own && editor.cells) editor.cells = { ...editor.cells, tableId: id }
  if (own && editor.textEdit) editor.setTextEdit(null)
  return editor.apply(batch([own?.patch, patch]), label, merge)
}

/** How wide the columns are now, as laid out. */
export function columnWidths(editor: FolioEditor, on: ActiveTable): number[] {
  const xs = editor.layout.tableOf(on.story.id)?.layout.xs
  return on.table.columns.map((c, i) => (xs && xs.length === on.table.columns.length + 1 ? xs[i + 1] - xs[i] : c.width))
}

export function rowHeights(editor: FolioEditor, on: ActiveTable): number[] {
  const out = on.table.rows.map((r) => r.height)
  const layout = editor.layout.tableOf(on.story.id)?.layout
  // a row the end of a frame has divided is as high as its parts
  const begun = new Map<number, number>()
  for (let i = 0; layout && i < layout.known; i++) for (const r of layout.part(i)!.rows) if (!r.again) out[r.index] = r.height + (begun.get(r.index) ?? 0), begun.set(r.index, out[r.index])
  return out
}

/* ------------------------------ making one ------------------------------ */

/** Put a table in the text at the caret, in the empty text frame selected, or in a frame of its own in the margins. */
export function insertTable(editor: FolioEditor, rows: number, columns: number, headerRows = 0, make?: (width: number) => TableEdit): string | null {
  const p = editor.payload
  if (!p) return null
  const made = (width: number) => make?.(width) ?? newTable(rows, columns, width, { headerRows })
  const fresh = (edit: TableEdit, story: FolioStory): FolioPatch => {
    const after = { ...edit.stories, [story.id]: { ...story, content: EMPTY_RICH, table: edit.table } }
    return { op: 'stories', before: Object.fromEntries(Object.keys(after).map((id) => [id, p.stories[id] ?? null])), after }
  }
  const done = (id: string, tableId: string) => {
    selectCells(editor, id, tableId, { row: 0, column: 0 })
    const own = editor.payload?.stories[tableId]?.table
    if (own) void editText(editor, id)
    return id
  }
  const te = editor.textEdit
  const host = te && !homeOf(p.stories, te.storyId) ? editor.locate(te.frameId) : null
  if (te && host?.frame.domain.text) {
    const text = host.frame.domain.text
    const width = (textBox(host.frame.domain, text).width - text.gutter * (text.columns - 1)) / text.columns
    const edit = made(width)
    const story: FolioStory = { id: `${te.storyId}-t${Object.keys(edit.stories)[0]}`, name: '', content: EMPTY_RICH }
    const f = newFrame('', 'V', editor.text.tableFrame, { x: 0, y: 0 }, frameDomain({ width, height: tableHeight(p, story, edit, width), content: 'text', text: frameText(story.id), anchor: { ...INLINE } }))
    const frame = { ...f, parentId: null }
    const into = p.stories[te.storyId]
    const ok = editor.apply(batch([fresh(edit, story), { op: 'insert', objects: [frame] }, textPatch(into.id, into.content, insertObject(into.content, Math.min(te.caret.anchor, te.caret.focus), frame, undefined))]), editor.text.insertTable)
    return ok ? done(frame.id, story.id) : null
  }
  const [only] = editor.selected.size === 1 ? editor.selection() : []
  const story = only?.frame.domain.text && !only.frame.domain.override ? p.stories[only.frame.domain.text.storyId] : undefined
  if (only && story && !story.table && plainText(story.content).length <= 1 && !only.frame.flags.locked) {
    const edit = made(textBox(only.frame.domain, only.frame.domain.text!).width)
    return editor.apply(fresh(edit, story), editor.text.insertTable) ? done(only.frame.id, story.id) : null
  }
  const area = freeArea(editor, true)
  if (!area) return null
  const edit = made(area.width)
  const spec = (height: number) => frameFor(editor, { content: 'text', rect: { ...area, height } }, p)
  const probe = spec(area.height)
  if (!probe?.storyId) return null
  const high = tableHeight(p, { id: probe.storyId, name: '', content: EMPTY_RICH }, edit, area.width)
  const built = spec(Math.min(area.height, high))
  if (!built?.storyId) return null
  const after = applyFolioPatch(p, built.patch)
  const f = after.tree.objects[built.id]
  const ok = editor.apply(batch([built.patch, updateIn(after.tree, [{ ...f, name: editor.text.tableFrame }]), fresh(edit, after.stories[built.storyId])]), editor.text.insertTable)
  return ok ? done(built.id, built.storyId) : null
}

/** How high a table is with all its rows one under the other. */
function tableHeight(p: FolioPayload, story: FolioStory, edit: TableEdit, width: number): number {
  return Math.max(LEAST_ROW, FolioLayout.measureTable(p, { ...story, table: edit.table }, edit.stories, width))
}

/** Make the frames of the table no higher than what they show. */
export function fitTableFrame(editor: FolioEditor): boolean {
  const p = editor.payload
  const on = activeTable(editor)
  const l = on && editor.locate(on.frameId)
  if (!p || !on || !l?.frame.domain.text || l.frame.domain.override) return false
  const { insets } = l.frame.domain.text
  const height = FolioLayout.measureTable(p, on.story, {}, textBox(l.frame.domain, l.frame.domain.text).width) + insets.top + insets.bottom
  const raw = p.tree.objects[on.frameId]
  return raw.domain.type === 'folio.frame' && editor.apply(updateIn(p.tree, [{ ...raw, domain: { ...raw.domain, height } }]), editor.text.resize)
}

/* ------------------------------ rows and columns ------------------------------ */

export function addRows(editor: FolioEditor, where: 'above' | 'below'): boolean {
  const on = activeTable(editor)
  if (!on) return false
  const r = on.range ?? { r0: 0, r1: on.table.rows.length - 1, c0: 0, c1: 0 }
  const count = on.range ? r.r1 - r.r0 + 1 : 1
  const ok = editTable(editor, (t) => insertRows(t, where === 'above' ? r.r0 : r.r1 + 1, count, where === 'above' ? r.r0 : r.r1), editor.text.tableRows)
  if (ok && where === 'above' && editor.cells) shift(editor, count, 0)
  return ok
}

export function addColumns(editor: FolioEditor, where: 'before' | 'after'): boolean {
  const on = activeTable(editor)
  if (!on) return false
  const r = on.range ?? { c0: 0, c1: on.table.columns.length - 1, r0: 0, r1: 0 }
  const count = on.range ? r.c1 - r.c0 + 1 : 1
  const ok = editTable(editor, (t) => insertColumns(t, where === 'before' ? r.c0 : r.c1 + 1, count, where === 'before' ? r.c0 : r.c1), editor.text.tableColumns)
  if (ok && where === 'before' && editor.cells) shift(editor, 0, count)
  return ok
}

function shift(editor: FolioEditor, rows: number, columns: number): void {
  const c = editor.cells!
  const by = (at: CellPlace) => ({ row: at.row + rows, column: at.column + columns })
  editor.cells = { ...c, anchor: by(c.anchor), focus: by(c.focus) }
  editor.touch()
}

const leaveCell = (editor: FolioEditor, on: ActiveTable) => {
  if (editor.textEdit && on.range) selectCells(editor, on.frameId, on.story.id, { row: on.range.r0, column: on.range.c0 })
}

export function deleteRows(editor: FolioEditor): boolean {
  const on = activeTable(editor)
  if (!on?.range) return false
  leaveCell(editor, on)
  return editTable(editor, (t, r) => removeRows(t, r.r0, r.r1), editor.text.tableRows)
}

export function deleteColumns(editor: FolioEditor): boolean {
  const on = activeTable(editor)
  if (!on?.range) return false
  leaveCell(editor, on)
  return editTable(editor, (t, r) => removeColumns(t, r.c0, r.c1), editor.text.tableColumns)
}

/** How many rows and columns the table has. What goes is taken from the end; the footer stays. */
export function resizeTable(editor: FolioEditor, rows: number, columns: number): boolean {
  return editTable(editor, (t) => {
    let out: TableEdit = { table: t, stories: {} }
    const take = (e: TableEdit | null) => {
      if (e) out = { table: e.table, stories: { ...out.stories, ...e.stories } }
    }
    const end = t.rows.length - t.footerRows
    if (rows > t.rows.length) take(insertRows(out.table, end, rows - t.rows.length, Math.max(0, end - 1)))
    else if (rows < t.rows.length) take(removeRows(out.table, end - (t.rows.length - rows), end - 1))
    if (columns > t.columns.length) take(insertColumns(out.table, t.columns.length, columns - t.columns.length))
    else if (columns < t.columns.length) take(removeColumns(out.table, columns, t.columns.length - 1))
    return out.table === t ? null : out
  })
}

export const mergeable = (editor: FolioEditor): boolean => {
  const on = activeTable(editor)
  return !!on?.range && canMerge(on.table, on.range)
}
export const splittable = (editor: FolioEditor): boolean => {
  const on = activeTable(editor)
  return !!on && cellsIn(on.table, on.range ?? everything(on.table)).some((c) => c.cell.columnSpan > 1 || c.cell.rowSpan > 1)
}

export function merge(editor: FolioEditor): boolean {
  return !!activeTable(editor)?.range && editTable(editor, mergeCells, editor.text.mergeCells)
}
export const split = (editor: FolioEditor): boolean => editTable(editor, splitCells, editor.text.splitCells)

export function distribute(editor: FolioEditor, what: 'rows' | 'columns'): boolean {
  const on = activeTable(editor)
  if (!on) return false
  if (what === 'columns') {
    const widths = columnWidths(editor, on)
    return editTable(editor, (t, r) => evenColumns(t, r.c0, r.c1, widths), editor.text.tableColumns)
  }
  const heights = rowHeights(editor, on)
  return editTable(editor, (t, r) => {
    const each = heights.slice(r.r0, r.r1 + 1)
    return setRows(t, r.r0, r.r1, { height: each.reduce((a, b) => a + b, 0) / each.length, sizing: 'atLeast' })
  }, editor.text.tableRows)
}

export function fitTable(editor: FolioEditor): boolean {
  const on = activeTable(editor)
  const f = on && editor.locate(on.frameId)?.frame.domain
  if (!on || !f?.text) return false
  const widths = columnWidths(editor, on)
  return editTable(editor, (t) => fitWidth(t, textBox(f, f.text!).width, widths), editor.text.tableColumns)
}

export function sortTable(editor: FolioEditor, down: boolean): boolean {
  const on = activeTable(editor)
  if (!on) return false
  const column = on.range?.c0 ?? 0
  const ok = editTable(editor, (t, _, stories) => sortRows(t, column, down, stories), editor.text.sortTable)
  if (!ok) editor.say('cannotSort')
  return ok
}

/* ------------------------------ setting ------------------------------ */

export const setColumn = (editor: FolioEditor, change: Partial<TableColumn>) => editTable(editor, (t, r) => setColumns(t, r.c0, r.c1, change), editor.text.tableColumns)
export const setRow = (editor: FolioEditor, change: Partial<Omit<TableRow, 'id' | 'cells'>>) => editTable(editor, (t, r) => setRows(t, r.r0, r.r1, change), editor.text.tableRows)
export const setHeaders = (editor: FolioEditor, header: number, footer: number) => editTable(editor, (t) => setHeads(t, header, footer), editor.text.table)
export const setTable = (editor: FolioEditor, change: Partial<Pick<FolioTable, 'repeatHeader' | 'repeatFooter' | 'divideRows' | 'link'>>) => editTable(editor, (t) => Object.fromEntries(Object.entries({ ...t, ...change }).filter(([, v]) => v !== undefined)) as unknown as FolioTable, editor.text.table)
export const setTableLook = (editor: FolioEditor, change: Partial<TableLook>) => editTable(editor, (t) => ({ ...t, look: { ...t.look, ...change } }), editor.text.table)
export const setCellLook = (editor: FolioEditor, change: Partial<CellLook>, merge?: string) => editTable(editor, (t, r) => setCells(t, r, (c) => ({ ...c, look: { ...c.look, ...change } })), editor.text.cells, merge)
export const setCellBorders = (editor: FolioEditor, which: BorderSet, stroke: TableStroke | null | undefined) => editTable(editor, (t, r) => setBorders(t, r, which, stroke), editor.text.cells)

/** Empty the cells chosen; they keep their look. */
export function clearCells(editor: FolioEditor): boolean {
  const p = editor.payload
  const on = activeTable(editor)
  if (!p || !on?.range) return false
  return editor.apply(batch(cellsIn(on.table, on.range).map(({ cell }) => {
    const s = p.stories[cell.storyId]
    const last = s?.content[s.content.length - 1]
    return s && textPatch(s.id, s.content, [{ ...last, insert: '\n' }])
  })), editor.text.type)
}

/* ------------------------------ pointing and moving ------------------------------ */

/** The cell of a frame's table under a point of the pasteboard, or, past its edge, the nearest: in any of its parts, when a text's columns have divided it, or in one. */
export function cellAt(editor: FolioEditor, frameId: string, at: Point, only?: number): { tableId: string; cell: PlacedCell; x: number; y: number; over: boolean; part: number } | null {
  const text = editor.locate(frameId)?.frame.domain.text
  const made = text && editor.layout.tableOf(text.storyId)
  if (!text || !made) return null
  let best: { cell: PlacedCell; x: number; y: number; part: number } | null = null
  let least = Infinity
  made.frames.forEach((f, i) => {
    if (f.id !== frameId || (only !== undefined && i !== only)) return
    const l = made.places ? editor.located(made.places[i]) : editor.locate(frameId)
    const back = l && invert(l.matrix)
    if (!l || !back) return
    const box = textBox(l.frame.domain, text)
    const q = applyToPoint(back, at)
    const [x, y] = [q.x - box.x, q.y - box.y]
    for (const c of made.layout.part(i)?.cells ?? []) {
      const d = Math.max(0, c.x - x, x - c.x - c.width) ** 2 + Math.max(0, c.y - y, y - c.y - c.height) ** 2
      if (d < least) [best, least] = [{ cell: c, x, y, part: i }, d]
      if (!d) break
    }
  })
  return best && { tableId: text.storyId, ...(best as { cell: PlacedCell; x: number; y: number; part: number }), over: least === 0 }
}

/** The edge between two columns, or under a row, that a point is on. */
export function tableEdgeAt(editor: FolioEditor, frameId: string, at: Point, reach: number): { axis: 'x' | 'y'; index: number } | null {
  const hit = cellAt(editor, frameId, at)
  const made = hit && editor.layout.tableOf(hit.tableId)
  if (!hit || !made) return null
  const part = made.layout.part(hit.part)!
  if (hit.y < -reach || hit.y > part.height + reach || hit.x < -reach || hit.x > part.width + reach) return null
  const { cell: c } = hit
  const table = editor.shown!.stories[hit.tableId].table!
  const span = spanAt(table, c.row, c.column)
  if (Math.abs(hit.x - c.x - c.width) <= reach) return { axis: 'x', index: c.column + span.columns - 1 }
  if (Math.abs(hit.x - c.x) <= reach && c.column > 0) return { axis: 'x', index: c.column - 1 }
  if (Math.abs(hit.y - c.y - c.height) <= reach) return { axis: 'y', index: c.row + span.rows - 1 }
  if (Math.abs(hit.y - c.y) <= reach && c.row > 0) return { axis: 'y', index: c.row - 1 }
  return null
}

/** A column made wider, or a row higher. With `keep`, the next column gives what this one takes and the table stays as wide. */
export function edgeMoved(t: FolioTable, edge: { axis: 'x' | 'y'; index: number }, by: number, now: { widths: readonly number[]; heights: readonly number[] }, keep: boolean): FolioTable {
  if (edge.axis === 'y') return setRows(t, edge.index, edge.index, { height: Math.max(LEAST_ROW, now.heights[edge.index] + by) })
  const own = now.widths[edge.index]
  const next = now.widths[edge.index + 1]
  const most = keep && next !== undefined ? next - LEAST_COLUMN : Infinity
  const d = Math.max(LEAST_COLUMN - own, Math.min(most, by))
  const out = setColumns(t, edge.index, edge.index, { width: own + d, sizing: 'fixed' })
  return keep && next !== undefined ? setColumns(out, edge.index + 1, edge.index + 1, { width: next - d, sizing: 'fixed' }) : out
}

/** Go to a cell and type in it: all that is in it is selected, as in a sheet. */
export function editCell(editor: FolioEditor, on: Pick<ActiveTable, 'story' | 'table' | 'frameId'>, row: number, column: number, whole = true): boolean {
  const own = ownerAt(on.table, row, column)
  const id = cellOf(on.table, own.row, own.column)?.storyId
  const story = id && editor.payload?.stories[id]
  if (!story) return false
  const place = editor.layout.cellPlace(story.id)
  const end = plainText(story.content).length - 1
  editor.setTextEdit({ storyId: story.id, frameId: place?.frame.id ?? on.frameId, caret: { anchor: whole ? 0 : end, focus: end }, pending: null })
  return true
}

/** The cell after the one being typed in, or before it. After the last there is another row. */
export function stepCell(editor: FolioEditor, by: 1 | -1): boolean {
  const on = activeTable(editor)
  if (!on?.range) return false
  const n = on.table.columns.length
  const { owner } = gridOf(on.table)
  let at = on.range.r0 * n + on.range.c0
  do at += by
  while (at >= 0 && at < owner.length && owner[at] !== at)
  if (at < 0) return false
  if (at < owner.length) return go(editor, on, Math.floor(at / n), at % n)
  if (!editTable(editor, (t) => insertRows(t, t.rows.length - t.footerRows, 1), editor.text.tableRows)) return false
  const now = activeTable(editor)
  return !!now && go(editor, now, now.table.rows.length - now.table.footerRows - 1, 0)
}

function go(editor: FolioEditor, on: ActiveTable, row: number, column: number): boolean {
  if (editor.textEdit) return editCell(editor, on, row, column)
  selectCells(editor, on.frameId, on.story.id, { row, column })
  return true
}

/** From a cell to the one beside it, or with `extend` as far as it. */
export function moveCells(editor: FolioEditor, dx: number, dy: number, extend: boolean): boolean {
  const on = activeTable(editor)
  if (!on?.range) return false
  const from = editor.cells?.focus ?? { row: on.range.r0, column: on.range.c0 }
  const s = spanAt(on.table, from.row, from.column)
  const row = from.row + (dy > 0 ? s.rows : dy)
  const column = from.column + (dx > 0 ? s.columns : dx)
  if (row < 0 || column < 0 || row >= on.table.rows.length || column >= on.table.columns.length) return false
  const to = ownerAt(on.table, row, column)
  if (editor.textEdit) return editCell(editor, on, to.row, to.column, false)
  selectCells(editor, on.frameId, on.story.id, extend && editor.cells ? editor.cells.anchor : to, to)
  return true
}

/** What the cells chosen say, as a sheet takes it: a tab between columns, a line for each row. */
export function cellValues(editor: FolioEditor): string | null {
  const p = editor.payload
  const on = activeTable(editor)
  if (!p || !on?.range) return null
  const { r0, r1, c0, c1 } = on.range
  const said = new Map(cellsIn(on.table, on.range).map((c) => [`${c.row}:${c.column}`, plainText(p.stories[c.cell.storyId]?.content ?? []).slice(0, -1)]))
  const quoted = (s: string) => (/[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  return Array.from({ length: r1 - r0 + 1 }, (_, r) => Array.from({ length: c1 - c0 + 1 }, (_, c) => quoted(said.get(`${r0 + r}:${c0 + c}`) ?? '')).join('\t')).join('\n')
}

/** Values copied from a sheet, put in the cells from the one being worked in on. While a cell is typed in, one value is text, and is not taken. */
export function pasteValues(editor: FolioEditor, text: string): boolean {
  const on = activeTable(editor)
  if (!on?.range || (editor.textEdit && (text.length < 2 || !text.includes('\t')))) return false
  const at = { row: on.range.r0, column: on.range.c0 }
  leaveCell(editor, on)
  return editTable(editor, (t, _, stories) => fillTable(t, parseValues(text, '\t'), stories, at), editor.text.fillTable)
}
