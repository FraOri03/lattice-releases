import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { textSnippet } from '@/lib/creative/services/textEdit'
import { CanvasTextInput } from '../type/CanvasTextInput'
import { caretScreen } from './textOverlay'
import { usePanelVersion } from './usePanelVersion'
import { useTraceText } from './useTraceText'

/** The text a Trace drawing is editing, in the suite's canvas text field. */
export function TextInput({ editor, readOnly, onExit }: { editor: TraceEditor; readOnly: boolean; onExit: () => void }) {
  const { tt } = useTraceText()
  usePanelVersion(editor)
  const te = editor.textEdit
  const content = editor.editedText()?.domain.content ?? null
  return (
    <CanvasTextInput
      readOnly={readOnly}
      onExit={onExit}
      host={{
        id: te?.id ?? null,
        content,
        caret: te,
        label: tt.text.editing((content && textSnippet(content)) || tt.doc.text),
        roleDescription: tt.text.roleDescription,
        caretScreen: () => caretScreen(editor),
        setCaret: (a, f) => editor.setTextCaret(a, f),
        move: (m, extend) => editor.moveTextCaret(m, extend),
        type: (s) => editor.typeText(s),
        remove: (dir, unit) => editor.deleteText(dir, unit),
        format: (change) => editor.formatText(change),
        undo: () => editor.undo(),
        redo: () => editor.redo(),
        end: () => editor.endTextEdit(),
      }}
    />
  )
}
