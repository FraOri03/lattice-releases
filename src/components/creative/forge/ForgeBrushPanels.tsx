import { useEffect, useRef, useState } from 'react'
import { ContextMenu, menuTriggerProps, useMenu, type MenuEntry } from '@/components/ui/ContextMenu'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { RasterBlendMode } from '@/lib/creative/services/blendModes'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { checkBrush, readPresetFile, writePresetFile, type BrushPreset, type BrushSettings, type Dynamic, type DynamicControl, type Symmetry } from '@/lib/creative/modes/forge/brush/brush'
import { brushPreview } from '@/lib/creative/modes/forge/brush/preview'
import { presetIdOf } from '@/lib/creative/modes/forge/brush/toolState'
import type { PaintTool } from '@/lib/creative/modes/forge/brush/tools'
import { deletePreset, findPreset, importPresets, presetSettings, presetsIn, projectBrushes, renamePreset, savePreset, type BrushCollection } from '@/lib/creative/modes/forge/brush/presets'
import type { CurvePoint } from '@/lib/creative/modes/forge/raster/curve'
import type { ForgeCatalog } from '@/lib/creative/modes/forge/i18n/messages'
import { useForgeText } from './useForgeText'
import { ActionButton, Divider, NumberField, PanelBody, Row, SectionTitle, SelectField, SliderField, ToggleRow } from './forgeControls'
import { CurveEditor } from './CurveEditor'
import { blendOptions, useEditorVersion } from './ForgePanels'

/**
 * The painting panels (28.5), live: Brush (the tip and how it lays paint),
 * Brush dynamics (what the hand and chance change, stamp by stamp) and
 * Brushes (the presets — Forge's own and the project's). They edit the brush
 * of the painting tool chosen last, so the eraser has its own settings, as in
 * the reference editors.
 */

/** A painting tool's name in the reader's language. */
export const toolName = (w: ForgeCatalog['paint'], tool: PaintTool): string => (w as unknown as Record<string, string>)[tool] ?? tool

/** The key each painting tool answers to, as the panels print it. */
export const TOOL_KEYS: Readonly<Record<PaintTool, string>> = { brush: 'B', pencil: 'N', eraser: '⇧E', mixer: '⇧B', blur: 'R', sharpen: '⇧R', smudge: '⇧S', dodge: 'O', burn: '⇧O', sponge: '⌥O' }

const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo)
const pct = (v: number) => Math.round(v * 100)

/** The project's saved brushes, live. */
export function useProjectBrushes(projectId: string): BrushPreset[] {
  const [list, setList] = useState(() => projectBrushes.get(projectId))
  useEffect(() => projectBrushes.subscribe(projectId, setList), [projectId])
  return list
}

/** A preset's name in the reader's language: a built-in one's from the catalogue. */
export function presetName(text: ForgeCatalog, preset: BrushPreset): string {
  const words = text.paint.brushes as Record<string, string>
  return (preset.nameKey && words[preset.nameKey]) || preset.name
}

/* ------------------------------------------------------------------ */
/* A stroke, drawn small                                               */
/* ------------------------------------------------------------------ */

const PREVIEWS = new Map<string, Float32Array>()

function previewFor(brush: BrushSettings, width: number, height: number): Float32Array {
  const key = `${width}x${height}:${JSON.stringify(brush)}`
  const known = PREVIEWS.get(key)
  if (known) {
    PREVIEWS.delete(key)
    PREVIEWS.set(key, known)
    return known
  }
  const alpha = brushPreview(brush, width, height)
  PREVIEWS.set(key, alpha)
  if (PREVIEWS.size > 64) PREVIEWS.delete(PREVIEWS.keys().next().value as string)
  return alpha
}

/** The theme's ink as bytes: whatever form the token is written in, the canvas normalises it. */
function inkBytes(el: HTMLCanvasElement, ctx: CanvasRenderingContext2D): [number, number, number] {
  const value = getComputedStyle(el).getPropertyValue('--ink').trim() || '#e8e8ea'
  ctx.fillStyle = '#e8e8ea'
  ctx.fillStyle = value
  const m = /^#([0-9a-f]{6})$/i.exec(String(ctx.fillStyle))
  if (!m) return [232, 232, 234]
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function BrushStroke({ brush, width, height, className }: { brush: BrushSettings; width: number; height: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = ref.current
    const ctx = el?.getContext?.('2d')
    if (!el || !ctx) return
    const alpha = previewFor(brush, width, height)
    const [r, g, b] = inkBytes(el, ctx)
    const image = ctx.createImageData(width, height)
    for (let p = 0; p < alpha.length; p++) {
      const i = p * 4
      image.data[i] = r
      image.data[i + 1] = g
      image.data[i + 2] = b
      image.data[i + 3] = Math.round(alpha[p] * 255)
    }
    ctx.putImageData(image, 0, 0)
  }, [brush, width, height])
  return <canvas ref={ref} width={width} height={height} className={className} aria-hidden />
}

/* ------------------------------------------------------------------ */
/* Brush                                                               */
/* ------------------------------------------------------------------ */

function SavePreset({ initial, onSave, onCancel }: { initial: string; onSave: (name: string) => void; onCancel: () => void }) {
  const w = useForgeText().paint
  const [name, setName] = useState(initial)
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (name.trim()) onSave(name.trim())
      }}
    >
      <input
        autoFocus
        aria-label={w.presetName}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel()
        }}
        className="h-8 min-w-0 flex-1 rounded-md border border-bord bg-panel2 px-2 text-[12px] text-ink outline-none focus:border-accent"
      />
      <button type="submit" disabled={!name.trim()} className="h-8 cursor-pointer rounded-md bg-[var(--active-fill)] px-2.5 text-[12px] font-medium text-[var(--on-active-fill)] disabled:opacity-50">
        {w.save}
      </button>
      <button type="button" onClick={onCancel} className="h-8 cursor-pointer rounded-md px-2 text-[12px] text-muted hover:text-ink">
        {w.cancel}
      </button>
    </form>
  )
}

export function ForgeBrushPanel({ editor }: { editor: ForgeEditor }) {
  useEditorVersion(editor)
  const text = useForgeText()
  const f = text.fields
  const w = text.paint
  const saved = useProjectBrushes(editor.projectId)
  const [naming, setNaming] = useState(false)
  const tool = editor.brushes.target
  const brush = editor.brushes[tool]
  const preset = findPreset(presetIdOf(editor.brushes, tool), saved)
  const modified = !!preset && JSON.stringify(presetSettings(preset)) !== JSON.stringify(checkBrush(brush))
  const name = preset ? presetName(text, preset) : toolName(w, tool)
  const set = (change: Partial<BrushSettings>) => editor.setBrush(tool, change)
  const dyn = brush.dynamics
  return (
    <PanelBody label={toolName(w, tool)}>
      <div className="flex items-center gap-2 text-[12px] leading-[18px]">
        <CreativeIcon id={`forge.tool.${tool}`} size={16} />
        <span className="min-w-0 truncate text-ink">{name}</span>
        {modified && <span className="text-[10px] text-muted">({w.modified})</span>}
        <span className="ml-auto font-medium text-muted">{TOOL_KEYS[tool]}</span>
      </div>
      <BrushStroke brush={brush} width={296} height={70} className="h-[70px] w-full rounded-md bg-bg" />
      <Row>
        <NumberField label={f.size} value={Math.round(brush.size)} unit="px" min={1} max={5000} onChange={(v) => set({ size: clamp(v, 1, 5000) })} />
        <NumberField label={f.hardness} value={pct(brush.tip.hardness)} unit="%" min={0} max={100} onChange={(v) => set({ tip: { ...brush.tip, hardness: clamp(v, 0, 100) / 100 } })} />
      </Row>
      <SliderField label={f.opacity} value={pct(brush.opacity)} onChange={(v) => set({ opacity: v / 100 })} />
      <SliderField label={f.flow} value={pct(brush.flow)} min={1} onChange={(v) => set({ flow: v / 100 })} />
      {tool === 'brush' && <SelectField label={f.blend} value={brush.blend} options={blendOptions(text, false)} onChange={(v) => set({ blend: v as RasterBlendMode })} />}
      <SliderField label={f.spacing} value={pct(brush.spacing)} min={1} max={200} onChange={(v) => set({ spacing: v / 100 })} />
      <Row>
        <NumberField label={f.angle} value={Math.round(brush.tip.angle)} unit="°" min={-180} max={180} onChange={(v) => set({ tip: { ...brush.tip, angle: clamp(v, -180, 180) } })} />
        <NumberField label={f.roundness} value={pct(brush.tip.roundness)} unit="%" min={1} max={100} onChange={(v) => set({ tip: { ...brush.tip, roundness: clamp(v, 1, 100) / 100 } })} />
      </Row>
      <ToggleRow label={f.pressureSize} on={dyn.size.control === 'pressure'} onChange={(on) => set({ dynamics: { ...dyn, size: { ...dyn.size, control: on ? 'pressure' : 'off' } } })} />
      <ToggleRow label={f.pressureOpacity} on={dyn.opacity.control === 'pressure'} onChange={(on) => set({ dynamics: { ...dyn, opacity: { ...dyn.opacity, control: on ? 'pressure' : 'off' } } })} />
      <SliderField label={f.stabilisation} value={pct(brush.smoothing)} onChange={(v) => set({ smoothing: v / 100 })} />
      {naming ? (
        <SavePreset
          initial={name}
          onCancel={() => setNaming(false)}
          onSave={(n) => {
            const made = savePreset(editor.projectId, n, brush, tool === 'eraser' ? 'eraser' : 'saved')
            editor.setBrush(tool, {}, made.id)
            setNaming(false)
          }}
        />
      ) : (
        <ActionButton icon={<CreativeIcon id="forge.panel.brushes" size={14} />} label={f.savePreset} onClick={() => setNaming(true)} />
      )}
    </PanelBody>
  )
}

/* ------------------------------------------------------------------ */
/* Brush dynamics                                                      */
/* ------------------------------------------------------------------ */

const CONTROLS: readonly DynamicControl[] = ['off', 'pressure', 'tilt', 'rotation', 'velocity', 'random']

function DynamicRow({ title, value, onChange, minimum = true }: { title: string; value: Dynamic; onChange: (d: Dynamic) => void; minimum?: boolean }) {
  const w = useForgeText().paint
  return (
    <div className="flex flex-col gap-2" role="group" aria-label={title}>
      <SectionTitle>{title}</SectionTitle>
      <SelectField label={w.control} value={value.control} options={CONTROLS.map((c) => ({ value: c, label: w.controls[c] }))} onChange={(v) => onChange({ ...value, control: v as DynamicControl })} />
      <Row>
        {minimum && <NumberField label={w.minimum} value={pct(value.min)} unit="%" min={0} max={100} onChange={(v) => onChange({ ...value, min: clamp(v, 0, 100) / 100 })} />}
        <NumberField label={w.jitter} value={pct(value.jitter)} unit="%" min={0} max={100} onChange={(v) => onChange({ ...value, jitter: clamp(v, 0, 100) / 100 })} />
      </Row>
    </div>
  )
}

const CURVES: Readonly<Record<'linear' | 'soft' | 'firm', CurvePoint[]>> = {
  linear: [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ],
  soft: [
    { x: 0, y: 0 },
    { x: 0.3, y: 0.55 },
    { x: 1, y: 1 },
  ],
  firm: [
    { x: 0, y: 0 },
    { x: 0.6, y: 0.35 },
    { x: 1, y: 1 },
  ],
}

const SYMMETRIES: readonly Symmetry[] = ['none', 'vertical', 'horizontal', 'both', 'radial']

export function ForgeDynamicsPanel({ editor }: { editor: ForgeEditor }) {
  useEditorVersion(editor)
  const w = useForgeText().paint
  const tool = editor.brushes.target
  const brush = editor.brushes[tool]
  const dyn = brush.dynamics
  const set = (change: Partial<BrushSettings>) => editor.setBrush(tool, change)
  const setDyn = (change: Partial<BrushSettings['dynamics']>) => set({ dynamics: { ...dyn, ...change } })
  return (
    <PanelBody label={toolName(w, tool)}>
      <DynamicRow title={w.dynamicsOf.size} value={dyn.size} onChange={(d) => setDyn({ size: d })} />
      <DynamicRow title={w.dynamicsOf.opacity} value={dyn.opacity} onChange={(d) => setDyn({ opacity: d })} />
      <DynamicRow title={w.dynamicsOf.flow} value={dyn.flow} onChange={(d) => setDyn({ flow: d })} />
      <DynamicRow title={w.dynamicsOf.angle} value={dyn.angle} minimum={false} onChange={(d) => setDyn({ angle: d })} />
      <DynamicRow title={w.dynamicsOf.roundness} value={dyn.roundness} onChange={(d) => setDyn({ roundness: d })} />
      <Divider />
      <SectionTitle>{w.scatter}</SectionTitle>
      <SliderField label={w.scatter} value={pct(dyn.scatter.amount)} max={500} onChange={(v) => setDyn({ scatter: { ...dyn.scatter, amount: v / 100 } })} />
      <Row>
        <NumberField label={w.count} value={dyn.scatter.count} min={1} max={16} onChange={(v) => setDyn({ scatter: { ...dyn.scatter, count: Math.round(clamp(v, 1, 16)) } })} />
      </Row>
      <ToggleRow label={w.bothAxes} on={dyn.scatter.bothAxes} onChange={(on) => setDyn({ scatter: { ...dyn.scatter, bothAxes: on } })} />
      {tool === 'brush' && (
        <>
          <Divider />
          <DynamicRow title={w.fgBg} value={dyn.color.fgBg} onChange={(d) => setDyn({ color: { ...dyn.color, fgBg: d } })} />
          <SliderField label={w.hue} value={pct(dyn.color.hue)} onChange={(v) => setDyn({ color: { ...dyn.color, hue: v / 100 } })} />
          <SliderField label={w.saturation} value={pct(dyn.color.saturation)} onChange={(v) => setDyn({ color: { ...dyn.color, saturation: v / 100 } })} />
          <SliderField label={w.brightness} value={pct(dyn.color.brightness)} onChange={(v) => setDyn({ color: { ...dyn.color, brightness: v / 100 } })} />
        </>
      )}
      <Divider />
      <SectionTitle>{w.pressureCurve}</SectionTitle>
      <CurveEditor
        label={w.pressureCurve}
        points={brush.pressureCurve}
        onChange={(pts) => set({ pressureCurve: pts })}
        words={{ input: w.curveInput, output: w.curveOutput, point: w.curvePoint, help: w.curveHelp }}
        height={120}
      />
      <div className="flex gap-1" role="group" aria-label={w.pressureCurve}>
        {(Object.keys(CURVES) as (keyof typeof CURVES)[]).map((k) => (
          <button key={k} type="button" onClick={() => set({ pressureCurve: CURVES[k] })} className="h-6 cursor-pointer rounded-md border border-bord px-2 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">
            {w.curvePresets[k]}
          </button>
        ))}
      </div>
      <Divider />
      <SectionTitle>{w.stroke2}</SectionTitle>
      <Row>
        <NumberField label={w.taper} value={Math.round(brush.taper)} unit="px" min={0} max={5000} onChange={(v) => set({ taper: clamp(v, 0, 5000) })} />
      </Row>
      <ToggleRow label={w.buildUp} on={brush.buildUp} onChange={(on) => set({ buildUp: on })} />
      <ToggleRow label={w.wetEdges} on={brush.wetEdges} onChange={(on) => set({ wetEdges: on })} />
      <SelectField
        label={w.texture}
        value={brush.texture.kind}
        options={(['none', 'grain', 'canvas'] as const).map((k) => ({ value: k, label: w.textures[k] }))}
        onChange={(v) => set({ texture: { ...brush.texture, kind: v === 'grain' || v === 'canvas' ? v : 'none' } })}
      />
      {brush.texture.kind !== 'none' && (
        <Row>
          <NumberField label={w.textureScale} value={pct(brush.texture.scale)} unit="%" min={10} max={1000} onChange={(v) => set({ texture: { ...brush.texture, scale: clamp(v, 10, 1000) / 100 } })} />
          <NumberField label={w.textureDepth} value={pct(brush.texture.depth)} unit="%" min={0} max={100} onChange={(v) => set({ texture: { ...brush.texture, depth: clamp(v, 0, 100) / 100 } })} />
        </Row>
      )}
      <ToggleRow label={w.dual} on={brush.dual.enabled} onChange={(on) => set({ dual: { ...brush.dual, enabled: on } })} />
      {brush.dual.enabled && (
        <Row>
          <NumberField label={w.dualSize} value={Math.round(brush.dual.size)} unit="px" min={1} max={2000} onChange={(v) => set({ dual: { ...brush.dual, size: clamp(v, 1, 2000) } })} />
          <NumberField label={w.dualScatter} value={pct(brush.dual.scatter)} unit="%" min={0} max={100} onChange={(v) => set({ dual: { ...brush.dual, scatter: clamp(v, 0, 100) / 100 } })} />
        </Row>
      )}
      <Divider />
      <SelectField label={w.symmetry} value={editor.brushes.symmetry} options={SYMMETRIES.map((s) => ({ value: s, label: w.symmetries[s] }))} onChange={(v) => editor.setSymmetry(v as Symmetry)} />
      {editor.brushes.symmetry === 'radial' && (
        <Row>
          <NumberField label={w.segments} value={editor.brushes.radial} min={2} max={32} onChange={(v) => editor.setSymmetry('radial', clamp(v, 2, 32))} />
        </Row>
      )}
    </PanelBody>
  )
}

/* ------------------------------------------------------------------ */
/* Brushes                                                             */
/* ------------------------------------------------------------------ */

function download(name: string, body: string): void {
  const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function ForgeBrushesPanel({ editor }: { editor: ForgeEditor }) {
  useEditorVersion(editor)
  const text = useForgeText()
  const w = text.paint
  const saved = useProjectBrushes(editor.projectId)
  const [query, setQuery] = useState('')
  const [collection, setCollection] = useState<BrushCollection>('all')
  const [notice, setNotice] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const tool = editor.brushes.target
  const activeId = presetIdOf(editor.brushes, tool)
  const needle = query.trim().toLowerCase()
  const list = presetsIn(collection, saved).filter((p) => !needle || presetName(text, p).toLowerCase().includes(needle))
  const choose = (p: BrushPreset) => editor.setBrush(tool, presetSettings(p), p.id)

  const onFile = async (file: File | undefined) => {
    if (!file) return
    try {
      const presets = readPresetFile(JSON.parse(await file.text()))
      setNotice(w.imported(importPresets(editor.projectId, presets)))
    } catch {
      setNotice(w.importFailed)
    }
  }

  return (
    <PanelBody label={text.panel.brushes}>
      <label className="flex h-8 items-center gap-2 rounded-md border border-bord bg-panel2 px-2 text-[12px] text-muted focus-within:border-accent">
        <CreativeIcon id="forge.ui.search" size={14} />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label={w.searchBrushes} placeholder={w.searchBrushes} className="min-w-0 flex-1 bg-transparent text-ink outline-none" />
      </label>
      <SelectField
        label={w.collection}
        value={collection}
        options={(['all', 'builtIn', 'saved'] as const).map((c) => ({ value: c, label: w.collections[c] }))}
        onChange={(v) => setCollection(v === 'builtIn' || v === 'saved' ? v : 'all')}
      />
      {list.length === 0 ? (
        <p className="text-[11px] text-muted">{collection === 'saved' && !saved.length ? w.noneSaved : w.noMatch}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {list.map((p) => (
            <li key={p.id} className="group relative">
              {renaming === p.id ? (
                <SavePreset
                  initial={presetName(text, p)}
                  onCancel={() => setRenaming(null)}
                  onSave={(n) => {
                    renamePreset(editor.projectId, p.id, n)
                    setRenaming(null)
                  }}
                />
              ) : (
                <button
                  type="button"
                  aria-pressed={p.id === activeId}
                  onClick={() => choose(p)}
                  className={`flex w-full cursor-pointer flex-col gap-1 rounded-md border px-2 py-1.5 text-left text-[12px] text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${p.id === activeId ? 'border-accent bg-panel2' : 'border-transparent hover:bg-panel2'}`}
                >
                  <BrushStroke brush={presetSettings(p)} width={180} height={34} className="h-[34px] w-full" />
                  <span className="truncate">{presetName(text, p)}</span>
                </button>
              )}
              {!p.builtIn && renaming !== p.id && (
                <span className="absolute top-1 right-1 hidden gap-0.5 group-focus-within:flex group-hover:flex">
                  <button type="button" title={w.rename} aria-label={w.rename} onClick={() => setRenaming(p.id)} className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted hover:bg-panel hover:text-ink">
                    <CreativeIcon id="tool.text" size={12} />
                  </button>
                  <button type="button" title={w.remove} aria-label={w.remove} onClick={() => deletePreset(editor.projectId, p.id)} className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted hover:bg-panel hover:text-ink">
                    <CreativeIcon id="forge.ui.delete" size={12} />
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <ActionButton icon={<CreativeIcon id="ui.add" size={14} />} label={w.importBrushes} onClick={() => fileRef.current?.click()} />
      {saved.length > 0 && <ActionButton icon={<CreativeIcon id="tool.export" size={14} />} label={w.exportBrushes} onClick={() => download('forge-brushes.json', writePresetFile(saved))} />}
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(e) => {
          void onFile(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      {notice && (
        <p role="status" className="text-[11px] text-muted">
          {notice}
        </p>
      )}
    </PanelBody>
  )
}

/* ------------------------------------------------------------------ */
/* The options bar                                                     */
/* ------------------------------------------------------------------ */

/**
 * The brush's and the eraser's options bar, as the owner's Painting frame
 * draws it: the preset, size, opacity, flow, pressure, stabilisation and
 * symmetry — the settings a painter changes between strokes, one click away.
 */
export function BrushOptions({ editor, tool }: { editor: ForgeEditor; tool: PaintTool }) {
  const text = useForgeText()
  const w = text.paint
  const f = text.fields
  const saved = useProjectBrushes(editor.projectId)
  const presetMenu = useMenu()
  const brush = editor.brushes[tool]
  const activeId = presetIdOf(editor.brushes, tool)
  const preset = findPreset(activeId, saved)
  const set = (change: Partial<BrushSettings>) => editor.setBrush(tool, change)
  const entries: MenuEntry[] = presetsIn('all', saved).map((p) => ({ id: p.id, label: presetName(text, p), checked: p.id === activeId, onSelect: () => editor.setBrush(tool, presetSettings(p), p.id) }))
  const number = (label: string, value: number, min: number, max: number, onChange: (v: number) => void, unit: string) => (
    <label className="flex items-center gap-1 px-1">
      {label}
      <input type="number" value={value} min={min} max={max} onChange={(e) => onChange(clamp(Number(e.target.value), min, max))} className="h-5 w-12 rounded bg-panel px-1 text-ink tabular-nums" />
      {unit}
    </label>
  )
  const pressure = brush.dynamics.size.control === 'pressure'
  return (
    <>
      <button type="button" className="flex h-6 cursor-pointer items-center gap-1.5 rounded-md px-2 text-[11px] text-ink hover:bg-panel aria-expanded:bg-panel" aria-label={w.preset} {...menuTriggerProps(presetMenu)}>
        <CreativeIcon id={`forge.tool.${tool}`} size={13} />
        {preset ? presetName(text, preset) : toolName(w, tool)}
      </button>
      <ContextMenu menu={presetMenu} label={w.preset} entries={entries} />
      {number(f.size, Math.round(brush.size), 1, 5000, (v) => set({ size: v }), 'px')}
      {number(f.opacity, pct(brush.opacity), 0, 100, (v) => set({ opacity: v / 100 }), '%')}
      {number(f.flow, pct(brush.flow), 1, 100, (v) => set({ flow: v / 100 }), '%')}
      <button
        type="button"
        aria-pressed={pressure}
        title={w.pressureHint}
        onClick={() => set({ dynamics: { ...brush.dynamics, size: { ...brush.dynamics.size, control: pressure ? 'off' : 'pressure' } } })}
        className={`flex h-6 cursor-pointer items-center rounded-md px-2 text-[11px] focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${pressure ? 'border border-accent bg-panel text-ink' : 'text-muted hover:text-ink'}`}
      >
        {w.pressure}
      </button>
      {number(w.stabilise, pct(brush.smoothing), 0, 100, (v) => set({ smoothing: v / 100 }), '%')}
      <select aria-label={w.symmetry} value={editor.brushes.symmetry} onChange={(e) => editor.setSymmetry(e.target.value as Symmetry)} className="cursor-pointer rounded bg-panel px-1 text-ink">
        {SYMMETRIES.map((s) => (
          <option key={s} value={s}>
            {w.symmetries[s]}
          </option>
        ))}
      </select>
      {editor.brushes.symmetry === 'radial' && number(w.segments, editor.brushes.radial, 2, 32, (v) => editor.setSymmetry('radial', v), '')}
      <ToolSpecificOptions editor={editor} tool={tool} number={number} />
    </>
  )
}

/**
 * The few numbers that are one tool's own (28.6): a blur's strength, a smudge's
 * reach, a dodge's range and exposure, a sponge's mode, the mixer's wetness, load
 * and mix. The tools share the stroke engine, so everything else — size, hardness,
 * opacity, flow, symmetry — is the brush's, on the same bar.
 */
function ToolSpecificOptions({ editor, tool, number }: { editor: ForgeEditor; tool: PaintTool; number: (label: string, value: number, min: number, max: number, onChange: (v: number) => void, unit: string) => React.ReactNode }) {
  const o = useForgeText().paint.toolOptions
  const opt = editor.brushes.options
  const select = (label: string, value: string, options: readonly (readonly [string, string])[], onChange: (v: string) => void) => (
    <label className="flex items-center gap-1 px-1">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className="cursor-pointer rounded bg-panel px-1 text-ink">
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  )
  if (tool === 'blur' || tool === 'sharpen') return number(o.strength, pct(opt.strength), 0, 100, (v) => editor.setToolOptions({ strength: v / 100 }), '%')
  if (tool === 'smudge') return number(o.smudgeStrength, pct(opt.strength), 0, 100, (v) => editor.setToolOptions({ strength: v / 100 }), '%')
  if (tool === 'dodge' || tool === 'burn')
    return (
      <>
        {select(o.range, opt.range, [['shadows', o.ranges.shadows], ['midtones', o.ranges.midtones], ['highlights', o.ranges.highlights]], (v) => editor.setToolOptions({ range: v as typeof opt.range }))}
        {number(o.exposure, pct(opt.exposure), 0, 100, (v) => editor.setToolOptions({ exposure: v / 100 }), '%')}
      </>
    )
  if (tool === 'sponge')
    return (
      <>
        {select(o.spongeMode, opt.sponge, [['desaturate', o.spongeModes.desaturate], ['saturate', o.spongeModes.saturate]], (v) => editor.setToolOptions({ sponge: v as typeof opt.sponge }))}
        {number(o.exposure, pct(opt.exposure), 0, 100, (v) => editor.setToolOptions({ exposure: v / 100 }), '%')}
      </>
    )
  if (tool === 'mixer')
    return (
      <>
        {number(o.wetness, pct(opt.wetness), 0, 100, (v) => editor.setToolOptions({ wetness: v / 100 }), '%')}
        {number(o.load, pct(opt.load), 0, 100, (v) => editor.setToolOptions({ load: v / 100 }), '%')}
        {number(o.mix, pct(opt.mix), 0, 100, (v) => editor.setToolOptions({ mix: v / 100 }), '%')}
      </>
    )
  return null
}
