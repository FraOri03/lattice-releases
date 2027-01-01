import { caretAt, offsetAt, type RichLayout } from './richLayout'
import {
  deleteRich,
  formatParagraphs,
  formatRich,
  insertRich,
  nextWordBoundary,
  plainText,
  stepChar,
  type RichText,
  type SpanAttributes,
  type TextSpan,
} from './richText'
import type { CharacterAttributes, ParagraphAttributes } from './typeStyles'

/** What moving a caret by lines asks of a text: its layout. */
export interface LaidOut {
  layout: RichLayout
}

/**
 * Editing text (26.8), as pure functions of the content and the caret.
 *
 * A caret is an `anchor` and a `focus`, UTF-16 offsets into the content;
 * they are equal when nothing is selected. Horizontal movement is logical —
 * one character, one word — as in every editor; vertical movement and a
 * line's start and end ask the layout, because only it knows where a line
 * wrapped.
 *
 * The final `\n` of the content is never inside the editable range: the caret
 * goes at most to just before it.
 */

export interface TextCaret {
  anchor: number
  focus: number
}

export interface TextEditResult {
  content: TextSpan[]
  caret: TextCaret
}

export function range(c: TextCaret): [number, number] {
  return [Math.min(c.anchor, c.focus), Math.max(c.anchor, c.focus)]
}

export function collapsed(c: TextCaret): boolean {
  return c.anchor === c.focus
}

/** The last offset a caret may take: before the content's final newline. */
export function maxOffset(content: RichText): number {
  return Math.max(0, plainText(content).length - 1)
}

export function clampCaret(content: RichText, c: TextCaret): TextCaret {
  const max = maxOffset(content)
  return { anchor: Math.max(0, Math.min(max, c.anchor)), focus: Math.max(0, Math.min(max, c.focus)) }
}

/** Type text over the selection. `attributes`: what the new characters are set in. */
export function typeText(content: RichText, caret: TextCaret, text: string, attributes?: SpanAttributes): TextEditResult {
  const [a, b] = range(caret)
  const cleared = b > a ? deleteRich(content, a, b) : [...content]
  const next = insertRich(cleared, a, text, attributes)
  const at = a + text.length
  return { content: next, caret: { anchor: at, focus: at } }
}

/** Delete the selection, or a character or word before (-1) or after (1) the caret. */
export function deleteText(content: RichText, caret: TextCaret, dir: -1 | 1, unit: 'char' | 'word' = 'char'): TextEditResult {
  const [a, b] = range(caret)
  if (b > a) {
    return { content: deleteRich(content, a, b), caret: { anchor: a, focus: a } }
  }
  const text = plainText(content)
  const max = maxOffset(content)
  const to = unit === 'word' ? nextWordBoundary(text, a, dir) : stepChar(text, a, dir)
  const from = Math.max(0, Math.min(a, to))
  const until = Math.min(max, Math.max(a, to))
  if (until <= from) return { content: [...content], caret }
  return { content: deleteRich(content, from, until), caret: { anchor: from, focus: from } }
}

export type Motion = 'left' | 'right' | 'wordLeft' | 'wordRight' | 'up' | 'down' | 'lineStart' | 'lineEnd' | 'start' | 'end'

/** Move the caret; with `extend`, move only its focus. */
export function moveCaret(content: RichText, shape: LaidOut | null, caret: TextCaret, motion: Motion, extend: boolean): TextCaret {
  const text = plainText(content)
  const max = maxOffset(content)
  const [a, b] = range(caret)
  let to: number
  switch (motion) {
    case 'left':
      // a collapsing arrow lands on the selection's edge, as everywhere
      to = !extend && a !== b ? a : stepChar(text, caret.focus, -1)
      break
    case 'right':
      to = !extend && a !== b ? b : stepChar(text, caret.focus, 1)
      break
    case 'wordLeft':
      to = nextWordBoundary(text, caret.focus, -1)
      break
    case 'wordRight':
      to = nextWordBoundary(text, caret.focus, 1)
      break
    case 'start':
      to = 0
      break
    case 'end':
      to = max
      break
    default:
      to = shape ? verticalOrEdge(shape, caret.focus, motion) : caret.focus
  }
  to = Math.max(0, Math.min(max, to))
  return extend ? { anchor: caret.anchor, focus: to } : { anchor: to, focus: to }
}

function verticalOrEdge(shape: LaidOut, offset: number, motion: 'up' | 'down' | 'lineStart' | 'lineEnd'): number {
  const layout = shape.layout
  if (!layout.lines.length) return offset
  const here = caretAt(layout, offset)
  const line = layout.lines[here.line]
  if (motion === 'lineStart') return line.start
  if (motion === 'lineEnd') {
    // before a paragraph's newline or a wrapped line's trailing space
    const text = line.end
    return text > line.start && here.line < layout.lines.length - 1 && layout.lines[here.line + 1].start === line.end ? line.end - 1 : line.end
  }
  const target = here.line + (motion === 'up' ? -1 : 1)
  if (target < 0) return layout.lines[0].start
  if (target >= layout.lines.length) return layout.lines[layout.lines.length - 1].end
  const t = layout.lines[target]
  return offsetAt(layout, here.x, t.baseline)
}

/** Set character attributes over the selection. */
export function formatSelection(
  content: RichText,
  caret: TextCaret,
  change: { [K in keyof CharacterAttributes]?: CharacterAttributes[K] | null } & { cs?: string | null },
): TextSpan[] {
  const [a, b] = range(caret)
  return formatRich(content, a, b, change)
}

/** Set paragraph attributes on the paragraphs the selection touches. */
export function formatSelectionParagraphs(
  content: RichText,
  caret: TextCaret,
  change: { p?: Partial<ParagraphAttributes>; ps?: string | null; clearP?: boolean },
): TextSpan[] {
  const [a, b] = range(caret)
  return formatParagraphs(content, a, b, change)
}

/** The selected text, for the clipboard. */
export function selectedText(content: RichText, caret: TextCaret): string {
  const [a, b] = range(caret)
  return plainText(content).slice(a, b)
}

/** A short name for a text object: its first words. */
export function textSnippet(content: RichText, max = 40): string {
  const text = plainText(content).replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}
