import { nid } from '@/lib/id'
import { mapSlices } from '../model/slices'
import { selectionBounds } from '../io/exportScope'
import type { ForgeEditor } from './editor'

export interface SliceWords {
  add: string
  remove: string
  name: (n: number) => string
}

/** A slice of the selection's box: a rectangle of the picture exported on its own (28.13). */
export async function sliceFromSelection(editor: ForgeEditor, words: SliceWords): Promise<string | null> {
  const p = editor.payload
  if (!p?.selection || !editor.canEdit) return null
  const box = await selectionBounds(p.selection, editor.store, p.canvas)
  const now = editor.payload
  if (!box || !now || now.selection !== p.selection) return null
  const list = now.slices ?? []
  const names = new Set(list.map((s) => s.name))
  let n = list.length + 1
  while (names.has(words.name(n))) n++
  const { slices } = mapSlices([...list, { id: nid('slice'), name: words.name(n), ...box }], { sx: 1, sy: 1, dx: 0, dy: 0 }, now.canvas)
  return editor.apply({ op: 'doc', before: { slices: now.slices }, after: { slices } }, words.add) ? (slices?.at(-1)?.id ?? null) : null
}

export function removeSlice(editor: ForgeEditor, id: string, words: SliceWords): boolean {
  const p = editor.payload
  if (!p?.slices?.some((s) => s.id === id) || !editor.canEdit) return false
  const rest = p.slices.filter((s) => s.id !== id)
  return editor.apply({ op: 'doc', before: { slices: p.slices }, after: { slices: rest.length ? rest : undefined } }, words.remove)
}
