import type { GraphStatistics } from '@/lib/graph/graphTypes'
import type { GraphCameraApi } from './GraphCanvas'
import { IcMaximize, IcPlus, IcRefresh } from '@/components/Icons'
import { useI18n } from '@/lib/i18n'

/** Bottom floating controls: zoom, fit, reset, plus a live stats readout. */
export function GraphToolbar({
  api,
  statistics,
  layoutPending,
}: {
  api: GraphCameraApi | null
  statistics: GraphStatistics
  layoutPending: boolean
}) {
  const t = useI18n().inspector.graph
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 flex items-center justify-center gap-2">
      <div className="pointer-events-auto flex items-center gap-0.5 rounded-xl border border-bord bg-panel/95 p-1 shadow-xl backdrop-blur">
        <button className="icon-btn" aria-label={t.zoomOut} title={t.zoomOut} onClick={() => api?.zoomBy(1 / 1.25)}>
          <span aria-hidden className="text-[15px] leading-none">−</span>
        </button>
        <button className="icon-btn" aria-label={t.zoomIn} title={t.zoomIn} onClick={() => api?.zoomBy(1.25)}>
          <IcPlus size={13} />
        </button>
        <button className="icon-btn" aria-label={t.fit} title={t.fitHint} onClick={() => api?.fit()}>
          <IcMaximize size={14} />
        </button>
        <button className="icon-btn" aria-label={t.reset} title={t.reset} onClick={() => api?.reset()}>
          <IcRefresh size={14} />
        </button>
      </div>
      <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-bord bg-panel/95 px-3 py-1.5 text-[10.5px] text-muted shadow-xl backdrop-blur">
        {layoutPending && <IcRefresh size={11} className="animate-spin" />}
        <span>
          <b className="text-ink">{statistics.nodeCount}</b> {t.nodeCount(statistics.nodeCount)}
        </span>
        <span aria-hidden>·</span>
        <span>
          <b className="text-ink">{statistics.edgeCount}</b> {t.linkCount(statistics.edgeCount)}
        </span>
        <span aria-hidden>·</span>
        <span>
          <b className="text-ink">{statistics.orphanCount}</b> {t.orphanCount(statistics.orphanCount)}
        </span>
        {typeof statistics.clusterCount === 'number' && (
          <>
            <span aria-hidden>·</span>
            <span>
              <b className="text-ink">{statistics.clusterCount}</b>{' '}
              {t.clusterCount(statistics.clusterCount)}
            </span>
          </>
        )}
      </div>
    </div>
  )
}
