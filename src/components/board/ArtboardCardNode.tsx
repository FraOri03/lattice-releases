import { useEffect, useState } from 'react'
import type { NodeProps } from '@xyflow/react'
import type { BoardNode } from '@/types/model'
import { useStore } from '@/store/useStore'
import { useI18n, useLocale } from '@/lib/i18n'
import { creativeFileCopy } from '@/lib/i18n/creativeFileMessages'
import { toast } from '@/components/ui/Toaster'
import { creativeModes } from '@/lib/creative/core/modeRegistry'
import { creativeText } from '@/lib/creative/tools/terminology'
import { requestOpen } from '@/lib/creative/shell/openRequests'
import { creativeSnapshots, type PartSnapshot } from '@/lib/creative/services/snapshots'
import { IcExternal, IcSquare } from '@/components/Icons'
import { CardChrome } from './CardChrome'
import { MediaPicture, mediaOf } from './MediaPicture'
import { MediaViewer } from './MediaViewerLazy'

/**
 * A creative document's part on the Board (36.27): a Trace artboard, drawn
 * from the vector picture Trace writes when it saves the drawing — crisp at
 * any zoom, and without loading Trace. Its name, its drawing and its size
 * travel with it; a double click looks closer; *Open in Trace* opens the
 * drawing at that artboard. A card whose picture is not on this device yet
 * says so, and still opens the drawing.
 */

/** The project's snapshots, kept current by subscription. */
export function useSnapshots(projectId: string): PartSnapshot[] {
  const records = creativeSnapshots.records
  const [list, setList] = useState(() => records.get(projectId))
  useEffect(() => {
    setList(records.get(projectId))
    void records.load(projectId).then(() => setList(records.get(projectId)))
    return records.subscribe(projectId, (v) => setList(() => v))
  }, [records, projectId])
  return list
}

/** A part's picture as a URL an `<img>` can show — a vector, kept as one. */
export function useSnapshotUrl(snapshot: PartSnapshot | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  const key = snapshot ? `${snapshot.blobId}@${snapshot.updatedAt}` : ''
  useEffect(() => {
    if (!snapshot) {
      setUrl(null)
      return
    }
    let live = true
    let made: string | null = null
    void creativeSnapshots.svgText(snapshot).then((svg) => {
      if (!live || !svg) return
      made = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })) : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
      setUrl(made)
    })
    return () => {
      live = false
      if (made?.startsWith('blob:')) URL.revokeObjectURL(made)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return url
}

/** Document units are 72 an inch: a size in millimetres, to one place — the picker and the viewer say the same. */
export const mm = (units: number) => ((units / 72) * 25.4).toFixed(1).replace(/\.0$/, '')

/** Open the drawing at this part, in the environment that draws it — in its tab (37.23). */
export function openPart(projectId: string, modeId: string, documentId: string, partId?: string): void {
  const s = useStore.getState()
  const deleted = s.trashedDrawings[documentId]
  if (deleted) return void toast.info(creativeFileCopy[s.locale].inTrash(deleted.title))
  requestOpen({ modeId, projectId, documentId, partId })
  s.openCreativeDocument(modeId, documentId)
}

export function ArtboardCardNode({ data, selected }: NodeProps<BoardNode>) {
  const t = useI18n()
  const locale = useLocale()
  const m = t.media
  const projectId = useStore((s) => s.activeProjectId)
  const snapshots = useSnapshots(projectId)
  const snapshot = snapshots.find((s) => s.documentId === data.creativeDocumentId && s.partId === data.partId) ?? null
  const url = useSnapshotUrl(snapshot)
  const [viewing, setViewing] = useState(false)
  const media = mediaOf(data, 'vector')
  const modeId = snapshot?.modeId ?? 'trace'
  const definition = creativeModes.get(modeId)
  const environment = definition ? creativeText(t, definition.labelKey) : modeId
  const title = snapshot?.name ?? data.title ?? m.artboard
  const open = () => {
    if (data.creativeDocumentId) openPart(projectId, modeId, data.creativeDocumentId, data.partId)
  }
  const openButton = (
    <button type="button" className="card-action cursor-pointer rounded p-0.5 text-muted hover:text-ink" aria-label={m.openIn(environment)} title={m.openIn(environment)} onClick={open}>
      <IcExternal size={11} />
    </button>
  )
  const facts = snapshot
    ? [
        { label: m.drawing, value: snapshot.documentTitle },
        { label: m.size, value: m.mm(mm(snapshot.width), mm(snapshot.height)) },
        { label: m.kind, value: m.vector },
        { label: m.updated, value: new Date(snapshot.updatedAt).toLocaleString(locale) },
      ]
    : []
  return (
    <CardChrome data={data} selected={selected} icon={<IcSquare size={13} />} title={title} minWidth={160} minHeight={120} frameless={!media.frame} actions={openButton}>
      <div className="h-full" onDoubleClick={() => snapshot && setViewing(true)} title={snapshot ? m.view(title) : undefined}>
        <MediaPicture
          src={url}
          alt={title}
          media={media}
          caption={data.caption}
          empty={
            <div className="placeholder">
              <span className="text-center text-[11px]">{m.missing}</span>
              <button type="button" className="btn" onClick={open}>
                {m.openIn(environment)}
              </button>
            </div>
          }
        />
      </div>
      {viewing && snapshot ? (
        <MediaViewer
          src={url}
          title={title}
          facts={facts}
          onClose={() => setViewing(false)}
          actions={
            <button type="button" className="btn" onClick={open}>
              {m.openIn(environment)}
            </button>
          }
        />
      ) : null}
    </CardChrome>
  )
}
