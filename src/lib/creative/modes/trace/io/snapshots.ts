import { creativeSnapshots, type SnapshotLibrary } from '../../../services/snapshots'
import { sortedArtboards } from '../model/document'
import { TRACE_MODE_ID } from '../model/types'
import type { TraceEditor } from '../editor/editor'

/**
 * A drawing's artboards as pictures for the Board (36.27): written a moment
 * after the drawing is saved — one vector picture per artboard through the
 * SVG exporter (26.12), text as outlines so it looks the same on a machine
 * without its fonts — into the project's snapshot library, where an artboard
 * card finds it without loading Trace.
 *
 * A drawing past `SNAPSHOT_MAX_OBJECTS` is not pictured on every save — its
 * export is seconds — and keeps the picture it last had; the card says how old.
 */

/** Past this many objects a drawing's pictures are not redrawn on save. */
export const SNAPSHOT_MAX_OBJECTS = 20_000
/** How long after the last save of a burst the pictures are drawn. */
const SNAPSHOT_DELAY_MS = 2000

export async function writeArtboardSnapshots(editor: TraceEditor, library: SnapshotLibrary = creativeSnapshots): Promise<boolean> {
  const payload = editor.payload
  const documentId = editor.documentId
  if (!payload || !documentId || editor.objectCount > SNAPSHOT_MAX_OBJECTS) return false
  const { exportSvg } = await import('./svgExport')
  const parts: { partId: string; name: string; width: number; height: number; svg: string }[] = []
  for (const board of sortedArtboards(payload.artboards)) {
    const { svg } = await exportSvg({ payload, target: board.id, text: 'outline', rasterPpi: 72, title: board.name, documentId })
    parts.push({ partId: board.id, name: board.name, width: board.width, height: board.height, svg })
  }
  await library.writeDocument(editor.projectId, documentId, parts, { documentTitle: editor.title, modeId: TRACE_MODE_ID, now: Date.now() })
  return true
}

const pending = new WeakMap<TraceEditor, ReturnType<typeof setTimeout>>()

/** Draw the pictures a moment after the last of a burst of saves — once. */
export function scheduleArtboardSnapshots(editor: TraceEditor, write: (editor: TraceEditor) => Promise<boolean> = (e) => writeArtboardSnapshots(e)): void {
  const timer = pending.get(editor)
  if (timer) clearTimeout(timer)
  pending.set(
    editor,
    setTimeout(() => {
      pending.delete(editor)
      // a picture that cannot be drawn is not a failed save: it is an older picture
      void write(editor).catch(() => false)
    }, SNAPSHOT_DELAY_MS),
  )
}
