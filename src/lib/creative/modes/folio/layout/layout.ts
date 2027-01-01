import type { Rect } from '../../../object/bounds'
import type { FlowExclusion, FlowRegion } from '../../../services/textFlow'
import { columnsTouched, flowColumnOf, type Flow, type FlowColumn } from '../../../services/textFlow'
import { flowInBands } from '../../../services/flowBands'
import { compositionEpoch } from '../../../services/richLayout'
import type { LayoutLine } from '../../../services/richLayout'
import { richParagraphs, type RichParagraph, type RichText } from '../../../services/richText'
import type { FlowNote, FlowNotes } from '../../../services/textFlow'
import { flowParagraphs } from '../../../services/textFlow'
import type { DocumentColor } from '../../../services/colorManagement'
import { anchoredFrames, anchorHome, objectsIn } from '../model/anchors'
import { masterPageFor, masterPageItems, pageItems, resolveFrame, type PageItem } from '../model/masters'
import { columnsOf, pageGrid, paginate, paginateMaster, type Pagination, type PlacedPage } from '../model/spreads'
import { threadOf } from '../model/threads'
import { cellStories, homeOf, ownerAt, placesIn } from '../model/tables'
import { isFrame, type FolioFrame, type FolioPayload, type FolioStory, type FrameText } from '../model/types'
import { conditional, fieldsIn, notesOf } from '../model/long'
import { inColumn, outsideOf, stand, upright, wrapShape, type Place, type WrapShape } from './around'
import { pieceFrame, pieceOf, PiecedTable, sameKeys, Standing, type TablePiece } from './standing'
import { TableLayout, speaks, styled, type PlacedCell, type TableFrame, type TablePart, type TableParts } from './tableLayout'
import { asItIs, hasVariables, Said, say, type PageWords, type Speaker } from './say'
import { Speech, type SpeechFacts } from './speech'

export { wrapShape } from './around'

/**
 * Text on pages (29.1, 29.5): which regions each story is given, and the flow
 * it makes in them.
 *
 * ## Only what is looked at, and then the rest
 *
 * A story is composed as far as the page being drawn, and the columns after it
 * in idle time (`settle`). What was composed is kept: the next payload is
 * answered from it, and the flow service sets only the columns that changed. A
 * page of the book that is neither on screen nor changed costs nothing, which
 * `stats` counts and a test holds it to.
 *
 * ## The document, or one master
 *
 * A layout shows either the document's pages or one master's spread, and the
 * two never mix: a master's text is laid out on each page that shows it, since
 * the page number in it differs on every one.
 */

/** A frame's columns of text, as they are on its page. */
export interface FrameTextLayout {
  flow: Flow
  /** Its columns: which of the flow's each one is, and where its top-left is in the frame. */
  columns: { index: number; x: number; y: number; width: number; height: number }[]
  storyId: string
  /** Where the frame is in its thread, and how many there are. */
  position: number
  count: number
  /** It ends its thread, and the text goes on. */
  overset: boolean
  /** The rows it shows, when its story is a table; it has no columns of text then. */
  table: TablePart | null
  /** The line over each column's notes. */
  rules: readonly { x: number; y: number; length: number; weight: number }[]
}

/** Which text lines are of: whose offsets and paragraphs they count, and from where. */
export interface RunText {
  /** The story, or the note. */
  id: string
  kind: 'story' | 'cell' | 'note'
  paragraphs: readonly RichParagraph[]
  /** The paragraph the lines' first is, and the offset theirs are counted from. */
  first: number
  base: number
  cell?: PlacedCell
}

/** Lines to be drawn, and where: a column of text, or what is in a cell. Measured from the frame's corner. */
export interface TextRun {
  of: RunText
  lines: readonly LayoutLine[]
  x: number
  y: number
  width: number
  height: number
  /** How far down its column's alignment has moved them: it is in `y`. */
  shift: number
}

const NO_PARAGRAPHS: readonly RichParagraph[] = []
const NOTE_PARAGRAPHS = new WeakMap<RichText, readonly RichParagraph[]>()
function noteParagraphs(content: RichText): readonly RichParagraph[] {
  let out = NOTE_PARAGRAPHS.get(content)
  if (!out) NOTE_PARAGRAPHS.set(content, (out = richParagraphs(content)))
  return out
}

/** Everything a frame says, wherever in it that is. */
export function runsOf(frame: FolioFrame, text: FrameTextLayout): TextRun[] {
  if (text.table) {
    const { x, y } = textBox(frame.domain, frame.domain.text!)
    return text.table.cells.flatMap((c) => (c.lines.length ? [{ of: { id: c.storyId, kind: 'cell', paragraphs: c.flow?.paragraphs ?? NO_PARAGRAPHS, first: 0, base: 0, cell: c }, lines: c.lines, x: x + c.textX, y: y + c.textY, width: c.textWidth, height: c.height, shift: 0 }] : []))
  }
  return text.columns.flatMap((c) => {
    const column = text.flow.columns[c.index]
    if (!column) return []
    const own: TextRun[] = column.lines.length ? [{ of: { id: text.storyId, kind: 'story', paragraphs: text.flow.paragraphs, first: column.from.paragraph, base: column.base }, lines: column.lines, x: c.x, y: c.y + column.shift, width: c.width, height: c.height, shift: column.shift }] : []
    return column.notes.length ? [...own, ...column.notes.map((n): TextRun => ({ of: { id: n.note.id, kind: 'note', paragraphs: noteParagraphs(n.note.content), first: n.from.paragraph, base: n.base }, lines: n.lines, x: c.x, y: c.y + n.y, width: c.width, height: n.height, shift: 0 }))] : own
  })
}

const NO_FLOW: Flow = { columns: [], paragraphs: [], length: 0, overflowAt: -1, missing: [], fallbackCharacters: 0, pending: false, composed: 0, behind: -1, styles: { paragraph: [], character: [] } as unknown as Flow['styles'], notes: null, epoch: 0, taken: 0 }

interface KeptTable {
  layout: TableLayout
  frames: readonly FolioFrame[]
  cells: readonly (FolioStory | undefined)[]
  looks: readonly unknown[]
  speaks: boolean
}

const sameFrames = (a: readonly TableFrame[], b: readonly TableFrame[]) => a.length === b.length && a.every((x, i) => x.id === b[i].id && x.width === b[i].width && x.height === b[i].height && x.words.number === b[i].words.number && x.words.marker === b[i].words.marker && x.words.count === b[i].words.count)

interface Kept {
  said: Said
  source: RichText
  regions: readonly FlowRegion[]
  flow: Flow
  /** The notes in it, as they were said. */
  called: readonly FlowNote[]
  /** What the frames in it that it is set by are made of. */
  stands: readonly unknown[]
  words: string
  pass: number
}

export interface LayoutStats {
  /** Columns set since the layout was made. */
  composed: number
  /** Flows asked for since the layout was made. */
  flows: number
}

export type LayoutScope = { kind: 'document' } | { kind: 'master'; masterId: string }

const NO_WORDS: PageWords = { number: '#', marker: '', count: '#', index: -1 }

/** A story's flow, the frames it is in, and its words as they are shown in them: offsets of a flow are of those. */
export interface StoryFlow {
  flow: Flow
  frames: readonly FolioFrame[]
  said: Said
}

/** A table in the frames, or the parts of a text's columns, that show it. */
export interface MadeTable {
  layout: TableParts
  frames: readonly FolioFrame[]
  /** Where each part is, when a text's columns have divided it: they are all of one frame. */
  places?: readonly OnPage[]
}

export interface OnPage {
  placed: PlacedPage
  frame: FolioFrame
}

/** Where a cell's text is, or a part of it: `x` and `y` from the corner of its frame, which is where `on` says when it is a part of one. */
export interface CellOnPage {
  frame: FolioFrame
  cell: PlacedCell
  x: number
  y: number
  on?: OnPage
}

/** How many times the words of fields are worked out again after they moved the text. */
const SPEECH_PASSES = 3

/** How many times a story's own page numbers are looked up again after they moved it: enough to settle, and never a loop. */
const VARIABLE_PASSES = 3

/** The most columns a change of style may reach and be set at once, everything else kept; past it the text is set again as it is looked at. */
const STYLE_REACH = 24

/** The box text is set in: the frame less its insets. A master's inset is written inside and outside; in a frame the two are left and right. */
export function textBox(frame: { width: number; height: number }, text: FrameText): Rect {
  const { top, inside: left, bottom, outside: right } = text.insets
  return { x: left, y: top, width: Math.max(1, frame.width - left - right), height: Math.max(0, frame.height - top - bottom) }
}

/** The columns of text a frame has in a flow, `before` of which are those of the frames before it: its own, or those of the bands its text has made in it. */
export function columnsIn(flow: Flow, frame: FolioFrame, before: number): FrameTextLayout['columns'] {
  const text = frame.domain.text!
  const box = textBox(frame.domain, text)
  if (!flow.groups) return columnsOf(box, { count: text.columns, gutter: text.gutter }).map((c, i) => ({ index: before + i, x: c.x, y: box.y, width: c.width, height: box.height }))
  const own = flow.groups.find((g) => g.base[0].frame === frame.id)
  return own ? flow.columns.slice(own.first, own.first + own.count).map(({ region: r }, i) => ({ index: own.first + i, x: box.x + r.band!.x, y: box.y + r.band!.y, width: r.width, height: r.height })) : []
}

const NO_RULES: FrameTextLayout['rules'] = []
const NO_CALLS: readonly { offset: number; note: FlowNote }[] = []
const NO_NOTES: readonly FlowNote[] = []
const sameList = (a: readonly FlowNote[], b: readonly FlowNote[]) => a === b || (a.length === b.length && a.every((n, i) => n.id === b[i].id && n.content === b[i].content))
const SILENT = { paged: false, words: '' }
const NOTE_SAID = new WeakMap<RichText, { key: string; said: Said }>()

export class FolioLayout {
  private payload: FolioPayload | null = null
  private scope: LayoutScope = { kind: 'document' }
  private pagination: Pagination | null = null
  private readonly kept = new Map<string, Kept>()
  /** Tables found since anything they depend on changed. */
  private asked: { now: readonly unknown[]; tables: Map<string, MadeTable | null> } = { now: [], tables: new Map() }
  private readonly tables = new Map<string, KeptTable>()
  private regionCache = new Map<string, { frames: readonly FolioFrame[]; regions: FlowRegion[] }>()
  private wraps = new Map<string, { frame: FolioFrame; page: PlacedPage; shape: WrapShape }[]>()
  /** What notes, references and variables say. */
  readonly speech = new Speech()
  private readonly standsIn = new Standing({ payload: () => this.payload!, pages: () => this.pages, words: (placed) => this.words(placed), speaker: (words) => this.speaker(() => words), version: () => this.speech.version, set: (n) => (this.stats.composed += n) })
  private passes = 0
  /** Everything is laid out, and says what it will. */
  private spokenFor: FolioPayload | null = null
  readonly stats: LayoutStats = { composed: 0, flows: 0 }

  /** Show a document as it is now. Cheap: what depends on it is worked out when it is asked for. */
  update(payload: FolioPayload, scope: LayoutScope = { kind: 'document' }): void {
    const samePlace = this.scope.kind === scope.kind && (scope.kind === 'document' || (this.scope as { masterId?: string }).masterId === scope.masterId)
    const old = this.payload
    this.payload = payload
    this.scope = scope
    if (!samePlace) {
      this.asked = { now: [], tables: new Map() }
      this.kept.clear()
      this.tables.clear()
    }
    if (!samePlace || !old || old.tree !== payload.tree || old.setup !== payload.setup) {
      this.pagination = null
      this.regionCache = new Map()
      this.wraps = new Map()
    }
    // stories that are gone
    if (old && old.stories !== payload.stories) for (const map of [this.kept, this.tables]) for (const key of map.keys()) if (!payload.stories[key.split('|')[0]]) map.delete(key)
    if (payload === old && samePlace) return
    this.passes = 0
    this.spokenFor = null
    // numbers are right as they are typed; what depends on where the text lands follows when it has landed
    if (!old || old.stories !== payload.stories || old.long !== payload.long || old.tree !== payload.tree) this.speak(false)
  }

  /** Work out what the fields say. Whether anything says something else than before. */
  private speak(final: boolean): boolean {
    const p = this.payload!
    const { long } = p
    const any = long.variables.length || long.conditions.length || Object.keys(long.refs).length || notesOf(p.stories).size
    if (!any && !this.speech.version) return false
    return this.speech.update(p, { order: () => this.order(), pageOf: (id, at) => this.pageOf(id, at) }, final)
  }

  /** What the pages say that is not in the document. */
  tell(facts: SpeechFacts): void {
    if (Object.entries(facts).every(([k, v]) => this.speech.facts[k as keyof SpeechFacts] === v)) return
    this.speech.facts = facts
    this.passes = 0
    this.spokenFor = null
    if (this.payload) this.speak(false)
  }

  private orderFor: { stories: FolioPayload['stories']; tree: FolioPayload['tree']; list: readonly string[] } | null = null

  /** The texts on the pages, in the order they are read in: by page, then as they lie on it; a table's cells one by one. */
  order(): readonly string[] {
    const p = this.payload!
    if (this.orderFor?.tree === p.tree && this.orderFor.stories === p.stories) return this.orderFor.list
    const at: { id: string; page: number; frame: FolioFrame }[] = []
    for (const s of Object.values(p.stories)) {
      const [frame] = threadOf(p.tree, s.id)
      const page = frame && !frame.domain.anchor && this.scope.kind === 'document' ? this.placedOf(frame) : undefined
      if (page) at.push({ id: s.id, page: page.index, frame })
    }
    at.sort((a, b) => a.page - b.page || a.frame.transform[5] - b.frame.transform[5] || a.frame.transform[4] - b.frame.transform[4] || (a.id < b.id ? -1 : 1))
    const list = at.flatMap(({ id }) => (p.stories[id].table ? cellStories(p.stories[id].table!) : [id]))
    this.orderFor = { tree: p.tree, stories: p.stories, list }
    return list
  }

  /** The page a character of a story is on: none, when it has no room; `unknown` until it is laid out so far. With an offset before the start, the page of that id. */
  pageOf(storyId: string, offset: number): PlacedPage | 'unknown' | null {
    const p = this.payload!
    if (offset < 0) return this.pages.byId.get(storyId) ?? null
    const note = notesOf(p.stories).get(storyId)
    if (note) return this.pageOf(note.storyId, note.offset)
    if (homeOf(p.stories, storyId)) {
      const places = this.cellPlaces(storyId)
      const at = places.filter(({ cell }) => !cell.lines.length || cell.lines[0].start <= (cell.said?.shown(offset) ?? offset)).pop() ?? places[0]
      return at ? (at.on?.placed ?? this.placedOf(at.frame) ?? null) : null
    }
    const kept = this.kept.get(storyId)
    if (!kept) return 'unknown'
    const at = kept.said.shown(offset)
    if (kept.flow.overflowAt >= 0 && at > kept.flow.overflowAt) return kept.flow.taken < kept.regions.length || kept.flow.behind >= 0 ? 'unknown' : null
    return this.placedByRegion(columnHolding(kept.flow, at)?.region) ?? null
  }

  /** The offset of a story, or a cell, that a place in what is shown of it is at. */
  storyOffset(storyId: string, shown: number): number {
    const said = this.kept.get(storyId)?.said ?? this.cellPlace(storyId)?.cell.said
    return said ? said.story(shown) : shown
  }

  /** Where an offset of a story is in what is shown of it. */
  shownOffset(storyId: string, offset: number): number {
    return this.kept.get(storyId)?.said.shown(offset) ?? offset
  }

  get pages(): Pagination {
    const p = this.payload
    if (!p) throw new Error('nothing is being laid out')
    this.pagination ??= this.scope.kind === 'document' ? paginate(p) : paginateMaster(p, this.scope.masterId)
    return this.pagination
  }

  /** What the publication's colours mean: for whoever draws its pages. */
  get color(): DocumentColor | undefined {
    return this.payload?.color
  }

  /** What is drawn on a page, back to front: each frame, and over it the frames standing in its text. */
  items(placed: PlacedPage): readonly PageItem[] {
    const own = this.placedItems(placed)
    if (!anchoredFrames(this.payload!.tree).length) return own
    return own.flatMap((i) => [i, ...this.standing(placed, i, 0)])
  }

  /** The frames standing in the text a frame shows, where that text has put them. */
  private standing(placed: PlacedPage, host: PageItem, depth: number): PageItem[] {
    const { tree, stories } = this.payload!
    const text = host.frame.domain.text
    const story = text && stories[text.storyId]
    if (depth > 3 || !story || (!story.table && !objectsIn(story.content).size)) return []
    const shown = this.textOf(placed, host)
    if (!shown) return []
    const out: PageItem[] = []
    for (const run of runsOf(host.frame, shown)) {
      for (const line of run.lines) {
        for (const o of line.objects ?? []) {
          const f = tree.objects[o.id]
          if (!isFrame(f) || !f.domain.anchor) continue
          const item: PageItem = { frame: this.stood(f, placed, host.frame, { ...run, y: run.y - run.shift }, run.shift, line, o), origin: host.origin === 'page' ? 'page' : 'master', masterId: host.masterId }
          out.push(item, ...this.standing(placed, item, depth + 1))
        }
      }
    }
    return out
  }

  /** A frame, or the part of one a column holds, where its line puts it. */
  private stood(f: FolioFrame, placed: PlacedPage, host: FolioFrame, column: Place, shift: number, line: LayoutLine, o: NonNullable<LayoutLine['objects']>[number]): FolioFrame {
    return o.part ? pieceFrame(f, o.part as TablePiece, (g) => stand(g, placed, host, column, shift, line, o)) : stand(f, placed, host, column, shift, line, o)
  }

  /** Where the text has put a frame that stands in it; `null` while that is not known, or it is in what does not fit. */
  anchorOf(id: string, depth = 0): { placed: PlacedPage; frame: FolioFrame } | null {
    const p = this.payload
    const f = p?.tree.objects[id]
    const home = p && depth < 4 ? anchorHome(p, id) : null
    if (!home || !isFrame(f)) return null
    const cells = this.cellPlaces(home.storyId)
    if (cells.length) {
      for (const { cell, frame, x, y, on } of cells) {
        for (const line of cell.lines) {
          const o = line.objects?.find((q) => q.id === id)
          const host = o && (on ?? this.hostOf(frame, depth))
          if (o && host?.placed) return { placed: host.placed, frame: this.stood(f, host.placed, host.frame, { x, y, width: cell.textWidth, height: cell.height }, 0, line, o) }
        }
      }
      return null
    }
    const made = this.flowAround(home.storyId, home.offset)
    const at = made ? flowColumnOf(made.flow, made.said.shown(home.offset)) : -1
    return made && at >= 0 ? this.inColumnAt(made.flow, at, f, depth) : null
  }

  /** A frame where a column of the text it stands in has put it. */
  private inColumnAt(flow: Flow, index: number, f: FolioFrame, depth: number): OnPage | null {
    const column = flow.columns[index]
    const raw = column && this.payload!.tree.objects[column.region.frame]
    if (!column || !isFrame(raw)) return null
    const host = this.hostOf(raw, depth)
    const text = host?.frame.domain.text
    if (!host?.placed || !text) return null
    const first = flow.columns.findIndex((c) => c.region.frame === raw.id)
    const c = columnsIn(flow, host.frame, first).find((q) => q.index === index)!
    for (const line of column.lines) for (const o of line.objects ?? []) if (o.id === f.id) return { placed: host.placed, frame: this.stood(f, host.placed, host.frame, c, column.shift, line, o) }
    return null
  }

  /** The parts of a table that the columns of the text it stands in have divided, in order; `null`, when they have not. */
  private piecesOf(f: FolioFrame): { pieces: TablePiece[]; places: OnPage[] } | null {
    const home = f.domain.anchor && anchorHome(this.payload!, f.id)
    if (!home || !this.standsIn.block(f.id) || homeOf(this.payload!.stories, home.storyId)) return null
    let made = this.flowAround(home.storyId, home.offset)
    for (;;) {
      const pieces: TablePiece[] = []
      const places: OnPage[] = []
      made?.flow.columns.forEach((c, i) => {
        const part = c.lines.flatMap((l) => l.objects ?? []).find((o) => o.id === f.id)?.part
        const at = part && this.inColumnAt(made!.flow, i, f, 0)
        if (part && at) (pieces.push(part as TablePiece), places.push(at))
      })
      if (!pieces.length) return null
      const known = made!.flow.taken
      if (pieces[pieces.length - 1].last) return { pieces, places }
      const more = this.storyFlow(home.storyId, known + 4)
      if (!more || more.flow.taken <= known) return { pieces, places }
      made = more
    }
  }

  /** The frame a text is in, where it is on its page. */
  private hostOf(raw: FolioFrame, depth: number): { placed: PlacedPage; frame: FolioFrame } | null {
    return raw.domain.anchor ? this.anchorOf(raw.id, depth + 1) : { placed: this.placedOf(raw)!, frame: resolveFrame(this.payload!.tree, raw) }
  }

  /** What is on a page by itself, back to front. */
  private placedItems(placed: PlacedPage): readonly PageItem[] {
    const p = this.payload!
    return this.scope.kind === 'document' ? pageItems(p, placed.page, placed.side) : masterPageItems(p, this.scope.masterId, placed.page, placed.side)
  }

  /** What a page's variables say. On a master the number is the master's own letter. */
  words(placed: PlacedPage | undefined): PageWords {
    if (!placed) return NO_WORDS
    if (this.scope.kind === 'master') return { number: placed.label, marker: '§', count: '#', index: -1 }
    return { number: placed.label, marker: placed.section?.marker ?? '', count: String(this.pages.pages.length), index: placed.index }
  }

  private speaker(page: (index: number) => PageWords): Speaker {
    const { field, paged, hidden } = this.speech
    return { page, field, paged, hidden }
  }

  /** The text of a frame as a page shows it, or `null` when it holds none. */
  textOf(placed: PlacedPage, item: PageItem): FrameTextLayout | null {
    const p = this.payload!
    const text = item.frame.domain.text
    const story = text && p.stories[text.storyId]
    if (!text || !story || item.frame.domain.content !== 'text') return null
    const own = item.origin === 'page' || !!item.frame.domain.override?.keys.includes('story')
    const thread = own ? threadOf(p.tree, story.id) : this.localThread(placed, item)
    const piece = pieceOf(item.frame)
    if (story.table && piece) {
      const position = piece.first ? 0 : 1
      return { flow: NO_FLOW, columns: [], table: piece.table, storyId: story.id, position, count: position + (piece.last ? 1 : 2), overset: false, rules: NO_RULES }
    }
    if (story.table) {
      const { layout, frames } = this.table(own ? story.id : `${story.id}|${placed.page.id}`, story, thread, own ? null : placed)
      const position = Math.max(0, frames.findIndex((f) => f.id === item.frame.id))
      return { flow: NO_FLOW, columns: [], table: layout.part(position), storyId: story.id, position, count: frames.length, overset: position === frames.length - 1 && layout.done && !layout.complete, rules: [] }
    }
    const position = Math.max(0, thread.findIndex((f) => f.id === item.frame.id))
    // a master's text is laid out on each page that shows it; the document's own, once
    const { frames, regions } = this.regionsFor(own ? story.id : `${story.id}|${placed.page.id}`, thread, own ? null : placed)
    const key = own ? story.id : `${story.id}|${placed.page.id}`
    const columnsBefore = frames.slice(0, position).reduce((n, f) => n + f.domain.text!.columns, 0)
    const { flow } = this.flow(key, story, regions, columnsBefore + text.columns, own ? null : placed)
    const columns = columnsIn(flow, item.frame, columnsBefore)
    const complete = flow.taken === regions.length && flow.behind < 0
    return { flow, columns, storyId: story.id, position, count: frames.length, overset: complete && position === frames.length - 1 && flow.overflowAt >= 0, table: null, rules: this.rulesOf(flow, columns) }
  }

  /** The lines over the notes of a frame's columns. */
  private rulesOf(flow: Flow, columns: FrameTextLayout['columns']): FrameTextLayout['rules'] {
    const { ruleLength, ruleWeight, gap } = this.payload!.long.footnotes
    if (!ruleLength || !ruleWeight) return NO_RULES
    return columns.flatMap((c) => {
      const first = flow.columns[c.index]?.notes[0]
      return first ? [{ x: c.x, y: c.y + first.y - gap / 2, length: Math.min(c.width, ruleLength), weight: ruleWeight }] : []
    })
  }

  /** A table in the frames of its thread, kept while neither it, what is in its cells, nor its frames change. */
  private table(key: string, story: FolioStory, thread: readonly FolioFrame[], on: PlacedPage | null): { layout: TableLayout; frames: readonly FolioFrame[] } {
    const p = this.payload!
    const have = this.tables.get(key)
    const shown = on ? thread : thread.filter((f) => this.placedOf(f))
    const frames = shown.map((f): TableFrame => {
      const box = textBox(f.domain, f.domain.text!)
      return { id: f.id, width: box.width, height: box.height, words: this.words(on ?? this.placedOf(f)) }
    })
    const table = story.table!
    const places = placesIn(table)
    const cells = [...places.keys()].map((id) => p.stories[id])
    const saying = have && have.cells.every((s, i) => s === cells[i]) ? have.speaks : cells.some((s) => s && speaks(s.content))
    const looks = [table, p.styles, p.tableStyles, p.cellStyles, compositionEpoch(), saying ? this.speech.version : 0]
    if (have && have.looks.every((x, i) => x === looks[i]) && sameFrames(have.layout.input.frames, frames) && have.cells.every((s, i) => s === cells[i])) return { layout: have.layout, frames: shown }
    this.stats.flows++
    const layout = new TableLayout({ story, stories: p.stories, styles: p.styles, looks: { tables: p.tableStyles, cells: p.cellStyles }, frames, speech: this.speech.version, speaker: (words) => this.speaker(() => words), set: (n) => (this.stats.composed += n) })
    this.tables.set(key, { layout, frames: shown, cells, looks, speaks: saying })
    return { layout, frames: shown }
  }

  /** How high a table is, with all its rows one under the other in a width. */
  static measureTable(p: FolioPayload, story: FolioStory, more: Readonly<Record<string, FolioStory>>, width: number): number {
    const layout = new TableLayout({ story, stories: { ...p.stories, ...more }, styles: p.styles, looks: { tables: p.tableStyles, cells: p.cellStyles }, frames: [{ id: story.id, width, height: 1e7, words: NO_WORDS }], speech: 0, speaker: (words) => ({ page: () => words, field: () => null, paged: () => false, hidden: () => false }) })
    return layout.part(0)?.height ?? 0
  }

  /** The table a story is, laid out in its thread, or in the columns of the text it stands in. */
  tableOf(storyId: string): MadeTable | null {
    const p = this.payload
    const story = p?.stories[storyId]
    if (!story?.table) return null
    // asked for by each of its cells: whether it is still as it was is looked at once, until something changes
    const now = [p, this.pages, this.speech.version, compositionEpoch()] as const
    if (!now.every((x, i) => x === this.asked.now[i])) this.asked = { now, tables: new Map() }
    let found = this.asked.tables.get(storyId)
    if (found === undefined) {
      const thread = threadOf(p!.tree, storyId)
      this.asked.tables.set(storyId, (found = this.divided(thread, story) ?? (thread.length ? this.table(storyId, story, thread, null) : null)))
    }
    return found
  }

  private divided(thread: readonly FolioFrame[], story: FolioStory): MadeTable | null {
    const made = thread.length === 1 && thread[0].domain.anchor ? this.piecesOf(thread[0]) : null
    return made && { layout: new PiecedTable(made.pieces, story.table!), frames: made.places.map((at) => at.frame), places: made.places }
  }

  /** Where the text of a cell is, in the first frame that shows it. */
  cellPlace(storyId: string): CellOnPage | null {
    return this.cellPlaces(storyId)[0] ?? null
  }

  /** Where each part of a cell's text is: one, unless the end of a frame has divided it. */
  cellPlaces(storyId: string): readonly CellOnPage[] {
    const p = this.payload
    const home = p && homeOf(p.stories, storyId)
    const made = home && this.tableOf(home.table.id)
    if (!made) return []
    const own = ownerAt(home.table.table!, home.row, home.column)
    if (own.row !== home.row || own.column !== home.column) return []
    const out: CellOnPage[] = []
    for (let at = made.layout.partOf(home.row); at >= 0; at++) {
      const cell = made.layout.part(at)?.cells.find((c) => c.storyId === storyId && (!c.again || !out.length))
      const frame = made.frames[at]
      if (!cell || !frame) break
      const box = textBox(frame.domain, frame.domain.text!)
      out.push({ frame, cell, x: box.x + cell.textX, y: box.y + cell.textY, ...(made.places ? { on: made.places[at] } : {}) })
      if (!cell.goesOn) break
    }
    return out
  }

  /** The frames of a master's thread that are on the page being shown, as that page shows them: moved there or not, they are one thread. */
  private localThread(placed: PlacedPage, item: PageItem): readonly FolioFrame[] {
    const storyId = item.frame.domain.text!.storyId
    return this.placedItems(placed)
      .filter((i) => i.origin !== 'page' && i.frame.domain.text?.storyId === storyId && !i.frame.domain.override?.keys.includes('story'))
      .map((i) => i.frame)
      .sort((a, b) => (a.domain.text!.thread < b.domain.text!.thread ? -1 : a.domain.text!.thread > b.domain.text!.thread ? 1 : a.id < b.id ? -1 : 1))
  }

  private placedOf(frame: FolioFrame): PlacedPage | undefined {
    if (frame.domain.anchor) return this.anchorOf(frame.id)?.placed
    return frame.parentId ? this.pages.byId.get(frame.parentId) : undefined
  }

  /** Everything on a page's spread that text goes around. */
  private wrapsOn(placed: PlacedPage) {
    const key = String(placed.spread)
    let list = this.wraps.get(key)
    if (!list) {
      list = []
      for (const page of this.pages.spreads[placed.spread]?.pages ?? [placed]) {
        for (const i of this.placedItems(page)) {
          const shape = wrapShape(i.frame)
          if (shape) list.push({ frame: i.frame, page, shape })
        }
      }
      this.wraps.set(key, list)
    }
    return list
  }

  private regionsFor(key: string, frames: readonly FolioFrame[], on: PlacedPage | null): { frames: readonly FolioFrame[]; regions: FlowRegion[] } {
    const have = this.regionCache.get(key)
    if (have) return have
    // a frame on a page that is not in what is shown (a master's, seen from the document) takes no part
    const shown = on ? frames : frames.filter((f) => this.placedOf(f))
    const regions = shown.flatMap((f) => this.frameRegions(f, on ?? this.placedOf(f)!))
    const made = { frames: shown, regions }
    this.regionCache.set(key, made)
    return made
  }

  private gridOf(placed: PlacedPage) {
    const { masterId } = placed.page.domain
    return pageGrid(this.payload!, placed.page, masterId ? masterPageFor(this.payload!, masterId, placed.side) : null)
  }

  /** The columns of a frame; or, with `band`, of a part of it from top to bottom, set in as many as its text asks for. */
  private frameRegions(frame: FolioFrame, placed: PlacedPage, band?: { count: number; y: number; height: number }): FlowRegion[] {
    const { setup } = this.payload!
    const text = frame.domain.text!
    const all = textBox(frame.domain, text)
    const box = band ? { ...all, y: all.y + band.y, height: band.height } : all
    const straight = upright(frame) && frame.transform[0] === 1 && frame.transform[3] === 1
    const [left, top] = [frame.transform[4], frame.transform[5]]
    // what a text carries cannot be laid out by where the text has put it
    const free = !frame.domain.anchor
    const grid = straight && free ? { start: setup.baseline.start + (setup.baseline.relativeTo === 'margin' ? this.gridOf(placed).margins.top : 0) - top - box.y, step: setup.baseline.step } : null
    const around = straight && free && !text.ignoreWrap ? this.wrapsOn(placed).filter((w) => w.frame.id !== frame.id) : []
    return columnsOf(box, { count: band?.count || text.columns, gutter: text.gutter }).map((c): FlowRegion => {
      const exclusions: FlowExclusion[] = []
      const outside = outsideOf(frame, box, c)
      if (outside) exclusions.push(outside)
      for (const { shape, page } of around) {
        const e = inColumn(shape, shape.x + (page.x - placed.x) - left - c.x, shape.y + (page.y - placed.y) - top - box.y, { width: c.width, height: box.height })
        if (e) exclusions.push(e)
      }
      return this.standsIn.at({ placed, frame, column: { x: c.x, y: box.y, width: c.width, height: box.height } }, { frame: frame.id, page: placed.page.id, width: c.width, height: box.height, firstBaseline: text.firstBaseline, firstBaselineMin: text.firstBaselineMin, align: text.align, grid, exclusions, ...(band && { align: 'top' as const, band: { x: c.x - all.x, y: band.y } }), ...(band?.y && { firstBaseline: 'leading' as const, firstBaselineMin: 0 }) })
    })
  }

  private readonly bands = (region: FlowRegion, count: number, y: number, height: number): FlowRegion[] => {
    const { frame, placed } = this.standsIn.hostOf(region)!
    return this.frameRegions(frame, placed, { count, y, height })
  }

  /** The flow of a story, composed at least as far as `needed` columns. */
  private flow(key: string, story: FolioStory, all: readonly FlowRegion[], needed: number, on: PlacedPage | null): Kept {
    const p = this.payload!
    const have = this.kept.get(key)
    const epoch = compositionEpoch()
    // what was set before a font arrived is no help, nor when a style it is all set in has changed: only what is asked for is set again now
    const usable = !!have && have.flow.epoch === epoch && columnsTouched(have.flow, p.styles) <= STYLE_REACH
    let count = Math.min(all.length, Math.max(needed, usable ? have.flow.taken : 0))
    // a frame's columns are filled together when its text goes across them
    while (count > 0 && count < all.length && all[count].frame === all[count - 1].frame) count++
    const { paged, words } = this.saying(story.content, on)
    const called = this.calledBy(story.content)
    const stands = this.standsIn.of(story.content)
    if (have && have.source === story.content && sameList(have.called, called) && sameKeys(have.stands, stands.key) && have.words === words && have.flow.styles === p.styles && have.flow.epoch === epoch && have.regions === all && have.flow.taken >= Math.min(all.length, needed) && (have.flow.behind < 0 || have.flow.behind >= needed) && (!paged || on || have.pass > 0)) return have

    this.stats.flows++
    const regions = all.slice(0, count)
    const notes = called.length ? this.notes(called) : null
    const run = (content: RichText, previous: Flow | null) => {
      // a page number is known once everything before it is in its place: with one in the text, all of it is set
      const flow = flowInBands({ content, styles: p.styles, regions, notes, floats: stands.floats, blocks: stands.blocks, bands: this.bands }, previous, paged && !on ? Infinity : needed)
      this.stats.composed += flow.composed
      return flow
    }
    let said = asItIs(story.content)
    let flow: Flow
    let pass = 0
    if (!words) flow = run(said.content, have?.flow ?? null)
    else if (!paged || on) {
      said = have && have.source === story.content && have.words === words ? have.said : say(story.content, this.speaker(() => this.words(on ?? undefined)))
      flow = run(said.content, have?.flow ?? null)
    } else {
      // each number says the page it lands on, and landing there depends on how long the numbers are
      let pageOf: (i: number) => PlacedPage | undefined = () => this.placedByRegion(regions[0])
      let before = ''
      flow = have?.flow ?? run(said.content, null)
      for (; pass < VARIABLE_PASSES; pass++) {
        const expanded = say(story.content, this.speaker((i) => this.words(pageOf(i))))
        const saying = expanded.at.map((_, i) => pageOf(i)?.label ?? '').join('|')
        if (pass > 0 && saying === before) break
        before = saying
        said = expanded
        flow = run(said.content, flow)
        const landed = expanded.at.map((o) => this.placedByRegion(columnHolding(flow, o)?.region))
        pageOf = (i) => landed[i] ?? landed[landed.length - 1]
      }
    }
    const made: Kept = { said, source: story.content, regions: all, flow, words, pass, called, stands: stands.key }
    this.kept.set(key, made)
    return made
  }

  /** Whether a text says a page's own words, and the words it is set with: the same, and nothing in it has changed. */
  private saying(content: RichText, on: PlacedPage | null): { paged: boolean; words: string } {
    const fields = fieldsIn(content)
    const paged = hasVariables(content) || fields.some((f) => this.speech.paged(f.field))
    const own = fields.length > 0 || conditional(content)
    if (!paged && !own) return SILENT
    return { paged, words: `${own ? this.speech.version : ''}|${!paged ? '' : on ? JSON.stringify(this.words(on)) : `pages:${this.pages.pages.length}`}` }
  }

  /** The notes a text calls, as they are set: each with its number before it. */
  /** The footnotes a text calls, as they are said now. */
  private calledBy(content: RichText): readonly FlowNote[] {
    const out: FlowNote[] = []
    for (const { field } of fieldsIn(content)) if (field.kind === 'footnote' && this.payload!.stories[field.id]) out.push({ id: field.id, content: this.noteSaid(field.id).content })
    return out.length ? out : NO_NOTES
  }

  /** For the text engine. What each says is of when this was made: it is asked again when the text is next set, to know what is no longer so. */
  private notes(list: readonly FlowNote[]): FlowNotes {
    const said = new Map(list.map((n) => [n.id, n]))
    const { gap, between, split } = this.payload!.long.footnotes
    return {
      gap,
      between,
      split,
      of: (paragraph) => {
        let out: { offset: number; note: FlowNote }[] | null = null
        for (const r of paragraph.runs) {
          const f = r.attributes?.field
          const note = f?.kind === 'footnote' ? said.get(f.id) : undefined
          if (note) (out ??= []).push({ offset: r.start, note })
        }
        return out ?? NO_CALLS
      },
    }
  }

  private noteSaid(id: string): Said {
    const { content } = this.payload!.stories[id]
    const { raised, style } = this.payload!.long.footnotes
    const number = this.speech.noteNumber(id)
    const own = speaks(content)
    const key = `${number}|${raised}|${style ?? ''}|${own ? this.speech.version : ''}`
    const have = NOTE_SAID.get(content)
    if (have?.key === key) return have.said
    const text = own ? say(content, this.speaker(() => NO_WORDS)) : asItIs(content)
    const { ps: _ps, p: _p, when: _when, field: _field, ...first } = content[0]?.attributes ?? {}
    const said = Said.after([{ insert: number, attributes: { ...first, ...(raised ? { position: 'superscript' as const } : {}) } }, { insert: raised ? ' ' : '. ', attributes: first }], style ? styled(text, style) : text)
    NOTE_SAID.set(content, { key, said })
    return said
  }

  /** A note where it is on the pages: a column for each part of it, in the frames of the text that calls it. */
  noteFlow(id: string): (StoryFlow & { host: string; at: readonly { column: number; y: number; height: number }[] }) | null {
    const p = this.payload
    const home = p && notesOf(p.stories).get(id)
    if (!home || home.kind !== 'footnote') return null
    const first = this.flowAround(home.storyId, home.offset)
    if (!first) return null
    let host: StoryFlow = first
    const said = this.noteSaid(id)
    const paragraphs = flowParagraphs(said.content)
    const length = said.content.reduce((n, s) => n + s.insert.length, 0)
    for (;;) {
      const at: { column: number; y: number; height: number }[] = []
      const columns: FlowColumn[] = []
      host.flow.columns.forEach((c, column) => {
        for (const n of c.notes) {
          if (n.note.id !== id) continue
          at.push({ column, y: n.y, height: n.height })
          columns.push({ ...c, from: n.from, to: n.to, base: n.base, lines: n.lines, notes: [], shift: 0, used: n.height })
        }
      })
      const last = columns[columns.length - 1]
      const whole = !!last && last.to.paragraph >= paragraphs.length
      const more: StoryFlow | null = whole ? null : this.storyFlow(home.storyId, host.flow.taken + 4)
      if (!more || more.flow.taken <= host.flow.taken) {
        const starts = last && !whole ? paragraphs.slice(0, last.to.paragraph).reduce((n, q) => n + q.text.length + 1, 0) + last.to.offset : -1
        return { flow: { ...host.flow, columns, paragraphs, length, overflowAt: last ? starts : 0 }, frames: host.frames, said, host: home.storyId, at }
      }
      host = more
    }
  }

  private placedByRegion(region: FlowRegion | undefined): PlacedPage | undefined {
    return region ? this.pages.byId.get(region.page) : undefined
  }

  /** A story's flow through the document (or the master shown): right to the end of its thread, or with `columns` as far as that many of them. */
  storyFlow(storyId: string, columns = Infinity): StoryFlow | null {
    const story = this.payload?.stories[storyId]
    if (!story || story.table) return null
    const cells = this.cellPlaces(storyId)
    if (cells.length) return cellFlow(cells)
    if (notesOf(this.payload!.stories).has(storyId)) return this.noteFlow(storyId)
    const { frames, regions } = this.regionsFor(storyId, threadOf(this.payload!.tree, storyId), null)
    if (!frames.length) return null
    const { flow, said } = this.flow(storyId, story, regions, Math.min(regions.length, columns), null)
    return { flow, said, frames }
  }

  /** A story's flow, right as far as the column an offset is in and the one after it: what a caret there needs. */
  flowAround(storyId: string, offset: number): StoryFlow | null {
    if (this.payload && notesOf(this.payload.stories).has(storyId)) return this.noteFlow(storyId)
    for (let columns = 1; ; ) {
      const made = this.storyFlow(storyId, columns)
      if (!made) return null
      const { flow } = made
      const known = flow.behind < 0 ? flow.columns.length : flow.behind
      const complete = flow.behind < 0 && columns >= (this.regionCache.get(storyId)?.regions.length ?? 0)
      const shown = made.said.shown(offset)
      const at = flowColumnOf(flow, shown)
      if (complete || (at >= 0 && at + 2 <= known && (shown <= flow.overflowAt || flow.overflowAt < 0))) return made
      columns = Math.max(columns, known, at) + 8
    }
  }

  /**
   * Compose a little of what has not been yet: `budget` columns of the stories
   * that are behind — not set to their end, or set in frames, styles or fonts
   * that have changed since. Returns whether there is more to do.
   */
  settle(budget: number): boolean {
    const p = this.payload
    if (!p) return false
    let left = budget
    for (const story of Object.values(p.stories)) {
      const thread = threadOf(p.tree, story.id)
      if (!thread.length || !this.placedOf(thread[0])) continue
      if (story.table) {
        if (this.divided(thread, story)) continue
        const { layout } = this.table(story.id, story, thread, null)
        while (!layout.done && left > 0) {
          layout.part(layout.known)
          left -= 4
        }
        if (!layout.done) return true
        continue
      }
      const { regions } = this.regionsFor(story.id, thread, null)
      const done = this.kept.get(story.id)
      const current = !!done && done.source === story.content && sameList(done.called, this.calledBy(story.content)) && sameKeys(done.stands, this.standsIn.of(story.content).key) && done.words === this.saying(story.content, null).words && done.regions === regions && done.flow.styles === p.styles && done.flow.epoch === compositionEpoch()
      const composed = current ? Math.min(regions.length, done.flow.behind < 0 ? done.flow.taken : done.flow.behind) : 0
      if (composed >= regions.length && done!.regions === regions) continue
      if (left <= 0) return true
      const step = Math.min(regions.length, composed + left)
      this.flow(story.id, story, regions, step, null)
      left -= Math.max(1, step - composed)
      if (step < regions.length) return true
    }
    if (this.spokenFor === p || this.passes >= SPEECH_PASSES) return false
    this.passes++
    if (this.speak(true)) return true
    this.spokenFor = p
    return false
  }

  /** Lay out all of it, as it will be: what is printed, and what a table of contents is made from. */
  finish(): void {
    while (this.settle(64));
  }

  /** The stories whose text does not fit, among those composed to their end. */
  overset(): { storyId: string; frameId: string }[] {
    const p = this.payload
    if (!p) return []
    const out: { storyId: string; frameId: string }[] = []
    for (const [key, k] of this.kept) {
      if (key.includes('|') || k.flow.overflowAt < 0 || k.flow.taken < k.regions.length) continue
      const frames = this.regionCache.get(key)?.frames
      if (frames?.length && p.stories[key]) out.push({ storyId: key, frameId: frames[frames.length - 1].id })
    }
    for (const [key, { layout, frames }] of this.tables) {
      if (key.includes('|') || !p.stories[key] || !frames.length || this.tableOf(key)?.places) continue
      if (layout.done && !layout.complete) out.push({ storyId: key, frameId: frames[frames.length - 1].id })
      for (let i = 0; i < layout.known; i++) for (const c of layout.part(i)!.cells) if (c.cut && !c.again) out.push({ storyId: c.storyId, frameId: frames[i].id })
    }
    for (const { id, table } of this.pieces()) for (const c of table.cells) if (c.cut && !c.again) out.push({ storyId: c.storyId, frameId: id })
    return out
  }

  /** Every part of a divided table that has been set. */
  private pieces(): TablePiece[] {
    return [...this.kept].flatMap(([key, k]) => (k.stands.length && !key.includes('|') ? k.flow.columns.flatMap((c) => c.lines.flatMap((l) => (l.objects ?? []).flatMap((o) => (o.part ? [o.part as TablePiece] : [])))) : []))
  }

  /** Fonts the text asks for and this machine does not have. */
  missingFonts(): string[] {
    const out = new Set<string>()
    for (const k of this.kept.values()) for (const m of k.flow.missing) out.add(m.family)
    for (const { layout } of this.tables.values()) for (let i = 0; i < layout.known; i++) for (const c of layout.part(i)!.cells) for (const m of c.flow?.missing ?? []) out.add(m.family)
    for (const { table } of this.pieces()) for (const c of table.cells) for (const m of c.flow?.missing ?? []) out.add(m.family)
    return [...out].sort()
  }

  /** A face arrived: everything composed without it is provisional. */
  forget(): void {
    this.kept.clear()
    this.tables.clear()
    this.asked = { now: [], tables: new Map() }
  }
}

/** A cell's text as a flow: a column for each part of it. */
function cellFlow(cells: readonly CellOnPage[]): StoryFlow | null {
  const { flow, said } = cells[0].cell
  if (!flow || !said) return null
  const frames = cells.map((c) => c.frame)
  const [whole] = flow.columns
  if (cells.length === 1 || !whole) return { flow, said, frames }
  const columns = cells.map(({ cell }): FlowColumn => {
    const last = cell.lines[cell.lines.length - 1]
    const next = last && whole.lines[whole.lines.findIndex((l) => l.start === last.start && l.end === last.end) + 1]
    return { ...whole, lines: cell.lines, to: next ? { paragraph: next.paragraph, offset: next.start === last.end ? 1 : 0 } : whole.to }
  })
  return { flow: { ...flow, columns }, said, frames }
}

function columnHolding(flow: Flow, offset: number): FlowColumn | undefined {
  let found: FlowColumn | undefined
  for (const c of flow.columns) {
    if (!c.lines.length) continue
    if (found && c.base + c.lines[0].start > offset) break
    found = c
  }
  return found
}
