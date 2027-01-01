import { useEffect, useMemo, useState } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { stackTopDown } from '@/lib/creative/modes/forge/model/document'
import { isPixelLayer, isSmartLayer, type ForgeLayer } from '@/lib/creative/modes/forge/model/types'
import { HUE_RANGES, type Adjustment, type HueRangeName } from '@/lib/creative/modes/forge/adjust/types'
import { atStrength, DEVELOP_PRESETS, strengthOf, type DevelopAdjustment } from '@/lib/creative/modes/forge/adjust/developPresets'
import { deleteAdjustmentPreset, presetAdjustment, projectAdjustmentPresets, saveAdjustmentPreset, type AdjustmentPreset } from '@/lib/creative/modes/forge/adjust/presets'
import { tunedFilter, tuneFilter } from '@/lib/creative/modes/forge/editor/filtering'
import { useForgeText } from './useForgeText'
import { ActionButton, SectionTitle, Segmented, SelectField, SliderField, ToggleRow } from './forgeControls'
import { mixerTrack, ToneWheel, TRACKS } from './forgeVisuals'
import { filterWords } from './ForgeFilterPanels'

/**
 * The developer's controls as the owner's sheet "02 · Sviluppo fotografico"
 * draws them (2026-12-31): tones grouped by what they are for, a slider per colour
 * whose track is that colour, a wheel per tone, a list of presets, and the
 * detail and optics of the photograph itself.
 */

type Setter = (a: Adjustment) => void

export function Signed({ label, value, min = -100, max = 100, step = 1, unit = '', track, onChange }: { label: string; value: number; min?: number; max?: number; step?: number; unit?: string; track?: string; onChange: (v: number) => void }) {
  return <SliderField label={label} value={value} min={min} max={max} step={step} track={track} format={(v) => `${v > 0 && min < 0 ? '+' : ''}${v}${unit}`} onChange={onChange} />
}

/** The Develop layer's sliders: white balance, tone, presence. */
export function DevelopSliders({ adj, set }: { adj: DevelopAdjustment; set: Setter }) {
  const text = useForgeText()
  const f = text.fields
  const a = text.adjust
  const v = text.visual.develop
  const slider = (key: Exclude<keyof DevelopAdjustment, 'kind' | 'exposure'>, label: string, track?: string) => <Signed key={key} label={label} value={adj[key]} track={track} onChange={(n) => set({ ...adj, [key]: n })} />
  return (
    <>
      <SectionTitle>{v.whiteBalance}</SectionTitle>
      {slider('temperature', f.temperature, TRACKS.temperature)}
      {slider('tint', f.tint, TRACKS.tint)}
      <SectionTitle>{v.tone}</SectionTitle>
      <SliderField label={f.exposure} value={adj.exposure} min={-5} max={5} step={0.05} format={(n) => `${n > 0 ? '+' : ''}${n.toFixed(2)}`} onChange={(n) => set({ ...adj, exposure: n })} />
      {slider('contrast', f.contrast)}
      {slider('highlights', f.highlights)}
      {slider('shadows', f.shadows)}
      {slider('whites', a.ranges.whites)}
      {slider('blacks', a.ranges.blacks)}
      <SectionTitle>{v.presence}</SectionTitle>
      {slider('vibrance', f.vibrance, TRACKS.vibrance)}
      {slider('saturation', f.saturation, TRACKS.saturation)}
    </>
  )
}

type Mix = 'hue' | 'saturation' | 'lightness'

/** Hue/Saturation as a colour mixer: one of the three at a time, a slider per colour. */
export function HueSaturationEditor({ adj, set }: { adj: Extract<Adjustment, { kind: 'hueSaturation' }>; set: Setter }) {
  const text = useForgeText()
  const a = text.adjust
  const m = text.visual.mixer
  const [what, setWhat] = useState<Mix>('hue')
  const put = (range: 'master' | HueRangeName, v: number) => set({ ...adj, [range]: { ...adj[range], [what]: v } })
  const bounds = what === 'hue' ? { min: -180, max: 180, unit: '°' } : {}
  return (
    <>
      {adj.colorize ? (
        <>
          <Signed label={a.hue} value={adj.colorizeHue} min={0} max={360} unit="°" track={TRACKS.hue} onChange={(v) => set({ ...adj, colorizeHue: v })} />
          <Signed label={a.saturation} value={adj.colorizeSaturation} min={0} max={100} track={`linear-gradient(to right, #808080, hsl(${adj.colorizeHue} 100% 50%))`} onChange={(v) => set({ ...adj, colorizeSaturation: v })} />
          <Signed label={a.lightness} value={adj.colorizeLightness} track={`linear-gradient(to right, #000, hsl(${adj.colorizeHue} 80% 50%), #fff)`} onChange={(v) => set({ ...adj, colorizeLightness: v })} />
        </>
      ) : (
        <>
          <Segmented label={m.what} value={what} options={(['hue', 'saturation', 'lightness'] as const).map((k) => ({ value: k, label: m[k] }))} onChange={setWhat} />
          {HUE_RANGES.map((r) => (
            <Signed key={r} label={a.ranges[r]} value={adj[r][what]} {...bounds} track={mixerTrack(r, what)} onChange={(v) => put(r, v)} />
          ))}
          <Signed label={a.ranges.master} value={adj.master[what]} {...bounds} track={what === 'hue' ? TRACKS.hue : undefined} onChange={(v) => put('master', v)} />
        </>
      )}
      <ToggleRow label={a.colorize} on={adj.colorize} onChange={(on) => set({ ...adj, colorize: on })} />
    </>
  )
}

const TONES = ['shadows', 'midtones', 'highlights'] as const

/** Colour balance as three wheels; its nine numbers folded under them. */
export function ColorBalanceEditor({ adj, set }: { adj: Extract<Adjustment, { kind: 'colorBalance' }>; set: Setter }) {
  const text = useForgeText()
  const a = text.adjust
  const w = text.visual.wheel
  const [tone, setTone] = useState<(typeof TONES)[number]>('midtones')
  const t = adj[tone]
  const put = (i: number, v: number) => set({ ...adj, [tone]: t.map((x, k) => (k === i ? v : x)) as [number, number, number] })
  return (
    <>
      <div className="flex items-start gap-2">
        {TONES.map((k) => (
          <ToneWheel key={k} label={a.tones[k]} value={adj[k]} words={{ ...w, reset: (n) => n }} onChange={(v) => set({ ...adj, [k]: v })} />
        ))}
      </div>
      <details className="rounded-md border border-bord">
        <summary className="cursor-pointer rounded-md px-2 py-1.5 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">{w.numbers}</summary>
        <div className="flex flex-col gap-2 px-2 pb-2">
          <Segmented label={a.tone} value={tone} options={TONES.map((k) => ({ value: k, label: a.tones[k] }))} onChange={setTone} />
          <Signed label={a.cyanRed} value={t[0]} track="linear-gradient(to right, #00c8c8, #9a9a9f, #f04040)" onChange={(v) => put(0, v)} />
          <Signed label={a.magentaGreen} value={t[1]} track="linear-gradient(to right, #e040c0, #9a9a9f, #30b050)" onChange={(v) => put(1, v)} />
          <Signed label={a.yellowBlue} value={t[2]} track="linear-gradient(to right, #e8c020, #9a9a9f, #4060f0)" onChange={(v) => put(2, v)} />
        </div>
      </details>
      <ToggleRow label={a.preserveLuminosity} on={adj.preserveLuminosity} onChange={(on) => set({ ...adj, preserveLuminosity: on })} />
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Presets                                                             */
/* ------------------------------------------------------------------ */

function useDevelopPresets(projectId: string): AdjustmentPreset[] {
  const [list, setList] = useState(() => projectAdjustmentPresets.get(projectId))
  useEffect(() => {
    setList(projectAdjustmentPresets.get(projectId))
    return projectAdjustmentPresets.subscribe(projectId, setList)
  }, [projectId])
  return useMemo(() => list.filter((p) => p.kind === 'develop'), [list])
}

/** What a preset does, in a strip: a grey ramp and a skin tone, through its values roughly. A likeness, not a measurement. */
function presetSwatch(p: DevelopAdjustment): string {
  const css = (l: number) => {
    const tone = l + p.exposure * 8 + ((l - 50) * p.contrast) / 160 + (l > 50 ? p.highlights / 14 : p.shadows / 10)
    const s = Math.max(0, 26 * (1 + p.saturation / 100) + p.vibrance / 5)
    const hue = p.temperature < 0 ? 214 : 28
    const warm = p.saturation <= -100 ? 0 : Math.min(60, s + Math.abs(p.temperature) * 0.9)
    return `hsl(${hue} ${warm}% ${Math.min(94, Math.max(6, tone))}%)`
  }
  return `linear-gradient(120deg, ${css(14)}, ${css(46)} 50%, ${css(82)})`
}

export function PresetsTab({ editor, value, apply, readOnly }: { editor: ForgeEditor; value: DevelopAdjustment | null; apply: (a: DevelopAdjustment) => void; readOnly: boolean }) {
  const text = useForgeText()
  const v = text.visual.develop
  const own = useDevelopPresets(editor.projectId)
  const [query, setQuery] = useState('')
  const [from, setFrom] = useState<'all' | 'start' | 'saved'>('all')
  const [naming, setNaming] = useState<string | null>(null)
  const all = useMemo(
    () => [
      ...DEVELOP_PRESETS.map((p) => ({ id: p.id as string, name: v.names[p.id], adjustment: p.adjustment, own: false })),
      ...own.map((p) => ({ id: p.id, name: p.name, adjustment: presetAdjustment(p) as DevelopAdjustment, own: true })),
    ],
    [own, v],
  )
  // the one the layer is at: found from its values, so a preset moved away from is no longer the chosen one
  const current = useMemo(() => {
    if (!value) return null
    for (const p of all) {
      const s = strengthOf(p.adjustment, value)
      if (s !== null && (s > 0 || p.id === 'neutral')) return { id: p.id, strength: p.id === 'neutral' ? 100 : s }
    }
    return null
  }, [all, value])
  const q = query.trim().toLocaleLowerCase()
  const shown = all.filter((p) => (from === 'all' || (from === 'saved') === p.own) && (!q || p.name.toLocaleLowerCase().includes(q)))
  const chosen = current && all.find((p) => p.id === current.id)
  return (
    <>
      <label className="flex h-8 items-center gap-2 rounded-md border border-bord bg-panel2 px-2 text-muted focus-within:border-accent">
        <CreativeIcon id="forge.ui.search" size={13} />
        <input type="search" aria-label={v.searchPresets} placeholder={v.searchPresets} value={query} onChange={(e) => setQuery(e.target.value)} className="min-w-0 flex-1 bg-transparent text-[12px] text-ink outline-none placeholder:text-muted" />
      </label>
      {own.length > 0 && <SelectField label={v.collection} value={from} options={[{ value: 'all', label: v.all }, { value: 'start', label: v.start }, { value: 'saved', label: v.saved }]} onChange={(x) => setFrom(x as typeof from)} />}
      <ul aria-label={v.presets} className="flex flex-col gap-1">
        {shown.map((p) => {
          const on = current?.id === p.id
          return (
            <li key={p.id} className={`flex items-center gap-1 rounded-md border ${on ? 'border-accent bg-panel2' : 'border-transparent hover:bg-panel2'}`}>
              <button type="button" aria-pressed={on} disabled={readOnly} onClick={() => apply(p.adjustment)} className="flex h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1.5 text-left text-[12px] text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50">
                <span aria-hidden className="h-6 w-9 flex-none rounded border border-bord" style={{ background: presetSwatch(p.adjustment) }} />
                <span className="truncate">{p.name}</span>
              </button>
              {p.own && (
                <button type="button" aria-label={v.remove(p.name)} title={v.remove(p.name)} disabled={readOnly} onClick={() => deleteAdjustmentPreset(editor.projectId, p.id)} className="mr-1 flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted hover:text-ink">
                  <CreativeIcon id="forge.ui.delete" size={12} />
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {!shown.length && <p className="text-[11px] text-muted">{v.noPresets}</p>}
      {chosen && chosen.id !== 'neutral' && <SliderField label={text.visual.detail.amount} value={current.strength} min={1} disabled={readOnly} onChange={(s) => apply(atStrength(chosen.adjustment, s / 100))} />}
      {naming === null ? (
        <ActionButton icon={<CreativeIcon id="ui.add" size={13} />} label={v.save} disabled={readOnly || !value} onClick={() => setNaming('')} />
      ) : (
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault()
            if (value && naming.trim()) saveAdjustmentPreset(editor.projectId, naming, value)
            setNaming(null)
          }}
        >
          <input autoFocus aria-label={text.adjust.presetName} value={naming} onChange={(e) => setNaming(e.target.value)} className="h-7 min-w-0 flex-1 rounded-md border border-bord bg-panel2 px-2 text-[11px] text-ink outline-none focus:border-accent" />
          <button type="submit" className="h-7 cursor-pointer rounded-md bg-[var(--active-fill)] px-2 text-[11px] font-medium text-[var(--on-active-fill)]">
            {text.adjust.save}
          </button>
          <button type="button" onClick={() => setNaming(null)} className="h-7 cursor-pointer rounded-md px-2 text-[11px] text-muted hover:text-ink">
            {text.adjust.cancel}
          </button>
        </form>
      )}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Detail and optics                                                   */
/* ------------------------------------------------------------------ */

const takesFilters = (l: ForgeLayer | null | undefined): boolean => !!l && (isPixelLayer(l) || isSmartLayer(l))

/** The photograph a developer sharpens: the active layer if it has pixels, else the first visible one under it that does — an adjustment is over its photograph. */
export function photographOf(editor: ForgeEditor): ForgeLayer | null {
  const active: ForgeLayer | null | undefined = editor.activeLayer
  if (active && takesFilters(active)) return active
  const p = editor.payload
  if (!p) return null
  const stack = stackTopDown(p.tree).map((e) => e.layer)
  const from = active ? stack.findIndex((l) => l.id === active.id) : -1
  const shown = (l: ForgeLayer) => takesFilters(l) && !l.flags.hidden
  return stack.slice(from + 1).find(shown) ?? stack.find(shown) ?? stack.find(takesFilters) ?? null
}

export function DetailTab({ editor, readOnly }: { editor: ForgeEditor; readOnly: boolean }) {
  const text = useForgeText()
  const d = text.visual.detail
  const words = filterWords(text)
  const layer = photographOf(editor)
  if (!layer) return <p className="text-[11px] leading-snug text-muted">{d.explain}</p>
  const value = (filter: string, key: string, off: number) => {
    const item = tunedFilter(layer, filter)
    return item?.enabled && typeof item.params[key] === 'number' ? (item.params[key] as number) : off
  }
  const put = (filter: string, params: Record<string, number>, enabled: boolean) => !readOnly && tuneFilter(editor, layer.id, filter, params, enabled, words)
  const amount = value('unsharpMask', 'amount', 0)
  const radius = value('unsharpMask', 'radius', 1)
  const masking = value('unsharpMask', 'threshold', 0)
  const noise = value('reduceNoise', 'strength', 0)
  const keep = value('reduceNoise', 'preserveDetails', 60)
  const distortion = value('lens', 'distortion', 0)
  const vignette = value('lens', 'vignette', 0)
  const lens = (next: { distortion: number; vignette: number }) => put('lens', next, next.distortion !== 0 || next.vignette !== 0)
  const locked = readOnly || layer.flags.locked
  return (
    <>
      <p className="-mt-1 truncate text-[11px] text-muted">{d.on(layer.name)}</p>
      <SectionTitle>{d.sharpening}</SectionTitle>
      <SliderField label={d.amount} value={amount} max={300} disabled={locked} onChange={(v) => put('unsharpMask', { amount: Math.max(1, v), radius, threshold: masking }, v > 0)} />
      <SliderField label={d.radius} value={radius} min={0.1} max={10} step={0.1} disabled={locked || !amount} format={(v) => `${v} px`} onChange={(v) => put('unsharpMask', { radius: v }, true)} />
      <SliderField label={d.masking} value={masking} max={64} disabled={locked || !amount} format={(v) => String(v)} onChange={(v) => put('unsharpMask', { threshold: v }, true)} />
      <SectionTitle>{d.noise}</SectionTitle>
      <SliderField label={d.luminance} value={Math.round(noise * 10)} disabled={locked} format={(v) => String(v)} onChange={(v) => put('reduceNoise', { strength: v / 10, preserveDetails: keep }, v > 0)} />
      <SliderField label={d.keep} value={keep} disabled={locked || !noise} onChange={(v) => put('reduceNoise', { preserveDetails: v }, true)} />
      <SectionTitle>{d.optics}</SectionTitle>
      <Signed label={d.distortion} value={distortion} onChange={(v) => !locked && lens({ distortion: v, vignette })} />
      <Signed label={d.vignette} value={vignette} track="linear-gradient(to right, #1a1a1d, #8a8a90 50%, #f4f4f6)" onChange={(v) => !locked && lens({ distortion, vignette: v })} />
      <ActionButton
        icon={<CreativeIcon id="forge.ui.reset" size={13} />}
        label={d.reset}
        disabled={locked || !(amount || noise || distortion || vignette)}
        onClick={() => {
          put('unsharpMask', {}, false)
          put('reduceNoise', {}, false)
          put('lens', { distortion: 0, vignette: 0 }, false)
        }}
      />
    </>
  )
}
