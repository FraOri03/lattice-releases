import { nid } from '@/lib/id'
import { range } from '../../../services/textEdit'
import { commonAttributes, FIELD, normalizeRich, plainText, richFromPlain, richParagraphs, type RichText, type SpanAttributes } from '../../../services/richText'
import { deleteInStory, formatInStory, insertInStory } from '../../../services/storyText'
import { headingAt, headingsIn, type RefState } from '../layout/speech'
import { newStory } from '../model/document'
import { fieldHome, fieldsIn, isNote, notesOf } from '../model/long'
import type { CrossRef, FieldKind, FolioLong, IndexMark, RefTarget, TextCondition, TextVariable } from '../model/longTypes'
import { batch, textPatch, type FolioPatch } from '../model/patch'
import { homeOf } from '../model/tables'
import { threadOf } from '../model/threads'
import type { FolioEditor } from './editor'
import { editStories, editText, formattedStories, setCaret } from './story'

/** What a long publication is written with (29.11): notes, references, entries of the index, variables, conditions. */

export function setLong(editor: FolioEditor, change: Partial<FolioLong>, label = editor.text.long, merge?: string): boolean {
  const p = editor.payload
  return !!p && editor.apply(longPatch(editor, change), label, merge)
}

const longPatch = (editor: FolioEditor, change: Partial<FolioLong>): FolioPatch => {
  const { long } = editor.payload!
  return { op: 'doc', before: { long }, after: { long: { ...long, ...change } } }
}

/** The page a character of a text is on, as it is called; nothing when it has no room. */
export function pageLabel(editor: FolioEditor, storyId: string, offset: number): string | null {
  const page = editor.layout.pageOf(storyId, offset)
  return page && page !== 'unknown' ? page.label : null
}

/** The texts on the pages in the order they are read in, then those a page does not show. */
export function readingOrder(editor: FolioEditor): readonly string[] {
  const p = editor.payload
  if (!p) return []
  const order = editor.layout.order()
  const seen = new Set(order)
  return [...order, ...Object.keys(p.stories).filter((id) => !seen.has(id) && !p.stories[id].table)]
}

/** Put the caret at a place of a text, and that place in sight. */
export function goToText(editor: FolioEditor, storyId: string, from: number, to = from): boolean {
  const p = editor.payload
  if (!p) return false
  const note = notesOf(p.stories).get(storyId)
  const cell = homeOf(p.stories, storyId)
  const frame = threadOf(p.tree, note?.storyId ?? cell?.table.id ?? storyId)[0]
  if (!frame) return false
  const master = editor.scope.kind === 'master'
  if (master && frame.parentId && !editor.layout.pages.byId.has(frame.parentId)) editor.editMaster(null)
  if (note?.kind === 'endnote') return goToText(editor, note.storyId, note.offset)
  editor.setTextEdit({ storyId, frameId: frame.id, caret: { anchor: 0, focus: 0 }, pending: null })
  setCaret(editor, from, to)
  const page = editor.layout.pageOf(storyId, from)
  if (page && page !== 'unknown') editor.revealPage(page.page.id)
  return true
}

/* ------------------------------ fields ------------------------------ */

/** Where a field is put: the caret, or the end of the one text frame selected. */
function writing(editor: FolioEditor): { storyId: string; at: number; content: RichText } | null {
  if (!editor.textEdit) {
    const only = editor.selection()
    if (only.length !== 1 || !only[0].frame.domain.text || !editText(editor, only[0].frame.id)) return null
  }
  const te = editor.textEdit!
  const content = editor.payload?.stories[te.storyId]?.content
  return content ? { storyId: te.storyId, at: range(te.caret)[1], content } : null
}

const plainAttributes = (content: RichText, at: number): SpanAttributes => {
  const { p: _p, ps: _ps, object: _o, field: _f, ...own } = commonAttributes(content, at, at).attributes
  return own
}

/** Put a field in the text at a place, as one step with what it stands for. */
function putField(editor: FolioEditor, at: { storyId: string; at: number; content: RichText }, field: { kind: FieldKind; id: string }, more: FolioPatch | null, label: string): boolean {
  const next = insertInStory(at.content, at.at, [{ insert: FIELD, attributes: { ...plainAttributes(at.content, at.at), field } }])
  if (!editor.apply(batch([more, textPatch(at.storyId, at.content, next)]), label)) return false
  if (editor.textEdit?.storyId === at.storyId) setCaret(editor, at.at + 1, at.at + 1)
  return true
}

/** Take a field out of the text it is in. */
export function removeField(editor: FolioEditor, kind: FieldKind, id: string, label = editor.text.long): boolean {
  const p = editor.payload
  const home = p && fieldHome(p.stories, kind, id)
  if (!home) return false
  const { content } = p.stories[home.storyId]
  return editor.apply(textPatch(home.storyId, content, deleteInStory(content, { anchor: home.offset, focus: home.offset + 1 }, 1).content), label)
}

/** Put the caret at a field. */
export function goToField(editor: FolioEditor, kind: FieldKind, id: string): boolean {
  const home = editor.payload && fieldHome(editor.payload.stories, kind, id)
  return !!home && goToText(editor, home.storyId, home.offset, home.offset + 1)
}

/* ------------------------------ notes ------------------------------ */

/** Call a note where the caret is, and go to write it. Not from a cell, a note or a master: none of them has a foot of its own. */
export function insertNote(editor: FolioEditor, kind: 'footnote' | 'endnote'): boolean {
  const p = editor.payload
  const at = p && writing(editor)
  if (!at) return editor.say('needText'), false
  if (editor.scope.kind === 'master' || homeOf(p.stories, at.storyId) || notesOf(p.stories).has(at.storyId)) return editor.say('noNoteHere'), false
  const note = newStory(richFromPlain('', { size: 8 }), editor.text[kind])
  if (!putField(editor, at, { kind, id: note.id }, { op: 'stories', before: { [note.id]: null }, after: { [note.id]: note } }, editor.text[kind])) return false
  if (kind === 'footnote' && editor.textEdit) editor.setTextEdit({ ...editor.textEdit, storyId: note.id, caret: { anchor: 0, focus: 0 }, pending: null })
  return true
}

export interface NoteRow {
  id: string
  kind: 'footnote' | 'endnote'
  number: string
  text: string
  storyId: string
  offset: number
}

/** The notes of the publication, in the order they are called. */
export function noteRows(editor: FolioEditor): NoteRow[] {
  const p = editor.payload
  if (!p) return []
  return readingOrder(editor).flatMap((storyId) => fieldsIn(p.stories[storyId].content).flatMap(({ field, at }): NoteRow[] => (isNote(field.kind) && p.stories[field.id] ? [{ id: field.id, kind: field.kind, number: editor.layout.speech.noteNumber(field.id), text: plainText(p.stories[field.id].content).trim(), storyId, offset: at }] : [])))
}

export function setNoteText(editor: FolioEditor, id: string, text: string): boolean {
  const story = editor.payload?.stories[id]
  if (!story) return false
  return editor.apply(textPatch(id, story.content, richFromPlain(text, commonAttributes(story.content, 0, 0).attributes)), editor.text.footnote)
}

/* ------------------------------ references ------------------------------ */

export type RefChoice = RefTarget | { kind: 'heading'; storyId: string; at: number }

/** Refer to a page, a place with a name, or a heading — which is given one, so that it is found again wherever it goes. */
export function insertRef(editor: FolioEditor, to: RefChoice, format: string): string | null {
  const p = editor.payload
  const at = p && writing(editor)
  if (!at) return editor.say('needText'), null
  const id = nid('ref')
  let target: RefTarget
  const patches: (FolioPatch | null)[] = []
  const { long } = p
  let { anchors } = long
  let place = at
  if (to.kind === 'heading') {
    const { content } = p.stories[to.storyId]
    const heading = headingAt(content, to.at)
    const have = fieldsIn(content).find(({ field, at: o }) => field.kind === 'anchor' && heading && o >= heading.at && o <= heading.end)
    if (have) target = { kind: 'anchor', id: have.field.id }
    else {
      const anchor = nid('anc')
      target = { kind: 'anchor', id: anchor }
      anchors = { ...anchors, [anchor]: { name: '' } }
      const next = insertInStory(content, to.at, [{ insert: FIELD, attributes: { ...plainAttributes(content, to.at), field: { kind: 'anchor', id: anchor } } }])
      patches.push(textPatch(to.storyId, content, next))
      // a heading of the text the reference is put in moves what follows it
      if (to.storyId === at.storyId) place = { ...at, content: next, at: at.at + (at.at >= to.at ? 1 : 0) }
    }
  } else target = to
  const ref: CrossRef = { target, format, said: '' }
  patches.push(longPatch(editor, { anchors, refs: { ...long.refs, [id]: ref } }))
  return putField(editor, place, { kind: 'ref', id }, batch(patches), editor.text.reference) ? id : null
}

export function addAnchor(editor: FolioEditor, name: string): boolean {
  const p = editor.payload
  const at = p && writing(editor)
  if (!at) return editor.say('needText'), false
  const id = nid('anc')
  return putField(editor, at, { kind: 'anchor', id }, longPatch(editor, { anchors: { ...p.long.anchors, [id]: { name } } }), editor.text.anchorPlace)
}

export interface RefRow {
  id: string
  ref: CrossRef
  state: RefState
  /** What it leads to, in words, and what it says. */
  target: string
  says: string
  page: string | null
}

export function targetName(editor: FolioEditor, target: RefTarget): string {
  const p = editor.payload!
  if (target.kind === 'page') return editor.layout.pages.byId.get(target.id)?.label ?? ''
  const name = p.long.anchors[target.id]?.name
  const home = fieldHome(p.stories, 'anchor', target.id)
  return name || (home ? (headingAt(p.stories[home.storyId].content, home.offset)?.text ?? '') : '')
}

/** The references there are in the text. */
export function refRows(editor: FolioEditor): RefRow[] {
  const p = editor.payload
  if (!p) return []
  const { speech } = editor.layout
  return readingOrder(editor).flatMap((storyId) =>
    fieldsIn(p.stories[storyId].content).flatMap(({ field, at }): RefRow[] => {
      const ref = field.kind === 'ref' ? p.long.refs[field.id] : undefined
      return ref ? [{ id: field.id, ref, state: speech.refs.get(field.id) ?? 'current', target: targetName(editor, ref.target), says: speech.field({ kind: 'ref', id: field.id }, () => editor.layout.words(undefined))?.text ?? '', page: pageLabel(editor, storyId, at) }] : []
    }),
  )
}

/** The paragraphs a reference may lead to: those in a style, and short enough to be a heading. */
export function headings(editor: FolioEditor, style: string | null): { storyId: string; at: number; text: string; page: string | null }[] {
  const p = editor.payload
  if (!p) return []
  return editor.layout.order().flatMap((storyId) => (p.stories[storyId].generated ? [] : headingsIn(p.stories[storyId].content).filter((h) => h.text && (style ? h.ps === style : h.text.length < 120)).map((h) => ({ storyId, at: h.at, text: h.text, page: pageLabel(editor, storyId, h.at) }))))
}

export function setRef(editor: FolioEditor, id: string, change: Partial<Pick<CrossRef, 'target' | 'format'>>): boolean {
  const refs = editor.payload?.long.refs
  return !!refs?.[id] && setLong(editor, { refs: { ...refs, [id]: { ...refs[id], ...change, said: '' } } }, editor.text.reference)
}

/** Let every reference say what it leads to now. */
export function updateRefs(editor: FolioEditor): FolioPatch | null {
  const { refs } = editor.payload!.long
  const { sayings } = editor.layout.speech
  const next = Object.fromEntries(Object.entries(refs).map(([id, r]) => [id, sayings.has(id) && r.said !== sayings.get(id) ? { ...r, said: sayings.get(id)! } : r]))
  return Object.keys(refs).some((id) => next[id] !== refs[id]) ? longPatch(editor, { refs: next }) : null
}

/** References follow by themselves, or keep saying what they say now until they are brought up to date. */
export function followRefs(editor: FolioEditor, on: boolean): boolean {
  const kept = on ? null : updateRefs(editor)
  const refs = kept?.op === 'doc' ? kept.after.long!.refs : editor.payload!.long.refs
  return setLong(editor, { autoRefs: on, refs }, editor.text.reference)
}

export function goToTarget(editor: FolioEditor, target: RefTarget): boolean {
  if (target.kind === 'anchor') return goToField(editor, 'anchor', target.id)
  if (!editor.layout.pages.byId.has(target.id)) return false
  editor.revealPage(target.id)
  return true
}

/* ------------------------------ the index ------------------------------ */

/** The words selected, for an entry made of them. */
export function selectedWords(editor: FolioEditor): string {
  const te = editor.textEdit
  const content = te && editor.payload?.stories[te.storyId]?.content
  if (!content) return ''
  const [a, b] = range(te.caret)
  return plainText(content).slice(a, b).replace(/[\p{Co}\p{Cc}\s]+/gu, ' ').trim().slice(0, 120)
}

export function addMark(editor: FolioEditor, mark: IndexMark): boolean {
  const p = editor.payload
  const at = p && writing(editor)
  if (!at) return editor.say('needText'), false
  if (!mark.term.trim()) return false
  const id = nid('idx')
  const made = { term: mark.term.trim(), sub: mark.sub.trim(), see: mark.see.trim() }
  // at the head of the words it is about: the page they begin on is theirs
  const [from] = range(editor.textEdit!.caret)
  return putField(editor, { ...at, at: from }, { kind: 'mark', id }, longPatch(editor, { marks: { ...p.long.marks, [id]: made } }), editor.text.indexMark)
}

/* ------------------------------ variables ------------------------------ */

export function addVariable(editor: FolioEditor, variable: TextVariable): boolean {
  return setLong(editor, { variables: [...editor.payload!.long.variables, variable] }, editor.text.variable)
}

export function editVariable(editor: FolioEditor, id: string, change: Partial<TextVariable>): boolean {
  return setLong(editor, { variables: editor.payload!.long.variables.map((v) => (v.id === id ? ({ ...v, ...change } as TextVariable) : v)) }, editor.text.variable, `var:${id}:${Object.keys(change).join()}`)
}

/** Without a variable, what it said stays as words. */
export function removeVariable(editor: FolioEditor, id: string): boolean {
  const p = editor.payload!
  const words = editor.layout.speech.field({ kind: 'var', id }, () => editor.layout.words(undefined))?.text ?? ''
  const patches = Object.values(p.stories)
    .filter((s) => fieldsIn(s.content).some(({ field }) => field.kind === 'var' && field.id === id))
    .map((s) =>
      textPatch(
        s.id,
        s.content,
        normalizeRich(
          s.content.flatMap((x) => {
            if (x.attributes?.field?.kind !== 'var' || x.attributes.field.id !== id) return [x]
            const { field: _f, ...rest } = x.attributes
            return words ? [{ insert: words, attributes: rest }] : []
          }),
        ),
      ),
    )
  return editor.apply(batch([...patches, longPatch(editor, { variables: p.long.variables.filter((v) => v.id !== id) })]), editor.text.variable)
}

export function insertVariableField(editor: FolioEditor, id: string): boolean {
  const at = writing(editor)
  return at ? putField(editor, at, { kind: 'var', id }, null, editor.text.variable) : (editor.say('needText'), false)
}

/* ------------------------------ conditions ------------------------------ */

export function addCondition(editor: FolioEditor, name: string): string | null {
  const c: TextCondition = { id: nid('cnd'), name, visible: true }
  return setLong(editor, { conditions: [...editor.payload!.long.conditions, c] }, editor.text.condition) ? c.id : null
}

export function editCondition(editor: FolioEditor, id: string, change: Partial<TextCondition>): boolean {
  return setLong(editor, { conditions: editor.payload!.long.conditions.map((c) => (c.id === id ? { ...c, ...change } : c)) }, editor.text.condition)
}

/** Which conditions all of the text selected is under. */
export function conditionsOf(editor: FolioEditor): ReadonlySet<string> {
  let out = null as Set<string> | null
  for (const t of formattedStories(editor)) {
    let at = 0
    for (const s of t.content) {
      const [a, b] = [at, (at += s.insert.length)]
      if (b <= t.from || a >= Math.max(t.to, t.from + 1)) continue
      const own = s.attributes?.when ?? []
      out = out ? new Set([...out].filter((id) => own.includes(id))) : new Set(own)
    }
  }
  return out ?? new Set()
}

/** Put the text selected under a condition, or take it out from under it. A paragraph chosen whole goes with its end. */
export function applyCondition(editor: FolioEditor, id: string, on: boolean): boolean {
  return editStories(
    editor,
    (t) => {
      if (t.from === t.to) return null
      const p = richParagraphs(t.content).find((q) => t.to <= q.end)
      const last = plainText(t.content).length - 1
      const whole = p && t.to === p.end && t.to < last && (t.from === 0 || plainText(t.content)[t.from - 1] === '\n')
      return withCondition(t.content, t.from, Math.min(last, whole ? t.to + 1 : t.to), id, on)
    },
    editor.text.condition,
  )
}

function withCondition(content: RichText, from: number, to: number, id: string, on: boolean): RichText {
  let next = content
  let at = 0
  for (const s of content) {
    const [a, b] = [Math.max(from, at), Math.min(to, (at += s.insert.length))]
    if (a >= b) continue
    const was = s.attributes?.when ?? []
    if (was.includes(id) === on) continue
    const now = on ? [...was, id] : was.filter((x) => x !== id)
    next = formatInStory(next, a, b, { when: now.length ? now : null })
  }
  return next
}

/** Without a condition, the text that was under it is shown. */
export function removeCondition(editor: FolioEditor, id: string): boolean {
  const p = editor.payload!
  const patches = Object.values(p.stories).map((s) => (s.content.some((x) => x.attributes?.when?.includes(id)) ? textPatch(s.id, s.content, withCondition(s.content, 0, plainText(s.content).length, id, false)) : null))
  return editor.apply(batch([...patches, longPatch(editor, { conditions: p.long.conditions.filter((c) => c.id !== id) })]), editor.text.condition)
}
