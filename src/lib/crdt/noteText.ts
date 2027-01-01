import * as Y from 'yjs'
import type { ProjectRoom } from './ProjectRoom'

/**
 * A note's markdown as shared text (45.1): a root type per note (`note:<id>`),
 * like a code file's. The note itself stays a string in the vault, edited in a
 * plain textarea, so what is typed is found by comparing the two strings: one
 * stretch replaced. Two people writing in different places both keep what they wrote.
 */
export const noteText = (room: ProjectRoom, noteId: string): Y.Text => room.content.getText(`note:${noteId}`)

/** The one stretch that differs: `cut` characters at `at` become `put`. Never half of a surrogate pair. */
export function stretch(from: string, to: string): { at: number; cut: number; put: string } {
  let at = 0
  const most = Math.min(from.length, to.length)
  while (at < most && from[at] === to[at]) at++
  if (at > 0 && /[\uD800-\uDBFF]/.test(from[at - 1])) at--
  let end = 0
  while (end < most - at && from[from.length - 1 - end] === to[to.length - 1 - end]) end++
  if (end > 0 && /[\uDC00-\uDFFF]/.test(from[from.length - end])) end--
  return { at, cut: from.length - at - end, put: to.slice(at, to.length - end) }
}

/** Make the shared text say `to`, touching only what differs. */
export function rewriteText(text: Y.Text, to: string, origin: unknown): void {
  const from = text.toString()
  if (from === to) return
  const { at, cut, put } = stretch(from, to)
  text.doc?.transact(() => {
    if (cut) text.delete(at, cut)
    if (put) text.insert(at, put)
  }, origin)
}
