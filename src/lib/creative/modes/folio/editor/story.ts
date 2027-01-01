import { applyToPoint, invert, type Point } from '../../../object/transform'
import { clampCaret, collapsed, maxOffset, moveCaret, range, type Motion, type TextCaret } from '../../../services/textEdit'
import { commonAttributes, insertRichSpans, normalizeRich, plainText, richFromPlain, richParagraphs, wordAt, type RichText, type SpanAttributes } from '../../../services/richText'
import { smartQuotes } from '../../../services/quotes'
import { deleteInStory, formatInStory, formatParagraphsInStory, typeInStory, type CharacterEdit, type ParagraphEdit } from '../../../services/storyText'
import { flowCaretAt, flowMove, flowOffsetAt } from '../../../services/textFlow'
import { resolveCharacter, type TypeStyles } from '../../../services/typeStyles'
import { columnsIn, textBox, FolioLayout, type StoryFlow } from '../layout/layout'
import type { TablePiece } from '../layout/standing'
import type { TableRest } from '../layout/tableLayout'
import { frameDomain, frameText, keyBetween, lastOrder, newFrame } from '../model/document'
import { masterPageFor, resolveFrame } from '../model/masters'
import { ownStory } from '../model/overrides'
import { insertPages } from '../model/pageOps'
import { applyFolioPatch, batch, textPatch, type FolioPatch } from '../model/patch'
import { columnsOf, marginBox, pageGrid } from '../model/spreads'
import { threadOf } from '../model/threads'
import { notesOf } from '../model/long'
import { cellOf, cellsIn, cellStories, homeOf } from '../model/tables'
import { isFrame, type FolioFrame, type FolioObject, type FolioPayload, type FolioStory } from '../model/types'
import type { FolioEditor, Located } from './editor'
import { activeTable, cellAt, moveCells, selectCells } from './tables'

/** Text as it is worked with (29.4, 29.5): a caret that runs through a thread, typing, formatting, and frames made for what does not fit. */

/** A column of a story: the frame it is in and where it is there. */
interface ColumnPlace {
  at: Located
  x: number
  y: number
  height: number
  width: number
}

/** The frames of a thread that are laid out: the ones its columns are counted in. */
function placedThread(editor: FolioEditor, storyId: string): readonly FolioFrame[] {
  const p = editor.shown
  const { byId } = editor.layout.pages
  return p ? threadOf(p.tree, storyId).filter((f) => f.parentId && byId.has(f.parentId)) : []
}

export function columnPlace(editor: FolioEditor, storyId: string, column: number): ColumnPlace | null {
  const cells = editor.layout.cellPlaces(storyId)
  const note = cells.length ? null : editor.layout.noteFlow(storyId)
  if (note) {
    const part = note.at[column]
    const host = part && columnPlace(editor, note.host, part.column)
    return host ? { ...host, y: host.y + part.y, height: part.height } : null
  }
  if (cells.length) {
    const cell = cells[column]
    const at = cell && (cell.on ? editor.located(cell.on) : editor.locate(cell.frame.id))
    return at && { at, x: cell.x, y: cell.y, width: cell.cell.textWidth, height: cell.cell.height }
  }
  const flow = editor.layout.storyFlow(storyId, 1)?.flow
  if (flow?.groups) {
    const g = flow.groups.find((q) => column >= q.first && column < q.first + q.count)
    const at = g && editor.locate(g.base[0].frame)
    const c = at && columnsIn(flow, at.frame, 0)[column - g.first]
    return c ? { at, x: c.x, y: c.y, width: c.width, height: c.height } : null
  }
  let left = column
  for (const f of placedThread(editor, storyId)) {
    const text = f.domain.text!
    if (left >= text.columns) {
      left -= text.columns
      continue
    }
    const at = editor.locate(f.id)
    if (!at) return null
    const box = textBox(at.frame.domain, text)
    const c = columnsOf(box, { count: text.columns, gutter: text.gutter })[left]
    return { at, x: c.x, y: box.y, width: c.width, height: box.height }
  }
  return null
}

/** Start editing the text of a frame, at a point of the pasteboard or at its end. */
export function editText(editor: FolioEditor, frameId: string, at?: Point): boolean {
  const p = editor.payload
  if (!p) return false
  // the text a master lends is copied the first time a page changes it
  const own = ownStory(p, frameId)
  if (own && !editor.apply(own.patch, editor.text.overrideItem)) return false
  const text = editor.locate(frameId)?.frame.domain.text
  const whole = text && editor.payload!.stories[text.storyId]
  // a table is typed in cell by cell: the one pointed at, the one chosen, or the first of those the frame shows
  const hit = whole?.table && at ? cellAt(editor, frameId, at) : null
  const first = whole?.table && !hit ? firstCell(editor, whole, frameId) : null
  const note = at && whole && !whole.table ? noteAt(editor, frameId, at) : null
  const story = whole?.table ? editor.payload!.stories[hit?.cell.storyId ?? first ?? ''] : note ? editor.payload!.stories[note] : whole
  if (!story) return false
  editor.setTextEdit({ storyId: story.id, frameId, caret: { anchor: 0, focus: 0 }, pending: null })
  const offset = at ? offsetAtPoint(editor, frameId, at) : maxOffset(story.content)
  setCaret(editor, offset, offset)
  return true
}

function firstCell(editor: FolioEditor, story: FolioStory, frameId: string): string | null {
  const chosen = editor.cells?.tableId === story.id ? editor.cells.anchor : null
  const made = editor.layout.tableOf(story.id)
  const at = made?.layout.part(made.frames.findIndex((f) => f.id === frameId))?.cells.find((c) => !c.again)
  const own = chosen ?? at
  return own ? (cellOf(story.table!, own.row, own.column)?.storyId ?? null) : null
}

/** Stop typing. In a cell, the cell is what is chosen then; in a frame, the frame. */
export function endText(editor: FolioEditor): void {
  const id = editor.textEdit?.frameId
  const home = editor.textEdit && editor.payload ? homeOf(editor.payload.stories, editor.textEdit.storyId) : null
  if (id && home) return selectCells(editor, id, home.table.id, { row: home.row, column: home.column })
  editor.setTextEdit(null)
  if (id) editor.select([id])
}

/** The offset nearest a point of the pasteboard, in the thread being edited. */
export function offsetAtPoint(editor: FolioEditor, frameId: string, at: Point): number {
  const id = editor.textEdit?.storyId ?? editor.locate(frameId)?.frame.domain.text?.storyId
  if (!id) return 0
  const cells = editor.layout.cellPlaces(id).length ? editor.layout.storyFlow(id) : null
  if (cells) return nearestIn(editor, id, cells, cells.flow.columns.length, at)
  const note = editor.layout.noteFlow(id)
  if (note) return nearestIn(editor, id, note, note.at.length, at)
  // the frame of the thread under the point, or the one it began in
  let from = 0
  let banded = editor.layout.storyFlow(id, 1)?.flow
  // where the bands of a frame are is known when its text is set
  banded = banded?.groups && editor.layout.storyFlow(id)?.flow
  let best: { column: number; x: number; y: number; distance: number } | null = null
  for (const f of placedThread(editor, id)) {
    const located = editor.locate(f.id)
    const back = located && invert(located.matrix)
    const text = f.domain.text!
    if (located && back) {
      const local = applyToPoint(back, at)
      const box = textBox(located.frame.domain, text)
      const parts = banded ? columnsIn(banded, located.frame, from) : columnsOf(box, { count: text.columns, gutter: text.gutter }).map((c, i) => ({ ...c, index: from + i, y: box.y, height: box.height }))
      parts.forEach((c) => {
        const x = local.x - c.x
        const y = local.y - c.y
        const dx = Math.max(0, -x, x - c.width)
        const dy = Math.max(0, -y, y - c.height)
        const distance = dx * dx + dy * dy
        if (!best || distance < best.distance) best = { column: c.index, x, y, distance }
      })
    }
    from += text.columns
  }
  const hit = best as { column: number; x: number; y: number } | null
  const flow = hit && editor.layout.storyFlow(id, banded ? undefined : hit.column + 1)
  return hit && flow ? flow.said.story(flowOffsetAt(flow.flow, hit.column, hit.x, hit.y)) : 0
}

/** The offset of a note or a cell nearest a point: in the part of it that is closest. */
function nearestIn(editor: FolioEditor, id: string, { flow, said }: StoryFlow, parts: number, at: Point): number {
  let best = { d: Infinity, offset: 0 }
  for (let i = 0; i < parts; i++) {
    const place = columnPlace(editor, id, i)
    const back = place && invert(place.at.matrix)
    if (!place || !back) continue
    const q = applyToPoint(back, at)
    const [x, y] = [q.x - place.x, q.y - place.y]
    const d = Math.hypot(Math.max(0, -x, x - place.width), Math.max(0, -y, y - place.height))
    if (d < best.d) best = { d, offset: said.story(flowOffsetAt(flow, i, x, y)) }
  }
  return best.offset
}

/** The note at a point of the pasteboard, in the text a frame shows. */
export function noteAt(editor: FolioEditor, frameId: string, at: Point): string | null {
  const storyId = editor.locate(frameId)?.frame.domain.text?.storyId
  const p = editor.payload
  if (!p || !storyId) return null
  for (const [id, home] of notesOf(p.stories)) {
    if (home.storyId !== storyId || home.kind !== 'footnote') continue
    const note = editor.layout.noteFlow(id)
    for (let i = 0; i < (note?.at.length ?? 0); i++) {
      const place = columnPlace(editor, id, i)
      const back = place?.at.frame.id === frameId ? invert(place.at.matrix) : null
      const q = back && applyToPoint(back, at)
      if (q && q.x >= place!.x && q.x <= place!.x + place!.width && q.y >= place!.y - 1 && q.y <= place!.y + place!.height + 1) return id
    }
  }
  return null
}

/** The caret as a line on the pasteboard, or `null` when it is in text that does not fit. */
export function caretLine(editor: FolioEditor): [Point, Point] | null {
  const te = editor.textEdit
  const flow = te && editor.layout.flowAround(te.storyId, te.caret.focus)
  const c = flow && flowCaretAt(flow.flow, flow.said.shown(te.caret.focus))
  const place = c && columnPlace(editor, te.storyId, c.column)
  if (!c || !place) return null
  const to = (y: number) => applyToPoint(place.at.matrix, { x: place.x + c.x, y: place.y + y })
  return [to(c.baseline - c.ascent), to(c.baseline + c.descent)]
}

function content(editor: FolioEditor): RichText | null {
  const te = editor.textEdit
  return (te && editor.payload?.stories[te.storyId]?.content) || null
}

export function setCaret(editor: FolioEditor, anchor: number, focus: number): void {
  const te = editor.textEdit
  const c = content(editor)
  if (!te || !c) return
  const caret = clampCaret(c, { anchor, focus })
  if (caret.anchor === te.caret.anchor && caret.focus === te.caret.focus) return
  editor.setTextEdit({ ...te, caret, pending: null, frameId: frameOfOffset(editor, te.storyId, caret.focus) ?? te.frameId })
}

function frameOfOffset(editor: FolioEditor, storyId: string, offset: number): string | null {
  const flow = editor.layout.flowAround(storyId, offset)
  const at = flow && flowCaretAt(flow.flow, flow.said.shown(offset))
  return at ? (columnPlace(editor, storyId, at.column)?.at.frame.id ?? null) : null
}

export function moveTextCaret(editor: FolioEditor, motion: Motion, extend: boolean): void {
  const te = editor.textEdit
  const c = content(editor)
  if (!te || !c) return
  let next: TextCaret
  if (motion === 'up' || motion === 'down' || motion === 'lineStart' || motion === 'lineEnd') {
    const flow = editor.layout.flowAround(te.storyId, te.caret.focus)
    const to = flow ? flow.said.story(flowMove(flow.flow, flow.said.shown(te.caret.focus), motion)) : te.caret.focus
    // off the first or the last line of a cell, into the one above or below
    if (!extend && to === te.caret.focus && (motion === 'up' || motion === 'down') && moveCells(editor, 0, motion === 'up' ? -1 : 1, false)) return
    next = extend ? { anchor: te.caret.anchor, focus: to } : { anchor: to, focus: to }
  } else next = moveCaret(c, null, te.caret, motion, extend)
  setCaret(editor, next.anchor, next.focus)
}

/** Select the word, or with `paragraph` the paragraph, at an offset. */
export function selectAround(editor: FolioEditor, offset: number, paragraph = false): void {
  const c = content(editor)
  if (!c) return
  const text = plainText(c)
  if (!paragraph) {
    const [a, b] = wordAt(text, offset)
    setCaret(editor, a, b)
    return
  }
  const a = text.lastIndexOf('\n', offset - 1) + 1
  const b = text.indexOf('\n', offset)
  setCaret(editor, a, b < 0 ? text.length - 1 : b)
}

function commitText(editor: FolioEditor, before: RichText, after: { content: RichText; caret: TextCaret }, label: string, merge?: string): boolean {
  return editor.quietly(() => putText(editor, before, after, label, merge))
}

function putText(editor: FolioEditor, before: RichText, after: { content: RichText; caret: TextCaret }, label: string, merge?: string): boolean {
  const te = editor.textEdit!
  // the caret first: what is drawn when the edit lands must not show the old one
  editor.textEdit = { ...te, caret: after.caret, pending: null }
  const ok = editor.apply(textPatch(te.storyId, before, after.content), label, merge)
  if (!ok) editor.textEdit = te
  else {
    const frame = frameOfOffset(editor, te.storyId, after.caret.focus)
    if (frame && frame !== te.frameId) editor.setTextEdit({ ...editor.textEdit!, frameId: frame })
  }
  return ok
}

/** The language of the text at a place, its styles' included. */
function languageAt(editor: FolioEditor, c: RichText, at: number): string {
  const para = richParagraphs(c).find((q) => at <= q.end)
  const { cs, p: _p, ps: _ps, ...own } = { ...commonAttributes(c, at, at).attributes, ...editor.textEdit?.pending }
  return resolveCharacter(editor.payload!.styles, para?.ps, cs, own).language
}

/** Make every straight quote of the texts selected its language's own. */
export function convertQuotes(editor: FolioEditor): boolean {
  return editStories(
    editor,
    (t) => {
      const text = plainText(t.content)
      let at = 0
      let before = ''
      const paragraphs = richParagraphs(t.content)
      const next = t.content.map((span) => {
        const from = at
        at += span.insert.length
        if (!/["']/.test(span.insert)) {
          before = span.insert
          return span
        }
        const { cs, p: _p, ps: _ps, ...own } = span.attributes ?? {}
        const { language } = resolveCharacter(editor.payload!.styles, paragraphs.find((q) => from <= q.end)?.ps, cs, own)
        const made = smartQuotes(span.insert, before, language)
        before = made
        return { ...span, insert: made }
      })
      return /["']/.test(text) ? normalizeRich(next) : null
    },
    editor.text.format,
  )
}

export function typeInto(editor: FolioEditor, text: string): boolean {
  const te = editor.textEdit
  const c = content(editor)
  if (!te || !c || !text) return false
  if (editor.payload!.setup.smartQuotes && (text === '"' || text === "'")) text = smartQuotes(text, plainText(c).slice(0, range(te.caret)[0]), languageAt(editor, c, range(te.caret)[0]))
  const typed = typeInStory(c, te.caret, text, te.pending ? { ...commonAttributes(c, te.caret.focus, te.caret.focus).attributes, ...te.pending } : undefined)
  return commitText(editor, c, text === '\n' ? withNextStyle(editor, typed) : typed, editor.text.type, `type:${te.storyId}`)
}

/** A paragraph begun at the end of another takes the style that one names for what follows it. */
function withNextStyle(editor: FolioEditor, typed: { content: RichText; caret: TextCaret }): { content: RichText; caret: TextCaret } {
  const at = typed.caret.focus
  let end = 0
  let empty = false
  for (const s of typed.content) {
    end += s.insert.length
    if (end <= at) continue
    empty = s.insert === '\n' && end === at + 1
    if (empty) {
      const next = editor.payload!.styles.paragraph.find((q) => q.id === s.attributes?.ps)?.next
      if (next && next !== s.attributes?.ps && editor.payload!.styles.paragraph.some((q) => q.id === next)) return { ...typed, content: formatParagraphsInStory(typed.content, at, at, { ps: next, p: {}, clearP: true }) }
    }
    break
  }
  return typed
}

export function deleteFrom(editor: FolioEditor, dir: -1 | 1, unit: 'char' | 'word' = 'char'): boolean {
  const te = editor.textEdit
  const c = content(editor)
  if (!te || !c) return false
  let { caret } = te
  if (caret.anchor === caret.focus) {
    const at = pastRemoved(c, caret.focus, dir)
    caret = { anchor: at, focus: at }
  }
  return commitText(editor, c, deleteInStory(c, caret, dir, unit), editor.text.type, `delete:${te.storyId}`)
}

/** Beyond what is deleted already and only waits to be accepted (29.14). */
function pastRemoved(c: RichText, at: number, dir: -1 | 1): number {
  let from = 0
  const spans = c.map((s) => ({ from, to: (from += s.insert.length), gone: !!s.attributes?.removed }))
  for (const s of dir > 0 ? spans : spans.reverse()) {
    if (dir > 0 ? s.to <= at : s.from >= at) continue
    if (!s.gone) break
    at = dir > 0 ? s.to : s.from
  }
  return at
}

/** Put a page number, a section marker or a page count where the caret is — or at the end of the text frame selected. */
export function insertVariable(editor: FolioEditor, variable: string): boolean {
  if (!editor.textEdit) {
    const only = editor.selection()
    if (only.length !== 1 || !only[0].frame.domain.text || !editText(editor, only[0].frame.id)) return false
  }
  return typeInto(editor, variable)
}

/* ------------------------------ formatting ------------------------------ */

/** The stories formatting applies to: the characters selected in the one being edited, or the whole of every text frame selected. */
export function formattedStories(editor: FolioEditor, p = editor.payload): { storyId: string; from: number; to: number; content: RichText }[] {
  if (!p) return []
  const te = editor.textEdit
  if (te) {
    const c = p.stories[te.storyId]?.content
    const [from, to] = range(te.caret)
    return c ? [{ storyId: te.storyId, from, to, content: c }] : []
  }
  const chosen = editor.cells && activeTable(editor, p)
  const ids = chosen?.range ? new Set(cellsIn(chosen.table, chosen.range).map((c) => c.cell.storyId)) : new Set([...editor.selected].map((id) => p.tree.objects[id]).map((o) => (isFrame(o) ? resolveFrame(p.tree, o).domain.text?.storyId : undefined)).filter((x): x is string => !!x && !!p.stories[x]))
  // the text of a table is what is in its cells
  return [...ids].flatMap((id) => (p.stories[id].table ? cellStories(p.stories[id].table!) : [id])).filter((id) => p.stories[id]).map((storyId) => ({ storyId, from: 0, to: plainText(p.stories[storyId].content).length, content: p.stories[storyId].content }))
}

/**
 * Change the stories formatting applies to, as one step. A page's version of a
 * master's frame gets its own copy of the text first: what is set on one page
 * must not reach every page the master is on.
 */
export function editStories(editor: FolioEditor, change: (t: { storyId: string; from: number; to: number; content: RichText }) => RichText | null, label: string, merge?: string): boolean {
  const start = editor.payload
  if (!start) return false
  let p = start
  const patches: (FolioPatch | null)[] = []
  if (!editor.textEdit) {
    for (const id of editor.selected) {
      const own = ownStory(p, id)
      if (!own) continue
      patches.push(own.patch)
      p = applyFolioPatch(p, own.patch)
      if (editor.cells) editor.cells = { ...editor.cells, tableId: own.storyId }
    }
  }
  const made = formattedStories(editor, p).map((t) => {
    const next = change(t)
    return next && textPatch(t.storyId, t.content, next)
  })
  return made.some(Boolean) && editor.apply(batch([...patches, ...made]), label, merge)
}

/** What a run of the same change is told apart by: which text, and where in it. */
const placeOf = (editor: FolioEditor) => (editor.textEdit ? `${editor.textEdit.storyId}:${range(editor.textEdit.caret).join('-')}` : [...editor.selected].join())

export function formatCharacters(editor: FolioEditor, change: CharacterEdit): boolean {
  const te = editor.textEdit
  if (te && collapsed(te.caret)) {
    // nothing selected: what is typed next is set in it
    const pending = { ...(te.pending ?? {}) } as Record<string, unknown>
    for (const [k, v] of Object.entries(change)) if (v === null) delete pending[k]
    else pending[k] = v
    editor.setTextEdit({ ...te, pending: pending as SpanAttributes })
    return true
  }
  const targets = formattedStories(editor)
  if (!targets.length) {
    const next = { ...editor.textDefaults } as Record<string, unknown>
    for (const [k, v] of Object.entries(change)) if (v === null) delete next[k]
    else next[k] = v
    editor.textDefaults = next as SpanAttributes
    editor.touch()
    return true
  }
  return editStories(editor, (t) => formatInStory(t.content, t.from, t.to, change), editor.text.format, `format:${Object.keys(change).join()}:${placeOf(editor)}`)
}

export function formatStoryParagraphs(editor: FolioEditor, change: ParagraphEdit): boolean {
  const targets = formattedStories(editor)
  if (!targets.length) {
    const { p, ps } = change
    editor.textDefaults = { ...editor.textDefaults, ...(p ? { p: { ...editor.textDefaults.p, ...p } } : {}), ...(ps ? { ps } : {}) }
    editor.touch()
    return true
  }
  return editStories(editor, (t) => formatParagraphsInStory(t.content, t.from, t.to, change), editor.text.format, `paragraph:${Object.keys(change.p ?? change).join()}:${placeOf(editor)}`)
}

export function setStyles(editor: FolioEditor, styles: TypeStyles): boolean {
  const p = editor.payload
  return !!p && editor.apply({ op: 'doc', before: { styles: p.styles }, after: { styles } }, editor.text.styles, 'styles')
}

/** Put a face in place of another everywhere the document names it. */
export function replaceFamily(editor: FolioEditor, from: string, to: string): boolean {
  const p = editor.payload
  if (!p) return false
  const patches = Object.values(p.stories).map((s) => textPatch(s.id, s.content, s.content.map((x) => (x.attributes?.family === from ? { ...x, attributes: { ...x.attributes, family: to } } : x))))
  const styles: TypeStyles = {
    ...p.styles,
    paragraph: p.styles.paragraph.map((s) => (s.character.family === from ? { ...s, character: { ...s.character, family: to } } : s)),
    character: p.styles.character.map((s) => (s.attributes.family === from ? { ...s, attributes: { ...s.attributes, family: to } } : s)),
  }
  return editor.apply(batch([...patches, { op: 'doc', before: { styles: p.styles }, after: { styles } }]), editor.text.format)
}

/** Put placeholder text at the caret, or in the empty frames selected. */
export function fillPlaceholder(editor: FolioEditor, text: string): boolean {
  if (editor.textEdit) return typeInto(editor, text)
  return editStories(editor, (t) => (t.to <= 1 ? insertRichSpans(t.content, 0, richFromPlain(text, commonAttributes(t.content, 0, 0).attributes).slice(0, -1)) : null), editor.text.type)
}

/* ------------------------------ autoflow ------------------------------ */

/** What does not fit yet, and how much of it the last frame holds: characters of a text, or rows of a table. */
function left(layout: FolioLayout, p: FolioPayload, storyId: string): { left: number; held: number } | null {
  if (p.stories[storyId]?.table) {
    const table = layout.tableOf(storyId)?.layout
    while (table && !table.done) table.part(table.known)
    return table && !table.complete ? { left: table.rowsLeft, held: table.part(table.known - 1)?.rows.filter((r) => !r.again).length ?? 0 } : null
  }
  const now = layout.storyFlow(storyId)
  if (!now || now.flow.overflowAt < 0) return null
  const last = now.flow.groups?.[now.flow.groups.length - 1]
  const shown = last ? now.flow.columns.slice(last.first) : now.flow.columns.slice(-now.frames[now.frames.length - 1].domain.text!.columns)
  const [first] = shown
  // a table on its way through the columns has no characters to count: its rows, until it ends, and then one frame to see how the text goes on
  const parts = shown.flatMap((c) => c.lines.flatMap((l) => (l.objects ?? []).flatMap((o) => (o.part ? [o.part as TablePiece] : []))))
  const rest = shown[shown.length - 1].to.block as TableRest | undefined
  if (parts.length) {
    const last = parts[parts.length - 1]
    const f = p.tree.objects[last.id]
    const rows = rest && isFrame(f) ? (p.stories[f.domain.text?.storyId ?? '']?.table?.rows.length ?? 0) - rest.next : 1
    return { left: Math.max(1, rows), held: parts.reduce((n, q) => n + q.table.rows.filter((r) => !r.again).length, 0) }
  }
  return { left: now.flow.length - now.flow.overflowAt, held: now.flow.overflowAt - first.base - first.from.offset }
}

/** The most pages one autoflow makes: a mistake in a frame's size must not make a thousand. */
export const AUTOFLOW_PAGES = 1000

/**
 * Carry a story on until all of it fits (29.5): a frame in the type area of each
 * page after the last one, and pages with the same master where there are none.
 * One step to undo. How many frames each round adds is judged by how much of the
 * text the last one held, so a long text takes a handful of rounds.
 */
export function autoflow(editor: FolioEditor, frameId: string): number {
  const start = editor.payload
  const storyId = editor.locate(frameId)?.frame.domain.text?.storyId
  if (!start || !storyId || editor.scope.kind !== 'document') return 0
  const layout = new FolioLayout()
  const patches: FolioPatch[] = []
  let p = start
  let added = 0
  const step = (patch: FolioPatch | null) => {
    if (!patch) return
    patches.push(patch)
    p = applyFolioPatch(p, patch)
  }
  while (added < AUTOFLOW_PAGES) {
    layout.update(p)
    const now = left(layout, p, storyId)
    if (!now) break
    const thread = threadOf(p.tree, storyId)
    const last = thread[thread.length - 1]
    const { byId } = layout.pages
    const from = byId.get(last.parentId ?? '')
    if (!from) break
    // a frame that holds nothing would be followed by another that holds nothing
    if (added > 0 && now.held <= 0) break
    const count = Math.min(AUTOFLOW_PAGES - added, Math.max(1, Math.floor((now.left / Math.max(1, now.held)) * 0.9)))
    const missing = count - (layout.pages.pages.length - 1 - from.index)
    if (missing > 0) {
      const end = layout.pages.pages[layout.pages.pages.length - 1].page
      step(insertPages(p, end.id, missing, from.page.domain.masterId)?.patch ?? null)
      layout.update(p)
    }
    const { pages } = layout.pages
    const model = last.domain.text!
    let key: FolioObject = { order: model.thread } as FolioObject
    const frames: FolioFrame[] = pages.slice(from.index + 1, from.index + 1 + count).map((placed) => {
      const master = placed.page.domain.masterId ? masterPageFor(p, placed.page.domain.masterId, placed.side) : null
      const { margins } = pageGrid(p, placed.page, master)
      const box = marginBox(placed, margins, placed.side)
      const thread = keyBetween(key, null)
      key = { order: thread } as FolioObject
      const under = lastOrder(p.tree, placed.page.id)
      return newFrame(placed.page.id, keyBetween(under === null ? null : ({ order: under } as FolioObject), null), last.name, { x: box.x, y: box.y }, frameDomain({ width: Math.max(1, box.width), height: Math.max(1, box.height), content: 'text', text: frameText(storyId, { ...model, thread }) }))
    })
    if (!frames.length) break
    step({ op: 'insert', objects: frames })
    added += frames.length
  }
  editor.apply(batch(patches), editor.text.autoflow)
  return added
}

