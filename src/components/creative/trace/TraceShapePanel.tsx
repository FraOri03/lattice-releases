import { memo, useId, useState, type ReactNode } from 'react'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { runTraceCommand } from '@/lib/creative/modes/trace/editor/commands'
import { setShapeParams } from '@/lib/creative/modes/trace/editor/shapeTools'
import {
  PATHFINDER_OPS,
  pathfinderPreview,
  setCompoundOp,
  sources,
  type PathfinderOp,
} from '@/lib/creative/modes/trace/editor/pathfinder'
import { BOOLEAN_OPS, type BooleanOp } from '@/lib/creative/modes/trace/geometry/boolean'
import type { ShapeParams } from '@/lib/creative/modes/trace/geometry/shapes'
import { MeasureField } from './TraceTransform'
import { usePanelVersion } from './usePanelVersion'
import { useTraceText } from './useTraceText'

/**
 * The shape, path and Pathfinder sections of the Properties panel (26.4).
 *
 * A live shape's parameters are numbers here and handles on the canvas, and
 * both write the same values through `setShapeParams`. The fill rule of a
 * path is always shown, with what it means, because it decides where a
 * compound path has holes. A compound shape shows which operation it paints
 * and can be expanded. The Pathfinder's buttons show the result on the canvas
 * while they are hovered or focused, before anything is changed.
 */

const BUTTON =
  'flex h-6 cursor-pointer items-center justify-center rounded-md border border-bord bg-panel px-1.5 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'

function CountField({
  label,
  value,
  min,
  max,
  disabled,
  onCommit,
}: {
  label: string
  value: number
  min: number
  max: number
  disabled?: boolean
  onCommit: (v: number) => void
}) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const n = Math.round(Number(draft.replace(',', '.')))
    if (Number.isFinite(n)) onCommit(Math.max(min, Math.min(max, n)))
    setDraft(null)
  }
  return (
    <div className="flex items-center gap-1">
      <label htmlFor={id} className="flex-1 text-[10px] text-muted">
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        disabled={disabled}
        className="h-6 w-12 rounded border border-bord bg-panel px-1.5 text-[11px] text-ink tabular-nums focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        value={draft ?? String(value)}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
          if (e.key === 'Escape') setDraft(null)
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            onCommit(Math.max(min, Math.min(max, value + (e.key === 'ArrowUp' ? 1 : -1))))
          }
        }}
      />
    </div>
  )
}

function ShapeFields({ editor, id, shape, readOnly }: { editor: TraceEditor; id: string; shape: ShapeParams; readOnly: boolean }) {
  const { tt } = useTraceText()
  const payload = editor.payload!
  const unit = payload.settings.unit
  const set = (next: ShapeParams) => editor.applyEdit(setShapeParams(payload, id, next), tt.history.shapeParams)
  const len = (label: string, value: number, apply: (v: number) => ShapeParams) => (
    <MeasureField label="" longLabel={label} value={value} unit={unit} kind="length" disabled={readOnly} onCommit={(v) => (set(apply(v)), true)} />
  )
  const ang = (label: string, value: number, apply: (v: number) => ShapeParams) => (
    <MeasureField label="" longLabel={label} value={value} unit={unit} kind="angle" disabled={readOnly} onCommit={(v) => (set(apply(v)), true)} />
  )
  const row = (label: string, field: ReactNode) => (
    <div className="grid grid-cols-[1fr_7rem] items-center gap-1">
      <span className="text-[10px] text-muted">{label}</span>
      {field}
    </div>
  )
  switch (shape.kind) {
    case 'rect': {
      const same = shape.radii.every((r) => r === shape.radii[0])
      return (
        <>
          {row(tt.shape.width, len(tt.shape.width, shape.width, (v) => ({ ...shape, width: Math.max(0, v) })))}
          {row(tt.shape.height, len(tt.shape.height, shape.height, (v) => ({ ...shape, height: Math.max(0, v) })))}
          {same
            ? row(tt.shape.linkRadii, len(tt.shape.linkRadii, shape.radii[0], (v) => ({ ...shape, radii: [v, v, v, v] })))
            : null}
          {shape.radii.map((r, i) =>
            <div key={i}>
              {row(
                tt.shape.radii[i],
                len(tt.shape.radii[i], r, (v) => {
                  const radii = [...shape.radii] as [number, number, number, number]
                  radii[i] = Math.max(0, v)
                  return { ...shape, radii }
                }),
              )}
            </div>,
          )}
        </>
      )
    }
    case 'ellipse':
      return (
        <>
          {row(tt.shape.rx, len(tt.shape.rx, shape.rx, (v) => ({ ...shape, rx: Math.max(0, v) })))}
          {row(tt.shape.ry, len(tt.shape.ry, shape.ry, (v) => ({ ...shape, ry: Math.max(0, v) })))}
          {row(tt.shape.start, ang(tt.shape.start, shape.start, (v) => ({ ...shape, start: v })))}
          {row(tt.shape.sweep, ang(tt.shape.sweep, shape.sweep, (v) => ({ ...shape, sweep: Math.max(0.1, Math.min(360, v)) })))}
          {row(
            tt.shape.closure,
            <select
              aria-label={tt.shape.closure}
              disabled={readOnly || shape.sweep >= 360}
              className="h-6 rounded border border-bord bg-panel px-1 text-[11px] text-ink"
              value={shape.closure}
              onChange={(e) => set({ ...shape, closure: e.currentTarget.value as typeof shape.closure })}
            >
              <option value="pie">{tt.shape.pie}</option>
              <option value="chord">{tt.shape.chord}</option>
              <option value="open">{tt.shape.open}</option>
            </select>,
          )}
        </>
      )
    case 'polygon':
      return (
        <>
          {row(tt.shape.radius, len(tt.shape.radius, shape.radius, (v) => ({ ...shape, radius: Math.max(0, v) })))}
          <CountField label={tt.shape.sides} value={shape.sides} min={3} max={100} disabled={readOnly} onCommit={(v) => set({ ...shape, sides: v })} />
        </>
      )
    case 'star':
      return (
        <>
          {row(tt.shape.outer, len(tt.shape.outer, shape.outer, (v) => ({ ...shape, outer: Math.max(0, v) })))}
          {row(tt.shape.inner, len(tt.shape.inner, shape.inner, (v) => ({ ...shape, inner: Math.max(0, v) })))}
          <CountField label={tt.shape.points} value={shape.points} min={2} max={100} disabled={readOnly} onCommit={(v) => set({ ...shape, points: v })} />
        </>
      )
    case 'line':
      return (
        <>
          {row(tt.shape.x1, len(tt.shape.x1, shape.x1, (v) => ({ ...shape, x1: v })))}
          {row(tt.shape.y1, len(tt.shape.y1, shape.y1, (v) => ({ ...shape, y1: v })))}
          {row(tt.shape.x2, len(tt.shape.x2, shape.x2, (v) => ({ ...shape, x2: v })))}
          {row(tt.shape.y2, len(tt.shape.y2, shape.y2, (v) => ({ ...shape, y2: v })))}
        </>
      )
    case 'spiral':
      return (
        <>
          {row(tt.shape.radius, len(tt.shape.radius, shape.radius, (v) => ({ ...shape, radius: Math.max(0, v) })))}
          <CountField label={tt.shape.segments} value={shape.segments} min={1} max={200} disabled={readOnly} onCommit={(v) => set({ ...shape, segments: v })} />
          <CountField
            label={`${tt.shape.decay} (%)`}
            value={Math.round(shape.decay * 100)}
            min={5}
            max={99}
            disabled={readOnly}
            onCommit={(v) => set({ ...shape, decay: v / 100 })}
          />
          <label className="flex items-center gap-1.5 text-[11px] text-muted">
            <input type="checkbox" checked={shape.clockwise} disabled={readOnly} onChange={(e) => set({ ...shape, clockwise: e.currentTarget.checked })} />
            {tt.shape.clockwise}
          </label>
        </>
      )
  }
}

export const TraceShapePanel = memo(function TraceShapePanel({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  const { tt } = useTraceText()
  usePanelVersion(editor)
  const payload = editor.payload
  if (!payload) return null
  const sel = editor.selection
  const single = sel.objects.length === 1 ? payload.tree.objects[sel.objects[0]] : undefined
  const paths = sel.objects.map((id) => payload.tree.objects[id]).filter((o) => o?.domain.type === 'trace.path')
  const rules = new Set(paths.map((o) => (o.domain.type === 'trace.path' ? o.domain.fillRule : 'nonzero')))
  const rule = rules.size === 1 ? [...rules][0] : null
  const operands = sources(payload, sel).length
  const run = (id: string) => () => runTraceCommand(editor, id)
  // the result a Pathfinder button would give, shown while it is hovered or focused
  const preview = (op: PathfinderOp) => () => editor.setResultPreview(pathfinderPreview(payload, sel, op))
  const clear = () => editor.setResultPreview(null)

  return (
    <div className="flex flex-col gap-2">
      {single?.domain.type === 'trace.path' && single.domain.shape && (
        <section aria-label={tt.shape.title} className="flex flex-col gap-1">
          <h3 className="pb-1 text-[10px] font-semibold tracking-wide text-ink uppercase">
            {tt.shape.title} · {tt.shape.names[single.domain.shape.kind]}
          </h3>
          <ShapeFields editor={editor} id={single.id} shape={single.domain.shape} readOnly={readOnly} />
          <button type="button" className={BUTTON} disabled={readOnly} onClick={run('trace.expand')} title={tt.shape.expandHint}>
            {tt.shape.expand}
          </button>
        </section>
      )}

      {single?.domain.type === 'trace.group' && single.domain.boolean && (
        <section aria-label={tt.pathfinder.compoundShape} className="flex flex-col gap-1">
          <label className="flex items-center gap-1 text-[10px] text-muted">
            <span className="flex-1">{tt.pathfinder.compoundOp}</span>
            <select
              className="h-6 rounded border border-bord bg-panel px-1 text-[11px] text-ink"
              disabled={readOnly}
              value={single.domain.boolean}
              onChange={(e) => editor.applyEdit(setCompoundOp(payload, single.id, e.currentTarget.value as BooleanOp), tt.history.compoundShape)}
            >
              {BOOLEAN_OPS.map((op) => (
                <option key={op} value={op}>
                  {tt.pathfinder.ops[op]}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className={BUTTON} disabled={readOnly} onClick={run('trace.expand')}>
            {tt.shape.expand}
          </button>
        </section>
      )}

      {paths.length > 0 && (
        <div role="group" aria-label={tt.pathfinder.fillRule} title={tt.pathfinder.fillRuleHint} className="flex items-center gap-1">
          <span className="flex-1 text-[10px] text-muted">{tt.pathfinder.fillRule}</span>
          {(['nonzero', 'evenodd'] as const).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={rule === r}
              disabled={readOnly}
              onClick={run(`trace.fillRule.${r}`)}
              className={`${BUTTON} ${rule === r ? 'bg-panel2 text-ink' : ''}`}
            >
              {r === 'nonzero' ? tt.pathfinder.nonzero : tt.pathfinder.evenodd}
            </button>
          ))}
        </div>
      )}

      <section aria-label={tt.pathfinder.title} className="flex flex-col gap-1">
        <h3 className="pb-1 text-[10px] font-semibold tracking-wide text-ink uppercase">{tt.pathfinder.title}</h3>
        {operands < 2 && <p className="text-[10px] text-muted">{tt.pathfinder.needsTwo}</p>}
        <div className="grid grid-cols-2 gap-1" role="group" aria-label={tt.pathfinder.shapeModes}>
          {PATHFINDER_OPS.map((op) => (
            <button
              key={op}
              type="button"
              className={BUTTON}
              disabled={readOnly || operands < (op === 'divide' || op === 'outline' ? 1 : 2)}
              onClick={() => {
                clear()
                runTraceCommand(editor, `trace.pathfinder.${op}`)
              }}
              onPointerEnter={preview(op)}
              onPointerLeave={clear}
              onFocus={preview(op)}
              onBlur={clear}
              aria-description={tt.pathfinder.preview}
            >
              {tt.pathfinder.ops[op]}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-1">
          {BOOLEAN_OPS.map((op) => (
            <button
              key={op}
              type="button"
              className={BUTTON}
              disabled={readOnly || operands < 2}
              onClick={run(`trace.compoundShape.${op}`)}
              title={tt.pathfinder.compoundShapeHint}
            >
              {tt.pathfinder.compoundShape}: {tt.pathfinder.ops[op]}
            </button>
          ))}
          <button type="button" className={BUTTON} disabled={readOnly || paths.length < 2} onClick={run('trace.compoundPath.make')}>
            {tt.pathfinder.compoundPath}
          </button>
          <button type="button" className={BUTTON} disabled={readOnly || !paths.length} onClick={run('trace.compoundPath.release')}>
            {tt.pathfinder.releaseCompound}
          </button>
        </div>
        <div className="flex items-center gap-1">
          <div className="flex-1">
            <MeasureField
              label=""
              longLabel={tt.pathfinder.offsetDistance}
              value={editor.preferences.offsetDistance}
              unit={payload.settings.unit}
              kind="length"
              disabled={readOnly}
              onCommit={(v) => (editor.setPreferences({ offsetDistance: v }), true)}
            />
          </div>
          <select
            aria-label={tt.pathfinder.join}
            className="h-6 rounded border border-bord bg-panel px-1 text-[11px] text-ink"
            value={editor.preferences.offsetJoin}
            disabled={readOnly}
            onChange={(e) => editor.setPreferences({ offsetJoin: e.currentTarget.value as 'miter' | 'round' | 'bevel' })}
          >
            <option value="miter">{tt.pathfinder.miter}</option>
            <option value="round">{tt.pathfinder.round}</option>
            <option value="bevel">{tt.pathfinder.bevel}</option>
          </select>
        </div>
        <div className="grid grid-cols-2 gap-1">
          <button type="button" className={BUTTON} disabled={readOnly || operands < 1} onClick={run('trace.offsetPath')}>
            {tt.pathfinder.offset}
          </button>
          <button type="button" className={BUTTON} disabled={readOnly || operands < 1} onClick={run('trace.outlineStroke')}>
            {tt.pathfinder.outlineStroke}
          </button>
        </div>
      </section>
    </div>
  )
})
