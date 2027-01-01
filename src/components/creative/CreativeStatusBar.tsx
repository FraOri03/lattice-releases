import { useEffect, useRef } from 'react'
import { IcAlert, IcX } from '@/components/Icons'
import { useI18n } from '@/lib/i18n'
import { announce } from '@/lib/a11y/announcer'
import { creativeText } from '@/lib/creative/tools/terminology'
import {
  creativeStatusSlots,
  cursorChannel,
  type CursorReadout,
  type StatusSnapshot,
} from '@/lib/creative/shell/statusBar'
import { formatMeasure, type MeasureUnit } from '@/lib/creative/services/rulers'

/**
 * The creative document status bar (25.10).
 *
 * Same position, same order, same grammar in every environment; only the facts
 * differ. Slots come from the registry, so a mode adds one without this file
 * changing.
 *
 * ## The pointer readout does not re-render anything
 *
 * The cursor slot subscribes to `cursorChannel` and writes into a ref'd
 * element. A pointer move at 1000Hz through React state would re-render the
 * bar — and, in a layout where the bar is a sibling of the canvas, force the
 * whole surface to reconcile. #212 flags this as a real trap on a surface that
 * already has the tightest latency budget in the product, so the readout is
 * the one thing here that is not declarative.
 *
 * ## Nothing in the bar lies
 *
 * If autosave failed, it says failed. Warning and error states carry a glyph
 * and an accessible description, never a colour on its own.
 *
 * ## It is read, it does not talk
 *
 * As a live region the bar read itself out whole at every pointer move, zoom
 * and save. It keeps its role, so it is found by name, and is quiet; what is
 * said aloud is a save that went wrong, once.
 */
export function CreativeStatusBar({
  modeId,
  snapshot,
  unit,
  frameRate,
  onOpen,
  onHide,
}: {
  modeId: string
  snapshot: StatusSnapshot
  unit: MeasureUnit
  frameRate?: number
  onOpen: (what: string) => void
  onHide: () => void
}) {
  const t = useI18n()
  const cursorRef = useRef<HTMLSpanElement | null>(null)

  useEffect(
    () =>
      cursorChannel.subscribe((readout) => {
        const node = cursorRef.current
        if (!node) return
        node.textContent = readout ? formatReadout(readout, unit, frameRate) : ''
      }),
    [unit, frameRate],
  )

  const slots = creativeStatusSlots.forMode(modeId)
  const saving = slots.find((slot) => slot.id === 'core.persistence')
  const trouble = saving && (saving.severity?.(snapshot) ?? 'none') !== 'none' ? persistenceText(t, snapshot) : ''
  useEffect(() => {
    if (trouble) announce(trouble)
  }, [trouble])

  return (
    <div
      className="flex h-[25px] flex-none items-center gap-3 border-t border-bord bg-panel2 px-2 text-[11px] text-muted"
      role="status"
      aria-live="off"
      aria-label={t.creative.status.label}
    >
      {slots.map((slot) => {
        const severity = slot.severity?.(snapshot) ?? 'none'
        const value = slot.render(snapshot)
        if (value === null) return null
        const label = creativeText(t, slot.labelKey)
        const text = slot.id === 'core.persistence' ? persistenceText(t, snapshot) : slot.id === 'core.memory' ? t.creative.status.memoryLow : value
        const body = (
          <>
            {severity !== 'none' && <IcAlert size={10} aria-hidden />}
            {slot.id === 'core.cursor' ? (
              <span ref={cursorRef} />
            ) : (
              <span>{text}</span>
            )}
          </>
        )
        const description =
          slot.id === 'core.memory'
            ? `${label}: ${t.creative.status.memoryLowHint}`
            : `${label}: ${text}`
        return slot.opens ? (
          <button
            key={slot.id}
            type="button"
            title={description}
            aria-label={description}
            onClick={() => onOpen(slot.opens as string)}
            className="flex h-6 min-w-6 cursor-pointer items-center justify-center gap-1 rounded px-1 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            {body}
          </button>
        ) : (
          <span key={slot.id} className="flex items-center gap-1" title={severity === 'none' ? label : description}>
            {body}
          </span>
        )
      })}
      <span className="flex-1" />
      <button
        type="button"
        aria-label={t.creative.status.hide}
        title={t.creative.status.hide}
        onClick={onHide}
        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        <IcX size={10} />
      </button>
    </div>
  )
}

function formatReadout(
  readout: CursorReadout,
  unit: MeasureUnit,
  frameRate?: number,
): string {
  const f = (n: number) => formatMeasure(n, unit, { frameRate })
  return `X ${f(readout.x)}  Y ${f(readout.y)}  W ${f(readout.width)}  H ${f(readout.height)}  ${readout.angle.toFixed(1)}deg`
}

/** The persistence slot's sentence. One mapping, so every environment agrees. */
function persistenceText(
  t: ReturnType<typeof useI18n>,
  snapshot: StatusSnapshot,
): string {
  switch (snapshot.persistence.state) {
    case 'saved':
      return t.creative.status.saved(snapshot.persistence.version)
    case 'saving':
      return t.creative.status.saving
    case 'failed':
      return t.creative.status.saveFailed
    case 'offline':
      return t.creative.status.offline
    case 'realtime-down':
      return t.creative.status.realtimeDown
    case 'quota':
      return t.creative.status.quota
    case 'unsaved':
      return t.creative.status.unsaved
    // never asked for: the slot drops itself
    case 'none':
      return ''
  }
}
