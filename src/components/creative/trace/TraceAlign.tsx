import { memo, useId, useState } from 'react'
import type { MenuEntry } from '@/components/ui/ContextMenu'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { gate } from '@/lib/creative/shell/commandGate'
import type { WorkMode } from '@/lib/creative/shell/workMode'
import { formatInUnit, parseMeasure } from '@/lib/creative/services/measure'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { ALIGN_EDGES, type AlignEdge, type AlignTo } from '@/lib/creative/modes/trace/editor/align'
import type { TraceCatalog } from '@/lib/creative/modes/trace/i18n/messages'
import { runTraceCommand } from '@/lib/creative/modes/trace/editor/commands'
import { usePanelVersion } from './usePanelVersion'
import { useTraceText } from './useTraceText'

/**
 * Align and distribute (26.10), as Illustrator's Align panel (36.21): icon
 * buttons, one click each, in four groups — align objects, distribute
 * objects, distribute spacing, align to. A panel of its own in the catalogue
 * and the Essentials workspace, and the same controls, compact, at the top of
 * the Properties panel. Every button runs the command the context bar's Align
 * menu runs, so the work mode's gate and one undo step are the same for both.
 */

const ICON =
  'flex h-7 w-7 flex-none cursor-pointer items-center justify-center rounded text-ink hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent'
const FIELD =
  'h-6 w-[4.5rem] min-w-0 rounded border border-bord bg-panel px-1.5 text-[11px] text-ink tabular-nums focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none aria-invalid:border-red-500 disabled:opacity-50'

const TO: readonly AlignTo[] = ['selection', 'key', 'artboard']
const TO_ICON: Record<AlignTo, string> = { selection: 'trace.alignTo.selection', key: 'trace.alignTo.key', artboard: 'trace.alignTo.artboard' }

/** Illustrator's order: the three horizontal, centred on both, the three vertical. */
const ALIGN_ROW: readonly (AlignEdge | 'center')[] = ['left', 'hcenter', 'right', 'center', 'top', 'vcenter', 'bottom']
/** Vertical first, as Illustrator lays them: top, centres, bottom; then left, centres, right. */
const DISTRIBUTE_ROW = ['top', 'vcenter', 'bottom', 'left', 'hcenter', 'right'] as const

function toLabel(tt: TraceCatalog, to: AlignTo): string {
  return to === 'selection' ? tt.align.toSelection : to === 'key' ? tt.align.toKey : tt.align.toArtboard
}

function AlignControls({ editor, readOnly, compact }: { editor: TraceEditor; readOnly: boolean; compact: boolean }) {
  const { tt } = useTraceText()
  usePanelVersion(editor)
  const id = useId()
  const [spacingText, setSpacingText] = useState('')
  const [invalid, setInvalid] = useState(false)
  const payload = editor.payload
  if (!payload) return null
  const t = tt.align
  const unit = payload.settings.unit
  const n = editor.selection.objects.length
  const to = editor.preferences.alignTo
  const parsed = spacingText.trim() ? parseMeasure(spacingText, { unit }) : null
  const spacing = parsed && parsed.ok ? parsed.value : null
  const canAlign = !readOnly && (n > 1 || (n === 1 && to === 'artboard'))
  const canDistribute = !readOnly && (n > 2 || (n > 1 && to === 'artboard'))
  const canSpace = !readOnly && (n > 2 || (n > 1 && (to === 'artboard' || spacing !== null)))
  const alignWhy = canAlign ? undefined : t.needTwo
  const distributeWhy = canDistribute ? undefined : t.needThree
  const spaceWhy = canSpace ? undefined : t.needThree
  const heading = compact ? 'sr-only' : 'text-[10px] text-muted'

  const iconButton = (key: string, label: string, icon: string, enabled: boolean, why: string | undefined, run: () => void) => (
    <button key={key} type="button" className={ICON} disabled={!enabled} aria-label={label} title={enabled ? label : `${label} — ${why}`} onClick={run}>
      <CreativeIcon id={icon} size={18} />
    </button>
  )

  return (
    <div className={`flex flex-col ${compact ? 'gap-1' : 'gap-2'}`}>
      <div className="flex flex-col gap-0.5">
        <span id={`${id}-objects`} className={heading}>{`${t.objects}:`}</span>
        <div role="group" aria-label={t.objects} className="flex flex-wrap items-center gap-0.5">
          {ALIGN_ROW.map((e) =>
            e === 'center'
              ? iconButton('center', t.centerBoth, 'trace.align.center', canAlign, alignWhy, () => runTraceCommand(editor, 'trace.align.center'))
              : iconButton(e, t.edges[e], `trace.align.${e}`, canAlign, alignWhy, () => runTraceCommand(editor, `trace.align.${e}`)),
          )}
        </div>
      </div>

      <div className="flex flex-col gap-0.5">
        <span className={heading}>{`${t.distributeObjects}:`}</span>
        <div role="group" aria-label={t.distributeObjects} className="flex flex-wrap items-center gap-0.5">
          {DISTRIBUTE_ROW.map((k) => iconButton(k, t.distribute[k], `trace.distribute.${k}`, canDistribute, distributeWhy, () => runTraceCommand(editor, `trace.distribute.${k}`)))}
        </div>
      </div>

      <div className={`flex flex-wrap items-start gap-x-4 gap-y-2 ${compact ? '' : 'border-t border-bord pt-2'}`}>
        <div className="flex flex-col gap-0.5">
          <span className={heading}>{`${t.distributeSpacing}:`}</span>
          <div role="group" aria-label={t.distributeSpacing} className="flex items-center gap-0.5">
            {(['vspace', 'hspace'] as const).map((k) =>
              iconButton(k, t.distribute[k], `trace.align.${k}`, canSpace, spaceWhy, () => {
                if (!readOnly) editor.distribute(k, spacing)
              }),
            )}
            <input
              type="text"
              inputMode="decimal"
              spellCheck={false}
              autoComplete="off"
              className={`${FIELD} ml-1`}
              disabled={readOnly}
              aria-label={`${t.spacing} (${unit})`}
              aria-invalid={invalid || undefined}
              title={t.spacingHint}
              placeholder={`${formatInUnit(0, unit)} ${unit}`}
              value={spacingText}
              onChange={(e) => {
                const text = e.currentTarget.value
                setSpacingText(text)
                const read = text.trim() ? parseMeasure(text, { unit }) : null
                setInvalid(!!read && !read.ok)
              }}
            />
          </div>
        </div>
        <div className="flex flex-col gap-0.5">
          <span id={`${id}-to`} className={heading}>{`${t.to}:`}</span>
          <div role="radiogroup" aria-label={t.to} className="flex items-center gap-0.5">
            {TO.map((o) => (
              <button
                key={o}
                type="button"
                role="radio"
                aria-checked={to === o}
                aria-label={t.toLabel(toLabel(tt, o))}
                title={t.toLabel(toLabel(tt, o))}
                className={`${ICON} ${to === o ? 'bg-panel2 ring-1 ring-accent' : ''}`}
                onClick={() => editor.setPreferences({ alignTo: o })}
              >
                <CreativeIcon id={TO_ICON[o]} size={18} />
              </button>
            ))}
          </div>
        </div>
      </div>

      {to === 'key' ? (
        <div className="grid grid-cols-[5rem_1fr] items-center gap-1" title={t.keyHint}>
          <label htmlFor={`${id}-key`} className="text-[10px] text-muted">
            {t.key}
          </label>
          <select id={`${id}-key`} className="h-6 min-w-0 rounded border border-bord bg-panel px-1.5 text-[11px] text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none" disabled={readOnly || n < 2} value={editor.keyObject ?? ''} onChange={(e) => editor.setKeyObject(e.currentTarget.value || null)}>
            <option value="">{t.keyNone}</option>
            {editor.selection.objects.map((o) => (
              <option key={o} value={o}>
                {payload.tree.objects[o]?.name || o}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {compact ? null : <p className="text-[10px] leading-snug text-muted">{to === 'key' ? t.keyHint : t.spacingHint}</p>}
    </div>
  )
}

/** The Align panel (36.21): Illustrator's four groups of icon buttons. */
export const TraceAlignPanel = memo(function TraceAlignPanel({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  return <AlignControls editor={editor} readOnly={readOnly} compact={false} />
})

/** The same controls at the top of the Properties panel, compact: the common case needs no second panel. */
export function TraceAlignSection({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  const { tt } = useTraceText()
  const id = useId()
  if (!editor.payload) return null
  return (
    <div role="group" aria-labelledby={`${id}-t`} className="flex flex-col gap-1.5">
      <h3 id={`${id}-t`} className="pb-1 text-[10px] font-semibold tracking-wide text-ink uppercase">
        {tt.align.menu}
      </h3>
      <AlignControls editor={editor} readOnly={readOnly} compact />
    </div>
  )
}

/** The context bar's Align menu: every edge and kind, and what they align to. */
export function alignEntries(editor: TraceEditor, tt: TraceCatalog, workMode: WorkMode, blocked: string): MenuEntry[] {
  const t = tt.align
  const n = editor.selection.objects.length
  const to = editor.preferences.alignTo
  const item = (id: string, commandId: string, label: string, enabled: boolean): MenuEntry => {
    const allowed = gate(commandId, workMode).allowed
    return { id, label, disabled: !allowed || !enabled, disabledReason: allowed ? undefined : blocked, onSelect: () => runTraceCommand(editor, commandId) }
  }
  const canAlign = n > 1 || (n === 1 && to === 'artboard')
  const canDistribute = n > 2 || (n > 1 && to === 'artboard')
  return [
    ...ALIGN_EDGES.map((e) => item(`align-${e}`, `trace.align.${e}`, t.edges[e], canAlign)),
    item('align-center', 'trace.align.center', t.centerBoth, canAlign),
    { id: 'sep-distribute', separator: true },
    ...(['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom', 'hspace', 'vspace'] as const).map((k) => item(`distribute-${k}`, `trace.distribute.${k}`, t.distribute[k], canDistribute)),
    { id: 'sep-to', separator: true },
    {
      id: 'align-to',
      label: `${t.to}: ${toLabel(tt, to)}`,
      submenu: TO.map((o) => ({ id: `to-${o}`, label: toLabel(tt, o), checked: to === o, onSelect: () => editor.setPreferences({ alignTo: o }) })),
    },
  ]
}
