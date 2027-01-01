import { useRef, useState } from 'react'
import { IcX } from '@/components/Icons'
import { useFocusTrap } from '@/lib/ui/focusTrap'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { documentBleed } from '@/lib/creative/modes/trace/editor/artboards'
import { POINTS_PER_MM, type Bleed } from '@/lib/creative/services/bleed'
import { SPATIAL_UNITS, type SpatialUnit } from '@/lib/creative/services/rulers'
import { BleedFields } from '../BleedFields'
import { useTraceText } from './useTraceText'

/**
 * Document Setup (Ctrl+Alt+P, Illustrator's): the document's unit and its
 * bleed — pagina al vivo — the Core's control, for every artboard at once, as
 * Illustrator's bleed is the document's. An artboard can still be given its
 * own in the Artboards panel; this says so, and says when setting it here will
 * replace some.
 */
export function TraceDocumentSetup({ editor, onClose }: { editor: TraceEditor; onClose: () => void }) {
  const { t, tt } = useTraceText()
  const w = tt.docSetup
  const surface = useRef<HTMLDivElement>(null)
  useFocusTrap({ open: true, surface })
  const payload = editor.payload
  const [unit, setUnit] = useState<SpatialUnit>(payload?.settings.unit ?? 'px')
  const [bleed, setBleed] = useState<Bleed>(() => (payload ? documentBleed(payload) : [0, 0, 0, 0]))
  if (!payload) return null
  const artboards = payload.artboards
  const differs = artboards.some((a) => JSON.stringify(a.bleed) !== JSON.stringify(artboards[0]?.bleed))
  const apply = () => {
    if (unit !== payload.settings.unit) editor.setSettings({ ...payload.settings, unit })
    editor.setDocumentBleed([bleed[0], bleed[1], bleed[2], bleed[3]])
    onClose()
  }
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={surface}
        role="dialog"
        aria-modal="true"
        aria-labelledby="trace-docsetup-title"
        className="flex max-h-[85vh] w-[22rem] max-w-full flex-col rounded-lg border border-bord bg-panel text-[11px] shadow-xl"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            onClose()
          }
          if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'BUTTON') {
            e.preventDefault()
            // the field being typed in commits on blur: let it, then apply
            ;(e.target as HTMLElement).blur?.()
            window.setTimeout(apply, 0)
          }
        }}
      >
        <header className="flex items-center gap-1 border-b border-bord px-3 py-2">
          <h2 id="trace-docsetup-title" className="min-w-0 flex-1 truncate text-xs font-semibold">
            {w.title}
          </h2>
          <button type="button" aria-label={t.creative.panel.close} onClick={onClose} className="icon-btn rounded p-0.5">
            <IcX size={12} />
          </button>
        </header>
        <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
          <label className="flex items-center gap-2">
            <span className="w-16 text-muted">{w.unit}</span>
            <select className="field h-7 flex-1 rounded-md px-1.5 text-[11px]" value={unit} onChange={(e) => setUnit(e.currentTarget.value as SpatialUnit)}>
              {SPATIAL_UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </label>
          <BleedFields value={bleed} unitsPerMm={POINTS_PER_MM} onChange={setBleed} />
          <p className="text-[10px] leading-snug text-muted">{w.everyArtboard(artboards.length)}</p>
          {differs && <p className="text-[10px] leading-snug text-ink">{w.differs}</p>}
          <p className="text-[10px] leading-snug text-muted">{w.showBleed}</p>
        </div>
        <footer className="flex justify-end gap-2 border-t border-bord px-3 py-2">
          <button type="button" className="btn h-7 rounded-md px-3 text-[11px]" onClick={onClose}>
            {w.cancel}
          </button>
          <button type="button" className="btn h-7 rounded-md border-accent px-3 text-[11px] font-semibold" onClick={apply}>
            {w.apply}
          </button>
        </footer>
      </div>
    </div>
  )
}
