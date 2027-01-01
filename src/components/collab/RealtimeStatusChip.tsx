import { lazy, Suspense, useCallback, useRef, useState } from 'react'
import { useCrdtStore } from '@/lib/crdt/crdtStore'
import { AnchoredPopover } from '@/components/ui/AnchoredPopover'
import { maskAddresses } from '@/lib/auth/addressAlias'
import { type RealtimeStatus } from '@/types/collab'
import { useI18n } from '@/lib/i18n'
import { PANEL_PILL_FIT } from '@/components/shell/moreControls'
import {
  IcAlert,
  IcCheck,
  IcCloudOff,
  IcInfo,
  IcLock,
  IcRefresh,
  IcWifiOff,
} from '@/components/Icons'

/** What the chip opens, fetched when it is: most visits never ask. */
const RealtimeStatusPanel = lazy(() => import('./RealtimeStatusPanel'))

/**
 * RealtimeStatusChip — the top-bar truth about realtime collaboration.
 *
 * Every state is shown as-is: when no backend is configured the chip
 * says so and the popover says what that means, instead of
 * pretending a connection exists. When connected it reports the
 * server-acknowledged role and any queued offline changes.
 *
 * A11Y-2: state is carried by an ICON (shape) + label text, never colour
 * alone — statuses that share a colour (e.g. connecting vs sign-in, both
 * amber) are still distinguishable, and the accessible name always spells
 * the state out.
 */

type IconCmp = (p: { size?: number; className?: string }) => React.ReactNode

/** Shape and colour per status; the WORD comes from the catalog (t.realtime). */
const STATUS_META: Record<RealtimeStatus, { dot: string; Icon: IconCmp; pulse?: boolean }> = {
  unconfigured: { dot: 'var(--muted)', Icon: IcCloudOff },
  'no-account': { dot: '#ffa629', Icon: IcInfo },
  inactive: { dot: 'var(--muted)', Icon: IcCloudOff },
  connecting: { dot: '#ffa629', Icon: IcRefresh, pulse: true },
  connected: { dot: '#14ae5c', Icon: IcCheck },
  reconnecting: { dot: '#ffa629', Icon: IcRefresh, pulse: true },
  offline: { dot: 'var(--muted)', Icon: IcWifiOff },
  unauthorized: { dot: '#f24822', Icon: IcLock },
  error: { dot: '#f24822', Icon: IcAlert },
}

/**
 * `labelled` is decided by the bar (see lib/layout/topBarFit) rather than by a
 * container query, because the chip is also rendered inside the top bar's
 * "···" panel, which is portalled out of the header — a container query there
 * measures the popover, or nothing at all.
 */
/** `panel`: drawn in the top bar's More controls, as its frame draws a control there (37.13). */
export function RealtimeStatusChip({ labelled = true, panel = false }: { labelled?: boolean; panel?: boolean }) {
  const status = useCrdtStore((s) => s.status)
  const detail = maskAddresses(useCrdtStore((s) => s.detail)) || null
  const pendingUpdates = useCrdtStore((s) => s.pendingUpdates)
  const [open, setOpen] = useState(false)
  const t = useI18n()
  const meta = STATUS_META[status]
  const label = t.realtime[status]
  const Icon = meta.Icon
  const chip = useRef<HTMLButtonElement>(null)
  const close = useCallback(() => setOpen(false), [])

  return (
    <>
      <button
        ref={chip}
        className={panel ? PANEL_PILL_FIT : 'btn'}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t.realtime.aria(label)}
        title={detail ?? t.realtime.aria(label)}
      >
        <span
          className={meta.pulse ? 'flex animate-pulse' : 'flex'}
          style={{ color: meta.dot }}
          aria-hidden
        >
          <Icon size={13} />
        </span>
        {labelled && <span>{label}</span>}
        {pendingUpdates > 0 && status !== 'connected' && (
          <span aria-hidden className="rounded-full bg-panel2 px-1.5 text-[9.5px] font-bold text-muted">
            {pendingUpdates > 99 ? '99+' : pendingUpdates}
          </span>
        )}
      </button>

      {/* anchored, not `absolute`: opened from the bar's "···" panel, a box
          hung off the chip was cut at that panel's edge */}
      <AnchoredPopover
        anchorRef={chip}
        open={open}
        onClose={close}
        role="dialog"
        label={t.realtime.dialog}
        className="w-72 overflow-y-auto p-3 text-xs"
      >
        <div className="mb-1 flex items-center gap-2 font-semibold">
          <span style={{ color: meta.dot }} aria-hidden>
            <Icon size={14} />
          </span>
          {label}
        </div>
        <Suspense fallback={null}>
          <RealtimeStatusPanel />
        </Suspense>
      </AnchoredPopover>
    </>
  )
}
