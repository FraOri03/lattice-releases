import { memo, useId, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { formatInUnit, parseAngle, parseMeasure, trimNumber } from '@/lib/creative/services/measure'
import { fromUnit, SPATIAL_UNITS, toUnit, type SpatialUnit } from '@/lib/creative/services/rulers'
import { nudgeDistance, nudgeSetting, setNudgeSetting, subscribeNudge } from '@/lib/creative/shell/precision'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import type { FrameField } from '@/lib/creative/modes/trace/editor/transform'
import { runTraceCommand } from '@/lib/creative/modes/trace/editor/commands'
import { usePanelVersion } from './usePanelVersion'
import { useTraceText } from './useTraceText'

/**
 * The transform section (26.2) — every transform by number, from the
 * keyboard.
 *
 * X and Y are the reference point's position; W and H the size of the box
 * the frame is drawn from (geometric or visual, as chosen below); rotation
 * and shear the frame's angles. Each field shows the document's unit and
 * accepts what `measure.ts` accepts — `12`, `3mm`, `50%`, `10mm + 2`. Enter
 * or leaving the field applies it as one undoable step; Escape puts back what
 * it showed; the up and down arrows step it by the shared nudge distance
 * (a degree, for an angle), shift for ten.
 *
 * An entry the field cannot take is not applied and not thrown away: the
 * field keeps it, says it is invalid, and says why.
 */

const FIELD =
  'h-6 w-full min-w-0 rounded border border-bord bg-panel px-1.5 text-[11px] text-ink tabular-nums focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none aria-invalid:border-red-500'
const BUTTON =
  'flex h-6 min-w-6 cursor-pointer items-center justify-center gap-1 rounded-md px-1 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'
/** A field that keeps its own width beside another (FIELD fills its row). */
const FIELD_FIXED = FIELD.replace('w-full ', '')
/** The quick transforms' buttons, framed on the box they sit in (37.3). */
const BOX_BUTTON = `${BUTTON} border border-bord bg-panel`

export function MeasureField({
  label,
  longLabel,
  value,
  unit,
  kind,
  disabled,
  onCommit,
}: {
  label: string
  longLabel: string
  value: number
  unit: SpatialUnit
  kind: 'length' | 'angle'
  disabled?: boolean
  onCommit: (value: number) => boolean
}) {
  const { tt } = useTraceText()
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const shown = kind === 'angle' ? trimNumber(value, 2) : formatInUnit(value, unit, 3)
  const suffix = kind === 'angle' ? '°' : unit

  const commit = (text: string) => {
    const parsed = kind === 'angle' ? parseAngle(text) : parseMeasure(text, { unit, reference: value })
    if (!parsed.ok) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    setDraft(null)
    onCommit(parsed.value)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      commit(draft ?? shown)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setDraft(null)
      setInvalid(false)
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const sign = e.key === 'ArrowUp' ? 1 : -1
      const step = kind === 'angle' ? (e.shiftKey ? 15 : 1) : nudgeDistance(e.shiftKey)
      setDraft(null)
      setInvalid(false)
      onCommit(value + sign * step)
    }
  }

  return (
    <div className="flex min-w-0 items-center gap-1">
      <label htmlFor={id} className="w-4 flex-none text-[10px] text-muted" title={longLabel}>
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        spellCheck={false}
        autoComplete="off"
        disabled={disabled}
        aria-label={`${longLabel} (${suffix})`}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : undefined}
        className={FIELD}
        value={draft ?? shown}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          setDraft(e.currentTarget.value)
          setInvalid(false)
        }}
        onBlur={() => {
          if (draft !== null) commit(draft)
        }}
        onKeyDown={onKeyDown}
      />
      <span className="w-5 flex-none text-[10px] text-muted" aria-hidden>
        {suffix}
      </span>
      {invalid && (
        <span id={`${id}-error`} className="sr-only" role="alert">
          {tt.transform.invalid}
        </span>
      )}
    </div>
  )
}

/** The reference point: nine radio buttons in a 3×3 grid, arrow keys move between them. */
function ReferenceGrid({ editor, disabled }: { editor: TraceEditor; disabled: boolean }) {
  const { tt } = useTraceText()
  const ref = editor.preferences.reference
  const cells: { x: number; y: number }[] = []
  for (const y of [0, 0.5, 1]) for (const x of [0, 0.5, 1]) cells.push({ x, y })
  const move = (dx: number, dy: number) => {
    // read now, not at render: two quick presses must both count
    const at = editor.preferences.reference
    const x = Math.min(1, Math.max(0, at.x + dx * 0.5))
    const y = Math.min(1, Math.max(0, at.y + dy * 0.5))
    editor.setPreferences({ reference: { x, y } })
  }
  return (
    <div
      role="radiogroup"
      aria-label={tt.transform.reference}
      className="grid w-12 flex-none grid-cols-3 gap-0.5 rounded border border-bord bg-panel p-0.5"
      onKeyDown={(e) => {
        const d: Record<string, [number, number]> = {
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
          ArrowUp: [0, -1],
          ArrowDown: [0, 1],
        }
        const step = d[e.key]
        if (!step || disabled) return
        e.preventDefault()
        e.stopPropagation()
        move(step[0], step[1])
        // keep focus on the checked cell, the radio pattern's contract
        requestAnimationFrame(() =>
          (e.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus(),
        )
      }}
    >
      {cells.map((c) => {
        const checked = c.x === ref.x && c.y === ref.y
        const name = tt.transform.referencePoint(tt.transform.rows[c.y * 2], tt.transform.columns[c.x * 2])
        return (
          <button
            key={`${c.x}:${c.y}`}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={name}
            title={name}
            tabIndex={checked ? 0 : -1}
            disabled={disabled}
            onClick={() => editor.setPreferences({ reference: c })}
            className="flex h-3.5 cursor-pointer items-center justify-center focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            {/* filled when chosen, hollow when not: the state is the shape */}
            <span
              aria-hidden
              className={`block h-2 w-2 rounded-[1px] border border-ink ${checked ? 'bg-ink' : 'bg-transparent'}`}
            />
          </button>
        )
      })}
    </div>
  )
}

function NudgeField() {
  const { tt } = useTraceText()
  const id = useId()
  const setting = useSyncExternalStore(subscribeNudge, nudgeSetting)
  const [draft, setDraft] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const shown = trimNumber(setting.step, 3)
  const commit = () => {
    if (draft === null) return
    const parsed = parseMeasure(draft, { unit: setting.unit })
    if (!parsed.ok || parsed.value <= 0) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    setDraft(null)
    // kept in the unit it is shown in, so it reads back as typed
    setNudgeSetting({ ...setting, step: toUnit(parsed.value, setting.unit) })
  }
  return (
    <div className="flex items-end gap-1" title={tt.transform.nudgeHint}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <label htmlFor={id} className="text-[10px] text-muted">
        {tt.transform.nudge}
      </label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        className={`${FIELD} w-full`}
        value={draft ?? shown}
        aria-invalid={invalid || undefined}
        aria-description={tt.transform.nudgeHint}
        onChange={(e) => {
          setDraft(e.currentTarget.value)
          setInvalid(false)
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
          if (e.key === 'Escape') {
            setDraft(null)
            setInvalid(false)
          }
        }}
      />
      </div>
      <select
        aria-label={`${tt.transform.nudge} — ${tt.transform.unit}`}
        className={`${FIELD_FIXED} w-[68px] flex-none`}
        value={setting.unit}
        onChange={(e) => {
          const unit = e.currentTarget.value as SpatialUnit
          // the same length, now shown in the new unit
          setNudgeSetting({ ...setting, unit, step: toUnit(fromUnit(setting.step, setting.unit), unit) })
        }}
      >
        {SPATIAL_UNITS.map((u) => (
          <option key={u} value={u}>
            {u}
          </option>
        ))}
      </select>
    </div>
  )
}

export const TraceTransformPanel = memo(function TraceTransformPanel({
  editor,
  readOnly,
}: {
  editor: TraceEditor
  readOnly: boolean
}) {
  const { tt } = useTraceText()
  usePanelVersion(editor)
  const payload = editor.payload
  if (!payload) return null
  const unit = payload.settings.unit
  const r = editor.readout()
  const prefs = editor.preferences
  const set = (field: FrameField) => (v: number) => editor.setField(field, v)
  const run = (id: string) => () => runTraceCommand(editor, id)
  const none = !r

  return (
    <section aria-label={tt.transform.title} className="flex flex-col gap-2">
      <h3 className="pb-1 text-[10px] font-semibold tracking-wide text-ink uppercase">{tt.transform.title}</h3>
      {none ? (
        <p className="text-[11px] text-muted">{tt.transform.nothing}</p>
      ) : (
        <div className="flex gap-2">
          <ReferenceGrid editor={editor} disabled={readOnly} />
          <div className="grid min-w-0 flex-1 grid-cols-2 gap-x-2 gap-y-1">
            <MeasureField label={tt.transform.x} longLabel={tt.transform.xLong} value={r.x} unit={unit} kind="length" disabled={readOnly} onCommit={set('x')} />
            <MeasureField label={tt.transform.y} longLabel={tt.transform.yLong} value={r.y} unit={unit} kind="length" disabled={readOnly} onCommit={set('y')} />
            <MeasureField label={tt.transform.width} longLabel={tt.transform.widthLong} value={r.width} unit={unit} kind="length" disabled={readOnly} onCommit={set('width')} />
            <MeasureField label={tt.transform.height} longLabel={tt.transform.heightLong} value={r.height} unit={unit} kind="length" disabled={readOnly} onCommit={set('height')} />
            <MeasureField label="∠" longLabel={tt.transform.rotation} value={r.rotation} unit={unit} kind="angle" disabled={readOnly} onCommit={set('rotation')} />
            <MeasureField label="⧄" longLabel={tt.transform.shear} value={r.shear} unit={unit} kind="angle" disabled={readOnly} onCommit={set('shear')} />
          </div>
        </div>
      )}

      <label className="flex items-center gap-1.5 text-[11px] text-muted">
        <input
          type="checkbox"
          checked={prefs.proportional}
          disabled={readOnly}
          onChange={(e) => editor.setPreferences({ proportional: e.currentTarget.checked })}
        />
        {tt.transform.proportional}
      </label>

      {/* 37.3: the quick transforms and their reset in one box, the reset under the icons */}
      <div className="flex flex-col gap-0.5 rounded-md border border-bord bg-panel2" role="toolbar" aria-label={tt.transform.title}>
        <div className="flex items-center gap-0.5">
        <button type="button" className={BOX_BUTTON} disabled={readOnly || none} onClick={run('trace.transform.flipH')} aria-label={tt.transform.flipH} title={tt.transform.flipH}>
          <CreativeIcon id="trace.ui.flipH" size={14} />
        </button>
        <button type="button" className={BOX_BUTTON} disabled={readOnly || none} onClick={run('trace.transform.flipV')} aria-label={tt.transform.flipV} title={tt.transform.flipV}>
          <CreativeIcon id="trace.ui.flipV" size={14} />
        </button>
        <button type="button" className={BOX_BUTTON} disabled={readOnly || none} onClick={run('trace.transform.rotateCcw')} aria-label={tt.transform.rotateCcw} title={tt.transform.rotateCcw}>
          <CreativeIcon id="ui.rotate" size={13} className="-scale-x-100" />
        </button>
        <button type="button" className={BOX_BUTTON} disabled={readOnly || none} onClick={run('trace.transform.rotateCw')} aria-label={tt.transform.rotateCw} title={tt.transform.rotateCw}>
          <CreativeIcon id="ui.rotate" size={13} />
        </button>
        <button
          type="button"
          className={BOX_BUTTON}
          disabled={readOnly || none || !editor.transforms.length}
          onClick={run('trace.transform.again')}
          aria-label={tt.transform.again}
          title={tt.transform.again}
        >
          <CreativeIcon id="trace.ui.again" size={14} />
        </button>
        </div>
        <button type="button" className={`${BOX_BUTTON} w-full`} disabled={readOnly || none} onClick={run('trace.transform.reset')} title={tt.transform.reset}>
          {tt.transform.reset}
        </button>
      </div>

      <div className="flex items-center gap-1" role="group" aria-label={tt.transform.bounds} title={tt.transform.boundsHint}>
        <span className="flex-1 text-[10px] text-muted">{tt.transform.bounds}</span>
        <div className="flex rounded-md border border-bord bg-panel p-0.5">
          {(['geometric', 'visual'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={prefs.boundsMode === mode}
              onClick={() => editor.setPreferences({ boundsMode: mode })}
              className={`${BUTTON} ${prefs.boundsMode === mode ? 'bg-panel2 text-ink shadow-sm' : ''}`}
            >
              {mode === 'geometric' ? tt.transform.geometric : tt.transform.visual}
            </button>
          ))}
        </div>
      </div>

      <label className="flex items-center gap-1.5 text-[11px] text-muted">
        <input
          type="checkbox"
          checked={prefs.scaleStrokes}
          onChange={(e) => editor.setPreferences({ scaleStrokes: e.currentTarget.checked })}
        />
        {tt.transform.scaleStrokes}
      </label>
      <label className="flex items-center gap-1.5 text-[11px] text-muted">
        <input
          type="checkbox"
          checked={prefs.snapping}
          onChange={(e) => editor.setPreferences({ snapping: e.currentTarget.checked })}
        />
        {tt.transform.snapping}
      </label>

      {/* 37.3: a setting's name above it, the field the panel's width */}
      <div className="flex flex-col gap-0.5">
        <label htmlFor={`${editor.author}-unit`} className="text-[10px] text-muted">
          {tt.transform.unit}
        </label>
        <select
          id={`${editor.author}-unit`}
          className={`${FIELD} w-full`}
          value={unit}
          disabled={readOnly}
          onChange={(e) => editor.setSettings({ ...payload.settings, unit: e.currentTarget.value as SpatialUnit })}
        >
          {SPATIAL_UNITS.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
      </div>
      <NudgeField />
    </section>
  )
})
