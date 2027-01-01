import type { JSONContent } from '@tiptap/core'
import type { Board, NoteDoc } from '@/types/model'
import { displayValueOf, type SheetData } from '@/lib/sheet/sheetModel'
import { plainText } from '@/lib/richdoc/docjson'
import type { AiActionId } from './actions'

/**
 * What each editor's AI actions read, as text (41.13): only what that editor
 * has open, and nothing it links to.
 */

export type AiEditor = 'doc' | 'board' | 'code' | 'sheet' | 'present'

/**
 * The actions that belong in each editor. Every one answers with text that is
 * shown, copied or kept as a note: none writes into what is being edited.
 */
export const EDITOR_ACTIONS: Readonly<Record<AiEditor, readonly AiActionId[]>> = {
  doc: ['summarise', 'rewrite', 'translate'],
  board: ['summarise'],
  code: ['code-explain'],
  sheet: ['explain'],
  present: ['summarise', 'translate'],
}

export function docText(body: unknown): string {
  return body ? plainText(body as JSONContent) : ''
}

/** The notes on the board, top to bottom and left to right, under their titles. */
export function boardText(board: Board, notes: Readonly<Record<string, NoteDoc>>): string {
  return [...board.nodes]
    .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
    .map((n) => (n.data.noteId ? notes[n.data.noteId] : undefined))
    .filter((note): note is NoteDoc => !!note)
    .map((note) => `# ${note.title}\n${note.content}`.trim())
    .join('\n\n')
}

/** The sheet's used cells, a row a line, tabs between columns; a formula follows its value. */
export function sheetText(sheet: SheetData): string {
  const rows = new Map<number, [number, string][]>()
  for (const [key, cell] of Object.entries(sheet.cells)) {
    const [r, c] = key.split(/\D/).map(Number)
    const value = displayValueOf(cell)
    const text = `${value ?? ''}${cell.f !== undefined ? ` (=${cell.f})` : ''}`.replace(/\s+/g, ' ').trim()
    if (text) rows.set(r, [...(rows.get(r) ?? []), [c, text]])
  }
  return [...rows]
    .sort(([a], [b]) => a - b)
    .map(([, cells]) => {
      let line = ''
      let at = 0
      for (const [c, text] of cells.sort(([a], [b]) => a - b)) {
        line += '\t'.repeat(c - at) + text
        at = c
      }
      return line
    })
    .join('\n')
}

/**
 * The deck's words and speaker script, scene by scene (43.17). A deck still
 * stored as slides is read through the same migration that opens it.
 */
export async function deckText(raw: unknown): Promise<string> {
  const [{ loadPitchBody }, { pitchText }] = await Promise.all([import('@/lib/pitch/load'), import('@/lib/pitch/text')])
  return pitchText(loadPitchBody(raw))
}
