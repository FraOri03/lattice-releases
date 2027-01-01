import { insertRichSpans, formatParagraphs, formatRich, type RichText, type SpanAttributes, type TextSpan } from './richText'
import { deleteText, range, typeText, type TextCaret, type TextEditResult } from './textEdit'
import type { CharacterAttributes, ParagraphAttributes } from './typeStyles'

/**
 * Editing a long text (29.5). `richText`'s edits read and rewrite the whole
 * content, which for a caption is nothing and for a book's story is a megabyte a
 * keystroke. These make the same edits on the paragraphs the change is in and
 * leave every other span the object it was — which is also what the flow and the
 * patch recognise an unchanged paragraph by.
 */

/** Do `edit` on the paragraphs around `[from, to]` — one more on each side, since a deletion may join them — with offsets counted from the first. */
export function editWindow(content: RichText, from: number, to: number, edit: (part: RichText, base: number) => RichText): TextSpan[] {
  // the start of each paragraph seen so far: the window opens one before the one `from` is in
  let previous = { span: 0, offset: 0 }
  let current = { span: 0, offset: 0 }
  let offset = 0
  let i = 0
  for (; i < content.length; i++) {
    offset += content[i].insert.length
    if (content[i].insert !== '\n') continue
    if (offset > from) break
    previous = current
    current = { span: i + 1, offset }
  }
  // it closes at the end of the paragraph after the one `to` is in
  let past = offset > to ? 1 : 0
  let end = Math.min(content.length, i + 1)
  while (past < 2 && end < content.length) {
    const span = content[end++]
    offset += span.insert.length
    if (span.insert === '\n' && offset > to) past++
  }
  return [...content.slice(0, previous.span), ...edit(content.slice(previous.span, end), previous.offset), ...content.slice(end)]
}

const shift = (c: TextCaret, by: number): TextCaret => ({ anchor: c.anchor + by, focus: c.focus + by })

export function typeInStory(content: RichText, caret: TextCaret, text: string, attributes?: SpanAttributes): TextEditResult {
  const [a, b] = range(caret)
  let after = caret
  const next = editWindow(content, a, b, (part, base) => {
    const r = typeText(part, shift(caret, -base), text, attributes)
    after = shift(r.caret, base)
    return r.content
  })
  return { content: next, caret: after }
}

/** Put spans in at an offset. */
export function insertInStory(content: RichText, at: number, spans: readonly TextSpan[]): TextSpan[] {
  return editWindow(content, at, at, (part, base) => insertRichSpans(part, at - base, spans))
}

export function deleteInStory(content: RichText, caret: TextCaret, dir: -1 | 1, unit: 'char' | 'word' = 'char'): TextEditResult {
  const [a, b] = range(caret)
  let after = caret
  const next = editWindow(content, a, b, (part, base) => {
    const r = deleteText(part, shift(caret, -base), dir, unit)
    after = shift(r.caret, base)
    return r.content
  })
  return { content: next, caret: after }
}

export type CharacterEdit = { [K in keyof CharacterAttributes]?: CharacterAttributes[K] | null } & { cs?: string | null; when?: readonly string[] | null; link?: string | null }
export type ParagraphEdit = { p?: Partial<ParagraphAttributes>; ps?: string | null; clearP?: boolean | readonly (keyof ParagraphAttributes)[] }

export function formatInStory(content: RichText, from: number, to: number, change: CharacterEdit): TextSpan[] {
  return editWindow(content, from, to, (part, base) => formatRich(part, from - base, to - base, change))
}

export function formatParagraphsInStory(content: RichText, from: number, to: number, change: ParagraphEdit): TextSpan[] {
  return editWindow(content, from, to, (part, base) => formatParagraphs(part, from - base, to - base, change))
}

