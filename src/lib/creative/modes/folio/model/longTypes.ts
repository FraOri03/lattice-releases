import type { TextField } from '../../../services/richText'

/**
 * What a long publication keeps beside its text (29.11): how its notes are
 * numbered, what its references lead to, the entries of its index, its text
 * variables and its conditions.
 *
 * Each of these is met in a text on a character of its own, which names what it
 * is and nothing more (`TextField`): the words shown there are worked out as the
 * pages are laid out, so a number is never typed and never old.
 */

export const FIELD_KINDS = ['footnote', 'endnote', 'ref', 'mark', 'anchor', 'var'] as const
export type FieldKind = (typeof FIELD_KINDS)[number]
export type FolioField = TextField & { kind: FieldKind }

export const NOTE_NUMBERINGS = ['decimal', 'lowerAlpha', 'upperAlpha', 'lowerRoman', 'upperRoman', 'symbols'] as const
export type NoteNumbering = (typeof NOTE_NUMBERINGS)[number]
export const NOTE_RESTARTS = ['none', 'section', 'page'] as const
export type NoteRestart = (typeof NOTE_RESTARTS)[number]

export interface NoteSettings {
  numbering: NoteNumbering
  start: number
  restart: NoteRestart
  /** The number in the text stands above the line. */
  raised: boolean
  /** What a note is set in, where it says nothing itself. */
  style: string | null
}

export interface FootnoteSettings extends NoteSettings {
  /** The line over the notes: how long and how thick, points. No line when either is 0. */
  ruleLength: number
  ruleWeight: number
  /** The room between the text and the notes, with the line in it; and between two notes. */
  gap: number
  between: number
  /** A long note may go on at the foot of the next column. */
  split: boolean
}

export type RefTarget = { kind: 'anchor'; id: string } | { kind: 'page'; id: string }

export interface CrossRef {
  target: RefTarget
  /** What it says: words, with `{page}`, `{text}` and `{section}` where those of the target go. */
  format: string
  /** What it said when references were last brought up to date: shown while they are not kept so by themselves. */
  said: string
}

/** A place in the text with a name, that references lead to. */
export interface TextAnchor {
  name: string
}

export interface IndexMark {
  term: string
  /** An entry under another. */
  sub: string
  /** Look elsewhere: the term to look at, in place of pages. */
  see: string
}

export type TextVariable = { id: string; name: string } & (
  | { type: 'text'; text: string }
  | { type: 'file' }
  /** Today, or when the publication was last changed; `long`, `short` or `year`. */
  | { type: 'date'; of: 'now' | 'modified'; format: 'long' | 'short' | 'year' }
  /** What the page is about: the words of its first, or last, paragraph of a style, or of the nearest one before it. */
  | { type: 'running'; style: string | null; pick: 'first' | 'last' }
)

export interface TextCondition {
  id: string
  name: string
  visible: boolean
}

export interface FolioLong {
  footnotes: FootnoteSettings
  endnotes: NoteSettings
  refs: Readonly<Record<string, CrossRef>>
  anchors: Readonly<Record<string, TextAnchor>>
  marks: Readonly<Record<string, IndexMark>>
  variables: readonly TextVariable[]
  conditions: readonly TextCondition[]
  /** References follow what they lead to as it moves. */
  autoRefs: boolean
  /** Text under a condition is underlined in its colour while it is worked on. */
  showConditions: boolean
}

export interface TocLevel {
  /** The paragraphs taken, and the style their entries are set in. */
  from: string
  into: string | null
}

/** A text made from the rest of the publication, and made again when that has changed. */
export type Generated = (
  | { kind: 'toc'; title: string; levels: readonly TocLevel[]; pages: boolean; bookmarks: boolean; book: boolean }
  | { kind: 'index'; title: string; letters: boolean; book: boolean }
  | { kind: 'endnotes'; title: string }
) & {
  /** What it was made of: another, and it is out of date. */
  made: string
}
export type GeneratedKind = Generated['kind']
