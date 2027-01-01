import { memo } from 'react'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { traceConstruction } from '@/lib/creative/modes/trace/editor/construction'
import { TRACE_CONSTRUCTION_PANEL, TRACE_GEOMETRIZE_PANEL } from '@/lib/creative/modes/trace/install'
import { requestPanel } from '@/lib/creative/shell/panelRequests'
import { ConstructionPanel } from '../construction/ConstructionPanel'
import { GeometrizePanel } from '../construction/GeometrizePanel'
import { usePanelVersion } from './usePanelVersion'

/**
 * Construction and Geometrize in Trace (26.17, 26.21): the Core's panels on
 * this editor's one host — the selection in, a board or a geometrized copy
 * out, one step each. Either opens the other: what a copy's board shows is
 * chosen in Construction.
 */
interface Props {
  editor: TraceEditor
  readOnly: boolean
}

export const TraceConstructionPanel = memo(function TraceConstructionPanel({ editor, readOnly }: Props) {
  usePanelVersion(editor)
  return <ConstructionPanel host={traceConstruction(editor)} readOnly={readOnly || !editor.payload} onGeometrize={() => requestPanel({ panelId: TRACE_GEOMETRIZE_PANEL, beside: TRACE_CONSTRUCTION_PANEL })} />
})

export const TraceGeometrizePanel = memo(function TraceGeometrizePanel({ editor, readOnly }: Props) {
  usePanelVersion(editor)
  return <GeometrizePanel host={traceConstruction(editor)} readOnly={readOnly || !editor.payload} onConstruction={() => requestPanel({ panelId: TRACE_CONSTRUCTION_PANEL, beside: TRACE_GEOMETRIZE_PANEL })} />
})
