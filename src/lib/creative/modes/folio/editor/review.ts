import type { ChangeMark } from '../../../services/richText'
import type { FolioPatch } from '../model/patch'
import { changesIn, decide, followed, type TextChange } from '../model/review'
import type { FolioPayload } from '../model/types'
import type { FolioEditor } from './editor'
import { goToText, readingOrder } from './long'

export type Author = Pick<ChangeMark, 'by' | 'name'>

/** An edit as the review has it: marked, when changes are followed (`model/review.ts`). */
export function asReviewed(editor: FolioEditor, p: FolioPayload, patch: FolioPatch, at: number): FolioPatch | null {
  const { suggesting, me } = editor.company
  return followed(p, patch, suggesting ? { ...me, at } : null)
}

export function setSuggesting(editor: FolioEditor, on: boolean): void {
  editor.company.suggesting = on
  editor.touch()
}

const LISTED = new WeakMap<FolioPayload['stories'], readonly TextChange[]>()

/** Every change waiting to be decided on, in the order it is read. */
export function changeRows(editor: FolioEditor): readonly TextChange[] {
  const p = editor.payload
  if (!p) return []
  let list = LISTED.get(p.stories)
  if (!list) {
    const some = Object.values(p.stories).flatMap((s) => (s.table ? [] : changesIn(s.id, s.content)))
    const rank = new Map(some.length ? readingOrder(editor).map((id, i) => [id, i]) : [])
    list = some.sort((a, b) => (rank.get(a.storyId) ?? Infinity) - (rank.get(b.storyId) ?? Infinity) || a.from - b.from)
    LISTED.set(p.stories, list)
  }
  return list
}

export function decideOn(editor: FolioEditor, changes: readonly TextChange[], accept: boolean): boolean {
  const p = editor.payload
  return !!p && changes.length > 0 && editor.applyAsIs(decide(p, changes, accept), accept ? editor.text.accept : editor.text.reject)
}

export function goToChange(editor: FolioEditor, c: TextChange): boolean {
  return goToText(editor, c.storyId, c.from, c.kind === 'removed' ? c.from : c.to)
}

/** The next change after the caret, or before it; round from the last to the first. */
export function stepChange(editor: FolioEditor, by: 1 | -1): boolean {
  const list = changeRows(editor)
  if (!list.length) return editor.say('noChanges'), false
  const te = editor.textEdit
  const at = te ? Math.max(te.caret.anchor, te.caret.focus) : -1
  const here = te ? list.findIndex((c) => c.storyId === te.storyId && c.from >= Math.min(te.caret.anchor, te.caret.focus)) : -1
  let i: number
  if (here < 0) i = by > 0 ? 0 : list.length - 1
  else {
    const c = list[here]
    const on = c.from <= at && c.to >= at
    i = by > 0 ? (on ? here + 1 : here) : here - 1
  }
  return goToChange(editor, list[(i + list.length) % list.length])
}

/** The change the caret is at. */
export function decideHere(editor: FolioEditor, accept: boolean): boolean {
  const te = editor.textEdit
  const c = te && changeRows(editor).find((r) => r.storyId === te.storyId && r.from <= te.caret.focus && r.to >= te.caret.focus)
  if (!c) return editor.say('noChangeHere'), false
  return decideOn(editor, [c], accept)
}
