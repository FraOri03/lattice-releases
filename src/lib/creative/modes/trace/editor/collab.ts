import { plainText, type RichText } from '../../../services/richText'
import type { TextCaret } from './textEdit'

/**
 * Small, pure pieces of collaboration on a drawing (26.13), kept out of the
 * editor so they can be read and tested on their own.
 */

/**
 * The caret after a collaborator changed the text being edited: it stays with
 * the characters it was among. A change wholly before the caret moves it by
 * what was added or taken away; a change after it leaves it; a change around
 * it puts it at the end of what the collaborator wrote.
 */
export function mapCaret(before: RichText, after: RichText, caret: TextCaret): TextCaret {
  const a = plainText(before)
  const b = plainText(after)
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const changedEnd = a.length - tail
  const shift = b.length - a.length
  const map = (offset: number): number => {
    if (offset <= head) return offset
    if (offset >= changedEnd) return offset + shift
    return b.length - tail
  }
  return { anchor: map(caret.anchor), focus: map(caret.focus) }
}
