import { useId, useRef, useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { toCss, type ColorSpace, type CreativeColor } from '@/lib/creative/services/color'
import {
  GRADIENT_INTERPOLATIONS,
  GRADIENT_KINDS,
  sampleGradient,
  type Gradient,
  type GradientKind,
  type GradientStop,
} from '@/lib/creative/services/gradients'
import { paintText } from '@/lib/creative/services/paintMessages'
import { ColorEditor } from './ColorEditor'

/**
 * The shared Gradient panel's editor (26.5).
 *
 * The ramp is drawn as it will be painted — sampled through the Core's
 * `sampleGradient`, in the gradient's own interpolation space — so what the
 * bar shows is what the canvas shows. Stops are sliders: a pointer drags them
 * along the bar, the arrow keys move them a hundredth (a tenth with Shift),
 * Delete removes one while two remain. The diamond between two stops is their
 * midpoint, a slider of its own. Clicking the bar between stops adds one.
 *
 * A freeform gradient has points instead of stops; they are listed with their
 * positions and spread, and placed on the canvas by the environment's tool.
 */

const BUTTON =
  'flex h-6 cursor-pointer items-center justify-center rounded-md border border-bord bg-panel px-1.5 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'
const FIELD =
  'h-6 min-w-0 rounded border border-bord bg-panel px-1.5 text-[11px] text-ink tabular-nums focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50'

function css(color: CreativeColor): string {
  try {
    return toCss(color)
  } catch {
    return 'transparent'
  }
}

/** The bar's CSS: the ramp sampled finely enough that no step shows. */
export function rampCss(gradient: Gradient): string {
  if (gradient.kind === 'freeform' || !gradient.stops.length) {
    const colors = (gradient.points ?? []).map((p) => css(p.color))
    return colors.length > 1 ? `linear-gradient(90deg, ${colors.join(', ')})` : colors[0] ?? 'transparent'
  }
  const samples: string[] = []
  const n = 24
  for (let i = 0; i <= n; i++) {
    let c: CreativeColor
    try {
      c = sampleGradient(gradient, i / n)
    } catch {
      continue
    }
    samples.push(`${css(c)} ${((i / n) * 100).toFixed(1)}%`)
  }
  return `linear-gradient(90deg, ${samples.join(', ')})`
}

const pct = (v: number) => Math.round(v * 100)

export interface GradientEditorProps {
  gradient: Gradient
  /** The selected stop (or freeform point), by index. */
  selected: number | null
  onSelect: (index: number | null) => void
  disabled?: boolean
  onPreview?: (gradient: Gradient) => void
  onCommit: (gradient: Gradient) => void
  onCancel?: () => void
  /** The kinds offered, where not all can be drawn. */
  kinds?: readonly GradientKind[]
}

export function GradientEditor({ gradient, selected, onSelect, disabled, onPreview, onCommit, onCancel, kinds = GRADIENT_KINDS }: GradientEditorProps) {
  const t = useI18n()
  const pt = paintText(t)
  const id = useId()
  const bar = useRef<HTMLDivElement | null>(null)
  const drag = useRef<{ index: number; kind: 'stop' | 'midpoint'; moved: boolean; latest: Gradient } | null>(null)
  const [draftLocation, setDraftLocation] = useState<string | null>(null)
  const stops = gradient.stops
  const freeform = gradient.kind === 'freeform'

  const withStops = (next: GradientStop[]): Gradient => ({ ...gradient, stops: next })
  const setStop = (i: number, change: Partial<GradientStop>): Gradient => withStops(stops.map((s, k) => (k === i ? { ...s, ...change } : s)))

  const positionAt = (clientX: number) => {
    const r = bar.current?.getBoundingClientRect()
    if (!r || r.width <= 0) return 0
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width))
  }

  const addStopAt = (offset: number) => {
    let color: CreativeColor
    try {
      color = sampleGradient(gradient, offset)
    } catch {
      return
    }
    const next = [...stops, { offset, color }].sort((a, b) => a.offset - b.offset)
    onCommit(withStops(next))
    onSelect(next.findIndex((s) => s.offset === offset && s.color === color))
  }

  const removeStop = (i: number) => {
    if (stops.length <= 2) return
    onCommit(withStops(stops.filter((_, k) => k !== i)))
    onSelect(null)
  }

  const reverse = () => {
    if (freeform) return
    const next = stops
      .map((s, i) => ({ ...s, offset: 1 - s.offset, midpoint: stops[i - 1]?.midpoint !== undefined ? 1 - (stops[i - 1].midpoint ?? 0.5) : undefined }))
      .reverse()
    onCommit(withStops(next))
    if (selected !== null) onSelect(stops.length - 1 - selected)
  }

  const stopKeys = (i: number, e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.01
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const d = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -step : step
      onCommit(setStop(i, { offset: Math.min(1, Math.max(0, stops[i].offset + d)) }))
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      removeStop(i)
    }
  }

  const midpointKeys = (i: number, e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.01
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const d = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -step : step
      onCommit(setStop(i, { midpoint: Math.min(0.95, Math.max(0.05, (stops[i].midpoint ?? 0.5) + d)) }))
    }
  }

  const startDrag = (index: number, kind: 'stop' | 'midpoint', e: React.PointerEvent) => {
    if (disabled) return
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
    drag.current = { index, kind, moved: false, latest: gradient }
    if (kind === 'stop') onSelect(index)
  }
  const moveDrag = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    d.moved = true
    const at = positionAt(e.clientX)
    if (d.kind === 'stop') d.latest = setStop(d.index, { offset: at })
    else {
      const a = stops[d.index].offset
      const b = stops[d.index + 1]?.offset ?? 1
      const m = b > a ? (at - a) / (b - a) : 0.5
      d.latest = setStop(d.index, { midpoint: Math.min(0.95, Math.max(0.05, m)) })
    }
    onPreview?.(d.latest)
  }
  const endDrag = () => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.moved) onCommit(d.latest)
    else onCancel?.()
  }

  const stop = selected !== null ? stops[selected] : null
  const point = freeform && selected !== null ? gradient.points?.[selected] : null

  const commitLocation = () => {
    if (draftLocation === null || selected === null) return
    const n = Number(draftLocation.replace(',', '.').replace('%', ''))
    setDraftLocation(null)
    if (Number.isFinite(n)) onCommit(setStop(selected, { offset: Math.min(1, Math.max(0, n / 100)) }))
  }

  return (
    <div className="flex flex-col gap-2" role="group" aria-label={pt.gradient.stops}>
      <div className="grid grid-cols-2 gap-1">
        <label htmlFor={`${id}-kind`} className="sr-only">
          {pt.gradient.kind}
        </label>
        <select
          id={`${id}-kind`}
          disabled={disabled}
          className={FIELD}
          value={gradient.kind}
          onChange={(e) => {
            const kind = e.currentTarget.value as GradientKind
            const next: Gradient = { ...gradient, kind }
            if (kind === 'freeform' && !next.points?.length) {
              next.points = stops.map((s, i) => ({ x: 0.2 + (0.6 * i) / Math.max(1, stops.length - 1), y: 0.5, color: s.color }))
            }
            if (kind !== 'freeform' && stops.length < 2 && next.points?.length) {
              next.stops = next.points.map((p, i, all) => ({ offset: all.length > 1 ? i / (all.length - 1) : 0, color: p.color }))
            }
            onCommit(next)
          }}
        >
          {kinds.map((k) => (
            <option key={k} value={k}>
              {pt.gradient.kinds[k]}
            </option>
          ))}
        </select>
        <label htmlFor={`${id}-space`} className="sr-only">
          {pt.gradient.interpolation}
        </label>
        <select
          id={`${id}-space`}
          disabled={disabled}
          className={FIELD}
          title={pt.gradient.interpolation}
          value={gradient.interpolation}
          onChange={(e) => onCommit({ ...gradient, interpolation: e.currentTarget.value as ColorSpace })}
        >
          {GRADIENT_INTERPOLATIONS.map((s) => (
            <option key={s} value={s}>
              {pt.color.spaces[s as keyof typeof pt.color.spaces]}
            </option>
          ))}
        </select>
      </div>

      {!freeform ? (
        <>
          <div className="relative h-9 pt-1">
            <div
              ref={bar}
              className="h-4 cursor-copy rounded border border-bord"
              style={{ background: rampCss(gradient) }}
              onPointerDown={(e) => {
                if (disabled || e.target !== e.currentTarget) return
                addStopAt(positionAt(e.clientX))
              }}
            />
            {stops.slice(0, -1).map((s, i) => {
              const next = stops[i + 1]
              const at = s.offset + (next.offset - s.offset) * (s.midpoint ?? 0.5)
              return (
                <span
                  key={`m${i}`}
                  role="slider"
                  tabIndex={disabled ? -1 : 0}
                  aria-label={pt.gradient.midpointOf(i + 1)}
                  aria-valuemin={5}
                  aria-valuemax={95}
                  aria-valuenow={pct(s.midpoint ?? 0.5)}
                  className="absolute top-0 h-2 w-2 -translate-x-1/2 rotate-45 cursor-ew-resize border border-bord bg-panel focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                  style={{ left: `${at * 100}%` }}
                  onKeyDown={(e) => midpointKeys(i, e)}
                  onPointerDown={(e) => startDrag(i, 'midpoint', e)}
                  onPointerMove={moveDrag}
                  onPointerUp={endDrag}
                />
              )
            })}
            {stops.map((s, i) => (
              <span
                key={`s${i}`}
                role="slider"
                tabIndex={disabled ? -1 : 0}
                aria-label={pt.gradient.stop(i + 1, pct(s.offset))}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct(s.offset)}
                aria-describedby={`${id}-hint`}
                className={`absolute top-5 h-3.5 w-3.5 -translate-x-1/2 cursor-ew-resize rounded-sm border focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
                  selected === i ? 'border-accent ring-1 ring-accent' : 'border-bord'
                }`}
                style={{ left: `${s.offset * 100}%`, background: css(s.color) }}
                onFocus={() => onSelect(i)}
                onKeyDown={(e) => stopKeys(i, e)}
                onPointerDown={(e) => startDrag(i, 'stop', e)}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
              />
            ))}
          </div>
          <p id={`${id}-hint`} className="sr-only">
            {pt.gradient.stopHint}
          </p>
          <div className="flex gap-1">
            <button
              type="button"
              className={BUTTON}
              disabled={disabled}
              onClick={() => {
                const i = selected ?? 0
                const a = stops[i]?.offset ?? 0
                const b = stops[i + 1]?.offset ?? Math.min(1, a + 0.2)
                addStopAt((a + b) / 2)
              }}
            >
              {pt.gradient.addStop}
            </button>
            <button type="button" className={BUTTON} disabled={disabled || selected === null || stops.length <= 2} onClick={() => selected !== null && removeStop(selected)}>
              {pt.gradient.removeStop}
            </button>
            <button type="button" className={BUTTON} disabled={disabled} onClick={reverse}>
              {pt.gradient.reverse}
            </button>
          </div>
          {stop && selected !== null ? (
            <div className="flex flex-col gap-1.5 border-t border-bord pt-2">
              <div className="grid grid-cols-[1fr_4rem] items-center gap-1">
                <label htmlFor={`${id}-loc`} className="text-[10px] text-muted">
                  {pt.gradient.location}
                </label>
                <input
                  id={`${id}-loc`}
                  type="text"
                  inputMode="decimal"
                  disabled={disabled}
                  className={FIELD}
                  value={draftLocation ?? String(pct(stop.offset))}
                  onChange={(e) => setDraftLocation(e.currentTarget.value)}
                  onBlur={commitLocation}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitLocation()
                    if (e.key === 'Escape') setDraftLocation(null)
                  }}
                />
              </div>
              <ColorEditor
                key={selected}
                color={stop.color}
                label={pt.gradient.stop(selected + 1, pct(stop.offset))}
                disabled={disabled}
                onPreview={(c) => onPreview?.(setStop(selected, { color: c }))}
                onCommit={(c) => onCommit(setStop(selected, { color: c }))}
                onCancel={onCancel}
              />
            </div>
          ) : null}
        </>
      ) : (
        <FreeformPoints
          gradient={gradient}
          selected={selected}
          onSelect={onSelect}
          disabled={disabled}
          onPreview={onPreview}
          onCommit={onCommit}
          onCancel={onCancel}
          point={point ?? null}
        />
      )}
    </div>
  )
}

function FreeformPoints({
  gradient,
  selected,
  onSelect,
  disabled,
  onPreview,
  onCommit,
  onCancel,
  point,
}: GradientEditorProps & { point: NonNullable<Gradient['points']>[number] | null }) {
  const t = useI18n()
  const pt = paintText(t)
  const points = gradient.points ?? []
  const setPoint = (i: number, change: Partial<NonNullable<Gradient['points']>[number]>): Gradient => ({
    ...gradient,
    points: points.map((p, k) => (k === i ? { ...p, ...change } : p)),
  })
  const number = (label: string, value: number, apply: (v: number) => Gradient) => (
    <label className="flex items-center gap-1 text-[10px] text-muted">
      <span className="w-16 truncate">{label}</span>
      <input
        type="number"
        min={0}
        max={100}
        disabled={disabled}
        className={`${FIELD} w-14`}
        value={pct(value)}
        onChange={(e) => {
          const n = Number(e.currentTarget.value)
          if (Number.isFinite(n)) onCommit(apply(Math.min(1, Math.max(0, n / 100))))
        }}
      />
    </label>
  )
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap gap-1" role="listbox" aria-label={pt.gradient.points}>
        {points.map((p, i) => (
          <button
            key={i}
            type="button"
            role="option"
            aria-selected={selected === i}
            aria-label={pt.gradient.point(i + 1)}
            className={`h-6 w-6 rounded border ${selected === i ? 'border-accent ring-1 ring-accent' : 'border-bord'}`}
            style={{ background: css(p.color) }}
            onClick={() => onSelect(i)}
          />
        ))}
      </div>
      <div className="flex gap-1">
        <button
          type="button"
          className={BUTTON}
          disabled={disabled}
          onClick={() => {
            const color = points[selected ?? 0]?.color ?? { space: 'srgb' as const, components: [1, 1, 1], alpha: 1 }
            onCommit({ ...gradient, points: [...points, { x: 0.5, y: 0.5, color }] })
            onSelect(points.length)
          }}
        >
          {pt.gradient.addPoint}
        </button>
        <button
          type="button"
          className={BUTTON}
          disabled={disabled || selected === null || points.length <= 1}
          onClick={() => {
            if (selected === null) return
            onCommit({ ...gradient, points: points.filter((_, k) => k !== selected) })
            onSelect(null)
          }}
        >
          {pt.gradient.removePoint}
        </button>
      </div>
      {point && selected !== null ? (
        <div className="flex flex-col gap-1.5 border-t border-bord pt-2">
          <div className="flex gap-2">
            {number('x', point.x, (v) => setPoint(selected, { x: v }))}
            {number('y', point.y, (v) => setPoint(selected, { y: v }))}
          </div>
          {number(pt.gradient.spread, point.spread ?? 0.5, (v) => setPoint(selected, { spread: v }))}
          <ColorEditor
            key={selected}
            color={point.color}
            label={pt.gradient.point(selected + 1)}
            disabled={disabled}
            onPreview={(c) => onPreview?.(setPoint(selected, { color: c }))}
            onCommit={(c) => onCommit(setPoint(selected, { color: c }))}
            onCancel={onCancel}
          />
        </div>
      ) : null}
    </div>
  )
}
