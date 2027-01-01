import type { CreativeColor } from '../../../services/color'
import type { PageSides } from './types'

/**
 * Tables (29.10).
 *
 * ## A table is a story
 *
 * A story may be a table instead of a run of words ({@link FolioStory.table}).
 * Everything a story does, a table therefore does: its frames are threaded by
 * the same ports and the same keys, a frame deleted from the middle loses no
 * row, a master may carry one, and a frame copied takes a table of its own.
 *
 * ## A cell is a story too
 *
 * What is in a cell is an ordinary story, named by the cell. The type panels,
 * styles, fonts, quotes, frames standing in the text and — with them — pictures
 * in cells work there without knowing it is a table.
 *
 * ## Rows and columns have names
 *
 * A cell is found by its row and its column's id, so a column put in on one
 * machine and a row on another end up in the same table.
 */

/** A line of a table: `null` is no line, which is not the same as having nothing to say about it. */
export interface TableStroke {
  color: CreativeColor
  width: number
}

export type CellAlign = 'top' | 'center' | 'bottom'
export type CellDiagonal = 'none' | 'down' | 'up' | 'both'

export interface CellLook {
  insets: PageSides
  align: CellAlign
  fill: CreativeColor | null
  /** The paragraph style of what is in it, where the text names none. */
  paragraph: string | null
  top: TableStroke | null
  right: TableStroke | null
  bottom: TableStroke | null
  left: TableStroke | null
  diagonal: CellDiagonal
  diagonalStroke: TableStroke | null
}

export type CellSide = 'top' | 'right' | 'bottom' | 'left'

/** Fills that take turns down the rows or across the columns. */
export interface TablePattern {
  by: 'none' | 'rows' | 'columns'
  first: number
  firstFill: CreativeColor | null
  then: number
  thenFill: CreativeColor | null
  /** Rows or columns left out at the start. */
  skip: number
}

export interface TableLook {
  outer: TableStroke | null
  rowLine: TableStroke | null
  columnLine: TableStroke | null
  /** Under the header rows, and over the footer rows. */
  headLine: TableStroke | null
  pattern: TablePattern
  /** The cell styles of the parts of the table. */
  header: string | null
  footer: string | null
  body: string | null
  firstColumn: string | null
  lastColumn: string | null
}

export interface CellStyle {
  id: string
  name: string
  basedOn: string | null
  group?: string
  look: Partial<CellLook>
}

export interface TableStyle {
  id: string
  name: string
  basedOn: string | null
  group?: string
  look: Partial<TableLook>
}

export interface TableCell {
  storyId: string
  columnSpan: number
  rowSpan: number
  style: string | null
  /** What was set by hand. */
  look: Partial<CellLook>
}

export interface TableColumn {
  id: string
  /** Its width; the least it may have, when it fits what is in it. */
  width: number
  sizing: 'fixed' | 'fit'
  /** The most a column that fits its content may take. */
  max: number | null
}

export interface TableRow {
  id: string
  /** The least height of the row, or, when `exact`, its height. */
  height: number
  sizing: 'atLeast' | 'exact'
  max: number | null
  /** Not parted from the row after it by the end of a frame. */
  keep: boolean
  cells: Readonly<Record<string, TableCell>>
}

/** The project spreadsheet a table is filled from. */
export interface TableLink {
  sheetId: string
  /** Which of its sheets, by name. */
  tab: string
  /** A range such as `A1:D20`; empty for all that is used. */
  range: string
  /** A mark of what was in it when it was last taken in. */
  digest: string
  /** Taken in again by itself when it changes. */
  follow: boolean
}

export interface FolioTable {
  columns: readonly TableColumn[]
  rows: readonly TableRow[]
  headerRows: number
  footerRows: number
  repeatHeader: boolean
  repeatFooter: boolean
  /** Any row may be divided by the end of a frame. When it is not said, only one that no frame could hold is. */
  divideRows?: boolean
  style: string | null
  look: Partial<TableLook>
  link: TableLink | null
}

/** Cells from one corner to the other, both included. */
export interface CellRange {
  r0: number
  c0: number
  r1: number
  c1: number
}
