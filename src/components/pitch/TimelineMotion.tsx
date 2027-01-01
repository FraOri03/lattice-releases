import { useRef, useState } from 'react'
import { EMPHASES, ENTRANCES } from '@/lib/pitch/kinds'
import type { EmphasisEffect, EntranceEffect, PitchScene } from '@/lib/pitch/model'
import type { TimelineBar } from '@/lib/pitch/timeline'
import type { MotionKind } from '@/lib/pitch/motionEdit'
import type { MotionCopy } from '@/lib/i18n/pitchMotionMessages'
import type { TimelineCopy } from '@/lib/i18n/pitchTimelineMessages'
import { useDismissLayer } from '@/lib/ui/dismissLayer'

/**
 * The timeline's own motion tools (after 43): the "+ Motion" menu that gives
 * the selection an entrance, an emphasis or an exit where the playhead
 * stands, the words a bar shows for how it moves, and the row that draws the
 * scene's transition as a clip before its first step.
 */

/** What a bar says: its change, in the effect's own name when it has one ("Pop", "Pulse ×3", "Arc above"). */
export function barWords(bar: TimelineBar, tx: TimelineCopy, mx: MotionCopy, entrance?: EntranceEffect): string {
  const m = bar.motion
  return bar.changes
    .map((ch) => {
      if (ch === 'shown') {
        const e = m?.enter ?? entrance
        return e && e !== 'fade' ? mx.entrance[e] : tx.change.shown
      }
      if (ch === 'hidden') return m?.exit && m.exit !== 'fade' ? `${tx.change.hidden} · ${mx.entrance[m.exit]}` : tx.change.hidden
      if (ch === 'emphasis' && m?.emphasis) return `${mx.emphasis[m.emphasis]}${(m.repeat ?? 1) > 1 ? ` ×${m.repeat}` : ''}`
      if (ch === 'moved' && m?.path) return `${tx.change.moved} · ${m.path === 'arc-up' ? mx.arcUp : mx.arcDown}`
      return tx.change[ch]
    })
    .join(', ')
}

const KINDS: { kind: MotionKind; title: (mx: MotionCopy) => string }[] = [
  { kind: 'enter', title: (mx) => mx.menuEntrance },
  { kind: 'emphasis', title: (mx) => mx.menuEmphasis },
  { kind: 'exit', title: (mx) => mx.menuExit },
]

/** "+ Motion": three columns of effects, opened above the timeline so the slide stays in view. */
export function AddMotionMenu({ mx, disabled, onAdd }: { mx: MotionCopy; disabled: boolean; onAdd: (kind: MotionKind, effect: EntranceEffect | EmphasisEffect) => void }) {
  const [at, setAt] = useState<{ right: number; bottom: number } | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useDismissLayer({ open: !!at, onDismiss: () => setAt(null), surface: panel, also: [trigger] })
  const effects = (kind: MotionKind) =>
    kind === 'emphasis' ? EMPHASES.map((e) => [e, mx.emphasis[e]] as const) : ENTRANCES.filter((e) => e !== 'none').map((e) => [e, mx.entrance[e]] as const)
  return (
    <>
      <button
        ref={trigger}
        className="btn !py-0.5"
        aria-haspopup="menu"
        aria-expanded={!!at}
        disabled={disabled}
        title={disabled ? mx.pickFirst : mx.addMotionTitle}
        onClick={() => {
          if (at) return setAt(null)
          const r = trigger.current!.getBoundingClientRect()
          setAt({ right: Math.max(8, window.innerWidth - r.right), bottom: window.innerHeight - r.top + 6 })
        }}
      >
        + {mx.addMotion}
      </button>
      {at && (
        <div
          ref={panel}
          role="menu"
          aria-label={mx.addMotionTitle}
          className="fixed z-50 flex max-h-[min(60vh,420px)] gap-3 overflow-auto rounded-lg border border-bord bg-panel p-2.5 text-[11.5px] shadow-xl"
          style={{ right: at.right, bottom: at.bottom }}
        >
          {KINDS.map(({ kind, title }) => (
            <div key={kind} role="group" aria-label={title(mx)} className="flex min-w-[140px] flex-col gap-0.5">
              <p className="px-2 pb-1 text-[10px] font-semibold tracking-[0.08em] text-muted uppercase">{title(mx)}</p>
              {effects(kind).map(([e, label]) => (
                <button
                  key={e}
                  role="menuitem"
                  className="rounded px-2 py-1 text-left hover:bg-[#ff9a3c]/15 hover:text-pitch focus-visible:bg-[#ff9a3c]/15"
                  onClick={() => {
                    setAt(null)
                    onAdd(kind, e)
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </>
  )
}

/**
 * The scene's transition as a clip before the first step (after 43): how
 * the slide arrives, as long as it lasts; its end trims the length.
 */
export function TransitionRow({
  mx,
  scene,
  label,
  pxPerMs,
  readOnly,
  onLength,
}: {
  mx: MotionCopy
  scene: PitchScene
  /** the row's width at the left */
  label: number
  pxPerMs: number
  readOnly: boolean
  onLength?: (ms: number | null, final: boolean) => void
}) {
  const kind = scene.transition ?? 'none'
  const ms = scene.transitionMs ?? 450
  const trim = useRef<{ x: number; ms: number } | null>(null)
  if (kind === 'none') return null
  const w = Math.max(40, ms * pxPerMs)
  const name = mx.transition[kind]
  return (
    <div className="flex h-8">
      <div className="sticky left-0 z-30 flex flex-none items-center border-r border-b border-bord bg-panel px-3 text-[11px] text-muted" style={{ width: label }}>
        {mx.transitionRow}
      </div>
      <div className="relative flex-1 border-b border-bord">
        {/* drawn as arriving into the scene's first moment, ending where the entry begins */}
        <div
          className="absolute top-1 flex h-6 items-center overflow-hidden rounded bg-[repeating-linear-gradient(135deg,#ff9a3c22_0_6px,#ff9a3c11_6px_12px)] px-2 text-[10.5px] whitespace-nowrap text-[#ffb36b] ring-1 ring-[#ff9a3c]/50"
          style={{ left: 0, width: w }}
          title={mx.transitionHelp}
        >
          <span className="truncate">{mx.transitionBar(name, ms)}</span>
          {onLength && !readOnly && (
            <span
              role="slider"
              tabIndex={0}
              aria-label={mx.transitionBar(name, ms)}
              aria-valuemin={0}
              aria-valuemax={3000}
              aria-valuenow={ms}
              className="absolute top-0 right-0 h-full w-2 cursor-ew-resize bg-[#ff9a3c]/60"
              onPointerDown={(e) => {
                if (e.button !== 0) return
                e.stopPropagation()
                try {
                  e.currentTarget.setPointerCapture(e.pointerId)
                } catch {
                  // a pointer the browser no longer tracks
                }
                trim.current = { x: e.clientX, ms }
              }}
              onPointerMove={(e) => {
                const d = trim.current
                if (!d) return
                onLength(Math.min(3000, Math.max(0, Math.round((d.ms + (e.clientX - d.x) / pxPerMs) / 50) * 50)), false)
              }}
              onPointerUp={() => {
                if (!trim.current) return
                trim.current = null
                onLength(null, true)
              }}
              onPointerCancel={() => {
                trim.current = null
                onLength(null, true)
              }}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                e.preventDefault()
                e.stopPropagation()
                onLength(Math.min(3000, Math.max(0, ms + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 250 : 50))), true)
              }}
            />
          )}
        </div>
      </div>
    </div>
  )
}
