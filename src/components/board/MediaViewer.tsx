import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '@/lib/i18n'
import { useFocusTrap } from '@/lib/ui/focusTrap'
import { IcX, IcZoomIn, IcZoomOut } from '@/components/Icons'

/**
 * A closer look at a Board picture (36.27): an image, an SVG or an artboard
 * fitted to the window, zoomed in and out (buttons, Ctrl + wheel, 100 %), with
 * what it is beside it — its facts, and what can be done with it (an
 * artboard opens in Trace). Escape or a press outside closes it, and focus
 * goes back where it was.
 */

export interface MediaFact {
  label: string
  value: string
}

const BUTTON =
  'flex h-7 min-w-7 cursor-pointer items-center justify-center rounded-md border border-bord bg-panel px-2 text-[11px] text-ink hover:border-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'

export function MediaViewer({
  src,
  title,
  facts,
  actions,
  onClose,
}: {
  src: string | null | undefined
  title: string
  facts: readonly MediaFact[]
  actions?: ReactNode
  onClose: () => void
}) {
  const t = useI18n()
  const m = t.media
  const titleId = useId()
  const surface = useRef<HTMLDivElement>(null)
  // null: fitted to the window; a number: that scale of the picture's own size
  const [zoom, setZoom] = useState<number | null>(null)
  useFocusTrap({ open: true, surface })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const step = (dir: 1 | -1) => setZoom((z) => Math.min(16, Math.max(0.05, (z ?? 1) * (dir > 0 ? 1.25 : 0.8))))
  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-stretch justify-center bg-black/70 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div ref={surface} role="dialog" aria-modal="true" aria-labelledby={titleId} className="flex min-h-0 w-full max-w-[1400px] flex-col overflow-hidden rounded-lg border border-bord bg-panel shadow-xl md:flex-row">
        <div
          className="media-checker relative min-h-0 flex-1 overflow-auto"
          onWheel={(e) => {
            if (!e.ctrlKey && !e.metaKey) return
            e.preventDefault()
            step(e.deltaY < 0 ? 1 : -1)
          }}
        >
          {src ? (
            <img
              src={src}
              alt={title}
              draggable={false}
              className={zoom === null ? 'h-full w-full object-contain' : 'max-w-none'}
              style={zoom === null ? undefined : { width: `${zoom * 100}%`, height: 'auto' }}
            />
          ) : null}
        </div>
        <aside className="flex w-full flex-none flex-col gap-3 border-t border-bord p-3 md:w-72 md:border-t-0 md:border-l">
          <header className="flex items-start gap-2">
            <h2 id={titleId} className="min-w-0 flex-1 text-[13px] font-semibold break-words text-ink">
              {title}
            </h2>
            <button type="button" className={BUTTON} aria-label={m.close} title={m.close} onClick={onClose}>
              <IcX size={13} />
            </button>
          </header>
          <div className="flex flex-wrap gap-1" role="group" aria-label={m.facts}>
            <button type="button" className={BUTTON} aria-label={m.zoomOut} title={m.zoomOut} onClick={() => step(-1)}>
              <IcZoomOut size={13} />
            </button>
            <button type="button" className={BUTTON} aria-label={m.zoomIn} title={m.zoomIn} onClick={() => step(1)}>
              <IcZoomIn size={13} />
            </button>
            <button type="button" className={BUTTON} aria-pressed={zoom === null} onClick={() => setZoom(null)}>
              {m.fitView}
            </button>
            <button type="button" className={BUTTON} aria-pressed={zoom === 1} onClick={() => setZoom(1)}>
              {m.actualSize}
            </button>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]" aria-label={m.facts}>
            {facts.map((f) => (
              <div key={f.label} className="contents">
                <dt className="text-muted">{f.label}</dt>
                <dd className="min-w-0 break-words text-ink">{f.value}</dd>
              </div>
            ))}
          </dl>
          {actions ? <div className="flex flex-wrap gap-1">{actions}</div> : null}
        </aside>
      </div>
    </div>,
    document.body,
  )
}
