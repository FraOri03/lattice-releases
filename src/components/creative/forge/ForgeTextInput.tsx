import { applyToPoint } from '@/lib/creative/object/transform'
import { viewMatrix } from '@/lib/creative/shell/viewport'
import { caretLine, deleteInText, editedText, endTextEdit, formatText, moveTextCaret, setTextCaret, typeInText } from '@/lib/creative/modes/forge/editor/textEditing'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { textSnippet } from '@/lib/creative/services/textEdit'
import { CanvasTextInput } from '../type/CanvasTextInput'
import { vectorWords } from './ForgeTypePanel'
import { useForgeText } from './useForgeText'

/** The text an image is editing, in the suite's canvas text field (28.11). */
export function ForgeTextInput({ editor, readOnly, onExit }: { editor: ForgeEditor; readOnly: boolean; onExit: () => void }) {
  const text = useForgeText()
  const words = vectorWords(text)
  const edited = editedText(editor)
  return (
    <CanvasTextInput
      readOnly={readOnly}
      onExit={onExit}
      host={{
        id: edited?.id ?? null,
        content: edited?.spec.content ?? null,
        caret: edited?.caret ?? null,
        label: text.vector.text.editing((edited && textSnippet(edited.spec.content)) || text.vector.textName),
        roleDescription: text.vector.text.role,
        caretScreen: () => edited && applyToPoint(viewMatrix(editor.viewport), caretLine(edited.spec, edited.caret.focus)[0]),
        setCaret: (a, f) => setTextCaret(editor, a, f),
        move: (m, extend) => moveTextCaret(editor, m, extend),
        type: (s) => typeInText(editor, s, words),
        remove: (dir, unit) => deleteInText(editor, dir, unit, words),
        format: (change) => formatText(editor, change, words),
        undo: () => editor.undo(),
        redo: () => editor.redo(),
        end: () => endTextEdit(editor),
      }}
    />
  )
}
