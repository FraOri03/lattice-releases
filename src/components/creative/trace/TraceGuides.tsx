import { useId, useState, type ReactNode } from 'react'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import type { SnapTargets } from '@/lib/creative/modes/trace/editor/snap'
import { sortedArtboards } from '@/lib/creative/modes/trace/model/document'
import { DEFAULT_GRID, GUIDE_COLORS, type TraceGuide } from '@/lib/creative/modes/trace/model/types'
import { formatInUnit } from '@/lib/creative/services/measure'
import { MeasureField } from './TraceTransform'
import { usePanelVersion } from './usePanelVersion'
import { useTraceText } from './useTraceText'

/**
 * Guides, grid, rulers and snapping (26.10), in one panel: everything about
 * where things land.
 *
 * - **Guides** are placed here by number — a direction, a position in the
 *   document's unit counted from the rulers' origin, the document or an
 *   artboard — or from the selection; each can be moved, coloured, locked and
 *   deleted from its row. The ruler drag is the pointer's way; this is the
 *   keyboard's, with the same precision.
 * - **The grid** is the document's: square or isometric, its spacing and
 *   subdivisions one undoable step; showing it and snapping to it are the
 *   person's.
 * - **Snapping**: what snaps to what, the tolerance in screen pixels, smart
 *   guides — and the modifier that suspends it, said.
 *
 * As the v3 frame draws it (37.8): each section 8 px in, its rows 6 px apart;
 * the rulers' origin and the guide actions one to a row, the panel's width; the
 * grid's spacing and subdivisions a row each; *Snap to* named over its two
 * columns; the app's dark checkbox. What is chosen takes the panel's second fill
 * and ink, as everywhere since 37.5.
 */

const BUTTON =
  'flex h-6 cursor-pointer items-center justify-center gap-1 rounded-md border border-bord bg-panel px-1.5 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'
const FIELD =
  'h-6 min-w-0 rounded border border-bord bg-panel px-1.5 text-[11px] text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50'
const HEADING = 'text-[10px] font-semibold tracking-wide text-muted uppercase'
/** The one chosen: the panel's second fill and ink. */
const BUTTON_ON = BUTTON.replace('bg-panel', 'bg-panel2').replace('text-muted', 'text-ink')

function Check({ checked, disabled, onChange, children, title }: { checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; children: ReactNode; title?: string }) {
  return (
    <label className="flex items-center gap-1.5 text-[11px] text-ink" title={title}>
      <input type="checkbox" className="check" checked={checked} disabled={disabled} onChange={(e) => onChange(e.currentTarget.checked)} />
      {children}
    </label>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    // a group: the panel around it is the landmark, and may have the same name
    <div role="group" aria-labelledby={id} className="flex flex-col gap-1.5 p-2">
      <h3 id={id} className={HEADING}>
        {title}
      </h3>
      {children}
    </div>
  )
}

export function TraceGuidesPanel({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  const { tt } = useTraceText()
  usePanelVersion(editor)
  const payload = editor.payload
  if (!payload) return null
  const p = editor.preferences
  return (
    <div className="flex flex-col gap-2">
      <Section title={tt.rulers.title}>
        <Check checked={p.showRulers} onChange={(v) => editor.setPreferences({ showRulers: v })}>
          {tt.rulers.show}
        </Check>
        <RulerOrigin editor={editor} />
      </Section>
      <Guides editor={editor} readOnly={readOnly} />
      <Grid editor={editor} readOnly={readOnly} />
      <Snapping editor={editor} />
    </div>
  )
}

function RulerOrigin({ editor }: { editor: TraceEditor }) {
  const { tt } = useTraceText()
  const id = useId()
  return (
    // 37.8: the frame's two choices, one to a row, the document's origin first
    <div role="radiogroup" aria-labelledby={id} className="flex flex-col gap-1">
      <span id={id} className="text-[10px] text-muted">
        {tt.rulers.origin}
      </span>
      {(['document', 'artboard'] as const).map((o) => (
        <button
          key={o}
          type="button"
          role="radio"
          aria-checked={editor.preferences.rulerOrigin === o}
          className={`${editor.preferences.rulerOrigin === o ? `${BUTTON_ON} font-semibold` : BUTTON} w-full`}
          onClick={() => editor.setPreferences({ rulerOrigin: o })}
        >
          {o === 'artboard' ? tt.rulers.artboard : tt.rulers.document}
        </button>
      ))}
    </div>
  )
}

function guideLabel(tt: ReturnType<typeof useTraceText>['tt'], g: TraceGuide, at: string): string {
  return tt.guides.label(g.axis === 'x', at)
}

function Guides({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  const { tt } = useTraceText()
  const id = useId()
  const t = tt.guides
  const payload = editor.payload!
  const unit = payload.settings.unit
  const origin = editor.rulerOrigin()
  const [axis, setAxis] = useState<'x' | 'y'>('x')
  const [on, setOn] = useState<string>('')
  const [at, setAt] = useState(0)
  const guides = payload.guides ?? []
  const boards = sortedArtboards(payload.artboards)
  const p = editor.preferences
  return (
    <Section title={t.title}>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <Check checked={p.showGuides} onChange={(v) => editor.setPreferences({ showGuides: v })}>
          {t.show}
        </Check>
        <Check checked={p.lockGuides} onChange={(v) => editor.setPreferences({ lockGuides: v })}>
          {t.lock}
        </Check>
      </div>
      <fieldset className="flex flex-col gap-1" disabled={readOnly}>
        <legend className="text-[10px] text-muted">{t.add}</legend>
        <div role="radiogroup" aria-label={t.direction} className="flex gap-1">
          {(['x', 'y'] as const).map((a) => (
            <button key={a} type="button" role="radio" aria-checked={axis === a} className={axis === a ? BUTTON_ON : BUTTON} onClick={() => setAxis(a)}>
              {a === 'x' ? t.vertical : t.horizontal}
            </button>
          ))}
        </div>
        <MeasureField label={t.position[0]} longLabel={t.position} value={at} unit={unit} kind="length" onCommit={(v) => (setAt(v), true)} />
        {/* its name in the position's 16 px column, so the two fields start together */}
        <div className="flex min-w-0 items-center gap-1">
          <label htmlFor={`${id}-on`} className="w-4 flex-none text-[10px] text-muted">
            {t.on}
          </label>
          <select id={`${id}-on`} className={`${FIELD} flex-1`} value={on} onChange={(e) => setOn(e.currentTarget.value)}>
            <option value="">{t.wholeDocument}</option>
            {boards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
        {/* 37.8: one to a row, the panel's width; adding is the one in bold */}
        <div className="flex flex-col gap-1">
          <button type="button" className={`${BUTTON} w-full font-semibold`} onClick={() => editor.addGuide(axis, at + (axis === 'x' ? origin.x : origin.y), on || null)}>
            {t.add}
          </button>
          <button type="button" className={`${BUTTON} w-full`} disabled={!editor.selection.objects.length} onClick={() => editor.guidesFromSelection()}>
            {t.fromSelection}
          </button>
          <button type="button" className={`${BUTTON} w-full`} disabled={!guides.length} onClick={() => editor.deleteGuides('all')}>
            {t.clear}
          </button>
        </div>
      </fieldset>
      {guides.length ? (
        <ul className="flex flex-col gap-1" aria-label={t.title}>
          {guides.map((g) => {
            const shown = formatInUnit(g.at - (g.axis === 'x' ? origin.x : origin.y), unit, 2)
            const label = guideLabel(tt, g, `${shown} ${unit}`)
            return (
              <li key={g.id} className={`flex items-center gap-1 rounded px-1 ${g.id === editor.selectedGuide ? 'bg-panel2' : ''}`}>
                <span className="w-3 flex-none text-[10px] text-muted" aria-hidden>
                  {g.axis === 'x' ? '│' : '─'}
                </span>
                <div className="min-w-0 flex-1">
                  <MeasureField
                    label=""
                    longLabel={t.moveLabel(label)}
                    value={g.at - (g.axis === 'x' ? origin.x : origin.y)}
                    unit={unit}
                    kind="length"
                    disabled={readOnly || g.locked}
                    onCommit={(v) => editor.setGuide(g.id, { at: v + (g.axis === 'x' ? origin.x : origin.y) })}
                  />
                </div>
                <select aria-label={t.colorLabel(label)} className={`${FIELD} w-16`} disabled={readOnly} value={g.color} onChange={(e) => editor.setGuide(g.id, { color: e.currentTarget.value })}>
                  {GUIDE_COLORS.map((c, i) => (
                    <option key={c} value={c}>
                      {t.colors[i]}
                    </option>
                  ))}
                </select>
                <input type="checkbox" className="check" aria-label={t.lockLabel(label)} title={t.locked} disabled={readOnly} checked={g.locked} onChange={(e) => editor.setGuide(g.id, { locked: e.currentTarget.checked })} />
                {/* a locked guide is not deleted either: unlock it first, as on the canvas */}
                <button type="button" className={BUTTON} aria-label={t.removeLabel(label)} title={g.locked ? t.locked : t.remove} disabled={readOnly || g.locked} onClick={() => editor.deleteGuides([g.id])}>
                  ×
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="text-[10px] text-muted">{t.none}</p>
      )}
    </Section>
  )
}

function Grid({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  const { tt } = useTraceText()
  const id = useId()
  const t = tt.grid
  const payload = editor.payload!
  const grid = payload.settings.grid ?? DEFAULT_GRID
  const unit = payload.settings.unit
  const p = editor.preferences
  const set = (change: Partial<typeof grid>) => editor.setSettings({ ...payload.settings, grid: { ...grid, ...change } })
  return (
    <Section title={t.title}>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <Check checked={p.showGrid} onChange={(v) => editor.setPreferences({ showGrid: v })}>
          {t.show}
        </Check>
        <Check checked={p.snapTargets.grid} onChange={(v) => editor.setPreferences({ snapTargets: { ...p.snapTargets, grid: v } })}>
          {t.snap}
        </Check>
      </div>
      <div role="radiogroup" aria-labelledby={`${id}-k`} className="flex items-center gap-1">
        <span id={`${id}-k`} className="w-8 flex-none text-[10px] text-muted">
          {t.kind}
        </span>
        {(['rect', 'iso'] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={grid.kind === k} disabled={readOnly} className={grid.kind === k ? BUTTON_ON : BUTTON} onClick={() => set({ kind: k })}>
            {k === 'rect' ? t.rect : t.iso}
          </button>
        ))}
      </div>
      {/* 37.8: the spacing and the subdivisions a row each, the spacing half the panel wide */}
      <div className="w-1/2 min-w-0">
        <MeasureField label={t.spacing[0]} longLabel={t.spacing} value={grid.spacing} unit={unit} kind="length" disabled={readOnly} onCommit={(v) => v > 0 && set({ spacing: v })} />
      </div>
      <div className="flex items-center gap-1">
        <label htmlFor={`${id}-sub`} className="w-19 flex-none text-[10px] text-muted">
          {t.subdivisions}
        </label>
        <input
          id={`${id}-sub`}
          type="number"
          min={1}
          max={32}
          className={`${FIELD} w-12`}
          disabled={readOnly || grid.kind === 'iso'}
          value={grid.subdivisions}
          onChange={(e) => {
            const n = Math.round(Number(e.currentTarget.value))
            if (n >= 1 && n <= 32) set({ subdivisions: n })
          }}
        />
      </div>
    </Section>
  )
}

function Snapping({ editor }: { editor: TraceEditor }) {
  const { tt } = useTraceText()
  const id = useId()
  const t = tt.snapping
  const p = editor.preferences
  const targets = Object.keys(t.targets) as (keyof SnapTargets)[]
  return (
    <Section title={t.title}>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <Check checked={p.snapping} onChange={(v) => editor.setPreferences({ snapping: v })}>
          {tt.snap.toggle}
        </Check>
        <Check checked={p.smartGuides} title={t.smartGuidesHint} onChange={(v) => editor.setPreferences({ smartGuides: v })}>
          {t.smartGuides}
        </Check>
      </div>
      {/* 37.8: named, as the frame names it, over its two columns */}
      <fieldset disabled={!p.snapping}>
        <legend className="mb-1 text-[10px] text-muted">{t.snapTo}</legend>
        <div className="grid grid-cols-2 gap-x-2.5 gap-y-1">
          {targets.map((k) => (
            <Check key={k} checked={k === 'pixel' ? p.pixelGrid || p.snapTargets.pixel : p.snapTargets[k]} onChange={(v) => editor.setPreferences(k === 'pixel' ? { pixelGrid: v, snapTargets: { ...p.snapTargets, pixel: v } } : { snapTargets: { ...p.snapTargets, [k]: v } })}>
              {t.targets[k]}
            </Check>
          ))}
        </div>
      </fieldset>
      <div className="flex items-center gap-1.5">
        <label htmlFor={`${id}-tol`} className="w-15 flex-none text-[10px] text-muted">
          {t.tolerance}
        </label>
        <input
          id={`${id}-tol`}
          type="range"
          min={2}
          max={20}
          step={1}
          value={p.snapTolerance}
          aria-valuetext={t.pixels(p.snapTolerance)}
          onChange={(e) => editor.setPreferences({ snapTolerance: Number(e.currentTarget.value) })}
        />
        <span className="text-[10px] text-muted tabular-nums">{t.pixels(p.snapTolerance)}</span>
      </div>
      <p className="text-[10px] leading-snug text-muted">{t.suspend}</p>
    </Section>
  )
}
