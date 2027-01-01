import { normalizeRich, type RichText, type TextField } from '../../../services/richText'
import { textPatch, batch, type FolioPatch } from './patch'
import { FIELD_KINDS, NOTE_NUMBERINGS, NOTE_RESTARTS, type CrossRef, type FieldKind, type FolioField, type FolioLong, type FootnoteSettings, type Generated, type IndexMark, type NoteSettings, type TextAnchor, type TextCondition, type TextVariable, type TocLevel } from './longTypes'
import type { FolioPayload } from './types'

const NOTES: NoteSettings = { numbering: 'decimal', start: 1, restart: 'none', raised: true, style: null }

/** Longs of 12 mm and 3 mm, as the frames draw a new publication's notes. */
export const NO_LONG: FolioLong = {
  footnotes: { ...NOTES, ruleLength: 34.016, ruleWeight: 0.5, gap: 8.504, between: 2, split: true },
  endnotes: NOTES,
  refs: {},
  anchors: {},
  marks: {},
  variables: [],
  conditions: [],
  autoRefs: true,
  showConditions: true,
}

/* ------------------------------ fields in a text ------------------------------ */

export interface PlacedField {
  field: FolioField
  /** The offset of its character. */
  at: number
}

const FIELDS = new WeakMap<RichText, readonly PlacedField[]>()
const NO_FIELDS: readonly PlacedField[] = []

const isField = (f: TextField): f is FolioField => (FIELD_KINDS as readonly string[]).includes(f.kind)

/** The fields of a text, in order. */
export function fieldsIn(content: RichText): readonly PlacedField[] {
  let out = FIELDS.get(content)
  if (out) return out
  let at = 0
  let found: PlacedField[] | null = null
  for (const s of content) {
    const f = s.attributes?.field
    if (f && isField(f)) (found ??= []).push({ field: f, at })
    at += s.insert.length
  }
  FIELDS.set(content, (out = found ?? NO_FIELDS))
  return out
}

const WHEN = new WeakMap<RichText, boolean>()
/** Some of it may not be shown: it is under a condition, or was deleted and that is not yet accepted. */
export function conditional(content: RichText): boolean {
  let out = WHEN.get(content)
  if (out === undefined) WHEN.set(content, (out = content.some((s) => !!s.attributes?.when?.length || !!s.attributes?.removed)))
  return out
}

export const isNote = (kind: string): kind is 'footnote' | 'endnote' => kind === 'footnote' || kind === 'endnote'

/** Where a field is: the first text that has it. */
export function fieldHome(stories: FolioPayload['stories'], kind: FieldKind, id: string): { storyId: string; offset: number } | null {
  for (const s of Object.values(stories)) for (const { field, at } of fieldsIn(s.content)) if (field.kind === kind && field.id === id) return { storyId: s.id, offset: at }
  return null
}

const HOMES = new WeakMap<FolioPayload['stories'], ReadonlyMap<string, { storyId: string; offset: number; kind: 'footnote' | 'endnote' }>>()

/** The notes of a publication, by the text each is: where in which other it is called. */
export function notesOf(stories: FolioPayload['stories']): ReadonlyMap<string, { storyId: string; offset: number; kind: 'footnote' | 'endnote' }> {
  let out = HOMES.get(stories)
  if (out) return out
  const made = new Map<string, { storyId: string; offset: number; kind: 'footnote' | 'endnote' }>()
  for (const s of Object.values(stories)) for (const { field, at } of fieldsIn(s.content)) if (isNote(field.kind) && !made.has(field.id)) made.set(field.id, { storyId: s.id, offset: at, kind: field.kind })
  HOMES.set(stories, (out = made))
  return out
}

/**
 * What an edit must also do so that notes and their calls agree: a call deleted
 * takes its note with it, and one whose note is not there, or that a paste has
 * made a second of, goes.
 */
export function settleNotes(before: FolioPayload, next: FolioPayload): FolioPatch | null {
  if (before.stories === next.stories) return null
  const was = notesOf(before.stories)
  const now = notesOf(next.stories)
  if (!was.size && !now.size) return null
  const patches: (FolioPatch | null)[] = []
  const seen = new Set<string>()
  if (now.size) {
    for (const s of Object.values(next.stories)) {
      const bad = new Set(fieldsIn(s.content).filter(({ field }) => isNote(field.kind) && (!next.stories[field.id] || seen.has(field.id) || !seen.add(field.id))).map((f) => f.at))
      if (!bad.size) continue
      let at = 0
      patches.push(textPatch(s.id, s.content, normalizeRich(s.content.filter((x) => ((at += x.insert.length), !bad.has(at - x.insert.length))))))
    }
  }
  const lost = [...was.keys()].filter((id) => !now.has(id) && next.stories[id])
  if (lost.length) patches.push({ op: 'stories', before: Object.fromEntries(lost.map((id) => [id, next.stories[id]])), after: Object.fromEntries(lost.map((id) => [id, null])) })
  return batch(patches)
}

/* ------------------------------ reading ------------------------------ */

type Raw = Record<string, unknown>
const isObj = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v)
const obj = (v: unknown): Raw => (isObj(v) ? v : {})
const str = (v: unknown, or = '') => (typeof v === 'string' ? v : or)
const bool = (v: unknown, or: boolean) => (typeof v === 'boolean' ? v : or)
const num = (v: unknown, or: number, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : or)
const pick = <T extends string>(v: unknown, of: readonly T[], or: T): T => (of.includes(v as T) ? (v as T) : or)
const named = (v: unknown) => (typeof v === 'string' && v ? v : null)

function readNotes(v: unknown): NoteSettings {
  const r = obj(v)
  return { numbering: pick(r.numbering, NOTE_NUMBERINGS, 'decimal'), start: Math.round(num(r.start, 1, 1, 99999)), restart: pick(r.restart, NOTE_RESTARTS, 'none'), raised: bool(r.raised, true), style: named(r.style) }
}

function readFootnotes(v: unknown): FootnoteSettings {
  const r = obj(v)
  const d = NO_LONG.footnotes
  return { ...readNotes(v), ruleLength: num(r.ruleLength, d.ruleLength, 0, 14400), ruleWeight: num(r.ruleWeight, d.ruleWeight, 0, 100), gap: num(r.gap, d.gap, 0, 1000), between: num(r.between, d.between, 0, 1000), split: bool(r.split, true) }
}

const record = <T>(v: unknown, read: (r: Raw) => T | null): Record<string, T> => Object.fromEntries(Object.entries(obj(v)).flatMap(([id, x]) => {
  const made = isObj(x) ? read(x) : null
  return made ? [[id, made]] : []
}))

function readRef(r: Raw): CrossRef | null {
  const t = obj(r.target)
  return typeof t.id === 'string' && (t.kind === 'anchor' || t.kind === 'page') ? { target: { kind: t.kind, id: t.id }, format: str(r.format, '{page}'), said: str(r.said) } : null
}

function readVariable(v: unknown): TextVariable[] {
  if (!isObj(v) || typeof v.id !== 'string') return []
  const own = { id: v.id, name: str(v.name) }
  switch (v.type) {
    case 'text':
      return [{ ...own, type: 'text', text: str(v.text) }]
    case 'file':
      return [{ ...own, type: 'file' }]
    case 'date':
      return [{ ...own, type: 'date', of: pick(v.of, ['now', 'modified'], 'now'), format: pick(v.format, ['long', 'short', 'year'], 'long') }]
    case 'running':
      return [{ ...own, type: 'running', style: named(v.style), pick: pick(v.pick, ['first', 'last'], 'first') }]
    default:
      return []
  }
}

const list = (v: unknown) => (Array.isArray(v) ? v : [])

export function readLong(v: unknown): FolioLong {
  if (!isObj(v)) return NO_LONG
  return {
    footnotes: readFootnotes(v.footnotes),
    endnotes: readNotes(v.endnotes),
    refs: record(v.refs, readRef),
    anchors: record<TextAnchor>(v.anchors, (r) => ({ name: str(r.name) })),
    marks: record<IndexMark>(v.marks, (r) => (str(r.term) ? { term: str(r.term), sub: str(r.sub), see: str(r.see) } : null)),
    variables: list(v.variables).flatMap(readVariable),
    conditions: list(v.conditions).flatMap((c): TextCondition[] => (isObj(c) && typeof c.id === 'string' ? [{ id: c.id, name: str(c.name), visible: bool(c.visible, true) }] : [])),
    autoRefs: bool(v.autoRefs, true),
    showConditions: bool(v.showConditions, true),
  }
}

export function readGenerated(v: unknown): Generated | null {
  if (!isObj(v)) return null
  const own = { title: str(v.title), made: str(v.made) }
  if (v.kind === 'toc') {
    const levels = list(v.levels).flatMap((l): TocLevel[] => (isObj(l) && typeof l.from === 'string' ? [{ from: l.from, into: named(l.into) }] : []))
    return { ...own, kind: 'toc', levels, pages: bool(v.pages, true), bookmarks: bool(v.bookmarks, true), book: bool(v.book, false) }
  }
  if (v.kind === 'index') return { ...own, kind: 'index', letters: bool(v.letters, true), book: bool(v.book, false) }
  return v.kind === 'endnotes' ? { ...own, kind: 'endnotes' } : null
}
