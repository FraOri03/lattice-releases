import { useId, useState } from 'react'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { ARTBOARD_PRESETS } from '@/lib/creative/modes/trace/editor/artboards'
import { sortedArtboards } from '@/lib/creative/modes/trace/model/document'
import type { Artboard } from '@/lib/creative/modes/trace/model/types'
import { formatInUnit } from '@/lib/creative/services/measure'
import { MeasureField } from './TraceTransform'
import { usePanelVersion } from './usePanelVersion'
import { useTraceText } from './useTraceText'
import { BleedFields } from '../BleedFields'
import { POINTS_PER_MM } from '@/lib/creative/services/bleed'
import { runTraceCommand } from '@/lib/creative/modes/trace/editor/commands'

/**
 * The Artboards panel (26.10): every artboard in export order — the active
 * one marked in words — and for the active one its name, position and size,
 * bleed and slug, fitting, duplicating, reordering and deleting; and new
 * artboards from presets. Each change one step. The Artboard tool does the
 * same on the canvas; this is where it is done by number and keyboard.
 */

const BUTTON =
  'flex h-6 cursor-pointer items-center justify-center gap-1 rounded-md border border-bord bg-panel px-1.5 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'
const FIELD =
  'h-6 min-w-0 rounded border border-bord bg-panel px-1.5 text-[11px] text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50'
const HEADING = 'text-[10px] font-semibold tracking-wide text-muted uppercase'

export function TraceArtboardsPanel({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  const { tt } = useTraceText()
  usePanelVersion(editor)
  const id = useId()
  const [preset, setPreset] = useState(ARTBOARD_PRESETS[0].id)
  const payload = editor.payload
  if (!payload) return null
  const t = tt.artboards
  const list = sortedArtboards(payload.artboards)
  const active = editor.activeArtboard
  const unit = payload.settings.unit
  const create = () => {
    const p = ARTBOARD_PRESETS.find((x) => x.id === preset)!
    const right = Math.max(...payload.artboards.map((a) => a.x + a.width), 0)
    const top = list[0]?.y ?? 0
    editor.newArtboard({ x: right + Math.max(20, Math.round(p.width * 0.05)), y: top, width: p.width, height: p.height })
  }
  return (
    <div className="flex flex-col gap-2">
      <div role="group" aria-labelledby={`${id}-list`} className="flex flex-col gap-1">
        <h3 id={`${id}-list`} className={HEADING}>
          {t.count(list.length)}
        </h3>
        <ol className="flex flex-col gap-0.5">
          {list.map((a, i) => (
            <li key={a.id}>
              <button
                type="button"
                aria-pressed={a.id === active?.id}
                aria-label={`${i + 1}. ${a.name}, ${t.size(formatInUnit(a.width, unit, 2), formatInUnit(a.height, unit, 2))} ${unit}${a.id === active?.id ? `, ${t.active}` : ''}`}
                title={t.workOn(a.name)}
                // the active artboard is filled (37.2), its number and size in the same colour as its name
                className={`flex h-7 w-full items-center gap-1.5 rounded px-1.5 text-left text-[11px] focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
                  a.id === active?.id ? 'bg-[var(--active-fill)] font-medium text-[var(--on-active-fill)]' : 'text-ink hover:bg-panel2'
                }`}
                onClick={() => editor.setActiveArtboard(a.id)}
              >
                <span className={`w-4 text-[10px] tabular-nums ${a.id === active?.id ? '' : 'text-muted'}`}>{i + 1}</span>
                <span className="min-w-0 flex-1 truncate">{a.name}</span>
                <span className={`text-[10px] tabular-nums ${a.id === active?.id ? '' : 'text-muted'}`}>{t.size(formatInUnit(a.width, unit, 0), formatInUnit(a.height, unit, 0))}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>

      <div role="group" aria-labelledby={`${id}-new`} className="flex flex-col gap-1">
        <h3 id={`${id}-new`} className={HEADING}>
          {t.create}
        </h3>
        <div className="flex items-center gap-1">
          <label htmlFor={`${id}-preset`} className="sr-only">
            {t.preset}
          </label>
          <select id={`${id}-preset`} className={`${FIELD} flex-1`} disabled={readOnly} value={preset} onChange={(e) => setPreset(e.currentTarget.value)}>
            {ARTBOARD_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {t.presets[p.id] ?? p.id}
              </option>
            ))}
          </select>
          <button type="button" className={BUTTON} disabled={readOnly} title={t.createHint} onClick={create}>
            {t.create}
          </button>
        </div>
      </div>

      {active ? <ActiveArtboard editor={editor} readOnly={readOnly} board={active} count={list.length} index={list.findIndex((a) => a.id === active.id)} /> : null}
    </div>
  )
}

function ActiveArtboard({ editor, readOnly, board, count, index }: { editor: TraceEditor; readOnly: boolean; board: Artboard; count: number; index: number }) {
  const { tt } = useTraceText()
  const id = useId()
  const t = tt.artboards
  const unit = editor.payload!.settings.unit
  const [name, setName] = useState<string | null>(null)
  const margins = (key: 'bleed' | 'slug') => board[key] ?? [0, 0, 0, 0]
  const setMargin = (key: 'bleed' | 'slug', side: number, value: number) => {
    const next = [...margins(key)] as [number, number, number, number]
    next[side] = Math.max(0, value)
    return editor.setArtboard(board.id, { [key]: next })
  }
  return (
    <div role="group" aria-labelledby={`${id}-t`} className="flex flex-col gap-1.5">
      <h3 id={`${id}-t`} className={HEADING}>
        {board.name}
      </h3>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-n`} className="text-[10px] text-muted">
          {t.name}
        </label>
        <input
          id={`${id}-n`}
          type="text"
          className={FIELD}
          disabled={readOnly}
          value={name ?? board.name}
          onChange={(e) => setName(e.currentTarget.value)}
          onBlur={() => {
            if (name !== null) editor.renameArtboardTo(board.id, name)
            setName(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur()
            if (e.key === 'Escape') setName(null)
          }}
        />
      </div>
      <div className="grid grid-cols-2 gap-1">
        <MeasureField label={t.x} longLabel={t.x} value={board.x} unit={unit} kind="length" disabled={readOnly} onCommit={(v) => editor.setArtboard(board.id, { x: v })} />
        <MeasureField label={t.y} longLabel={t.y} value={board.y} unit={unit} kind="length" disabled={readOnly} onCommit={(v) => editor.setArtboard(board.id, { y: v })} />
        <MeasureField label={t.width[0]} longLabel={t.width} value={board.width} unit={unit} kind="length" disabled={readOnly} onCommit={(v) => v >= 1 && editor.setArtboard(board.id, { width: v })} />
        <MeasureField label={t.height[0]} longLabel={t.height} value={board.height} unit={unit} kind="length" disabled={readOnly} onCommit={(v) => v >= 1 && editor.setArtboard(board.id, { height: v })} />
      </div>
      {/* the bleed — pagina al vivo — in the Core's control; the document's, for every artboard, is in Document Setup */}
      <BleedFields key={board.id} label={t.bleed} value={margins('bleed')} unitsPerMm={POINTS_PER_MM} disabled={readOnly} onChange={(bleed) => editor.setArtboard(board.id, { bleed: [bleed[0], bleed[1], bleed[2], bleed[3]] })} />
      <button type="button" className={BUTTON} disabled={readOnly} onClick={() => runTraceCommand(editor, 'trace.document.setup')}>
        {tt.docSetup.title}…
      </button>
      <fieldset className="flex flex-col gap-1">
        <legend className="text-[10px] text-muted">{t.slug}</legend>
        <div className="grid grid-cols-4 gap-1">
          {t.sides.map((side, i) => (
            <MeasureField key={side} label={side[0]} longLabel={`${t.slug} — ${side}`} value={margins('slug')[i]} unit={unit} kind="length" disabled={readOnly} onCommit={(v) => setMargin('slug', i, v)} />
          ))}
        </div>
      </fieldset>
      <label className="flex items-center gap-1.5 text-[11px] text-ink">
        <input type="checkbox" disabled={readOnly} checked={editor.preferences.moveArtwork} onChange={(e) => editor.setPreferences({ moveArtwork: e.currentTarget.checked })} />
        {t.moveArtwork}
      </label>
      {/* one action a row, the panel's width (37.2) */}
      <div className="flex flex-col gap-1 [&>button]:w-full">
        <button type="button" className={BUTTON} disabled={readOnly} onClick={() => editor.fitArtboardTo(board.id, 'artwork')}>
          {t.fitArtwork}
        </button>
        <button type="button" className={BUTTON} disabled={readOnly || !editor.selection.objects.length} onClick={() => editor.fitArtboardTo(board.id, 'selection')}>
          {t.fitSelection}
        </button>
        <button type="button" className={BUTTON} disabled={readOnly} onClick={() => editor.duplicateArtboardById(board.id, editor.preferences.moveArtwork)}>
          {t.duplicate}
        </button>
        <button type="button" className={BUTTON} disabled={readOnly || index <= 0} onClick={() => editor.reorderArtboardBy(board.id, -1)}>
          {t.earlier}
        </button>
        <button type="button" className={BUTTON} disabled={readOnly || index >= count - 1} onClick={() => editor.reorderArtboardBy(board.id, 1)}>
          {t.later}
        </button>
        <button type="button" className={BUTTON} disabled={readOnly || count <= 1} title={count <= 1 ? t.lastOne : undefined} onClick={() => editor.deleteArtboardsById([board.id])}>
          {t.remove}
        </button>
      </div>
      {count <= 1 ? <p className="text-[10px] text-muted">{t.lastOne}</p> : null}
    </div>
  )
}
