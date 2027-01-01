import { nid } from '@/lib/id'
import { batch, type FolioPatch } from '../model/patch'
import { CELL_KEYS, cellsIn, DEFAULT_CELL, DEFAULT_TABLE, resolveLook, setCells, TABLE_KEYS, tablesOf, type Stories } from '../model/tables'
import type { CellLook, CellStyle, FolioTable, TableLook, TableStyle } from '../model/tableTypes'
import type { FolioPayload } from '../model/types'
import type { FolioEditor } from './editor'
import { activeTable, editTable } from './tables'

/** Table and cell styles (29.10), as the others are worked with: made of what is selected, given, redefined, and told from what was set by hand. */

export type TableStyleKind = 'table' | 'cell'
export const TABLE_STYLE_KINDS: readonly TableStyleKind[] = ['table', 'cell']
export const isTableKind = (kind: string): kind is TableStyleKind => kind === 'table' || kind === 'cell'
type AnyStyle = TableStyle | CellStyle
type Look = Partial<TableLook & CellLook>

export const tableStyleList = (p: FolioPayload, kind: TableStyleKind): readonly AnyStyle[] => (kind === 'table' ? p.tableStyles : p.cellStyles)
export const tableStylePatch = (p: FolioPayload, kind: TableStyleKind, list: readonly AnyStyle[]): FolioPatch =>
  kind === 'table' ? { op: 'doc', before: { tableStyles: p.tableStyles }, after: { tableStyles: list as readonly TableStyle[] } } : { op: 'doc', before: { cellStyles: p.cellStyles }, after: { cellStyles: list as readonly CellStyle[] } }

const all = (t: FolioTable) => ({ r0: 0, c0: 0, r1: t.rows.length - 1, c1: t.columns.length - 1 })
const chosen = (editor: FolioEditor) => {
  const on = activeTable(editor)
  return on && cellsIn(on.table, on.range ?? all(on.table)).map((c) => c.cell)
}

export function currentTableStyle(editor: FolioEditor, kind: TableStyleKind): string | null | undefined {
  const on = activeTable(editor)
  if (!on) return undefined
  if (kind === 'table') return on.table.style
  const own = new Set(chosen(editor)!.map((c) => c.style))
  return own.size === 1 ? [...own][0] : null
}

export function tableOverrides(editor: FolioEditor, kind: TableStyleKind): (keyof TableLook | keyof CellLook)[] {
  const on = activeTable(editor)
  if (!on) return []
  const looks: Look[] = kind === 'table' ? [on.table.look] : chosen(editor)!.map((c) => c.look)
  return (kind === 'table' ? TABLE_KEYS : CELL_KEYS).filter((k) => looks.some((l) => k in l))
}

const without = <T extends object>(o: T, keys: Iterable<string>): T => {
  const out = { ...o } as Record<string, unknown>
  for (const k of keys) delete out[k]
  return out as T
}

export function clearTableOverrides(editor: FolioEditor, kind: TableStyleKind, keys: readonly string[]): boolean {
  return editTable(editor, (t, r) => (kind === 'table' ? { ...t, look: without(t.look, keys) } : setCells(t, r, (c) => ({ ...c, look: without(c.look, keys) }))), editor.text.clearStyle)
}

/** Give a style. What it says takes the place of what was set by hand; the rest stays. */
export function applyTableStyle(editor: FolioEditor, kind: TableStyleKind, id: string | null): boolean {
  const p = editor.payload
  if (!p) return false
  const says = Object.keys(resolveLook<Look>(tableStyleList(p, kind) as never, id))
  return editTable(editor, (t, r) => (kind === 'table' ? { ...t, style: id, look: without(t.look, says) } : setCells(t, r, (c) => ({ ...c, style: id, look: without(c.look, says) }))), editor.text.style)
}

/** The own look of the first of what is selected. */
const mine = (editor: FolioEditor, kind: TableStyleKind): Look => (kind === 'table' ? activeTable(editor)?.table.look : chosen(editor)?.[0].look) ?? {}

const give = (editor: FolioEditor, p: FolioPayload, kind: TableStyleKind, list: readonly AnyStyle[], id: string, keys: readonly string[]) => {
  // one step: the style, and what is selected with nothing of it by hand any more
  const on = activeTable(editor)!
  const table = kind === 'table' ? { ...on.table, style: id, look: without(on.table.look, keys) } : setCells(on.table, on.range ?? all(on.table), (c) => ({ ...c, style: id, look: without(c.look, keys) }))
  return editor.apply(batch([tableStylePatch(p, kind, list), { op: 'stories', before: { [on.story.id]: on.story }, after: { [on.story.id]: { ...on.story, table } } }]), editor.text.styles)
}

export function createTableStyle(editor: FolioEditor, kind: TableStyleKind, name: string): string | null {
  const p = editor.payload
  const from = currentTableStyle(editor, kind)
  if (!p || from === undefined) return null
  const id = nid('sty')
  const own = mine(editor, kind)
  // the first style of its kind says everything, so that it can be told what it was made from
  const look = from ? own : { ...(kind === 'table' ? DEFAULT_TABLE : without(DEFAULT_CELL, ['top', 'right', 'bottom', 'left', 'paragraph'])), ...own }
  return give(editor, p, kind, [...tableStyleList(p, kind), { id, name, basedOn: from, look } as AnyStyle], id, Object.keys(own)) ? id : null
}

export function redefineTableStyle(editor: FolioEditor, kind: TableStyleKind, id: string): boolean {
  const p = editor.payload
  if (!p || currentTableStyle(editor, kind) !== id) return false
  const own = mine(editor, kind)
  if (!Object.keys(own).length) return false
  return give(editor, p, kind, tableStyleList(p, kind).map((s) => (s.id === id ? ({ ...s, look: { ...s.look, ...own } } as AnyStyle) : s)), id, Object.keys(own))
}

const REGIONS = ['header', 'footer', 'body', 'firstColumn', 'lastColumn'] as const

export function usesOfTableStyle(p: FolioPayload, kind: TableStyleKind, id: string): number {
  let n = 0
  for (const s of tablesOf(p.stories)) {
    const t = s.table!
    if (kind === 'table') n += Number(t.style === id)
    else for (const r of t.rows) for (const c of Object.values(r.cells)) n += Number(c.style === id)
  }
  // a table style, or a table, that gives it to one of its parts
  if (kind === 'cell') for (const l of [...p.tableStyles.map((s) => s.look), ...tablesOf(p.stories).map((s) => s.table!.look)]) for (const k of REGIONS) n += Number(l[k] === id)
  return n
}

export interface StyleNames {
  /** What each style is called now; one that is not named stays as it is. */
  paragraph?(id: string): string | null
  cell?(id: string): string | null
  table?(id: string): string | null
}

export function renameInCell(look: Partial<CellLook>, names: StyleNames): Partial<CellLook> {
  return look.paragraph && names.paragraph ? { ...look, paragraph: names.paragraph(look.paragraph) } : look
}
export function renameInTable(look: Partial<TableLook>, names: StyleNames): Partial<TableLook> {
  if (!names.cell || !REGIONS.some((k) => look[k])) return look
  return { ...look, ...Object.fromEntries(REGIONS.filter((k) => look[k]).map((k) => [k, names.cell!(look[k]!)])) }
}
export const renameStyles = (t: FolioTable, names: StyleNames): FolioTable => ({
  ...t,
  style: t.style && names.table ? names.table(t.style) : t.style,
  look: renameInTable(t.look, names),
  rows: t.rows.map((r) => ({ ...r, cells: Object.fromEntries(Object.entries(r.cells).map(([k, c]) => [k, { ...c, style: c.style && names.cell ? names.cell(c.style) : c.style, look: renameInCell(c.look, names) }])) })),
})

const tablesPatch = (p: FolioPayload, change: (t: FolioTable) => FolioTable): FolioPatch | null => {
  const before = Object.fromEntries(tablesOf(p.stories).map((s) => [s.id, s]))
  return Object.keys(before).length ? { op: 'stories', before, after: Object.fromEntries(Object.values(before).map((s) => [s.id, { ...s, table: change(s.table!) }])) as Stories } : null
}

/** Take a style away: what has it takes `into`, or keeps the look it gave. A part of a table that was given it keeps nothing. */
export function deleteTableStyle(editor: FolioEditor, kind: TableStyleKind, id: string, into: string | null): boolean {
  const p = editor.payload
  const gone = p && tableStyleList(p, kind).find((s) => s.id === id)
  if (!p || !gone) return false
  const kept = into ? {} : resolveLook<Look>(tableStyleList(p, kind) as never, id)
  const swap = (x: string) => (x === id ? into : x)
  const list = tableStyleList(p, kind).filter((s) => s.id !== id).map((s) => (s.basedOn === id ? ({ ...s, basedOn: gone.basedOn, look: { ...gone.look, ...s.look } } as AnyStyle) : s))
  const patches: (FolioPatch | null)[] = [tableStylePatch(p, kind, list)]
  if (kind === 'table') patches.push(tablesPatch(p, (t) => (t.style === id ? { ...t, style: into, look: { ...kept, ...t.look } } : t)))
  else {
    patches.push(tableStylePatch(p, 'table', p.tableStyles.map((s) => ({ ...s, look: renameInTable(s.look, { cell: swap }) }))))
    patches.push(tablesPatch(p, (t) => ({
      ...t,
      look: renameInTable(t.look, { cell: swap }),
      rows: t.rows.map((r) => (Object.values(r.cells).some((c) => c.style === id) ? { ...r, cells: Object.fromEntries(Object.entries(r.cells).map(([k, c]) => [k, c.style === id ? { ...c, style: into, look: { ...kept, ...c.look } } : c])) } : r)),
    })))
  }
  return editor.apply(batch(patches), editor.text.styles)
}

/** Paragraph styles that go, or are called something else, in the cells that name them. */
export function paragraphStyleGone(p: FolioPayload, names: (id: string) => string | null): FolioPatch | null {
  const uses = (l: Partial<CellLook>) => !!l.paragraph && names(l.paragraph) !== l.paragraph
  const inStyles = p.cellStyles.some((s) => uses(s.look))
  const inTables = tablesOf(p.stories).some((s) => s.table!.rows.some((r) => Object.values(r.cells).some((c) => uses(c.look))))
  return batch([inStyles ? tableStylePatch(p, 'cell', p.cellStyles.map((s) => ({ ...s, look: renameInCell(s.look, { paragraph: names }) }))) : null, inTables ? tablesPatch(p, (t) => renameStyles(t, { paragraph: names })) : null])
}

export function breakTableStyle(editor: FolioEditor, kind: TableStyleKind): boolean {
  const p = editor.payload
  if (!p) return false
  const look = (id: string | null) => resolveLook<Look>(tableStyleList(p, kind) as never, id)
  return editTable(editor, (t, r) => (kind === 'table' ? { ...t, style: null, look: { ...look(t.style), ...t.look } } : setCells(t, r, (c) => ({ ...c, style: null, look: { ...look(c.style), ...c.look } }))), editor.text.style)
}
