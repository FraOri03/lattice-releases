import { useState } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { MenuEntry } from '@/components/ui/ContextMenu'
import type { RasterBlendMode } from '@/lib/creative/services/blendModes'
import { creativeJobs } from '@/lib/creative/perf/jobs'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { addFilter, applyFilters, moveFilter, removeFilter, setFilterBlending, setFilterMask, setFilterParams, type FilterWords } from '@/lib/creative/modes/forge/editor/filtering'
import { FILTER_FAMILIES, filterDefinition, registeredFilters, type FilterInstance, type ParamSpec, type ParamValue } from '@/lib/creative/modes/forge/filters/registry'
import { registerCoreFilters } from '@/lib/creative/modes/forge/filters/core'
import type { ForgeCatalog } from '@/lib/creative/modes/forge/i18n/messages'
import { useForgeText } from './useForgeText'
import { ActionButton, Divider, NumberField, PanelBody, SectionTitle, SelectField, SliderField, ToggleRow } from './forgeControls'
import { blendOptions, useEditorVersion } from './ForgePanels'

/**
 * Filters in the interface (28.9): the Filter menu, and the owner's "Filters
 * and blending" panel made live — the active layer's stack, each filter
 * switchable, reorderable and removable, its parameters as its definition
 * declares them, its own blend mode and opacity, the stack's mask, and
 * applying it to the pixels as a background job with progress and cancel.
 */

registerCoreFilters()

export function filterWords(text: ForgeCatalog): FilterWords {
  const f = text.filters
  return {
    name: (id) => filterName(text, id),
    add: f.history.add,
    change: f.history.change,
    remove: f.history.remove,
    reorder: f.history.reorder,
    mask: f.history.mask,
    apply: f.history.apply,
  }
}

export function filterName(text: ForgeCatalog, id: string): string {
  const def = filterDefinition(id)
  return (def && (text.filters.names as Record<string, string>)[def.nameKey]) || id
}

/** The Filter menu: each family, its filters; choosing one adds it to the active layer. */
export function filterMenu(editor: ForgeEditor, text: ForgeCatalog, readOnly: boolean): MenuEntry[] {
  const layer = editor.activeLayer
  // a smart object takes the same filters as smart filters (28.3)
  const canAdd = !readOnly && !!layer && (layer.domain.type === 'forge.pixel' || layer.domain.type === 'forge.smart')
  return FILTER_FAMILIES.map((family) => ({
    id: family,
    label: text.filters.families[family],
    disabled: !canAdd,
    submenu: registeredFilters(family)
      .filter((d) => !!(text.filters.names as Record<string, string>)[d.nameKey])
      .map((d) => ({ id: d.id, label: filterName(text, d.id), onSelect: () => layer && void addFilter(editor, layer.id, d.id, filterWords(text)) })),
  }))
}

function ParamControl({ spec, value, onChange }: { spec: ParamSpec; value: ParamValue; onChange: (v: ParamValue) => void }) {
  const t = useForgeText().filters
  const label = (t.params as Record<string, string>)[spec.labelKey] ?? spec.key
  if (spec.kind === 'boolean') return <ToggleRow label={label} on={value === true} onChange={onChange} />
  if (spec.kind === 'choice')
    return <SelectField label={label} value={String(value)} options={(spec.choices ?? []).map((c) => ({ value: c, label: (t.choices as Record<string, string>)[c] ?? c }))} onChange={onChange} />
  if (spec.kind === 'color')
    return (
      <label className="flex items-center justify-between text-[12px] text-ink">
        {label}
        <input type="color" value={String(value)} onChange={(e) => onChange(e.target.value)} className="h-7 w-10 cursor-pointer rounded border border-bord bg-panel2" />
      </label>
    )
  const n = value as number
  const min = spec.min ?? 0
  const max = spec.max ?? 100
  // a wide range reads better as a number than as a slider's hair-width steps
  if (max - min > 600) return <NumberField label={label} value={n} unit={spec.unit} min={min} max={max} onChange={(v) => onChange(Number.isFinite(v) ? v : n)} />
  return <SliderField label={label} value={n} min={min} max={max} step={spec.step ?? 1} format={(v) => `${Math.round(v * 10) / 10}${spec.unit ? ` ${spec.unit}` : ''}`} onChange={onChange} />
}

/** The figure a filter is known by, for its row: its first number, with its unit. */
export function filterFigure(item: FilterInstance): string {
  const spec = filterDefinition(item.filter)?.params.find((x) => x.kind === 'number')
  const v = spec && item.params[spec.key]
  return typeof v === 'number' ? `${Math.round(v * 10) / 10}${spec?.unit === '°' ? '°' : spec?.unit ? ` ${spec.unit}` : ''}` : ''
}

function StackRow({ item, selected, onSelect, editor, layerId, readOnly, index, count }: { item: FilterInstance; selected: boolean; onSelect: () => void; editor: ForgeEditor; layerId: string; readOnly: boolean; index: number; count: number }) {
  const text = useForgeText()
  const f = text.filters
  const words = filterWords(text)
  const known = !!filterDefinition(item.filter)
  const button = 'flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted hover:bg-panel hover:text-ink disabled:cursor-not-allowed disabled:opacity-40'
  return (
    <li className={`flex items-center gap-1 rounded-md border px-1.5 py-1 ${selected ? 'border-accent bg-panel2' : 'border-transparent'}`}>
      <input type="checkbox" aria-label={f.shown} checked={item.enabled} disabled={readOnly} onChange={(e) => setFilterBlending(editor, layerId, item.id, { enabled: e.target.checked }, words)} className="accent-accent" />
      <button type="button" aria-pressed={selected} onClick={onSelect} className={`min-w-0 flex-1 cursor-pointer truncate text-left text-[12px] ${known ? 'text-ink' : 'text-muted italic'}`}>
        {filterName(text, item.filter)}
      </button>
      <span className="flex-none text-[11px] text-muted tabular-nums">{filterFigure(item)}</span>
      <button type="button" aria-label={f.moveUp} title={f.moveUp} disabled={readOnly || index === count - 1} onClick={() => moveFilter(editor, layerId, item.id, 'up', words)} className={button}>
        ↑
      </button>
      <button type="button" aria-label={f.moveDown} title={f.moveDown} disabled={readOnly || index === 0} onClick={() => moveFilter(editor, layerId, item.id, 'down', words)} className={button}>
        ↓
      </button>
      <button type="button" aria-label={f.remove} title={f.remove} disabled={readOnly} onClick={() => removeFilter(editor, layerId, item.id, words)} className={button}>
        <CreativeIcon id="forge.ui.delete" size={12} />
      </button>
    </li>
  )
}

export function ForgeFiltersPanelLive({ editor, readOnly }: { editor: ForgeEditor; readOnly: boolean }) {
  useEditorVersion(editor)
  const text = useForgeText()
  const f = text.filters
  const words = filterWords(text)
  const layer = editor.activeLayer
  const [selected, setSelected] = useState<string | null>(null)
  const [job, setJob] = useState<{ fraction: number; id: string | null } | null>(null)
  if (!layer || (layer.domain.type !== 'forge.pixel' && layer.domain.type !== 'forge.smart')) {
    return (
      <PanelBody label={f.stack}>
        <p className="text-[11px] leading-snug text-muted">{f.notPixels}</p>
      </PanelBody>
    )
  }
  const stack = layer.domain.filters
  const items = stack?.items ?? []
  const current = items.find((i) => i.id === selected) ?? items[items.length - 1]
  const def = current ? filterDefinition(current.filter) : undefined
  const families = FILTER_FAMILIES.flatMap((family) => registeredFilters(family).filter((d) => !!(f.names as Record<string, string>)[d.nameKey]).map((d) => ({ value: d.id, label: `${f.families[family]} · ${filterName(text, d.id)}` })))
  const runApply = async () => {
    setJob({ fraction: 0, id: null })
    await creativeJobs.run({ labelKey: 'forge.filters.applying', modeId: 'forge', documentId: editor.documentId }, async ({ report, signal }) => {
      await applyFilters(editor, layer.id, words, (fraction) => {
        report({ fraction })
        setJob((j) => (j ? { ...j, fraction } : j))
      }, signal)
    })
    setJob(null)
  }
  const cancelApply = () => {
    for (const j of creativeJobs.active()) if (j.labelKey === 'forge.filters.applying' && j.documentId === editor.documentId) creativeJobs.cancel(j.id)
  }
  return (
    <PanelBody label={f.stack}>
      {editor.filterProxy && items.length > 0 && (
        <p role="note" className="rounded-md border border-dashed border-bord px-2 py-1.5 text-[11px] leading-snug text-muted">
          {f.proxy}
        </p>
      )}
      <SelectField
        label={f.add}
        value=""
        options={[{ value: '', label: '—' }, ...families]}
        onChange={(v) => {
          if (!v || readOnly) return
          const id = addFilter(editor, layer.id, v, words)
          if (id) setSelected(id)
        }}
      />
      {items.length === 0 ? (
        <p className="text-[11px] text-muted">{f.none}</p>
      ) : (
        <ul className="flex flex-col gap-1" aria-label={f.stack}>
          {[...items].reverse().map((item) => (
            <StackRow key={item.id} item={item} selected={item.id === current?.id} onSelect={() => setSelected(item.id)} editor={editor} layerId={layer.id} readOnly={readOnly} index={items.indexOf(item)} count={items.length} />
          ))}
        </ul>
      )}
      {current && def && (
        <>
          <Divider />
          <SectionTitle>{filterName(text, current.filter)}</SectionTitle>
          {def.params.map((spec) => (
            <ParamControl key={spec.key} spec={spec} value={current.params[spec.key] ?? spec.default} onChange={(v) => !readOnly && setFilterParams(editor, layer.id, current.id, { [spec.key]: v }, words)} />
          ))}
          <SelectField label={f.blend} value={current.blend} options={blendOptions(text, false)} onChange={(v) => !readOnly && setFilterBlending(editor, layer.id, current.id, { blend: v as RasterBlendMode }, words)} />
          <SliderField label={f.opacity} value={Math.round(current.opacity * 100)} onChange={(v) => !readOnly && setFilterBlending(editor, layer.id, current.id, { opacity: v / 100 }, words)} />
        </>
      )}
      {items.length > 0 && (
        <>
          <Divider />
          <SectionTitle>{f.mask}</SectionTitle>
          {stack?.mask ? (
            <>
              <ToggleRow label={f.maskEnabled} on={stack.mask.enabled} onChange={(on) => !readOnly && setFilterMask(editor, layer.id, { enabled: on }, words)} />
              <ActionButton icon={<CreativeIcon id="forge.ui.delete" size={13} />} label={f.removeMask} onClick={() => !readOnly && setFilterMask(editor, layer.id, 'none', words)} />
            </>
          ) : (
            <ActionButton icon={<CreativeIcon id="forge.layers.mask" size={13} />} label={f.maskToSelection} onClick={() => !readOnly && editor.payload?.selection && setFilterMask(editor, layer.id, 'selection', words)} />
          )}
          <Divider />
          {job ? (
            <div className="flex flex-col gap-1" role="status" aria-live="polite">
              <div className="flex justify-between text-[11px] text-muted">
                <span>{f.applying}</span>
                <span className="tabular-nums">{Math.round(job.fraction * 100)} %</span>
              </div>
              <progress className="h-1.5 w-full accent-accent" max={1} value={job.fraction} aria-label={f.applying} />
              <ActionButton label={f.cancel} onClick={cancelApply} />
            </div>
          ) : (
            layer.domain.type === 'forge.pixel' && (
              <>
                <p className="text-[11px] leading-snug text-muted">{f.applyExplain}</p>
                <ActionButton icon={<CreativeIcon id="forge.panel.filters" size={13} />} label={f.apply} onClick={() => !readOnly && void runApply()} />
              </>
            )
          )}
        </>
      )}
    </PanelBody>
  )
}
