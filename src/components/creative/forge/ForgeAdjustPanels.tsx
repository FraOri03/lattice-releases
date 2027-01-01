import { useEffect, useRef, useState } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { MenuEntry } from '@/components/ui/ContextMenu'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { isAdjustmentLayer, type ForgeAdjustmentDomain, type ForgeLayer } from '@/lib/creative/modes/forge/model/types'
import { stackTopDown } from '@/lib/creative/modes/forge/model/document'
import type { CreativeObject } from '@/lib/creative/object/node'
import { addAdjustmentLayer, histogramOf, setAdjustment, type AdjustWords } from '@/lib/creative/modes/forge/editor/adjusting'
import { ADJUSTMENT_KINDS, defaultAdjustment, HUE_RANGES, SELECTIVE_RANGES, type Adjustment, type AdjustmentKind, type CurvePointData, type LevelsChannel, type SelectiveRange } from '@/lib/creative/modes/forge/adjust/types'
import { CubeError, parseCube, writeCube } from '@/lib/creative/modes/forge/adjust/cube'
import { sampleCube } from '@/lib/creative/modes/forge/adjust/compile'
import { deleteAdjustmentPreset, presetAdjustment, projectAdjustmentPresets, saveAdjustmentPreset, type AdjustmentPreset } from '@/lib/creative/modes/forge/adjust/presets'
import type { HistogramStats } from '@/lib/creative/modes/forge/adjust/histogram'
import type { ForgeCatalog } from '@/lib/creative/modes/forge/i18n/messages'
import { useForgeText } from './useForgeText'
import { ActionButton, Divider, NumberField, PanelBody, Row, SectionTitle, Segmented, SelectField, SliderField, ToggleRow } from './forgeControls'
import { CurveEditor } from './CurveEditor'
import { HistogramGraph } from './forgeVisuals'
import { ColorBalanceEditor, DetailTab, DevelopSliders, HueSaturationEditor, PresetsTab, Signed } from './ForgeDevelopTabs'
import type { DevelopAdjustment } from '@/lib/creative/modes/forge/adjust/developPresets'
import { useEditorVersion } from './ForgePanels'

/**
 * Adjustment layers in the interface (28.8): the editor for each kind (in
 * Properties when an adjustment layer is active), the owner's Curves and
 * Develop (28.12) panels made live, the histogram, presets, before/after and
 * clipping warnings.
 */

type AdjLayer = CreativeObject<ForgeAdjustmentDomain>

export function adjustWords(text: ForgeCatalog): AdjustWords {
  return { names: text.adjust.kinds, newLayer: text.adjust.newLayer, change: text.adjust.change }
}

const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo)

/** The Layer menu's "New adjustment layer" entries: every kind. */
export function adjustmentMenu(editor: ForgeEditor, text: ForgeCatalog, readOnly: boolean): MenuEntry[] {
  return ADJUSTMENT_KINDS.map((kind) => ({ id: kind, label: text.adjust.kinds[kind], disabled: readOnly, onSelect: () => void addAdjustmentLayer(editor, kind, adjustWords(text)) }))
}

function download(name: string, body: string): void {
  const url = URL.createObjectURL(new Blob([body], { type: 'text/plain' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Export an adjustment as a 33³ `.cube`: what it does to every colour, as graders exchange it. */
export function exportAdjustmentLut(layer: ForgeLayer): void {
  if (!isAdjustmentLayer(layer)) return
  const size = 33
  download(`${layer.name.replace(/[^\w\- ]+/g, '').trim() || 'adjustment'}.cube`, writeCube(layer.name, size, sampleCube(layer.domain.adjustment, size)))
}

/* ------------------------------------------------------------------ */
/* Histogram                                                           */
/* ------------------------------------------------------------------ */

/** The histogram of what is shown, recounted shortly after the picture changes. */
export function useHistogram(editor: ForgeEditor, scoped: boolean): HistogramStats | null {
  const version = useEditorVersion(editor)
  const [stats, setStats] = useState<HistogramStats | null>(null)
  useEffect(() => {
    let cancelled = false
    const t = setTimeout(() => {
      void histogramOf(editor, scoped).then((s) => {
        if (!cancelled && s) setStats(s)
      })
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [editor, scoped, version])
  return stats
}

/** The histogram: its three colours over one another, or the one channel asked for; its figures folded under it. */
export function HistogramView({ editor, channel }: { editor: ForgeEditor; channel?: 'luminosity' | 'red' | 'green' | 'blue' }) {
  const text = useForgeText()
  const a = text.adjust
  const h = text.visual.histogram
  const [scoped, setScoped] = useState(false)
  const stats = useHistogram(editor, scoped)
  const pct = (v: number) => (v * 100).toFixed(v > 0 && v < 0.001 ? 3 : 1)
  return (
    <div className="flex flex-col gap-1" role="group" aria-label={a.histogram}>
      <HistogramGraph stats={stats} channel={channel} />
      <div className="flex justify-between text-[10px] text-muted">
        <span>{!channel ? h.colours : channel === 'luminosity' ? a.histogram : a.channels[channel]}</span>
        <span>{h.bits(editor.payload?.depth ?? 8)}</span>
      </div>
      {stats && (stats.clippedShadows > 0 || stats.clippedHighlights > 0) && <p className="text-[10px] text-muted">{a.clipped(pct(stats.clippedShadows), pct(stats.clippedHighlights))}</p>}
      <details>
        <summary className="cursor-pointer rounded text-[10px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">{h.figures}</summary>
        <div className="flex flex-col gap-1.5 pt-1.5">
          {stats ? (
            <dl className="grid grid-cols-4 gap-x-2 text-[10px] text-muted tabular-nums">
              <dt>{a.mean}</dt>
              <dd className="text-ink">{stats.mean.toFixed(1)}</dd>
              <dt>{a.stdDev}</dt>
              <dd className="text-ink">{stats.stdDev.toFixed(1)}</dd>
              <dt>{a.median}</dt>
              <dd className="text-ink">{stats.median}</dd>
              <dt>{a.pixels}</dt>
              <dd className="text-ink">{stats.pixels.toLocaleString()}</dd>
            </dl>
          ) : (
            <p className="text-[10px] text-muted">{a.computing}</p>
          )}
          <ToggleRow label={a.scoped} on={scoped} onChange={setScoped} />
        </div>
      </details>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Before/after, clipping, presets                                     */
/* ------------------------------------------------------------------ */

/** Press and hold: the picture without its adjustments, for as long as it is held. */
export function BeforeButton({ editor }: { editor: ForgeEditor }) {
  const a = useForgeText().adjust
  const hold = (on: boolean) => editor.setBeforeAdjustments(on)
  return (
    <button
      type="button"
      title={a.beforeHint}
      aria-pressed={editor.beforeAdjustments}
      onPointerDown={() => hold(true)}
      onPointerUp={() => hold(false)}
      onPointerLeave={() => hold(false)}
      onKeyDown={(e) => {
        if (e.key === ' ' || e.key === 'Enter') hold(true)
      }}
      onKeyUp={() => hold(false)}
      onBlur={() => hold(false)}
      className={`h-7 cursor-pointer rounded-md border px-2 text-[11px] focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${editor.beforeAdjustments ? 'border-accent bg-panel2 text-ink' : 'border-bord bg-panel text-muted hover:text-ink'}`}
    >
      {a.before}
    </button>
  )
}

function usePresets(projectId: string): AdjustmentPreset[] {
  const [list, setList] = useState(() => projectAdjustmentPresets.get(projectId))
  useEffect(() => projectAdjustmentPresets.subscribe(projectId, setList), [projectId])
  return list
}

function AdjustmentHeader({ editor, layer, readOnly, set }: { editor: ForgeEditor; layer: AdjLayer; readOnly: boolean; set: (adj: Adjustment) => void }) {
  const a = useForgeText().adjust
  const adj = layer.domain.adjustment
  const presets = usePresets(editor.projectId).filter((p) => p.kind === adj.kind)
  const [naming, setNaming] = useState<string | null>(null)
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 text-[12px] text-ink">
        <CreativeIcon id="forge.layers.adjustment" size={14} />
        <span className="min-w-0 flex-1 truncate">{a.kinds[adj.kind]}</span>
        <BeforeButton editor={editor} />
      </div>
      <div className="flex items-center gap-1">
        <select
          aria-label={a.choosePreset}
          value=""
          disabled={readOnly || !presets.length}
          onChange={(e) => {
            const p = presets.find((x) => x.id === e.target.value)
            if (p) set(presetAdjustment(p))
          }}
          className="h-7 min-w-0 flex-1 cursor-pointer rounded-md border border-bord bg-panel2 px-1.5 text-[11px] text-ink"
        >
          <option value="">{a.presets}</option>
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {presets.length > 0 && (
          <button type="button" aria-label={a.reset} title={a.reset} disabled={readOnly} onClick={() => set(defaultAdjustment(adj.kind))} className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-muted hover:text-ink">
            <CreativeIcon id="forge.ui.reset" size={13} />
          </button>
        )}
      </div>
      {naming === null ? (
        <div className="flex flex-wrap gap-1">
          <ActionButton icon={<CreativeIcon id="ui.add" size={13} />} label={a.savePreset} onClick={() => setNaming(a.kinds[adj.kind])} />
          {!presets.length && <ActionButton icon={<CreativeIcon id="forge.ui.reset" size={13} />} label={a.reset} onClick={() => !readOnly && set(defaultAdjustment(adj.kind))} />}
          <ActionButton icon={<CreativeIcon id="tool.export" size={13} />} label={a.exportLut} onClick={() => exportAdjustmentLut(layer)} />
        </div>
      ) : (
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault()
            if (naming.trim()) saveAdjustmentPreset(editor.projectId, naming, adj)
            setNaming(null)
          }}
        >
          <input autoFocus aria-label={a.presetName} value={naming} onChange={(e) => setNaming(e.target.value)} className="h-7 min-w-0 flex-1 rounded-md border border-bord bg-panel2 px-2 text-[11px] text-ink outline-none focus:border-accent" />
          <button type="submit" className="h-7 cursor-pointer rounded-md bg-[var(--active-fill)] px-2 text-[11px] font-medium text-[var(--on-active-fill)]">
            {a.save}
          </button>
          <button type="button" onClick={() => setNaming(null)} className="h-7 cursor-pointer rounded-md px-2 text-[11px] text-muted hover:text-ink">
            {a.cancel}
          </button>
        </form>
      )}
      <ToggleRow label={a.clipWarnings} on={editor.clipWarnings} onChange={(on) => editor.setClipWarnings(on)} />
      {presets.length > 0 && (
        <ul className="flex flex-col gap-0.5" aria-label={a.presets}>
          {presets.map((p) => (
            <li key={p.id} className="flex items-center gap-1 text-[11px] text-muted">
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <button type="button" aria-label={`${a.reset}: ${p.name}`} title={p.name} disabled={readOnly} onClick={() => deleteAdjustmentPreset(editor.projectId, p.id)} className="cursor-pointer rounded p-0.5 hover:text-ink">
                <CreativeIcon id="forge.ui.delete" size={11} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* The editors                                                         */
/* ------------------------------------------------------------------ */

const toHex = (c: readonly number[]) => '#' + c.map((v) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0')).join('')
const fromHex = (h: string): [number, number, number] => {
  const m = /^#([0-9a-f]{6})$/i.exec(h)
  if (!m) return [0, 0, 0]
  const n = parseInt(m[1], 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

function LevelsEditor({ editor, adj, set }: { editor: ForgeEditor; adj: Extract<Adjustment, { kind: 'levels' }>; set: (a: Adjustment) => void }) {
  const a = useForgeText().adjust
  const [ch, setCh] = useState<'master' | 'red' | 'green' | 'blue'>('master')
  const c = adj[ch]
  const put = (change: Partial<LevelsChannel>) => set({ ...adj, [ch]: { ...c, ...change } })
  const lv = (v: number) => Math.round(v * 255)
  return (
    <>
      <SelectField label={a.channel} value={ch} options={(['master', 'red', 'green', 'blue'] as const).map((k) => ({ value: k, label: a.channels[k] }))} onChange={(v) => setCh(v as typeof ch)} />
      <HistogramView editor={editor} channel={ch === 'master' ? undefined : ch} />
      <Row>
        <NumberField label={a.inBlack} value={lv(c.inBlack)} min={0} max={254} onChange={(v) => put({ inBlack: Math.min(clamp(v, 0, 254) / 255, c.inWhite - 1 / 255) })} />
        <NumberField label={a.gamma} value={Math.round(c.gamma * 100) / 100} min={0.1} max={10} onChange={(v) => put({ gamma: clamp(v, 0.1, 10) })} />
        <NumberField label={a.inWhite} value={lv(c.inWhite)} min={1} max={255} onChange={(v) => put({ inWhite: Math.max(clamp(v, 1, 255) / 255, c.inBlack + 1 / 255) })} />
      </Row>
      <Row>
        <NumberField label={a.outBlack} value={lv(c.outBlack)} min={0} max={255} onChange={(v) => put({ outBlack: clamp(v, 0, 255) / 255 })} />
        <NumberField label={a.outWhite} value={lv(c.outWhite)} min={0} max={255} onChange={(v) => put({ outWhite: clamp(v, 0, 255) / 255 })} />
      </Row>
    </>
  )
}

export function CurvesEditor({ editor, layer, adj, set }: { editor: ForgeEditor; layer: AdjLayer; adj: Extract<Adjustment, { kind: 'curves' }>; set: (a: Adjustment) => void }) {
  const text = useForgeText()
  const a = text.adjust
  const [ch, setCh] = useState<'master' | 'red' | 'green' | 'blue'>('master')
  const stats = useHistogram(editor, false)
  const colors: Record<typeof ch, string | undefined> = { master: undefined, red: '#f2555a', green: '#3fb950', blue: '#4c8dff' }
  const targeted = editor.targetedCurves?.layerId === layer.id
  return (
    <>
      <Segmented
        label={a.channel}
        value={ch}
        options={(['master', 'red', 'green', 'blue'] as const).map((k) => ({ value: k, label: a.channels[k], color: colors[k] }))}
        onChange={(k) => {
          setCh(k)
          if (targeted) editor.setTargetedCurves({ layerId: layer.id, channel: k })
        }}
      />
      <CurveEditor
        label={`${a.kinds.curves} · ${a.channels[ch]}`}
        points={adj[ch]}
        onChange={(pts: CurvePointData[]) => set({ ...adj, [ch]: pts })}
        words={{ input: text.paint.curveInput, output: text.paint.curveOutput, point: text.paint.curvePoint, help: text.paint.curveHelp }}
        scale={255}
        color={colors[ch]}
        histogram={stats ? (ch === 'master' ? stats.luminosity : stats[ch]) : null}
        height={180}
      />
      <ToggleRow label={a.targeted} on={targeted} onChange={(on) => editor.setTargetedCurves(on ? { layerId: layer.id, channel: ch } : null)} />
      {targeted && <p className="text-[11px] leading-snug text-muted">{a.targetedHint}</p>}
    </>
  )
}

function ChannelMixerEditor({ adj, set }: { adj: Extract<Adjustment, { kind: 'channelMixer' }>; set: (a: Adjustment) => void }) {
  const a = useForgeText().adjust
  const [out, setOut] = useState<'red' | 'green' | 'blue'>('red')
  const key = adj.monochrome ? 'gray' : out
  const row = adj[key]
  const put = (i: number, v: number) => set({ ...adj, [key]: row.map((x, k) => (k === i ? v : x)) as [number, number, number, number] })
  return (
    <>
      <ToggleRow label={a.monochrome} on={adj.monochrome} onChange={(on) => set({ ...adj, monochrome: on })} />
      {!adj.monochrome && <SelectField label={a.outputChannel} value={out} options={(['red', 'green', 'blue'] as const).map((k) => ({ value: k, label: a.channels[k] }))} onChange={(v) => setOut(v as typeof out)} />}
      <Signed label={a.channels.red} value={row[0]} min={-200} max={200} unit="%" onChange={(v) => put(0, v)} />
      <Signed label={a.channels.green} value={row[1]} min={-200} max={200} unit="%" onChange={(v) => put(1, v)} />
      <Signed label={a.channels.blue} value={row[2]} min={-200} max={200} unit="%" onChange={(v) => put(2, v)} />
      <Signed label={a.constant} value={row[3]} min={-200} max={200} unit="%" onChange={(v) => put(3, v)} />
    </>
  )
}

function SelectiveColorEditor({ adj, set }: { adj: Extract<Adjustment, { kind: 'selectiveColor' }>; set: (a: Adjustment) => void }) {
  const a = useForgeText().adjust
  const [range, setRange] = useState<SelectiveRange>('reds')
  const v = adj.ranges[range]
  const put = (i: number, x: number) => set({ ...adj, ranges: { ...adj.ranges, [range]: v.map((y, k) => (k === i ? x : y)) as [number, number, number, number] } })
  return (
    <>
      <SelectField label={a.range} value={range} options={SELECTIVE_RANGES.map((k) => ({ value: k, label: a.ranges[k] }))} onChange={(x) => setRange(x as SelectiveRange)} />
      <Signed label={a.cyan} value={v[0]} unit="%" onChange={(x) => put(0, x)} />
      <Signed label={a.magenta} value={v[1]} unit="%" onChange={(x) => put(1, x)} />
      <Signed label={a.yellow} value={v[2]} unit="%" onChange={(x) => put(2, x)} />
      <Signed label={a.black} value={v[3]} unit="%" onChange={(x) => put(3, x)} />
      <SelectField label={a.method} value={adj.relative ? 'relative' : 'absolute'} options={[{ value: 'relative', label: a.relative }, { value: 'absolute', label: a.absolute }]} onChange={(x) => set({ ...adj, relative: x === 'relative' })} />
    </>
  )
}

function GradientMapEditor({ adj, set }: { adj: Extract<Adjustment, { kind: 'gradientMap' }>; set: (a: Adjustment) => void }) {
  const a = useForgeText().adjust
  const stops = adj.stops
  const css = `linear-gradient(to right, ${stops.map((s) => `${toHex(s.color)} ${Math.round(s.pos * 100)}%`).join(', ')})`
  const put = (i: number, change: Partial<(typeof stops)[number]>) => set({ ...adj, stops: stops.map((s, k) => (k === i ? { ...s, ...change } : s)).sort((x, y) => x.pos - y.pos) })
  return (
    <>
      <div className="h-6 w-full rounded-md border border-bord" style={{ backgroundImage: css, transform: adj.reverse ? 'scaleX(-1)' : undefined }} role="img" aria-label={a.stops} />
      <ul className="flex flex-col gap-1.5" aria-label={a.stops}>
        {stops.map((s, i) => (
          <li key={i} className="flex items-end gap-2">
            <label className="flex flex-col gap-1 text-[10px] text-muted">
              {a.stopColor}
              <input type="color" value={toHex(s.color)} onChange={(e) => put(i, { color: fromHex(e.target.value) })} className="h-8 w-10 cursor-pointer rounded border border-bord bg-panel2" />
            </label>
            <div className="min-w-0 flex-1">
              <NumberField label={a.position} value={Math.round(s.pos * 100)} unit="%" min={0} max={100} onChange={(v) => put(i, { pos: clamp(v, 0, 100) / 100 })} />
            </div>
            <button type="button" aria-label={a.removeStop} title={a.removeStop} disabled={stops.length <= 2} onClick={() => set({ ...adj, stops: stops.filter((_, k) => k !== i) })} className="mb-1 cursor-pointer rounded p-1 text-muted hover:text-ink disabled:opacity-40">
              <CreativeIcon id="forge.ui.delete" size={12} />
            </button>
          </li>
        ))}
      </ul>
      <ActionButton icon={<CreativeIcon id="ui.add" size={13} />} label={a.addStop} onClick={() => stops.length < 32 && set({ ...adj, stops: [...stops, { pos: 0.5, color: [0.5, 0.5, 0.5] as [number, number, number] }].sort((x, y) => x.pos - y.pos) })} />
      <ToggleRow label={a.reverse} on={adj.reverse} onChange={(on) => set({ ...adj, reverse: on })} />
    </>
  )
}

function ColorLookupEditor({ adj, set }: { adj: Extract<Adjustment, { kind: 'colorLookup' }>; set: (a: Adjustment) => void }) {
  const a = useForgeText().adjust
  const file = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const loaded = adj.name || adj.size > 2
  return (
    <>
      <p className="text-[11px] text-muted">{loaded ? a.lutName(adj.name, adj.size, adj.dimension) : a.noLut}</p>
      <ActionButton icon={<CreativeIcon id="ui.add" size={13} />} label={a.loadLut} onClick={() => file.current?.click()} />
      <input
        ref={file}
        type="file"
        accept=".cube"
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          try {
            set(parseCube(await f.text(), f.name.replace(/\.cube$/i, '')))
            setError(null)
          } catch (err) {
            const why = err instanceof CubeError ? (a.lutWhy[err.reason] as (...values: readonly (number | string)[]) => string)(...err.values) : a.lutWhy.unknown()
            setError(a.lutFailed(why))
          }
        }}
      />
      {error && (
        <p role="alert" className="text-[11px] text-muted">
          {error}
        </p>
      )}
    </>
  )
}

/** The controls of an adjustment layer's kind, in Properties. */
export function AdjustmentEditor({ editor, layer, readOnly }: { editor: ForgeEditor; layer: AdjLayer; readOnly: boolean }) {
  const text = useForgeText()
  const a = text.adjust
  const adj = layer.domain.adjustment
  const set = (next: Adjustment) => {
    if (!readOnly) setAdjustment(editor, layer.id, next, adjustWords(text))
  }
  let body: React.ReactNode = null
  switch (adj.kind) {
    case 'levels':
      body = <LevelsEditor editor={editor} adj={adj} set={set} />
      break
    case 'curves':
      body = <CurvesEditor editor={editor} layer={layer} adj={adj} set={set} />
      break
    case 'exposure':
      body = (
        <>
          <Signed label={a.exposure} value={adj.exposure} min={-5} max={5} step={0.01} onChange={(v) => set({ ...adj, exposure: v })} />
          <Signed label={a.offset} value={adj.offset} min={-0.5} max={0.5} step={0.001} onChange={(v) => set({ ...adj, offset: v })} />
          <SliderField label={a.gammaCorrection} value={adj.gamma} min={0.1} max={9.99} step={0.01} format={(v) => v.toFixed(2)} onChange={(v) => set({ ...adj, gamma: v })} />
        </>
      )
      break
    case 'brightnessContrast':
      body = (
        <>
          <Signed label={a.brightness} value={adj.brightness} min={-150} max={150} onChange={(v) => set({ ...adj, brightness: v })} />
          <Signed label={a.contrast} value={adj.contrast} min={-50} max={100} onChange={(v) => set({ ...adj, contrast: v })} />
        </>
      )
      break
    case 'vibrance':
      body = (
        <>
          <Signed label={a.vibrance} value={adj.vibrance} onChange={(v) => set({ ...adj, vibrance: v })} />
          <Signed label={a.saturation} value={adj.saturation} onChange={(v) => set({ ...adj, saturation: v })} />
        </>
      )
      break
    case 'hueSaturation':
      body = <HueSaturationEditor adj={adj} set={set} />
      break
    case 'colorBalance':
      body = <ColorBalanceEditor adj={adj} set={set} />
      break
    case 'blackWhite':
      body = (
        <>
          {HUE_RANGES.map((r) => (
            <Signed key={r} label={a.ranges[r]} value={adj[r]} min={-200} max={300} unit="%" onChange={(v) => set({ ...adj, [r]: v })} />
          ))}
          <ToggleRow label={a.tint} on={adj.tint} onChange={(on) => set({ ...adj, tint: on })} />
          {adj.tint && (
            <>
              <Signed label={a.hue} value={adj.tintHue} min={0} max={360} unit="°" onChange={(v) => set({ ...adj, tintHue: v })} />
              <Signed label={a.saturation} value={adj.tintSaturation} min={0} max={100} unit="%" onChange={(v) => set({ ...adj, tintSaturation: v })} />
            </>
          )}
        </>
      )
      break
    case 'photoFilter':
      body = (
        <>
          <label className="flex items-center justify-between text-[12px] text-ink">
            {a.filterColor}
            <input type="color" value={toHex(adj.color)} onChange={(e) => set({ ...adj, color: fromHex(e.target.value) })} className="h-7 w-10 cursor-pointer rounded border border-bord bg-panel2" />
          </label>
          <SliderField label={a.density} value={Math.round(adj.density * 100)} onChange={(v) => set({ ...adj, density: v / 100 })} />
          <ToggleRow label={a.preserveLuminosity} on={adj.preserveLuminosity} onChange={(on) => set({ ...adj, preserveLuminosity: on })} />
        </>
      )
      break
    case 'channelMixer':
      body = <ChannelMixerEditor adj={adj} set={set} />
      break
    case 'colorLookup':
      body = <ColorLookupEditor adj={adj} set={set} />
      break
    case 'selectiveColor':
      body = <SelectiveColorEditor adj={adj} set={set} />
      break
    case 'gradientMap':
      body = <GradientMapEditor adj={adj} set={set} />
      break
    case 'invert':
      body = <p className="text-[11px] text-muted">{a.invertNote}</p>
      break
    case 'posterize':
      body = <NumberField label={a.levels} value={adj.levels} min={2} max={255} onChange={(v) => set({ ...adj, levels: Math.round(clamp(v, 2, 255)) })} />
      break
    case 'threshold':
      body = (
        <>
          <HistogramView editor={editor} />
          <SliderField label={a.level} value={Math.round(adj.level * 255)} min={1} max={255} format={(v) => String(v)} onChange={(v) => set({ ...adj, level: v / 255 })} />
        </>
      )
      break
    case 'develop':
      body = <DevelopSliders adj={adj} set={set} />
      break
  }
  return (
    <PanelBody label={a.kinds[adj.kind]}>
      <AdjustmentHeader editor={editor} layer={layer} readOnly={readOnly} set={set} />
      <Divider />
      {body}
    </PanelBody>
  )
}

/* ------------------------------------------------------------------ */
/* The Curves panel                                                    */
/* ------------------------------------------------------------------ */

/**
 * The owner's Curves panel, live: the active Curves adjustment's channels,
 * curve and histogram, before/after and clipping — or, with none active, the
 * way to add one.
 */
export function ForgeCurvesPanelLive({ editor, readOnly }: { editor: ForgeEditor; readOnly: boolean }) {
  useEditorVersion(editor)
  const text = useForgeText()
  const a = text.adjust
  const layer = editor.activeLayer
  if (!layer || !isAdjustmentLayer(layer) || layer.domain.adjustment.kind !== 'curves') {
    return (
      <PanelBody label={a.kinds.curves}>
        <p className="text-[11px] leading-snug text-muted">{a.curvesExplain}</p>
        <ActionButton icon={<CreativeIcon id="forge.layers.adjustment" size={14} />} label={a.addCurves} onClick={() => !readOnly && void addAdjustmentLayer(editor, 'curves', adjustWords(text))} />
      </PanelBody>
    )
  }
  const adj = layer.domain.adjustment
  return (
    <PanelBody label={a.kinds.curves}>
      <div className="flex items-center gap-2">
        <SectionTitle>{layer.name}</SectionTitle>
        <span className="flex-1" />
        <BeforeButton editor={editor} />
      </div>
      <CurvesEditor editor={editor} layer={layer} adj={adj} set={(next) => !readOnly && setAdjustment(editor, layer.id, next, adjustWords(text))} />
      <ToggleRow label={a.clipWarnings} on={editor.clipWarnings} onChange={(on) => editor.setClipWarnings(on)} />
    </PanelBody>
  )
}

/* ------------------------------------------------------------------ */
/* The Develop panel (28.12)                                           */
/* ------------------------------------------------------------------ */

const isKind = (kind: AdjustmentKind) => (l: ForgeLayer | null | undefined): l is AdjLayer => !!l && isAdjustmentLayer(l) && l.domain.adjustment.kind === kind

/** The layer a tab edits: the active one if it is of the kind, else the topmost of that kind in the image. */
function layerOfKind(editor: ForgeEditor, kind: AdjustmentKind): AdjLayer | undefined {
  const is = isKind(kind)
  const active = editor.activeLayer
  if (is(active)) return active
  const p = editor.payload
  return p ? stackTopDown(p.tree).map((e) => e.layer).find(is) : undefined
}

type DevelopTab = 'basic' | 'mixer' | 'grading' | 'detail' | 'presets'

/**
 * The developer's tabs, and the adjustment each one is: Basic and Presets the
 * Develop layer, the colour ones the layers a photographer's colour controls
 * are. Detail is no adjustment: it is filters of the photograph itself.
 */
const DEVELOP_TABS: readonly { id: DevelopTab; kind: AdjustmentKind }[] = [
  { id: 'basic', kind: 'develop' },
  { id: 'mixer', kind: 'hueSaturation' },
  { id: 'grading', kind: 'colorBalance' },
  { id: 'detail', kind: 'develop' },
  { id: 'presets', kind: 'develop' },
]

/**
 * The owner's Develop panel, live, as a photographer's developer is laid out:
 * the histogram, then **Basic** (white balance, tone, presence), **Mixer** (hue,
 * saturation and lightness of each colour on its own), **Grading** (a cast for
 * the shadows, the midtones and the highlights), **Detail** (sharpness, noise,
 * the lens) and **Presets** (2026-12-31).
 *
 * The first three are one adjustment layer each — Develop, Hue/Saturation, Colour balance —
 * the active one if it is of the kind, else the topmost in the image, else the
 * way to add one. A layer, so what it does is non-destructive, re-editable,
 * maskable and saved with the document (#170), and works on any photograph;
 * and the same layer is what Properties edits, so the two always agree.
 */
export function ForgeDevelopPanelLive({ editor, readOnly }: { editor: ForgeEditor; readOnly: boolean }) {
  useEditorVersion(editor)
  const text = useForgeText()
  const a = text.adjust
  const tabs = a.developTabs
  const [tab, setTab] = useState<DevelopTab>('basic')
  const labels: Record<DevelopTab, string> = { basic: tabs.basic, mixer: tabs.mixer, grading: tabs.grading, detail: text.visual.develop.detail, presets: text.visual.develop.presets }
  const current = DEVELOP_TABS.find((t) => t.id === tab) ?? DEVELOP_TABS[0]
  const layer = layerOfKind(editor, current.kind)
  const words = adjustWords(text)
  const set = (next: Adjustment) => {
    if (layer && !readOnly) setAdjustment(editor, layer.id, next, words)
  }
  const explain = tab === 'basic' ? a.developExplain : tab === 'mixer' ? a.mixerExplain : a.gradingExplain
  const addLabel = tab === 'basic' ? a.addDevelop : tab === 'mixer' ? a.addMixer : a.addGrading
  return (
    <PanelBody label={text.panel.develop}>
      <HistogramView editor={editor} />
      <div role="tablist" aria-label={tabs.label} className="flex gap-0.5 rounded-md bg-panel2 p-0.5">
        {DEVELOP_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={t.id === tab}
            onClick={() => setTab(t.id)}
            className={`h-7 min-w-0 flex-auto cursor-pointer truncate rounded px-1 text-[11px] font-medium text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${t.id === tab ? 'bg-panel shadow-sm' : 'text-muted hover:text-ink'}`}
          >
            {labels[t.id]}
          </button>
        ))}
      </div>
      {tab === 'detail' ? (
        <DetailTab editor={editor} readOnly={readOnly} />
      ) : tab === 'presets' ? (
        <PresetsTab
          editor={editor}
          readOnly={readOnly}
          value={layer ? (layer.domain.adjustment as DevelopAdjustment) : null}
          apply={(next) => {
            if (layer) set(next)
            else if (!readOnly) addAdjustmentLayer(editor, 'develop', words, next)
          }}
        />
      ) : !layer ? (
        <>
          <p className="text-[11px] leading-snug text-muted">{explain}</p>
          <ActionButton icon={<CreativeIcon id="forge.layers.adjustment" size={14} />} label={addLabel} onClick={() => !readOnly && void addAdjustmentLayer(editor, current.kind, words)} />
        </>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <SectionTitle>{layer.name}</SectionTitle>
            <span className="flex-1" />
            <BeforeButton editor={editor} />
          </div>
          {tab === 'basic' && <DevelopSliders adj={layer.domain.adjustment as DevelopAdjustment} set={set} />}
          {tab === 'mixer' && <HueSaturationEditor adj={layer.domain.adjustment as Extract<Adjustment, { kind: 'hueSaturation' }>} set={set} />}
          {tab === 'grading' && <ColorBalanceEditor adj={layer.domain.adjustment as Extract<Adjustment, { kind: 'colorBalance' }>} set={set} />}
          <ActionButton icon={<CreativeIcon id="forge.ui.reset" size={13} />} label={a.reset} onClick={() => set(defaultAdjustment(current.kind))} />
          {tab === 'basic' && (
            <>
              <ToggleRow label={a.clipWarnings} on={editor.clipWarnings} onChange={(on) => editor.setClipWarnings(on)} />
              <p className="text-[10px] leading-snug text-muted">{a.developHint}</p>
            </>
          )}
        </>
      )}
    </PanelBody>
  )
}

export { ADJUSTMENT_KINDS }
export type { AdjustmentKind }
