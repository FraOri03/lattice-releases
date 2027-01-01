import { memo } from 'react'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { traceConstruction } from '@/lib/creative/modes/trace/editor/construction'
import { ConstructionPanel } from '../construction/ConstructionPanel'
import { usePanelVersion } from './usePanelVersion'

/**
 * Construction in Trace (26.17): the Core's panel on this editor's host —
 * the selection in, a board or a geometrized copy out, one step each.
 */
export const TraceConstructionPanel = memo(function TraceConstructionPanel({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  usePanelVersion(editor)
  return <ConstructionPanel host={traceConstruction(editor)} readOnly={readOnly || !editor.payload} />
})
