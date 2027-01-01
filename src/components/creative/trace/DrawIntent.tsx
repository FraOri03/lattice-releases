import { useId, useState } from 'react'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { isDrawTool } from '@/lib/creative/modes/trace/editor/draw'
import { runTraceCommand } from '@/lib/creative/modes/trace/editor/commands'
import { trimNumber } from '@/lib/creative/services/measure'
import { useTraceText } from './useTraceText'

/**
 * The drawing tools' part of the context bar (26.3).
 *
 * The Pen's intent — what the next click does — is shown in the cursor *and*
 * here, in words, and announced politely as it changes, so it is known before
 * the click without depending on seeing a cursor. The Pencil's fidelity is a
 * number the person sets, because a fixed tolerance is always wrong for
 * someone. The pixel-grid switch and "stop drawing" are one click away.
 */

const BUTTON =
  'flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'

type IntentKey = 'new' | 'place' | 'close' | 'continue' | 'join' | 'add' | 'delete' | 'convert' | 'retract' | 'cut' | 'draw' | 'none'

export function DrawIntent({ editor, activeTool, intent }: { editor: TraceEditor; activeTool: string; intent: string | null }) {
  const { tt } = useTraceText()
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  if (!isDrawTool(activeTool)) return null
  const words = intent ? tt.pen[intent as IntentKey] : null
  const pencil = activeTool === 'trace.pencil'
  const commitFidelity = () => {
    if (draft === null) return
    const value = Number(draft.replace(',', '.'))
    if (Number.isFinite(value) && value > 0) editor.setPreferences({ pencilTolerance: value })
    setDraft(null)
  }
  return (
    <>
      {words && typeof words === 'string' && (
        <span className="max-w-64 truncate text-[11px] text-ink" role="status" aria-live="polite">
          {words}
        </span>
      )}
      {pencil && (
        <label htmlFor={id} className="flex items-center gap-1 text-[11px] text-muted" title={tt.pen.fidelityHint}>
          {tt.pen.fidelity}
          <input
            id={id}
            type="text"
            inputMode="decimal"
            className="h-6 w-10 rounded border border-bord bg-panel px-1 text-[11px] text-ink tabular-nums focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            value={draft ?? trimNumber(editor.preferences.pencilTolerance, 2)}
            aria-description={tt.pen.fidelityHint}
            onChange={(e) => setDraft(e.currentTarget.value)}
            onBlur={commitFidelity}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitFidelity()
              if (e.key === 'Escape') setDraft(null)
            }}
          />
          <span aria-hidden>px</span>
        </label>
      )}
      <label className="flex items-center gap-1 text-[11px] text-muted">
        <input
          type="checkbox"
          checked={editor.preferences.pixelGrid}
          onChange={(e) => editor.setPreferences({ pixelGrid: e.currentTarget.checked })}
        />
        {tt.pen.pixelGrid}
      </label>
      {editor.pen && (
        <button type="button" className={BUTTON} onClick={() => runTraceCommand(editor, 'trace.pen.stop')}>
          {tt.pen.stop}
        </button>
      )}
    </>
  )
}
