import { fieldsIn, isNote } from './long'
import { nid } from '@/lib/id'
import { BLACK } from '../../../services/color'
import { normalizeRich, plainText, richFromPlain, type RichText } from '../../../services/richText'
import { evenSides, newStory } from './document'
import type { CellLook, CellRange, CellSide, CellStyle, FolioTable, TableCell, TableColumn, TableLook, TableRow, TableStroke, TableStyle } from './tableTypes'
import { MM, type FolioPayload, type FolioStory } from './types'

/** What a table is made of and how it is changed (29.10). Every function answers with another table; the stories of new cells come beside it. */

export const MOST_ROWS = 5000
export const MOST_COLUMNS = 128
export const LEAST_COLUMN = 4
export const LEAST_ROW = 2

export const HAIRLINE: TableStroke = { color: BLACK, width: 0.5 }
export const DEFAULT_CELL: CellLook = { insets: evenSides(2 * MM), align: 'top', fill: null, paragraph: null, top: null, right: null, bottom: null, left: null, diagonal: 'none', diagonalStroke: HAIRLINE }
export const NO_PATTERN: TableLook['pattern'] = { by: 'none', first: 1, firstFill: null, then: 1, thenFill: null, skip: 0 }
export const DEFAULT_TABLE: TableLook = { outer: HAIRLINE, rowLine: HAIRLINE, columnLine: HAIRLINE, headLine: null, pattern: NO_PATTERN, header: null, footer: null, body: null, firstColumn: null, lastColumn: null }
export const CELL_KEYS = Object.keys(DEFAULT_CELL) as (keyof CellLook)[]
export const TABLE_KEYS = Object.keys(DEFAULT_TABLE) as (keyof TableLook)[]

export type Stories = Record<string, FolioStory>
export interface TableEdit {
  table: FolioTable
  /** Stories made, and stories whose words changed. */
  stories: Stories
}

/* ------------------------------ making one ------------------------------ */

const cell = (stories: Stories, content?: RichText, like?: TableCell): TableCell => {
  const story = newStory(content)
  stories[story.id] = story
  return { storyId: story.id, columnSpan: 1, rowSpan: 1, style: like?.style ?? null, look: like?.look ?? {} }
}

const column = (width: number, like?: TableColumn): TableColumn => ({ id: nid('col'), width, sizing: like?.sizing ?? 'fixed', max: like?.max ?? null })
const row = (cells: TableRow['cells'], like?: TableRow): TableRow => ({ id: nid('row'), height: like?.height ?? 8 * MM, sizing: like?.sizing ?? 'atLeast', max: like?.max ?? null, keep: like?.keep ?? false, cells })

export function newTable(rows: number, columns: number, width: number, over: Partial<FolioTable> = {}): TableEdit {
  return tableFrom(Array.from({ length: rows }, () => Array<string>(columns).fill('')), width, over)
}

/** A table of words, a row for each list. */
export function tableFrom(grid: readonly (readonly string[])[], width: number, over: Partial<FolioTable> = {}): TableEdit {
  const lines = grid.slice(0, MOST_ROWS)
  const n = Math.max(1, Math.min(MOST_COLUMNS, Math.max(0, ...lines.map((r) => r.length))))
  const stories: Stories = {}
  const columns = Array.from({ length: n }, () => column(Math.max(LEAST_COLUMN, width / n)))
  const rows = (lines.length ? lines : [[]]).map((r) => row(Object.fromEntries(columns.map((c, i) => [c.id, cell(stories, r[i] ? richFromPlain(r[i]) : undefined)]))))
  return { table: { columns, rows, headerRows: 0, footerRows: 0, repeatHeader: true, repeatFooter: false, style: null, look: {}, link: null, ...over }, stories }
}

/* ------------------------------ reading one ------------------------------ */

export type Section = 'header' | 'body' | 'footer'
export const sectionOf = (t: FolioTable, r: number): Section => (r < t.headerRows ? 'header' : r >= t.rows.length - t.footerRows ? 'footer' : 'body')
const sectionEnd = (t: FolioTable, r: number): number => (r < t.headerRows ? t.headerRows : r >= t.rows.length - t.footerRows ? t.rows.length : t.rows.length - t.footerRows)

export const cellOf = (t: FolioTable, r: number, c: number): TableCell | undefined => t.rows[r]?.cells[t.columns[c]?.id]

export interface TableGrid {
  /** For each place, row by row, the place whose cell covers it. */
  owner: Int32Array
  /** How far the cell at each place really reaches: never over another, nor out of its part of the table. */
  spans: ReadonlyMap<number, { rows: number; columns: number }>
}

const GRIDS = new WeakMap<FolioTable, TableGrid>()

/** Which cell each place of a table belongs to. A span that meets another cell, or the end of the header, stops there. */
export function gridOf(t: FolioTable): TableGrid {
  const have = GRIDS.get(t)
  if (have) return have
  const n = t.columns.length
  const owner = new Int32Array(t.rows.length * n).fill(-1)
  const spans = new Map<number, { rows: number; columns: number }>()
  t.rows.forEach((r, i) => {
    const end = sectionEnd(t, i)
    for (let c = 0; c < n; c++) {
      const at = i * n + c
      if (owner[at] >= 0) continue
      owner[at] = at
      const own = r.cells[t.columns[c].id]
      if (!own || (own.columnSpan <= 1 && own.rowSpan <= 1)) continue
      let columns = 1
      while (columns < own.columnSpan && c + columns < n && owner[at + columns] < 0) columns++
      const rows = Math.min(own.rowSpan, end - i)
      for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) owner[at + y * n + x] = at
      if (rows > 1 || columns > 1) spans.set(at, { rows, columns })
    }
  })
  const made = { owner, spans }
  GRIDS.set(t, made)
  return made
}

export interface CellPlace {
  row: number
  column: number
}

/** The cell that covers a place. */
export function ownerAt(t: FolioTable, r: number, c: number): CellPlace {
  const n = t.columns.length
  const at = gridOf(t).owner[r * n + c]
  return { row: Math.floor(at / n), column: at % n }
}

export const spanAt = (t: FolioTable, r: number, c: number) => gridOf(t).spans.get(r * t.columns.length + c) ?? { rows: 1, columns: 1 }

const WHERE = new WeakMap<FolioTable, ReadonlyMap<string, CellPlace>>()

/** Where each cell's story is in the table. */
export function placesIn(t: FolioTable): ReadonlyMap<string, CellPlace> {
  let map = WHERE.get(t)
  if (map) return map
  const out = new Map<string, CellPlace>()
  t.rows.forEach((r, i) => t.columns.forEach((c, j) => {
    const own = r.cells[c.id]
    if (own) out.set(own.storyId, { row: i, column: j })
  }))
  WHERE.set(t, (map = out))
  return map
}

const TABLES = new WeakMap<FolioPayload['stories'], readonly FolioStory[]>()
/** The stories that are tables. */
export function tablesOf(stories: FolioPayload['stories']): readonly FolioStory[] {
  let out = TABLES.get(stories)
  if (!out) TABLES.set(stories, (out = Object.values(stories).filter((s) => s.table)))
  return out
}

/** The table a story is a cell of. */
export function homeOf(stories: FolioPayload['stories'], storyId: string): ({ table: FolioStory } & CellPlace) | null {
  for (const s of tablesOf(stories)) {
    const at = placesIn(s.table!).get(storyId)
    if (at) return { table: s, ...at }
  }
  return null
}

/** The stories of a table's cells, in the order they are read in. */
export function cellStories(t: FolioTable): string[] {
  const { owner } = gridOf(t)
  const n = t.columns.length
  return t.rows.flatMap((r, i) => t.columns.flatMap((c, j) => (owner[i * n + j] === i * n + j && r.cells[c.id] ? [r.cells[c.id].storyId] : [])))
}

export const allStories = (t: FolioTable): string[] => t.rows.flatMap((r) => Object.values(r.cells).map((c) => c.storyId))

/** A range put the right way round, inside the table, and grown until it cuts no merged cell. */
export function wholeRange(t: FolioTable, r: CellRange): CellRange {
  const clamp = (v: number, most: number) => Math.max(0, Math.min(most, v))
  const [mr, mc] = [t.rows.length - 1, t.columns.length - 1]
  let out = { r0: clamp(Math.min(r.r0, r.r1), mr), c0: clamp(Math.min(r.c0, r.c1), mc), r1: clamp(Math.max(r.r0, r.r1), mr), c1: clamp(Math.max(r.c0, r.c1), mc) }
  for (;;) {
    const next = { ...out }
    for (const [at, s] of gridOf(t).spans) {
      const row = Math.floor(at / t.columns.length)
      const col = at % t.columns.length
      if (row > out.r1 || row + s.rows - 1 < out.r0 || col > out.c1 || col + s.columns - 1 < out.c0) continue
      next.r0 = Math.min(next.r0, row)
      next.c0 = Math.min(next.c0, col)
      next.r1 = Math.max(next.r1, row + s.rows - 1)
      next.c1 = Math.max(next.c1, col + s.columns - 1)
    }
    if (next.r0 === out.r0 && next.c0 === out.c0 && next.r1 === out.r1 && next.c1 === out.c1) return out
    out = next
  }
}

/** The cells of a range that are there to be seen. */
export function cellsIn(t: FolioTable, range: CellRange): (CellPlace & { cell: TableCell })[] {
  const r = wholeRange(t, range)
  const { owner } = gridOf(t)
  const out: (CellPlace & { cell: TableCell })[] = []
  for (let i = r.r0; i <= r.r1; i++) for (let j = r.c0; j <= r.c1; j++) {
    const own = cellOf(t, i, j)
    if (own && owner[i * t.columns.length + j] === i * t.columns.length + j) out.push({ row: i, column: j, cell: own })
  }
  return out
}

/* ------------------------------ how a cell looks ------------------------------ */

interface Styled<L> {
  id: string
  basedOn: string | null
  look: Partial<L>
}

const RESOLVED = new WeakMap<object, Map<string, object>>()
/** A style with what it takes from those it is based on. */
export function resolveLook<L extends object>(list: readonly Styled<L>[], id: string | null | undefined): Partial<L> {
  if (!id) return {}
  let map = RESOLVED.get(list)
  if (!map) RESOLVED.set(list, (map = new Map()))
  const have = map.get(id)
  if (have) return have as Partial<L>
  const chain: Styled<L>[] = []
  for (let s = list.find((x) => x.id === id); s && !chain.includes(s); s = list.find((x) => x.id === s!.basedOn)) chain.unshift(s)
  const out = Object.assign({}, ...chain.map((s) => s.look)) as Partial<L>
  map.set(id, out)
  return out
}

export interface TableStyles {
  tables: readonly TableStyle[]
  cells: readonly CellStyle[]
}

export const tableLook = (t: FolioTable, styles: TableStyles): TableLook => ({ ...DEFAULT_TABLE, ...resolveLook(styles.tables, t.style), ...t.look })

/** The cell style a part of the table gives: its header's and footer's first, then its outer columns', then its body's. */
function regionStyle(t: FolioTable, look: TableLook, r: number, c: number): string | null {
  const section = sectionOf(t, r)
  if (section === 'header' && look.header) return look.header
  if (section === 'footer' && look.footer) return look.footer
  if (section !== 'body') return null
  if (c === 0 && look.firstColumn) return look.firstColumn
  if (c === t.columns.length - 1 && look.lastColumn) return look.lastColumn
  return look.body
}

function patternFill(t: FolioTable, { pattern: p }: TableLook, r: number, c: number): CellLook['fill'] | undefined {
  if (p.by === 'none' || sectionOf(t, r) !== 'body') return undefined
  const i = (p.by === 'rows' ? r - t.headerRows : c) - p.skip
  const turn = p.first + p.then
  if (i < 0 || turn <= 0) return undefined
  return i % turn < p.first ? p.firstFill : p.thenFill
}

/** A side of a cell as something is said about it, and by how close to the cell: by hand, by its own style, by its part's, by the table. */
export interface EdgeClaim {
  rank: 3 | 2 | 1 | 0
  stroke: TableStroke | null
}

export interface CellReading extends CellLook {
  claims: Record<CellSide, EdgeClaim | null>
}

const SIDES: readonly CellSide[] = ['top', 'right', 'bottom', 'left']

export function readCell(t: FolioTable, look: TableLook, styles: TableStyles, r: number, c: number): CellReading {
  const own = cellOf(t, r, c)
  const region = resolveLook(styles.cells, regionStyle(t, look, r, c))
  const style = resolveLook(styles.cells, own?.style)
  const hand = own?.look ?? {}
  const turn = patternFill(t, look, r, c)
  const claim = (s: CellSide): EdgeClaim | null => (s in hand ? { rank: 3, stroke: hand[s] ?? null } : s in style ? { rank: 2, stroke: style[s] ?? null } : s in region ? { rank: 1, stroke: region[s] ?? null } : null)
  return { ...DEFAULT_CELL, ...region, ...(turn ? { fill: turn } : {}), ...style, ...hand, claims: Object.fromEntries(SIDES.map((s) => [s, claim(s)])) as CellReading['claims'] }
}

/**
 * Which of two cells' lines is drawn where they meet: the one asked for closest
 * to the cell — by hand before by its style, that before by its part of the
 * table, that before by the table — then the heavier, then a line rather than
 * none, then the cell above or to the left. The order things were asked for in
 * plays no part, so an edit elsewhere cannot change a border.
 */
export function resolveEdge(before: EdgeClaim | null, after: EdgeClaim | null, table: TableStroke | null): TableStroke | null {
  const own: EdgeClaim = { rank: 0, stroke: table }
  const [a, b] = [before ?? own, after ?? own]
  if (a.rank !== b.rank) return a.rank > b.rank ? a.stroke : b.stroke
  return (b.stroke?.width ?? 0) > (a.stroke?.width ?? 0) ? b.stroke : a.stroke
}

/* ------------------------------ rows and columns ------------------------------ */

const counts = (t: FolioTable, header: number, footer: number): Pick<FolioTable, 'headerRows' | 'footerRows'> => {
  const h = Math.max(0, Math.min(header, t.rows.length))
  return { headerRows: h, footerRows: Math.max(0, Math.min(footer, t.rows.length - h)) }
}

const withCell = (r: TableRow, columnId: string, c: TableCell): TableRow => ({ ...r, cells: { ...r.cells, [columnId]: c } })

/** Rows before `at`, made like the one they are put beside. A cell that spans the place grows. */
export function insertRows(t: FolioTable, at: number, count: number, like: number = Math.max(0, at - 1)): TableEdit | null {
  const n = Math.min(count, MOST_ROWS - t.rows.length)
  if (n < 1 || at < 0 || at > t.rows.length) return null
  const stories: Stories = {}
  const model = t.rows[like]
  const made = Array.from({ length: n }, () => row(Object.fromEntries(t.columns.map((c) => [c.id, cell(stories, undefined, model?.cells[c.id])])), model && { ...model, keep: false }))
  const rows = [...t.rows]
  for (const [place, s] of gridOf(t).spans) {
    const r = Math.floor(place / t.columns.length)
    const id = t.columns[place % t.columns.length].id
    if (r < at && r + s.rows > at) rows[r] = withCell(rows[r], id, { ...rows[r].cells[id], rowSpan: s.rows + n })
  }
  rows.splice(at, 0, ...made)
  const section = t.rows.length ? sectionOf(t, Math.min(like, t.rows.length - 1)) : 'body'
  return { table: { ...t, rows, headerRows: t.headerRows + (section === 'header' ? n : 0), footerRows: t.footerRows + (section === 'footer' ? n : 0) }, stories }
}

export function removeRows(t: FolioTable, from: number, to: number): TableEdit | null {
  const [a, b] = [Math.max(0, from), Math.min(t.rows.length - 1, to)]
  if (b < a || b - a + 1 >= t.rows.length) return null
  const rows = [...t.rows]
  for (const [place, s] of gridOf(t).spans) {
    const r = Math.floor(place / t.columns.length)
    const id = t.columns[place % t.columns.length].id
    const cut = Math.max(0, Math.min(b, r + s.rows - 1) - Math.max(a, r) + 1)
    if (r < a && cut) rows[r] = withCell(rows[r], id, { ...rows[r].cells[id], rowSpan: s.rows - cut })
  }
  const gone = (x: number, y: number) => Math.max(0, Math.min(b + 1, y) - Math.max(a, x))
  const footer = t.rows.length - t.footerRows
  return { table: { ...t, headerRows: t.headerRows - gone(0, t.headerRows), footerRows: t.footerRows - gone(footer, t.rows.length), rows: rows.filter((_, i) => i < a || i > b) }, stories: {} }
}

export function insertColumns(t: FolioTable, at: number, count: number, like: number = Math.max(0, at - 1)): TableEdit | null {
  const n = Math.min(count, MOST_COLUMNS - t.columns.length)
  if (n < 1 || at < 0 || at > t.columns.length) return null
  const stories: Stories = {}
  const model = t.columns[like]
  const made = Array.from({ length: n }, () => column(model.width, model))
  const grow = new Map<number, { id: string; span: number }[]>()
  for (const [place, s] of gridOf(t).spans) {
    const c = place % t.columns.length
    if (c < at && c + s.columns > at) grow.set(Math.floor(place / t.columns.length), [...(grow.get(Math.floor(place / t.columns.length)) ?? []), { id: t.columns[c].id, span: s.columns + n }])
  }
  const rows = t.rows.map((r, i) => {
    const cells = { ...r.cells }
    for (const g of grow.get(i) ?? []) cells[g.id] = { ...cells[g.id], columnSpan: g.span }
    for (const c of made) cells[c.id] = cell(stories, undefined, r.cells[model.id])
    return { ...r, cells }
  })
  return { table: { ...t, columns: [...t.columns.slice(0, at), ...made, ...t.columns.slice(at)], rows }, stories }
}

export function removeColumns(t: FolioTable, from: number, to: number): TableEdit | null {
  const [a, b] = [Math.max(0, from), Math.min(t.columns.length - 1, to)]
  if (b < a || b - a + 1 >= t.columns.length) return null
  const gone = new Set(t.columns.slice(a, b + 1).map((c) => c.id))
  const shrink = new Map<number, { id: string; span: number }[]>()
  for (const [place, s] of gridOf(t).spans) {
    const c = place % t.columns.length
    const cut = Math.max(0, Math.min(b, c + s.columns - 1) - Math.max(a, c) + 1)
    if (c < a && cut) shrink.set(Math.floor(place / t.columns.length), [...(shrink.get(Math.floor(place / t.columns.length)) ?? []), { id: t.columns[c].id, span: s.columns - cut }])
  }
  const rows = t.rows.map((r, i) => {
    const cells = Object.fromEntries(Object.entries(r.cells).filter(([id]) => !gone.has(id)))
    for (const g of shrink.get(i) ?? []) cells[g.id] = { ...cells[g.id], columnSpan: g.span }
    return { ...r, cells }
  })
  return { table: { ...t, columns: t.columns.filter((c) => !gone.has(c.id)), rows }, stories: {} }
}

export const setHeads = (t: FolioTable, header: number, footer: number): FolioTable => ({ ...t, ...counts(t, Math.round(header), Math.round(footer)) })

/* ------------------------------ merging and splitting ------------------------------ */

const said = (s: FolioStory | undefined) => !!s && plainText(s.content).length > 1

/** Make one cell of a range; what was in the others follows in it, a paragraph each. A range over the end of the header is not one cell. */
export function mergeCells(t: FolioTable, range: CellRange, stories: FolioPayload['stories']): TableEdit | null {
  const r = wholeRange(t, range)
  if ((r.r0 === r.r1 && r.c0 === r.c1) || sectionOf(t, r.r0) !== sectionOf(t, r.r1)) return null
  const inside = cellsIn(t, r)
  if (inside.length < 2) return null
  const [first, ...others] = inside
  const words = inside.map(({ cell: c }) => stories[c.storyId]).filter(said)
  const changed: Stories = {}
  const into = stories[first.cell.storyId] ?? newStory()
  if (words.length && (words.length > 1 || words[0] !== into)) changed[into.id] = { ...into, content: normalizeRich(words.flatMap((s) => [...s.content])) }
  for (const { cell: c } of others) if (said(stories[c.storyId])) changed[c.storyId] = { ...stories[c.storyId], content: newStory().content }
  const rows = t.rows.map((x, i) => {
    if (i < r.r0 || i > r.r1) return x
    const cells = { ...x.cells }
    for (let c = r.c0; c <= r.c1; c++) {
      const id = t.columns[c].id
      if (cells[id]) cells[id] = { ...cells[id], columnSpan: 1, rowSpan: 1 }
    }
    if (i === r.r0) cells[t.columns[r.c0].id] = { ...first.cell, columnSpan: r.c1 - r.c0 + 1, rowSpan: r.r1 - r.r0 + 1 }
    return { ...x, cells }
  })
  return { table: { ...t, rows }, stories: changed }
}

export const canMerge = (t: FolioTable, range: CellRange): boolean => {
  const r = wholeRange(t, range)
  return cellsIn(t, r).length > 1 && sectionOf(t, r.r0) === sectionOf(t, r.r1)
}

/** The merged cells of a range, apart again; what they held stays in the first of each. */
export function splitCells(t: FolioTable, range: CellRange): FolioTable | null {
  const merged = cellsIn(t, range).filter((c) => c.cell.columnSpan > 1 || c.cell.rowSpan > 1)
  if (!merged.length) return null
  const rows = [...t.rows]
  for (const m of merged) {
    const id = t.columns[m.column].id
    rows[m.row] = withCell(rows[m.row], id, { ...m.cell, columnSpan: 1, rowSpan: 1 })
  }
  return { ...t, rows }
}

/* ------------------------------ setting ------------------------------ */

export function setCells(t: FolioTable, range: CellRange, change: (c: TableCell, at: CellPlace) => TableCell): FolioTable {
  const by = new Map<number, (CellPlace & { cell: TableCell })[]>()
  for (const x of cellsIn(t, range)) by.set(x.row, [...(by.get(x.row) ?? []), x])
  return { ...t, rows: t.rows.map((r, i) => (by.has(i) ? { ...r, cells: { ...r.cells, ...Object.fromEntries(by.get(i)!.map((x) => [t.columns[x.column].id, change(x.cell, x)])) } } : r)) }
}

export type BorderSet = 'all' | 'outer' | 'inner' | 'top' | 'right' | 'bottom' | 'left'

/** Set the lines of a range. Both cells that meet at a line are told, so what is asked for is what is seen. */
export function setBorders(t: FolioTable, range: CellRange, which: BorderSet, stroke: TableStroke | null | undefined): FolioTable {
  const r = wholeRange(t, range)
  const has = (s: BorderSet, inner: boolean) => which === 'all' || which === s || (inner ? which === 'inner' : which === 'outer')
  const grown = wholeRange(t, { r0: r.r0 - 1, c0: r.c0 - 1, r1: r.r1 + 1, c1: r.c1 + 1 })
  return setCells(t, grown, (c, at) => {
    const s = spanAt(t, at.row, at.column)
    const [b, e] = [at.row + s.rows - 1, at.column + s.columns - 1]
    const rowsIn = at.row <= r.r1 && b >= r.r0
    const colsIn = at.column <= r.c1 && e >= r.c0
    const look = { ...c.look }
    const put = (side: CellSide) => {
      if (stroke === undefined) delete look[side]
      else look[side] = stroke
    }
    if (rowsIn && colsIn) {
      if (has('top', at.row > r.r0)) put('top')
      if (has('bottom', b < r.r1)) put('bottom')
      if (has('left', at.column > r.c0)) put('left')
      if (has('right', e < r.c1)) put('right')
      // "the top" of several cells is the top of all of them together
      if (which === 'top' && at.row > r.r0) undo('top')
      if (which === 'bottom' && b < r.r1) undo('bottom')
      if (which === 'left' && at.column > r.c0) undo('left')
      if (which === 'right' && e < r.c1) undo('right')
    } else if (colsIn) {
      if (b === r.r0 - 1 && has('top', false)) put('bottom')
      if (at.row === r.r1 + 1 && has('bottom', false)) put('top')
    } else if (rowsIn) {
      if (e === r.c0 - 1 && has('left', false)) put('right')
      if (at.column === r.c1 + 1 && has('right', false)) put('left')
    }
    function undo(side: CellSide) {
      if (side in c.look) look[side] = c.look[side]
      else delete look[side]
    }
    return { ...c, look }
  })
}

export const setColumns = (t: FolioTable, from: number, to: number, change: Partial<TableColumn>): FolioTable => ({ ...t, columns: t.columns.map((c, i) => (i >= from && i <= to ? { ...c, ...change } : c)) })
export const setRows = (t: FolioTable, from: number, to: number, change: Partial<Omit<TableRow, 'id' | 'cells'>>): FolioTable => ({ ...t, rows: t.rows.map((r, i) => (i >= from && i <= to ? { ...r, ...change } : r)) })

/** Columns made as wide as each other, taking together what they took. `widths` are the ones they have now. */
export function evenColumns(t: FolioTable, from: number, to: number, widths: readonly number[]): FolioTable {
  const total = widths.slice(from, to + 1).reduce((a, b) => a + b, 0)
  return setColumns(t, from, to, { width: total / (to - from + 1), sizing: 'fixed' })
}

/** The table as wide as `width`, each column keeping its share. */
export function fitWidth(t: FolioTable, width: number, widths: readonly number[]): FolioTable {
  const total = widths.reduce((a, b) => a + b, 0)
  return { ...t, columns: t.columns.map((c, i) => ({ ...c, sizing: 'fixed', width: Math.max(LEAST_COLUMN, (widths[i] * width) / total) })) }
}

const NUMBER = /^[-+]?[\d\s.,'’]*\d%?$/
function numberOf(s: string): number | null {
  const t = s.replace(/[\s'’€$£%]/g, '')
  if (!NUMBER.test(t)) return null
  // the last separator is the decimal one, unless three digits follow and it stands alone
  const last = Math.max(t.lastIndexOf(','), t.lastIndexOf('.'))
  const decimals = last >= 0 && (t.length - last - 1 !== 3 || (t.includes(',') && t.includes('.')))
  const v = Number(decimals ? `${t.slice(0, last).replace(/[.,]/g, '')}.${t.slice(last + 1)}` : t.replace(/[.,]/g, ''))
  return Number.isFinite(v) ? v : null
}

/** The body's rows in the order of a column: numbers as numbers, words as they are read, and what is empty last. Rows tied by a merged cell have no order of their own. */
export function sortRows(t: FolioTable, c: number, down: boolean, stories: FolioPayload['stories'], language?: string): FolioTable | null {
  const [a, b] = [t.headerRows, t.rows.length - t.footerRows]
  for (const [place, s] of gridOf(t).spans) if (s.rows > 1 && Math.floor(place / t.columns.length) >= a && Math.floor(place / t.columns.length) < b) return null
  const id = t.columns[c]?.id
  if (!id || b - a < 2) return null
  const compare = new Intl.Collator(language, { numeric: true, sensitivity: 'base' })
  const keyed = t.rows.slice(a, b).map((r, i) => {
    const words = plainText(stories[r.cells[id]?.storyId]?.content ?? []).trim()
    return { r, i, words, n: numberOf(words) }
  })
  const way = down ? -1 : 1
  keyed.sort((x, y) => (!x.words || !y.words ? Number(!x.words) - Number(!y.words) : x.n !== null && y.n !== null ? (x.n - y.n) * way : (x.n !== null) !== (y.n !== null) ? (x.n !== null ? -1 : 1) * way : compare.compare(x.words, y.words) * way) || x.i - y.i)
  return { ...t, rows: [...t.rows.slice(0, a), ...keyed.map((k) => k.r), ...t.rows.slice(b)] }
}

/* ------------------------------ filling from data ------------------------------ */

/** Words in place of a cell's, set as the ones it had. */
export function refill(content: RichText, words: string): RichText {
  if (plainText(content).slice(0, -1) === words) return content
  const first = content[0]?.attributes
  const { object: _o, p: _p, ps: _ps, ...own } = first ?? {}
  const end = content.find((s) => s.insert.includes('\n'))?.attributes
  return richFromPlain(words, own, { ...(end?.p ? { p: end.p } : {}), ...(end?.ps ? { ps: end.ps } : {}) })
}

/**
 * Put values in a table from `row`, `column` on, making the rows and columns they
 * need. With `exact`, rows that have no values left go — the table is the
 * data's, and keeps only its look. A cell whose words are the same is the same.
 */
export function fillTable(t: FolioTable, grid: readonly (readonly string[])[], stories: FolioPayload['stories'], at: CellPlace = { row: 0, column: 0 }, exact = false): TableEdit | null {
  const lines = grid.slice(0, MOST_ROWS)
  const across = Math.min(MOST_COLUMNS, Math.max(0, ...lines.map((r) => r.length)))
  if (!lines.length || !across) return null
  let table = t
  const made: Stories = {}
  const take = (e: TableEdit | null) => {
    if (!e) return
    table = e.table
    Object.assign(made, e.stories)
  }
  if (at.column + across > table.columns.length) take(insertColumns(table, table.columns.length, at.column + across - table.columns.length))
  // what a table grows by goes before its footer
  const footer = exact ? table.footerRows : 0
  const need = at.row + lines.length + footer
  if (need > table.rows.length) {
    const end = table.rows.length - footer
    take(insertRows(table, end, need - table.rows.length, Math.max(0, end - 1)))
  }
  if (exact) {
    const used = at.row + lines.length
    if (table.rows.length - table.footerRows > used) take(removeRows(table, Math.max(1, used), table.rows.length - table.footerRows - 1))
    if (table.columns.length > at.column + across) take(removeColumns(table, at.column + across, table.columns.length - 1))
  }
  const changed: Stories = {}
  const known = (id: string) => made[id] ?? stories[id]
  lines.forEach((r, i) => {
    for (let j = 0; j < across; j++) {
      const [y, x] = [at.row + i, at.column + j]
      if (y >= table.rows.length || x >= table.columns.length) continue
      const own = ownerAt(table, y, x)
      // a place under a merged cell has nowhere to show its value
      if (own.row !== y || own.column !== x) continue
      const story = known(cellOf(table, y, x)!.storyId)
      const content = story && refill(story.content, r[j] ?? '')
      if (story && content !== story.content) changed[story.id] = { ...story, content }
    }
  })
  return { table, stories: { ...made, ...changed } }
}

/** What is between two marks in a file of values: quoted fields may hold the marks, and new lines. */
export function parseValues(text: string, separator?: string): string[][] {
  const s = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const head = s.slice(0, s.indexOf('\n') < 0 ? undefined : s.indexOf('\n')).replace(/"[^"]*"/g, '')
  const by = separator ?? ['\t', ';', ','].map((c) => ({ c, n: head.split(c).length })).sort((a, b) => b.n - a.n)[0].c
  const out: string[][] = [[]]
  let field = ''
  let quoted = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quoted) {
      if (c !== '"') field += c
      else if (s[i + 1] === '"') field += s[++i]
      else quoted = false
    } else if (c === '"' && !field) quoted = true
    else if (c === by || c === '\n') {
      out[out.length - 1].push(field)
      field = ''
      if (c === '\n') out.push([])
    } else field += c
  }
  out[out.length - 1].push(field)
  // the end of the last line is not a row
  while (out.length > 1 && out[out.length - 1].every((x) => !x)) out.pop()
  return out
}

/** A short mark of a grid of values: another when any of them is. */
export function digestOf(grid: readonly (readonly string[])[]): string {
  let a = 0x811c9dc5
  let b = 0x1000193
  for (const r of grid) {
    for (const v of [...r, '\n']) for (let i = 0; i <= v.length; i++) {
      const c = i < v.length ? v.charCodeAt(i) : 31
      a = Math.imul(a ^ c, 0x01000193)
      b = Math.imul(b + c, 0x9e3779b1) ^ (b >>> 13)
    }
  }
  return `${grid.length}x${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`
}

/** A table copied, with copies of its cells' stories made by `copy`. */
export const copyTable = (t: FolioTable, copy: (storyId: string) => string): FolioTable => ({ ...t, rows: t.rows.map((r) => ({ ...r, id: nid('row'), cells: Object.fromEntries(Object.entries(r.cells).map(([id, c]) => [id, { ...c, storyId: copy(c.storyId) }])) })) })

/** A story copied whole: a table with its cells. The copy's id, and every story made. */
export function copyStory(stories: FolioPayload['stories'], from: FolioStory | undefined): { id: string; stories: Stories } {
  const made: Stories = {}
  const copy = (s: FolioStory | undefined): string => {
    const next = newStory(s?.content, s?.name)
    made[next.id] = next
    if (s?.table) next.table = copyTable(s.table, (id) => copy(stories[id]))
    if (s && fieldsIn(s.content).some(({ field }) => isNote(field.kind))) next.content = s.content.map((x) => {
      const f = x.attributes?.field
      return f && isNote(f.kind) ? { ...x, attributes: { ...x.attributes, field: { ...f, id: copy(stories[f.id]) } } } : x
    })
    return next.id
  }
  return { id: copy(from), stories: made }
}
