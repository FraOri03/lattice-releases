import { nid } from '@/lib/id'
import { MAX_PAGE, newStory } from './document'
import { bool, idOr, isObj, num, obj, oneOf, readColor, readSides, str, type Raw } from './reading'
import { CELL_KEYS, DEFAULT_CELL, DEFAULT_TABLE, LEAST_COLUMN, LEAST_ROW, MOST_COLUMNS, MOST_ROWS, NO_PATTERN, TABLE_KEYS } from './tables'
import type { CellLook, CellStyle, FolioTable, TableCell, TableColumn, TableLink, TableLook, TablePattern, TableRow, TableStroke, TableStyle } from './tableTypes'
import type { FolioStory } from './types'

/** Tables as they are stored (29.10), every field checked: a cell that lost its story, or a row that lost a cell, is given an empty one. */

const stroke = (v: unknown): TableStroke | null => {
  const color = isObj(v) ? readColor(v.color) : null
  return color ? { color, width: num((v as Raw).width, 0.5, 0, 100) } : null
}

const only = <L extends object>(raw: Raw, keys: readonly (keyof L & string)[], read: L): Partial<L> => Object.fromEntries(keys.filter((k) => k in raw).map((k) => [k, read[k]])) as Partial<L>

function readCellLook(v: unknown): Partial<CellLook> {
  const r = obj(v)
  return only<CellLook>(r, CELL_KEYS, {
    insets: readSides(r.insets, DEFAULT_CELL.insets, 0),
    align: oneOf(r.align, ['top', 'center', 'bottom'] as const, 'top'),
    fill: readColor(r.fill),
    paragraph: idOr(r.paragraph),
    top: stroke(r.top),
    right: stroke(r.right),
    bottom: stroke(r.bottom),
    left: stroke(r.left),
    diagonal: oneOf(r.diagonal, ['none', 'down', 'up', 'both'] as const, 'none'),
    diagonalStroke: stroke(r.diagonalStroke),
  })
}

function readPattern(v: unknown): TablePattern {
  const r = obj(v)
  const count = (x: unknown) => Math.round(num(x, 1, 0, 999))
  return { by: oneOf(r.by, ['none', 'rows', 'columns'] as const, NO_PATTERN.by), first: count(r.first), firstFill: readColor(r.firstFill), then: count(r.then), thenFill: readColor(r.thenFill), skip: Math.round(num(r.skip, 0, 0, MOST_ROWS)) }
}

function readTableLook(v: unknown): Partial<TableLook> {
  const r = obj(v)
  return only<TableLook>(r, TABLE_KEYS, {
    ...DEFAULT_TABLE,
    outer: stroke(r.outer),
    rowLine: stroke(r.rowLine),
    columnLine: stroke(r.columnLine),
    headLine: stroke(r.headLine),
    pattern: readPattern(r.pattern),
    header: idOr(r.header),
    footer: idOr(r.footer),
    body: idOr(r.body),
    firstColumn: idOr(r.firstColumn),
    lastColumn: idOr(r.lastColumn),
  })
}

const readStyles = <L extends object>(v: unknown, look: (v: unknown) => Partial<L>) =>
  (Array.isArray(v) ? v : []).filter(isObj).flatMap((s) => (typeof s.id === 'string' && typeof s.name === 'string' ? [{ id: s.id, name: s.name, basedOn: idOr(s.basedOn), ...(str(s.group) ? { group: str(s.group) } : {}), look: look(s.look) }] : []))

export const readCellStyles = (v: unknown): CellStyle[] => readStyles<CellLook>(v, readCellLook)
export const readTableStyles = (v: unknown): TableStyle[] => readStyles<TableLook>(v, readTableLook)

function readLink(v: unknown): TableLink | null {
  return isObj(v) && typeof v.sheetId === 'string' ? { sheetId: v.sheetId, tab: str(v.tab), range: str(v.range), digest: str(v.digest), follow: bool(v.follow, false) } : null
}

const limit = (v: unknown, least: number) => (typeof v === 'number' && Number.isFinite(v) && v >= least ? Math.min(v, MAX_PAGE) : null)

export function readTable(v: unknown, stories: Record<string, FolioStory>): FolioTable | null {
  if (!isObj(v) || !Array.isArray(v.columns) || !Array.isArray(v.rows)) return null
  const names = new Set<string>()
  const fresh = (id: unknown, kind: string) => {
    const own = typeof id === 'string' && id && !names.has(id) ? id : nid(kind)
    names.add(own)
    return own
  }
  const columns = v.columns.filter(isObj).slice(0, MOST_COLUMNS).map((c): TableColumn => ({ id: fresh(c.id, 'col'), width: num(c.width, 72, LEAST_COLUMN, MAX_PAGE), sizing: oneOf(c.sizing, ['fixed', 'fit'] as const, 'fixed'), max: limit(c.max, LEAST_COLUMN) }))
  if (!columns.length) return null
  const cell = (raw: unknown): TableCell => {
    const r = obj(raw)
    let storyId = idOr(r.storyId)
    if (!storyId || !stories[storyId]) {
      const story = { ...newStory(), ...(storyId ? { id: storyId } : {}) }
      stories[story.id] = story
      storyId = story.id
    }
    return { storyId, columnSpan: Math.round(num(r.columnSpan, 1, 1, MOST_COLUMNS)), rowSpan: Math.round(num(r.rowSpan, 1, 1, MOST_ROWS)), style: idOr(r.style), look: readCellLook(r.look) }
  }
  const rows = v.rows.filter(isObj).slice(0, MOST_ROWS).map((r): TableRow => {
    const cells = obj(r.cells)
    return { id: fresh(r.id, 'row'), height: num(r.height, 0, 0, MAX_PAGE), sizing: oneOf(r.sizing, ['atLeast', 'exact'] as const, 'atLeast'), max: limit(r.max, LEAST_ROW), keep: bool(r.keep, false), cells: Object.fromEntries(columns.map((c) => [c.id, cell(cells[c.id])])) }
  })
  if (!rows.length) return null
  const headerRows = Math.round(num(v.headerRows, 0, 0, rows.length))
  return {
    columns,
    rows,
    headerRows,
    footerRows: Math.round(num(v.footerRows, 0, 0, rows.length - headerRows)),
    repeatHeader: bool(v.repeatHeader, true),
    repeatFooter: bool(v.repeatFooter, false),
    ...(v.divideRows === true ? { divideRows: true } : {}),
    style: idOr(v.style),
    look: readTableLook(v.look),
    link: readLink(v.link),
  }
}
