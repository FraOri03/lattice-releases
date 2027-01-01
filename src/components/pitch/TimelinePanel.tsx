import { stepName } from '@/lib/i18n/pitchMessages'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { EmphasisEffect, EntranceEffect, MapComponent, PitchScene, StepTiming } from '@/lib/pitch/model'
import type { MotionKind } from '@/lib/pitch/motionEdit'
import { motionCopy } from '@/lib/i18n/pitchMotionMessages'
import { useLocale } from '@/lib/i18n'
import { AddMotionMenu, TransitionRow, barWords } from './TimelineMotion'
import { sceneStateAt } from '@/lib/pitch/steps'
import { describePatch, presence, sceneClock, sceneTracks, stepAt, type StepSpan, type TimelineBar, type TimelineTrack } from '@/lib/pitch/timeline'
import type { TimelineCopy } from '@/lib/i18n/pitchTimelineMessages'
import { IcChevronLeft, IcChevronRight, IcGlobe, IcPlay, IcRestore, IcX, IcZoomIn, IcZoomOut } from '@/components/Icons'
import { IcPitchPause } from './PitchIcons'

/**
 * The scene's timeline (43.7, rebuilt after 43 as a video editor's).
 *
 * The scene is one run of time against a single ruler, as the map studio's
 * timeline and a video editor draw a sequence: a row of steps — each as long
 * as it runs, a mark where the presentation waits for a click — then a track
 * per component, topmost first. A track shows when its component is on the
 * slide, and a bar where a step changes it: dragging the bar delays that
 * change inside its step, dragging its end changes how long it takes — the
 * timing the player uses. A map's track draws its camera tour the way the
 * map studio does, a clip per stop and a keyframe where it lands, and opens
 * the map's own timeline on a double-click.
 *
 * The playhead moves through the scene: dragging it, or Play, puts the step
 * it crosses on the stage. The state graph shows the same scene as states
 * and the clicks between them.
 */

const TYPE_TAG: Record<string, string> = { text: 'TXT', shape: 'SHP', image: 'IMG', video: 'VID', audio: 'AUD', table: 'TBL', chart: 'CHT', metric: 'NUM', map: 'MAP', custom: 'HTML' }
const SNAP = 50
const LABEL = 168
/** ruler ticks, the first that leaves room between labels */
const UNITS = [100, 250, 500, 1000, 2000, 5000, 10000, 30000, 60000]

export function TimelinePanel({
  tx,
  scene,
  sceneNumber,
  step,
  selected,
  readOnly,
  onPickStep,
  onSelect,
  onTiming,
  onPreview,
  onOpenMap,
  onFrame,
  previewing = false,
  onStepLength,
  onAddMotion,
  onTransitionLength,
  onClose,
}: {
  tx: TimelineCopy
  scene: PitchScene
  sceneNumber: number
  step: number
  selected: Set<string>
  readOnly: boolean
  onPickStep: (step: number) => void
  onSelect: (componentId: string) => void
  /**
   * A new timing while a bar is dragged; `null` with `final` when the drag
   * ends (one undo step for the gesture); a timing with `final` from the keys.
   */
  onTiming: (step: number, componentId: string, timing: StepTiming | null, final: boolean) => void
  onPreview: () => void
  /** a map's own timeline, in the map studio (#965) */
  onOpenMap?: (componentId: string) => void
  /** the playhead's moment for the stage to preview, or `null` to edit the step again */
  onFrame?: (frame: { ms: number; playing: boolean } | null) => void
  /** whether the stage is previewing the playhead's moment */
  previewing?: boolean
  /** a step's own length, dragged from its end in the steps row; `null` with `final` ends the drag */
  onStepLength?: (step: number, durationMs: number | null, final: boolean) => void
  /** an entrance, an emphasis or an exit for the selection, where the playhead stands (after 43) */
  onAddMotion?: (kind: MotionKind, effect: EntranceEffect | EmphasisEffect) => void
  /** the scene's transition length, dragged from the end of its clip; `null` with `final` ends the drag */
  onTransitionLength?: (ms: number | null, final: boolean) => void
  onClose: () => void
}) {
  const mx = motionCopy[useLocale()]
  const words = (bar: TimelineBar) => barWords(bar, tx, mx, scene.steps[bar.step]?.entrance)
  const [view, setView] = useState<'timeline' | 'graph'>('timeline')
  const [pxPerMs, setPxPerMs] = useState(0.08)
  const { spans, total } = useMemo(() => sceneClock(scene), [scene])
  const tracks = useMemo(() => sceneTracks(scene), [scene])
  const shown = useMemo(
    () => presence(scene, spans, total, (k) => new Set(sceneStateAt(scene, k).filter((c) => c.hidden).map((c) => c.id))),
    [scene, spans, total],
  )
  const [time, setTime] = useState(() => spans[step]?.start ?? 0)
  const [playing, setPlaying] = useState(false)
  const playingNow = useRef(false)
  playingNow.current = playing
  // playback that reached the end leaves the playhead there
  const frame = useRef(0)
  const scroller = useRef<HTMLDivElement>(null)
  const pick = useRef(onPickStep)
  pick.current = onPickStep
  const current = scene.steps[step]
  const width = Math.max(240, total * pxPerMs + 48)
  const x = (ms: number) => ms * pxPerMs

  // a step picked elsewhere (the strip, the stage) moves the playhead to it
  useEffect(() => {
    if (playing || stepAt(spans, time) === step) return
    setTime(spans[step]?.start ?? 0)
    onFrame?.(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, spans])
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  // a new scene starts stopped, the whole of it in view, as an editor opens a sequence
  useLayoutEffect(() => {
    cancelAnimationFrame(frame.current)
    setPlaying(false)
    const room = (scroller.current?.clientWidth ?? 0) - LABEL - 72
    if (room > 120 && total > 0) setPxPerMs(Math.min(0.6, Math.max(0.01, room / total)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene.id, view])
  // a click on the stage leaves the preview: the playhead goes back to the step being edited
  useEffect(() => {
    if (previewing) return
    if (playingNow.current) {
      cancelAnimationFrame(frame.current)
      setPlaying(false)
    }
    setTime((t) => (stepAt(spans, t) === step ? spans[step]?.start ?? 0 : t))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewing])
  // Ctrl+wheel zooms around the pointer, as a video editor's timeline does
  useEffect(() => {
    const area = scroller.current
    if (!area) return
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const at = e.clientX - area.getBoundingClientRect().left + area.scrollLeft - LABEL
      setPxPerMs((z) => {
        const next = Math.min(0.6, Math.max(0.01, z * (e.deltaY < 0 ? 1.2 : 1 / 1.2)))
        requestAnimationFrame(() => (area.scrollLeft = Math.max(0, LABEL + (at / z) * next - (e.clientX - area.getBoundingClientRect().left))))
        return next
      })
    }
    area.addEventListener('wheel', wheel, { passive: false })
    return () => area.removeEventListener('wheel', wheel)
  }, [view])
  // the playhead stays in view while it plays or is moved from the keys
  useEffect(() => {
    const area = scroller.current
    if (!area) return
    const px = LABEL + time * pxPerMs
    if (px > area.scrollLeft + area.clientWidth - 24 || px < area.scrollLeft + LABEL) area.scrollLeft = Math.max(0, px - LABEL - 40)
  }, [time, pxPerMs])

  const framed = useRef(onFrame)
  framed.current = onFrame
  const seek = (ms: number) => {
    const t = Math.max(0, Math.min(total, ms))
    setTime(t)
    const k = stepAt(spans, t)
    if (k !== step) onPickStep(k)
    onFrame?.({ ms: t, playing: false })
  }
  const play = () => {
    if (playing) {
      cancelAnimationFrame(frame.current)
      setPlaying(false)
      // a pause holds the frame, as a video editor does
      onFrame?.({ ms: time, playing: false })
      return
    }
    const from = time >= total - 1 ? 0 : time
    const began = performance.now()
    let last = -1
    setPlaying(true)
    const tick = (now: number) => {
      const t = Math.min(total, from + (now - began))
      setTime(t)
      const k = stepAt(spans, t)
      if (k !== last) {
        last = k
        pick.current(k)
      }
      if (t < total) {
        framed.current?.({ ms: t, playing: true })
        frame.current = requestAnimationFrame(tick)
      } else {
        // the end holds its frame, as a video editor stops on the last one; a click on the slide edits again
        setPlaying(false)
        framed.current?.({ ms: total, playing: false })
      }
    }
    frame.current = requestAnimationFrame(tick)
  }
  const jump = (k: number) => {
    if (k < 0 || k >= spans.length) return
    setTime(spans[k].start)
    onPickStep(k)
    onFrame?.(null)
  }
  // every edge on the clock a dragged bar can snap to: the playhead and the other bars
  const edges = useMemo(() => {
    const out: { id: string; ms: number }[] = []
    for (const t of tracks)
      for (const b of t.bars) {
        const at = (spans[b.step]?.start ?? 0) + b.delayMs
        out.push({ id: `${t.component.id}:${b.step}`, ms: at }, { id: `${t.component.id}:${b.step}`, ms: at + b.durationMs })
      }
    for (const sp of spans) out.push({ id: '', ms: sp.start }, { id: '', ms: sp.start + sp.length })
    return out
  }, [tracks, spans])
  const snapTo = (ms: number, own: string) => {
    const reach = 7 / pxPerMs
    let best: number | null = null
    for (const e of [...edges, { id: '', ms: time }]) {
      if (e.id === own) continue
      if (Math.abs(e.ms - ms) <= reach && (best === null || Math.abs(e.ms - ms) < Math.abs(best - ms))) best = e.ms
    }
    return best
  }

  return (
    <section
      className="flex max-h-[46vh] min-h-[200px] flex-none flex-col border-t border-bord bg-panel"
      aria-label={tx.timeline}
      onKeyDown={(e) => {
        // Space plays and pauses, as in a video editor, unless a control wants it
        if (e.key !== ' ' || view !== 'timeline' || (e.target as HTMLElement).closest('button,input,select,textarea,[contenteditable]')) return
        e.preventDefault()
        play()
      }}
    >
      <div className="flex flex-none items-center gap-1.5 overflow-x-auto border-b border-bord px-3 py-1.5 text-[11.5px] whitespace-nowrap">
        <span className="mr-1 font-semibold tabular-nums">{tx.where(sceneNumber, step + 1)}</span>
        {view === 'timeline' && (
          <>
            <button className="icon-btn" aria-label={tx.toStart} title={tx.toStart} onClick={() => jump(0)}><IcRestore size={13} /></button>
            <button className="icon-btn" aria-label={tx.prevStep} title={tx.prevStep} disabled={step === 0} onClick={() => jump(step - 1)}><IcChevronLeft size={13} /></button>
            <button className="btn !py-0.5 min-w-[92px] justify-center" aria-pressed={playing} aria-keyshortcuts="Space" title={tx.playKey} disabled={!total} onClick={play}>
              {playing ? <IcPitchPause size={12} /> : <IcPlay size={12} />} {playing ? tx.pause : tx.play}
            </button>
            <button className="icon-btn" aria-label={tx.nextStep} title={tx.nextStep} disabled={step >= spans.length - 1} onClick={() => jump(step + 1)}><IcChevronRight size={13} /></button>
            <output className="ml-1 font-mono text-[12px] text-pitch tabular-nums" aria-label={tx.playhead}>{tx.stamp(time)}</output>
            <span className="font-mono text-[12px] text-muted tabular-nums">/ {tx.stamp(total)}</span>
          </>
        )}
        {current && <span className="ml-2 rounded bg-[#ff9a3c]/15 px-2 py-0.5 text-pitch">{step === 0 ? tx.entry : tx.trigger[current.trigger]}</span>}
        <div role="tablist" aria-label={tx.timeline} className="ml-2 flex rounded-md bg-panel2 p-0.5">
          {(['timeline', 'graph'] as const).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              className={`h-6 rounded px-2 ${view === v ? 'bg-panel text-ink' : 'text-muted hover:text-ink'}`}
              onClick={() => setView(v)}
            >
              {v === 'timeline' ? tx.timeline : tx.stateGraph}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        {current && <span className="text-muted tabular-nums">{tx.length(spans[step]?.length ?? 0)}</span>}
        {view === 'timeline' && onAddMotion && !readOnly && <AddMotionMenu mx={mx} disabled={!selected.size} onAdd={onAddMotion} />}
        <button className="btn !py-0.5" onClick={onPreview}>{tx.preview}</button>
        {view === 'timeline' && (
          <>
            <button className="icon-btn" aria-label={tx.zoomOut} title={tx.zoomOut} onClick={() => setPxPerMs((z) => Math.max(0.01, z / 1.4))}><IcZoomOut size={13} /></button>
            <button className="icon-btn" aria-label={tx.zoomIn} title={tx.zoomIn} onClick={() => setPxPerMs((z) => Math.min(0.6, z * 1.4))}><IcZoomIn size={13} /></button>
          </>
        )}
        <button className="icon-btn" aria-label={tx.close} title={tx.close} onClick={onClose}><IcX size={13} /></button>
      </div>

      {view === 'graph' ? (
        <StateGraph tx={tx} scene={scene} step={step} onPickStep={onPickStep} />
      ) : (
        <div ref={scroller} className="min-h-0 flex-1 overflow-auto">
          <div className="relative" style={{ width: LABEL + width }}>
            <StepsRow tx={tx} scene={scene} spans={spans} step={step} x={x} pxPerMs={pxPerMs} readOnly={readOnly} onPick={jump} onStepLength={onStepLength} />
            <Ruler tx={tx} total={total} width={width} pxPerMs={pxPerMs} time={time} onSeek={seek} />
            <TransitionRow mx={mx} scene={scene} label={LABEL} pxPerMs={pxPerMs} readOnly={readOnly} onLength={onTransitionLength} />
            {tracks.map((t) => (
              <ClockTrack
                key={t.component.id}
                tx={tx}
                track={t}
                spans={spans}
                on={shown.get(t.component.id) ?? []}
                x={x}
                pxPerMs={pxPerMs}
                width={width}
                current={step}
                selected={selected.has(t.component.id)}
                readOnly={readOnly}
                onSelect={() => onSelect(t.component.id)}
                onPickStep={onPickStep}
                onTiming={onTiming}
                onOpenMap={onOpenMap}
                snapTo={snapTo}
                words={words}
              />
            ))}
            {tracks.length === 0 && <p className="px-3 py-4 text-[12px] text-muted">{tx.noTracks}</p>}
            {/* the playhead, over every row */}
            <div className="pointer-events-none absolute top-0 bottom-0 z-20 w-px bg-[#ff9a3c]" style={{ left: LABEL + x(time) }} aria-hidden />
          </div>
          <p className="sticky left-0 px-3 py-1.5 text-[10.5px] text-muted">{tx.clockHelp}</p>
        </div>
      )}
    </section>
  )
}

/** A row's name, fixed at the left while the lanes scroll. */
function RowLabel({ children, className = '', ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { children: React.ReactNode }) {
  return (
    <button
      type="button"
      className={`sticky left-0 z-30 flex flex-none items-center gap-2 truncate border-r border-b border-bord bg-panel px-3 text-left text-[11.5px] ${className}`}
      style={{ width: LABEL }}
      {...rest}
    >
      {children}
    </button>
  )
}

function StepsRow({
  tx,
  scene,
  spans,
  step,
  x,
  pxPerMs,
  readOnly,
  onPick,
  onStepLength,
}: {
  tx: TimelineCopy
  scene: PitchScene
  spans: StepSpan[]
  step: number
  x: (ms: number) => number
  pxPerMs: number
  readOnly: boolean
  onPick: (k: number) => void
  onStepLength?: (step: number, durationMs: number | null, final: boolean) => void
}) {
  const trim = useRef<{ k: number; x: number; ms: number } | null>(null)
  return (
    <div className="flex h-8">
      <div className="sticky left-0 z-30 flex flex-none items-center border-r border-b border-bord bg-panel px-3 text-[11px] text-muted" style={{ width: LABEL }}>
        {tx.steps} · {tx.stepsInScene(scene.steps.length)}
      </div>
      <div className="relative flex-1 border-b border-bord">
        {spans.map((span) => {
          const s = scene.steps[span.step]
          return (
            <span key={s.id}>
              {span.waits && (
                <span className="absolute top-0 bottom-0 z-[1] border-l border-dashed border-[#ff9a3c]/70" style={{ left: x(span.start) }} title={tx.waits} aria-hidden />
              )}
              <button
                type="button"
                onClick={() => onPick(span.step)}
                aria-current={span.step === step ? 'step' : undefined}
                title={`${String(span.step + 1).padStart(2, '0')} / ${stepName(s.label, tx)}${span.waits ? ` · ${tx.waits}` : ''}`}
                className={`absolute top-1 h-6 truncate rounded px-2 text-left text-[11px] ${span.step === step ? 'bg-[#ff9a3c]/20 text-pitch ring-1 ring-[#ff9a3c]/60' : 'bg-panel2 text-muted hover:text-ink'}`}
                style={{ left: x(span.start) + 1, width: Math.max(22, x(span.length) - 2) }}
              >
                {span.waits ? '▸ ' : ''}
                {String(span.step + 1).padStart(2, '0')} {stepName(s.label, tx)}
              </button>
              {/* a step's end trims it, as a clip's end does; the entry has no length of its own to trim */}
              {onStepLength && !readOnly && span.step > 0 && (
                <span
                  role="slider"
                  tabIndex={0}
                  aria-label={tx.stepLength(span.step + 1, s.durationMs)}
                  aria-valuemin={0}
                  aria-valuenow={s.durationMs}
                  className="absolute top-1 z-[2] h-6 w-1.5 cursor-ew-resize rounded-r bg-[#ff9a3c]/0 hover:bg-[#ff9a3c]/70 focus-visible:bg-[#ff9a3c]/70"
                  style={{ left: x(span.start) + Math.max(22, x(span.length) - 2) - 5 }}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return
                    e.stopPropagation()
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId)
                    } catch {
                      // a pointer the browser no longer tracks
                    }
                    trim.current = { k: span.step, x: e.clientX, ms: s.durationMs }
                    onPick(span.step)
                  }}
                  onPointerMove={(e) => {
                    const d = trim.current
                    if (!d) return
                    onStepLength(d.k, Math.max(0, Math.round((d.ms + (e.clientX - d.x) / pxPerMs) / SNAP) * SNAP), false)
                  }}
                  onPointerUp={() => {
                    if (!trim.current) return
                    trim.current = null
                    onStepLength(span.step, null, true)
                  }}
                  onPointerCancel={() => {
                    trim.current = null
                    onStepLength(span.step, null, true)
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                    e.preventDefault()
                    e.stopPropagation()
                    onStepLength(span.step, Math.max(0, s.durationMs + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 250 : SNAP)), true)
                  }}
                />
              )}
            </span>
          )
        })}
      </div>
    </div>
  )
}

function Ruler({ tx, total, width, pxPerMs, time, onSeek }: { tx: TimelineCopy; total: number; width: number; pxPerMs: number; time: number; onSeek: (ms: number) => void }) {
  const lane = useRef<HTMLDivElement>(null)
  const unit = UNITS.find((u) => u * pxPerMs >= 56) ?? 120000
  const ticks: number[] = []
  for (let t = 0; t <= Math.max(total, width / pxPerMs); t += unit) ticks.push(t)
  const at = (e: React.PointerEvent) => (e.clientX - lane.current!.getBoundingClientRect().left) / pxPerMs
  return (
    <div className="flex h-7">
      <div className="sticky left-0 z-30 flex flex-none items-center border-r border-b border-bord bg-panel px-3 text-[10.5px] text-muted" style={{ width: LABEL }}>
        {tx.sceneTime}
      </div>
      <div
        ref={lane}
        role="slider"
        tabIndex={0}
        aria-label={tx.playhead}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={Math.round(time)}
        aria-valuetext={tx.stamp(time)}
        className="relative flex-1 cursor-crosshair touch-none border-b border-bord select-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#ff9a3c]"
        onPointerDown={(e) => {
          if (e.button !== 0) return
          try {
            e.currentTarget.setPointerCapture(e.pointerId)
          } catch {
            // a pointer the browser no longer tracks
          }
          onSeek(at(e))
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture?.(e.pointerId) && onSeek(at(e))}
        onKeyDown={(e) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
          e.preventDefault()
          e.stopPropagation()
          onSeek(e.key === 'Home' ? 0 : e.key === 'End' ? total : time + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1000 : 100))
        }}
      >
        {ticks.map((t) => (
          <span key={t} className="absolute bottom-0 border-l border-bord pb-0.5 pl-1 font-mono text-[9.5px] text-muted tabular-nums" style={{ left: t * pxPerMs }}>
            {tx.seconds(t)}
          </span>
        ))}
        {/* the playhead's head */}
        <span
          className="pointer-events-none absolute top-0 z-20 h-3 w-[11px] -translate-x-1/2 bg-[#ff9a3c]"
          style={{ left: time * pxPerMs, clipPath: 'polygon(0 0,100% 0,100% 60%,50% 100%,0 60%)' }}
          aria-hidden
        />
      </div>
    </div>
  )
}

type Drag = { step: number; mode: 'move' | 'end'; x: number; delay: number; duration: number; origin: number }

/** a clip's colour by what it is, as a video editor colours its tracks */
const TINT: Record<string, string> = {
  text: '#5b8def',
  shape: '#b67be6',
  image: '#3fae7a',
  video: '#3fae7a',
  audio: '#2fb3b3',
  chart: '#e0a43a',
  table: '#e0a43a',
  metric: '#e0a43a',
}

/**
 * One component's track: the span it is on the slide, and a bar where a step
 * changes it. A map's camera stops are drawn as the map studio draws them, a
 * clip per flight and a keyframe where it lands.
 */
function ClockTrack({
  tx,
  track,
  spans,
  on,
  x,
  pxPerMs,
  width,
  current,
  selected,
  readOnly,
  onSelect,
  onPickStep,
  onTiming,
  onOpenMap,
  snapTo,
  words,
}: {
  tx: TimelineCopy
  track: TimelineTrack
  spans: StepSpan[]
  on: [number, number][]
  x: (ms: number) => number
  pxPerMs: number
  width: number
  current: number
  selected: boolean
  readOnly: boolean
  onSelect: () => void
  onPickStep: (k: number) => void
  onTiming: (step: number, componentId: string, timing: StepTiming | null, final: boolean) => void
  onOpenMap?: (componentId: string) => void
  /** the nearest edge on the scene clock within reach of `ms`, other than this bar's own */
  snapTo: (ms: number, own: string) => number | null
  /** what a bar says: its change, in the effect's own name when it has one */
  words: (bar: TimelineBar) => string
}) {
  const c = track.component
  const name = c.name || c.type
  const map = c.type === 'map' ? (c as MapComponent) : null
  const drag = useRef<Drag | null>(null)
  const snap = (ms: number) => Math.max(0, Math.round(ms / SNAP) * SNAP)
  const open = map && onOpenMap ? () => onOpenMap(c.id) : undefined

  const start = (e: React.PointerEvent, k: number, mode: 'move' | 'end', delay: number, duration: number) => {
    if (readOnly || e.button !== 0) return
    e.stopPropagation()
    try {
      ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    } catch {
      // a pointer the browser no longer tracks
    }
    drag.current = { step: k, mode, x: e.clientX, delay, duration, origin: spans[k]?.start ?? 0 }
    onSelect()
    onPickStep(k)
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dms = (e.clientX - d.x) / pxPerMs
    const own = `${c.id}:${d.step}`
    // Alt drags freely; otherwise an edge near the playhead or another bar's edge meets it
    if (d.mode === 'move') {
      let delay = d.delay + dms
      if (!e.altKey) {
        const start = snapTo(d.origin + delay, own)
        const end = start === null ? snapTo(d.origin + delay + d.duration, own) : null
        delay = start !== null ? start - d.origin : end !== null ? end - d.duration - d.origin : snap(delay)
      }
      onTiming(d.step, c.id, { delayMs: Math.max(0, Math.round(delay)), durationMs: d.duration }, false)
    } else {
      let duration = d.duration + dms
      if (!e.altKey) {
        const end = snapTo(d.origin + d.delay + duration, own)
        duration = end !== null ? end - d.origin - d.delay : snap(duration)
      }
      onTiming(d.step, c.id, { delayMs: d.delay, durationMs: Math.max(SNAP, Math.round(duration)) }, false)
    }
  }
  const end = () => {
    const d = drag.current
    if (!d) return
    drag.current = null
    onTiming(d.step, c.id, null, true)
  }
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end }

  // the map's stop at the scene's entry, where its camera starts
  const opening = map?.stops[map.stop]

  return (
    <div className="flex h-10">
      <RowLabel
        className={selected ? 'text-pitch' : ''}
        onClick={onSelect}
        onDoubleClick={open}
        title={open ? tx.openMap : name}
      >
        <span className="w-8 flex-none text-[9.5px] text-muted">{TYPE_TAG[c.type] ?? c.type.slice(0, 3).toUpperCase()}</span>
        <span className="truncate">{name}</span>
        {open && <IcGlobe size={12} className="ml-auto flex-none text-muted" />}
      </RowLabel>
      <div className={`relative flex-1 border-b border-bord ${selected ? 'bg-[#ff9a3c]/[0.04]' : ''}`} style={{ minWidth: width }} onDoubleClick={open}>
        {/* the current step's column */}
        {spans[current] && <span className="absolute top-0 bottom-0 bg-[#ff9a3c]/[0.06]" style={{ left: x(spans[current].start), width: x(spans[current].length) }} aria-hidden />}
        {/* when the component is on the slide */}
        {on.map(([a, b]) => (
          <span
            key={a}
            className={`absolute top-[17px] h-1.5 rounded-full ${selected ? 'bg-[#ff9a3c]/45' : 'bg-ink/15'}`}
            style={{ left: x(a), width: Math.max(2, x(b - a)) }}
            title={tx.onSlide(name)}
            aria-hidden
          />
        ))}
        {opening && (
          <span
            className="absolute top-1/2 z-[2] -translate-x-1/2 -translate-y-1/2 text-[15px] leading-none text-[#edfbff] [text-shadow:0_1px_4px_#0e151d]"
            style={{ left: 6 }}
            title={`${tx.opening} · ${opening.label}`}
            aria-hidden
          >
            ◆
          </span>
        )}
        {track.bars.map((bar) => {
          const span = spans[bar.step]
          if (!span) return null
          const left = x(span.start + bar.delayMs)
          const w = Math.max(24, x(bar.durationMs))
          const camera = map && bar.changes.includes('camera')
          const stop = camera && bar.stop !== undefined ? map!.stops[bar.stop] : undefined
          const label = stop ? tx.mapStop(stop.label || String((bar.stop ?? 0) + 1), bar.durationMs) : words(bar) || tx.unchanged
          return (
            <div
              key={bar.step}
              role="slider"
              tabIndex={0}
              aria-label={tx.bar(name, bar.step + 1, bar.delayMs, bar.durationMs)}
              aria-valuemin={0}
              aria-valuenow={bar.delayMs}
              aria-valuetext={`${tx.seconds(bar.delayMs)} – ${tx.seconds(bar.delayMs + bar.durationMs)}`}
              className={`absolute top-1.5 z-[1] flex h-7 cursor-grab items-center overflow-hidden rounded px-2 text-[10.5px] whitespace-nowrap active:cursor-grabbing ${
                camera
                  ? bar.step === current
                    ? 'bg-[#324e60] text-[#c9e6f4] shadow-[inset_0_0_0_1px_#87bed299]'
                    : 'bg-[#243745] text-[#c9e6f4] shadow-[inset_0_0_0_1px_#51768c73]'
                  : `border text-ink ${selected ? 'ring-1 ring-[#ff9a3c]' : ''}`
              }`}
              style={{ left, width: w, ...(camera ? {} : { background: `${TINT[c.type] ?? '#8a8f98'}33`, borderColor: `${TINT[c.type] ?? '#8a8f98'}99` }) }}
              onPointerDown={(e) => start(e, bar.step, 'move', bar.delayMs, bar.durationMs)}
              {...handlers}
              onKeyDown={(e) => {
                if (readOnly || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
                e.preventDefault()
                e.stopPropagation()
                const d = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 250 : SNAP)
                const next = e.altKey ? { delayMs: bar.delayMs, durationMs: Math.max(SNAP, bar.durationMs + d) } : { delayMs: Math.max(0, bar.delayMs + d), durationMs: bar.durationMs }
                onTiming(bar.step, c.id, next, true)
              }}
            >
              <span className="truncate">{camera ? label : `${name} · ${label}`}</span>
              {!readOnly && !camera && (
                <span aria-hidden className="absolute top-0 right-0 h-full w-2 cursor-ew-resize bg-[#ff9a3c]/60" onPointerDown={(e) => start(e, bar.step, 'end', bar.delayMs, bar.durationMs)} {...handlers} />
              )}
            </div>
          )
        })}
        {/* a camera flight lands on a keyframe; dragging it changes how long the flight takes */}
        {map &&
          track.bars
            .filter((bar) => bar.changes.includes('camera') && spans[bar.step])
            .map((bar) => {
              const stop = bar.stop !== undefined ? map.stops[bar.stop] : undefined
              return (
                <span
                  key={`k${bar.step}`}
                  aria-hidden
                  title={stop ? `${stop.label} · ${tx.seconds(spans[bar.step].start + bar.delayMs + bar.durationMs)}` : undefined}
                  className={`absolute top-1/2 z-[2] -translate-x-1/2 -translate-y-1/2 px-1 text-[17px] leading-none [text-shadow:0_1px_5px_#0e151d] ${readOnly ? '' : 'cursor-ew-resize'} ${bar.step === current ? 'text-[#ffac52]' : 'text-[#edfbff] hover:text-[#ffac52]'}`}
                  style={{ left: x(spans[bar.step].start + bar.delayMs + bar.durationMs) }}
                  onPointerDown={(e) => start(e, bar.step, 'end', bar.delayMs, bar.durationMs)}
                  {...handlers}
                >
                  ◆
                </span>
              )
            })}
      </div>
    </div>
  )
}


function StateGraph({ tx, scene, step, onPickStep }: { tx: TimelineCopy; scene: PitchScene; step: number; onPickStep: (k: number) => void }) {
  const names = new Map(scene.components.map((c) => [c.id, c.name || c.type]))
  return (
    <div className="min-h-0 flex-1 overflow-auto p-3">
      <ol className="flex items-stretch gap-0" aria-label={tx.stateGraph}>
        {scene.steps.map((s, k) => {
          const changes = Object.entries(s.patches)
          return (
            <li key={s.id} className="flex items-center">
              {k > 0 && (
                <span className="flex w-28 flex-none flex-col items-center px-1 text-center text-[10px] text-muted" aria-hidden>
                  <span>{tx.trigger[s.trigger]}</span>
                  <span className="text-[16px] leading-none">→</span>
                </span>
              )}
              <button
                onClick={() => onPickStep(k)}
                aria-current={k === step ? 'step' : undefined}
                className={`w-48 flex-none rounded-lg border p-2.5 text-left ${k === step ? 'border-[#ff9a3c] bg-[#ff9a3c]/10' : 'border-bord bg-panel2 hover:border-muted'}`}
              >
                <span className="block text-[11.5px] font-semibold">
                  {String(k + 1).padStart(2, '0')} / {stepName(s.label, tx)}
                </span>
                <ul className="mt-1.5 space-y-0.5 text-[10.5px] text-muted">
                  {k === 0 && changes.length === 0 && <li>{tx.entry}</li>}
                  {k > 0 && changes.length === 0 && <li>{tx.unchanged}</li>}
                  {changes.map(([id, patch]) => (
                    <li key={id} className="truncate">
                      {names.get(id) ?? id} · {describePatch(patch).map((ch) => tx.change[ch]).join(', ')}
                    </li>
                  ))}
                </ul>
              </button>
            </li>
          )
        })}
      </ol>
      <p className="mt-3 text-[10.5px] text-muted">{tx.graphHint}</p>
    </div>
  )
}
