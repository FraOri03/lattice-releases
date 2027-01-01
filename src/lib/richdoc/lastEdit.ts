import type { Editor } from '@tiptap/core'
import type { DocLastEdit } from '@/types/model'

/**
 * The change about to be written, as the inspector's Last edit says it
 * (37.16): who made it, and the heading it was made under — the last one at
 * or before the caret, which is where the last keystroke went; null before
 * the first heading.
 */
export function editAt(editor: Pick<Editor, 'state'>, by: string): Omit<DocLastEdit, 'at'> {
  const head = editor.state.selection.head
  let section = null as string | null
  editor.state.doc.nodesBetween(0, head, (node) => {
    if (node.type.name !== 'heading') return true
    section = node.textContent.trim() || section
    // a heading holds no heading
    return false
  })
  return { by, section }
}
