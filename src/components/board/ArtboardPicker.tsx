import { useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { useFocusTrap } from '@/lib/ui/focusTrap'
import type { PartSnapshot } from '@/lib/creative/services/snapshots'
import { IcX } from '@/components/Icons'
import { mm, useSnapshots, useSnapshotUrl } from './ArtboardCardNode'

/**
 * Choose an artboard to place on the Board (36.27): the project's drawings,
 * each with the artboards it had when it was last saved, as small pictures.
 * A drawing never saved since this arrived is not here yet, and the dialog
 * says how one comes to be.
 */

function Choice({ shot, onPick }: { shot: PartSnapshot; onPick: (shot: PartSnapshot) => void }) {
  const t = useI18n()
  const url = useSnapshotUrl(shot)
  return (
    <li>
      <button
        type="button"
        className="flex w-full cursor-pointer items-center gap-2 rounded-md border border-bord p-1.5 text-left hover:border-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        onClick={() => onPick(shot)}
      >
        <span className="media-checker h-12 w-16 flex-none overflow-hidden rounded border border-bord">
          {url ? <img src={url} alt="" className="h-full w-full object-contain" draggable={false} /> : null}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-[12px] font-medium text-ink">{shot.name}</span>
          <span className="text-[10.5px] text-muted">{t.media.mm(mm(shot.width), mm(shot.height))}</span>
        </span>
      </button>
    </li>
  )
}

export function ArtboardPicker({ onPick, onClose }: { onPick: (shot: PartSnapshot) => void; onClose: () => void }) {
  const t = useI18n()
  const m = t.media
  const titleId = useId()
  const surface = useRef<HTMLDivElement>(null)
  useFocusTrap({ open: true, surface })
  const projectId = useStore((s) => s.activeProjectId)
  const shots = useSnapshots(projectId)
  const trashed = useStore((s) => s.trashedDrawings)
  const drawings = new Map<string, { title: string; shots: PartSnapshot[] }>()
  for (const shot of shots) {
    if (trashed[shot.documentId]) continue
    const entry = drawings.get(shot.documentId) ?? { title: shot.documentTitle, shots: [] }
    entry.shots.push(shot)
    drawings.set(shot.documentId, entry)
  }
  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
      }}
    >
      <div ref={surface} role="dialog" aria-modal="true" aria-labelledby={titleId} className="flex max-h-[80vh] w-[26rem] max-w-full flex-col gap-3 overflow-hidden rounded-lg border border-bord bg-panel p-3 shadow-xl">
        <header className="flex items-center gap-2">
          <h2 id={titleId} className="min-w-0 flex-1 text-[13px] font-semibold text-ink">
            {m.pickTitle}
          </h2>
          <button type="button" className="cursor-pointer rounded p-1 text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none" aria-label={m.closePicker} onClick={onClose}>
            <IcX size={13} />
          </button>
        </header>
        <p className="text-[11px] text-muted">{m.pickHint}</p>
        <div className="min-h-0 flex-1 overflow-auto">
          {drawings.size ? (
            [...drawings.entries()].map(([id, d]) => (
              <section key={id} aria-label={d.title} className="mb-3">
                <h3 className="mb-1 text-[10px] font-semibold tracking-wide text-muted uppercase">{d.title}</h3>
                <ul className="flex flex-col gap-1">
                  {d.shots.map((shot) => (
                    <Choice key={shot.partId} shot={shot} onPick={onPick} />
                  ))}
                </ul>
              </section>
            ))
          ) : (
            <p className="text-[11px] text-muted">{m.pickNone}</p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
