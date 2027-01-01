import type { LayoutLine } from '../../../services/richLayout'
import { compositionEpoch } from '../../../services/richLayout'
import type { RichText } from '../../../services/richText'
import { flowText, type Flow, type FlowRegion } from '../../../services/textFlow'
import type { TypeStyles } from '../../../services/typeStyles'
import { cellOf, gridOf, LEAST_COLUMN, LEAST_ROW, ownerAt, readCell, resolveEdge, sectionOf, spanAt, tableLook, type CellReading, type TableStyles } from '../model/tables'
import type { TableLook, TableStroke } from '../model/tableTypes'
import type { FolioStory } from '../model/types'
import { conditional, fieldsIn } from '../model/long'
import { asItIs, hasVariables, Said, say, spoken, type PageWords, type Speaker } from './say'

/**
 * A table in its frames (29.10): how wide its columns are, how high its rows,
 * and which rows each frame of its thread holds.
 *
 * It is laid out a frame at a time, as far as the page being looked at, and a
 * row is measured when its turn comes: the fifth page of a table of a thousand
 * rows costs the rows before it, and the first costs its own. What is in a cell
 * is composed once for its words, its width and its styles, so an edit sets the
 * one cell it is in and adds the rows up again.
 *
 * Rows tied by a merged cell, or kept with the next, go to the next frame
 * together, unless no frame could hold them. A row too tall for a frame goes on
 * in the next: each of its cells from the line it had got to. So does any row,
 * where the table says its rows may be divided. A row of a height that was set
 * is that height: what does not fit in it is cut off, and said to be. Every
 * frame takes at least a line of a row, or the row, so no table goes round for
 * ever.
 *
 * Where a table has got to is a value ({@link TableRest}), and what a frame
 * shows is worked out from it and the frame alone. So a table in running text is
 * divided by the columns of that text in the same way (`tableBlocks`).
 */

export interface TableFrame {
  id: string
  width: number
  height: number
  words: PageWords
}

export interface TableRule {
  x1: number
  y1: number
  x2: number
  y2: number
  stroke: TableStroke
}

export interface PlacedCell {
  row: number
  column: number
  storyId: string
  /** The cell, in the table's coordinates: from the corner of the frame's text box. */
  x: number
  y: number
  width: number
  height: number
  /** Where the corner of its text is, and how wide it is set. */
  textX: number
  textY: number
  textWidth: number
  flow: Flow | null
  /** Its words as they are shown. */
  said: Said | null
  lines: readonly LayoutLine[]
  /** How far down its text this part of it begins: past 0, the rest is in the frame before. */
  from: number
  /** It goes on in the next frame. */
  goesOn: boolean
  /** Its words do not all fit in its height. */
  cut: boolean
  /** A header or a footer shown again. */
  again: boolean
  look: CellReading
}

export interface PlacedRow {
  index: number
  y: number
  height: number
  /** A header or a footer shown again. */
  again: boolean
  /** The rest of it is in the next frame. */
  goesOn?: boolean
}

export interface TablePart {
  /** The rows it shows, top to bottom. */
  rows: readonly PlacedRow[]
  cells: readonly PlacedCell[]
  rules: readonly TableRule[]
  width: number
  height: number
}

/** Where a table goes on from: what is not in a frame yet. */
export interface TableRest {
  key: string
  /** The first row of the body not wholly in a frame, and whether some of it is. */
  next: number
  begun: boolean
  /** The footer has been set. */
  footed: boolean
  /** The cells some of which is in the frames before, each with how many of its lines are. */
  taken: ReadonlyMap<number, number>
}

/** The parts of a table there are so far, whatever they are in. */
export interface TableParts {
  readonly xs: readonly number[]
  readonly complete: boolean
  readonly done: boolean
  readonly known: number
  readonly rowsLeft: number
  part(i: number): TablePart | null
  partOf(row: number): number
}

const restOf = (r: Omit<TableRest, 'key'>): TableRest => ({ ...r, key: `${r.next}|${r.begun}|${r.footed}|${[...r.taken].join(';')}` })
const NO_LINES: readonly LayoutLine[] = []

export interface TableInput {
  story: FolioStory
  stories: Readonly<Record<string, FolioStory>>
  styles: TypeStyles
  looks: TableStyles
  frames: readonly TableFrame[]
  /** What fields say on a page, and which words those are. */
  speaker(words: PageWords): Speaker
  speech: number
  /** Told how many texts were set. */
  set?(columns: number): void
}

const EPS = 0.01
/** Higher than any row: what a cell's text is set in, to see how high it is. */
const TALL = 1_000_000
/** The rows looked at to see how wide a column that fits its content is. */
export const FIT_ROWS = 400
/** Rows kept together by merged cells and by hand, at most. */
const MOST_TIED = 200

const SET = new WeakMap<RichText, Map<string, Flow>>()
const SAID = new WeakMap<RichText, Map<string, Said>>()

/** Whether it says what is not written in it. */
export const speaks = (content: RichText) => fieldsIn(content).length > 0 || conditional(content)

/** The words of a cell as they are set: its style's paragraph where they name none, and the page's number for its sign. */
function sayCell(content: RichText, paragraph: string | null, words: PageWords, input: TableInput): Said {
  const fields = speaks(content)
  const variables = hasVariables(content) || fields
  const bare = !!paragraph && content.some((s) => s.insert.includes('\n') && !s.attributes?.ps)
  if (!variables && !bare) return asItIs(content)
  const key = `${bare ? paragraph : ''}|${variables ? `${words.number}|${words.marker}|${words.count}|${fields ? input.speech : ''}` : ''}`
  let kept = SAID.get(content)
  if (!kept) SAID.set(content, (kept = new Map()))
  let made = kept.get(key)
  if (!made) {
    made = variables ? say(content, input.speaker(words)) : asItIs(content)
    if (bare) made = styled(made, paragraph!)
    if (kept.size > 40) kept.clear()
    kept.set(key, made)
  }
  return made
}

/** The same words, in a paragraph style wherever they name none. */
export const styled = (said: Said, ps: string) => said.with(said.content.map((s) => (s.insert === '\n' && !s.attributes?.ps ? spoken(s, s.insert, { ps } as object, `ps:${ps}`) : s)))

const NOWHERE: Pick<FlowRegion, 'frame' | 'page' | 'firstBaseline' | 'firstBaselineMin' | 'align' | 'grid' | 'exclusions'> = { frame: '', page: '', firstBaseline: 'ascent', firstBaselineMin: 0, align: 'top', grid: null, exclusions: [] }

export class TableLayout implements TableParts {
  readonly look: TableLook
  /** The left edge of each column, and the right of the last. */
  readonly xs: readonly number[]
  private readonly parts: TablePart[] = []
  /** By row, the part it is in first, for the parts looked through so far. */
  private readonly rowPart = new Map<number, number>()
  private indexed = 0
  private readonly heights: Float64Array
  /** What is in no frame yet; `null`, when all of it is in one. */
  private rest: TableRest | null
  readonly start: TableRest

  constructor(readonly input: TableInput) {
    const t = input.story.table!
    this.look = tableLook(t, input.looks)
    this.heights = new Float64Array(t.rows.length).fill(NaN)
    this.rest = this.start = restOf({ next: t.headerRows, begun: false, footed: !t.footerRows, taken: new Map() })
    const xs = [0]
    this.widths().forEach((w) => xs.push(xs[xs.length - 1] + w))
    this.xs = xs
  }

  private get table() {
    return this.input.story.table!
  }

  /** Every row is in a frame. */
  get complete(): boolean {
    return this.parts.length > 0 && !this.rest
  }

  /** Every frame has the rows it can take. */
  get done(): boolean {
    return this.complete || this.parts.length >= this.input.frames.length
  }

  /** How many rows are in no frame, once every frame has its own. */
  get rowsLeft(): number {
    return this.done && this.rest ? Math.max(0, this.table.rows.length - this.table.footerRows - this.rest.next) + (this.rest.footed ? 0 : this.table.footerRows) : 0
  }

  /** How many rows are in a frame so far. */
  get known(): number {
    return this.parts.length
  }

  part(i: number): TablePart | null {
    while (this.parts.length <= i && !this.done) {
      const { part, rest } = this.piece(this.rest!, this.input.frames[this.parts.length], true)!
      this.parts.push(part)
      this.rest = rest
    }
    return this.parts[i] ?? null
  }

  /** The part a row is in first. */
  partOf(row: number): number {
    while (!this.rowPart.has(row)) {
      const p = this.part(this.indexed)
      if (!p) return -1
      for (const r of p.rows) if (!this.rowPart.has(r.index)) this.rowPart.set(r.index, this.indexed)
      this.indexed++
    }
    return this.rowPart.get(row)!
  }

  /** What is in a cell, set in a width. */
  private compose(r: number, c: number, width: number, look: CellReading, words: PageWords): { flow: Flow; said: Said } | null {
    const own = cellOf(this.table, r, c)
    const story = own && this.input.stories[own.storyId]
    if (!story) return null
    const said = sayCell(story.content, look.paragraph, words, this.input)
    const { content } = said
    const at = Math.max(1, Math.round(width * 100) / 100)
    let kept = SET.get(content)
    if (!kept) SET.set(content, (kept = new Map()))
    const key = String(at)
    const have = kept.get(key)
    if (have && have.styles === this.input.styles && have.epoch === compositionEpoch()) return { flow: have, said }
    const flow = flowText({ content, styles: this.input.styles, regions: [{ ...NOWHERE, width: at, height: TALL }] }, have ?? null)
    this.input.set?.(flow.composed)
    if (kept.size > 12) kept.clear()
    kept.set(key, flow)
    return { flow, said }
  }

  private readonly looks = new Map<number, CellReading>()
  private reading(r: number, c: number): CellReading {
    const key = r * this.table.columns.length + c
    let have = this.looks.get(key)
    if (!have) this.looks.set(key, (have = readCell(this.table, this.look, this.input.looks, r, c)))
    return have
  }

  private widths(): number[] {
    const t = this.table
    const words = this.input.frames[0]?.words ?? { number: '#', marker: '', count: '#', index: -1 }
    const { owner } = gridOf(t)
    return t.columns.map((c, j) => {
      if (c.sizing === 'fixed') return Math.max(LEAST_COLUMN, c.width)
      let widest = 0
      for (let r = 0; r < Math.min(FIT_ROWS, t.rows.length); r++) {
        if (owner[r * t.columns.length + j] !== r * t.columns.length + j || spanAt(t, r, j).columns > 1) continue
        const look = this.reading(r, j)
        for (const l of this.compose(r, j, TALL / 100, look, words)?.flow.columns[0]?.lines ?? []) widest = Math.max(widest, extent(l) + look.insets.inside + look.insets.outside)
      }
      return Math.max(LEAST_COLUMN, Math.min(c.max ?? Infinity, Math.max(c.width, Math.ceil(widest * 100) / 100 + 0.02)))
    })
  }

  private needs(r: number, c: number, words: PageWords): number {
    const look = this.reading(r, c)
    const s = spanAt(this.table, r, c)
    const width = this.xs[c + s.columns] - this.xs[c] - look.insets.inside - look.insets.outside
    return (this.compose(r, c, width, look, words)?.flow.columns[0]?.used ?? 0) + look.insets.top + look.insets.bottom
  }

  /** How high a row is. A merged cell's last row makes up what the others lack. */
  private rowHeight(r: number, words: PageWords): number {
    const have = this.heights[r]
    if (have === have) return have
    const t = this.table
    const { sizing, height, max } = t.rows[r]
    let h = Math.max(LEAST_ROW, height)
    if (sizing === 'atLeast') {
      const n = t.columns.length
      for (let c = 0; c < n; c++) {
        const own = ownerAt(t, r, c)
        if (own.column !== c) continue
        const s = spanAt(t, own.row, own.column)
        if (own.row + s.rows - 1 !== r) continue
        let before = 0
        for (let y = own.row; y < r; y++) before += this.rowHeight(y, words)
        h = Math.max(h, this.needs(own.row, own.column, words) - before)
      }
      h = Math.min(max ?? Infinity, h)
    }
    this.heights[r] = h
    return h
  }

  /** The end of the rows that go where row `r` goes. */
  private tied(r: number, end: number): number {
    const t = this.table
    let last = r
    for (let i = r; i <= last && last - r < MOST_TIED; i++) {
      if (t.rows[i].keep) last = Math.max(last, i + 1)
      for (let c = 0; c < t.columns.length; c++) last = Math.max(last, i + spanAt(t, i, c).rows - 1)
      last = Math.min(last, end - 1)
    }
    return last + 1
  }

  private linesOf(r: number, c: number, words: PageWords): readonly LayoutLine[] {
    const look = this.reading(r, c)
    const s = spanAt(this.table, r, c)
    return this.compose(r, c, this.xs[c + s.columns] - this.xs[c] - look.insets.inside - look.insets.outside, look, words)?.flow.columns[0]?.lines ?? NO_LINES
  }

  /** The cells of a row, each once, by where they begin. */
  private cellsOf(r: number): { key: number; row: number; column: number; ends: boolean }[] {
    const t = this.table
    const n = t.columns.length
    const out: { key: number; row: number; column: number; ends: boolean }[] = []
    for (let c = 0; c < n; c++) {
      const own = ownerAt(t, r, c)
      if (own.column === c) out.push({ key: own.row * n + own.column, row: own.row, column: own.column, ends: own.row + spanAt(t, own.row, own.column).rows - 1 === r })
    }
    return out
  }

  /** What a frame shows of the table from a place on, and where it has got to then; `null` when it has no room for any of it, unless it `must` take some. */
  piece(from: TableRest, frame: Pick<TableFrame, 'words' | 'height'>, must: boolean): { part: TablePart; rest: TableRest | null } | null {
    const t = this.table
    const { words, height: room } = frame
    const end = t.rows.length - t.footerRows
    const begins = from === this.start || from.key === this.start.key
    const rows: PlacedRow[] = []
    let { next, begun, footed } = from
    let y = 0
    /** How much of a cell the rows above `r` give it in this frame. */
    const above = (row: number, r: number, ahead: number) => rows.reduce((n, q) => (!q.again && q.index >= row && q.index < r ? n + q.height : n), 0) + ahead
    // a row as high as what is left of its cells
    const heightOf = (r: number, ahead = 0, first = r) => {
      const going = begun && r === next
      if (!from.taken.size || r >= end) return this.rowHeight(r, words)
      let h = going ? LEAST_ROW : this.rowHeight(r, words)
      if (t.rows[r].sizing === 'exact') return h
      for (const c of this.cellsOf(r)) {
        const taken = from.taken.get(c.key)
        if (taken === undefined || !c.ends) continue
        const { insets } = this.reading(c.row, c.column)
        h = Math.max(h, leftOf(this.linesOf(c.row, c.column, words), taken) + insets.top + insets.bottom - above(c.row, first, ahead))
      }
      return Math.min(t.rows[r].max ?? Infinity, h)
    }
    const put = (index: number, again: boolean, height = again ? this.rowHeight(index, words) : heightOf(index), goesOn = false) => {
      rows.push({ index, y, height, again, ...(goesOn ? { goesOn } : {}) })
      y += height
    }
    const total = (a: number, b: number) => {
      let sum = 0
      for (let r = a; r < b; r++) sum += heightOf(r, sum, a)
      return sum
    }
    /** The part of a row that `high` holds: `null` when that is not a line of it. */
    const slice = (r: number, high: number): { height: number; goesOn: boolean } | null => {
      if (t.rows[r].sizing !== 'atLeast' || t.rows[r].max !== null) return null
      let foot = 0
      let some = false
      let goesOn = false
      for (const c of this.cellsOf(r)) {
        const { insets } = this.reading(c.row, c.column)
        const lines = this.linesOf(c.row, c.column, words)
        const taken = from.taken.get(c.key) ?? 0
        const over = above(c.row, r, 0)
        const n = fitting(lines, taken, high + over - insets.top)
        if (n) {
          some = true
          foot = Math.max(foot, insets.top + leftOf(lines.slice(0, taken + n), taken) + insets.bottom - over)
        }
        if (c.ends && taken + n < lines.length) goesOn = true
      }
      return some ? { height: Math.min(high, Math.max(LEAST_ROW, foot)), goesOn } : null
    }
    const mayPart = (r: number) => slice(r, 1e9) !== null
    const header = t.headerRows && (begins || t.repeatHeader) ? total(0, t.headerRows) : 0
    const footer = total(end, t.rows.length)
    let foot = t.repeatFooter ? footer : 0
    const first = next < end ? heightOf(next) : 0
    // a header shown again must not take the room of what it is the head of
    const headed = header + foot + first <= room + EPS || (first > room + EPS && !!slice(next, room - header - foot))
    if (begins || headed) for (let r = 0; r < (header ? t.headerRows : 0); r++) put(r, !begins)
    else foot = 0
    const before = rows.length
    while (next < end) {
      const to = begun ? next + 1 : this.tied(next, end)
      const high = total(next, to)
      const last = to >= end
      const left = room - y - foot
      if (y + high + (last && !t.repeatFooter ? 0 : foot) <= room + EPS) {
        while (next < to) {
          // its height is that of what is left of it, so it is asked before it is done with
          put(next, false)
          next++
          begun = false
        }
        continue
      }
      if (rows.length > before || !must) {
        // the end of a frame parts a row only where it may: one no frame could hold is first in its own
        const part = to === next + 1 && t.divideRows ? slice(next, left) : null
        if (part?.goesOn) {
          put(next, false, part.height, true)
          begun = true
        }
        break
      }
      // more than a frame holds: its rows part, and the first is put in whatever it takes
      let parted = false
      do {
        const part = heightOf(next) > room - y - foot + EPS && mayPart(next) ? slice(next, room - y - foot) : null
        put(next, false, part?.height, part?.goesOn)
        if (part?.goesOn) {
          begun = parted = true
          break
        }
        next++
        begun = false
      } while (next < to && y + heightOf(next) + foot <= room + EPS)
      if (parted || next < to) break
    }
    if (!must && rows.length === before && next < end) return null
    if (t.footerRows) {
      const over = next >= end
      if (over && !footed && (y + footer <= room + EPS || (rows.length === before && must))) {
        for (let r = end; r < t.rows.length; r++) put(r, false)
        footed = true
      } else if (!over && foot) for (let r = end; r < t.rows.length; r++) put(r, true)
    }
    if (!rows.length) return null
    const { part, taken } = this.finish(rows, words, y, from.taken)
    return { part, rest: next >= end && footed ? null : restOf({ next, begun, footed, taken }) }
  }

  /** The cells and the lines of the rows a frame shows. */
  private finish(rows: readonly PlacedRow[], words: PageWords, height: number, taken: TableRest['taken']): { part: TablePart; taken: TableRest['taken'] } {
    const t = this.table
    const n = t.columns.length
    const { xs } = this
    const cells: PlacedCell[] = []
    const going = new Map<number, number>()
    /** For each place shown, which cell is there. */
    const at = new Int32Array(rows.length * n).fill(-1)
    rows.forEach((r, i) => {
      for (let c = 0; c < n; c++) {
        if (at[i * n + c] >= 0) continue
        const own = ownerAt(t, r.index, c)
        const s = spanAt(t, own.row, own.column)
        const story = cellOf(t, own.row, own.column)?.storyId
        const key = own.row * n + own.column
        // as far down as the rows of the cell are here, one after the other
        let j = i
        while (j + 1 < rows.length && rows[j + 1].index === rows[j].index + 1 && rows[j + 1].index < own.row + s.rows) j++
        const [x, w] = [xs[own.column], xs[own.column + s.columns] - xs[own.column]]
        const h = rows[j].y + rows[j].height - r.y
        for (let y = i; y <= j; y++) for (let q = own.column; q < own.column + s.columns; q++) at[y * n + q] = cells.length
        const look = this.reading(own.row, own.column)
        const width = w - look.insets.inside - look.insets.outside
        // a cell the end of a frame has cut in two goes on where it had got to
        const had = r.again ? undefined : taken.get(key)
        const goesOn = !r.again && (!!rows[j].goesOn || rows[j].index < own.row + s.rows - 1)
        const made = own.row === r.index || had !== undefined ? this.compose(own.row, own.column, width, look, words) : null
        const flow = made?.flow ?? null
        const all = flow?.columns[0]?.lines ?? NO_LINES
        const from = had ? topOf(all, had) : 0
        const used = had ? leftOf(all, had) : (flow?.columns[0]?.used ?? 0)
        const free = h - look.insets.top - look.insets.bottom - used
        const shift = free <= 0 || goesOn || had !== undefined || look.align === 'top' ? 0 : look.align === 'center' ? free / 2 : free
        const mine = had ? all.slice(had) : all
        const foot = h - look.insets.top + EPS
        const cut = !goesOn && free < -EPS - 0.5
        const shown = goesOn ? mine.slice(0, fitting(all, had ?? 0, h - look.insets.top)) : cut ? mine.filter((l) => l.baseline - from <= foot) : mine
        if (goesOn) going.set(key, (had ?? 0) + shown.length)
        const lines = from ? shown.map((l) => raised(l, from)) : shown
        cells.push({ row: own.row, column: own.column, storyId: story ?? '', x, y: r.y, width: w, height: h, textX: x + look.insets.inside, textY: r.y + look.insets.top + shift, textWidth: Math.max(1, width), flow, said: made?.said ?? null, lines, from, goesOn, cut: cut && mine.slice(lines.length).some((l) => l.end > l.start), again: r.again, look })
      }
    })
    return { part: { rows, cells, rules: this.rules(rows, cells, at, height), width: xs[n], height }, taken: going }
  }

  private rules(rows: TablePart['rows'], cells: readonly PlacedCell[], at: Int32Array, height: number): TableRule[] {
    const t = this.table
    const n = t.columns.length
    const { xs, look } = this
    const out: TableRule[] = []
    const same = (a: TableStroke | null, b: TableStroke | null) => a === b || (!!a && !!b && a.width === b.width && a.color === b.color)
    const cell = (i: number, c: number) => (i < 0 || i >= rows.length || c < 0 || c >= n ? null : cells[at[i * n + c]])
    const run = (count: number, strokeAt: (i: number) => TableStroke | null, put: (a: number, b: number, s: TableStroke) => void) => {
      let from = 0
      let s = count ? strokeAt(0) : null
      for (let i = 1; i <= count; i++) {
        const next = i < count ? strokeAt(i) : null
        if (i < count && same(s, next)) continue
        if (s && s.width > 0) put(from, i, s)
        from = i
        s = next
      }
    }
    for (let i = 0; i <= rows.length; i++) {
      const y = i < rows.length ? rows[i].y : height
      const edge = i === 0 || i === rows.length
      const head = !edge && sectionOf(t, rows[i - 1].index) !== sectionOf(t, rows[i].index)
      const base = edge ? look.outer : head && look.headLine ? look.headLine : look.rowLine
      run(n, (c) => {
        const [a, b] = [cell(i - 1, c), cell(i, c)]
        return a === b ? null : resolveEdge(a?.look.claims.bottom ?? null, b?.look.claims.top ?? null, base)
      }, (a, b, stroke) => out.push({ x1: xs[a], y1: y, x2: xs[b], y2: y, stroke }))
    }
    for (let c = 0; c <= n; c++) {
      const base = c === 0 || c === n ? look.outer : look.columnLine
      run(rows.length, (i) => {
        const [a, b] = [cell(i, c - 1), cell(i, c)]
        return a === b ? null : resolveEdge(a?.look.claims.right ?? null, b?.look.claims.left ?? null, base)
      }, (a, b, stroke) => out.push({ x1: xs[c], y1: rows[a].y, x2: xs[c], y2: b < rows.length ? rows[b].y : height, stroke }))
    }
    for (const c of cells) {
      const s = c.look.diagonalStroke
      if (c.look.diagonal === 'none' || !s) continue
      if (c.look.diagonal !== 'up') out.push({ x1: c.x, y1: c.y, x2: c.x + c.width, y2: c.y + c.height, stroke: s })
      if (c.look.diagonal !== 'down') out.push({ x1: c.x, y1: c.y + c.height, x2: c.x + c.width, y2: c.y, stroke: s })
    }
    // the heavier over the lighter, where they cross
    return out.sort((a, b) => a.stroke.width - b.stroke.width)
  }
}

/** Where a line of a cell begins, down its text. */
const topOf = (lines: readonly LayoutLine[], i: number): number => (i <= 0 || !lines.length ? 0 : i < lines.length ? lines[i].baseline - lines[i].ascent : lines[lines.length - 1].baseline + lines[lines.length - 1].descent)

/** How high the lines from the `taken`th on are. */
const leftOf = (lines: readonly LayoutLine[], taken: number): number => (taken >= lines.length ? 0 : lines.reduce((m, l) => Math.max(m, l.baseline + l.descent), 0) - topOf(lines, taken))

/** How many lines from the `taken`th on a height holds. */
function fitting(lines: readonly LayoutLine[], taken: number, height: number): number {
  const top = topOf(lines, taken)
  let n = 0
  while (taken + n < lines.length && lines[taken + n].baseline + lines[taken + n].descent - top <= height + EPS) n++
  return n
}

const raised = (l: LayoutLine, by: number): LayoutLine => ({ ...l, baseline: l.baseline - by, glyphs: l.glyphs.map((g) => ({ ...g, y: g.y - by })), ...(l.objects ? { objects: l.objects.map((o) => ({ ...o, y: o.y - by })) } : {}) })

/** How far right a line's letters reach, set in more room than they need. */
function extent(l: LayoutLine): number {
  return Math.max(0, ...l.caretX) - Math.min(l.left, ...l.caretX)
}
