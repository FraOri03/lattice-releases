import { useSyncExternalStore } from 'react'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'

/**
 * Re-render a panel on content and selection, never on the camera (26.1): the
 * shell re-renders on every zoom, and a panel that followed would walk the
 * document sixty times a second during a pan.
 */
export function usePanelVersion(editor: TraceEditor): string {
  return useSyncExternalStore(
    (fn) => editor.subscribe(fn),
    () => editor.panelVersion(),
  )
}
