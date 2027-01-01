import { useEffect, useState } from 'react'
import { creativeModes } from '@/lib/creative/core/modeRegistry'
import { useI18n } from '@/lib/i18n'
import { useStore } from '@/store/useStore'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { MenuEntry } from '@/components/ui/ContextMenu'
import type { RasterBlendMode } from '@/lib/creative/services/blendModes'
import { fromHex, toHex, type CreativeColor } from '@/lib/creative/services/color'
import { RASTER_GRADIENT_STYLES } from '@/lib/creative/services/gradientRamp'
import type { Gradient } from '@/lib/creative/services/gradients'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { addFillLayer, applyComp, convertToSmartObject, deleteComp, rasterizeLayer, renameComp, saveComp, setFillPaint, setLabel, updateComp, type LayerKindWords } from '@/lib/creative/modes/forge/editor/layerKinds'
import {
  addStyle,
  clearStyles,
  copyStyles,
  moveStyle,
  pasteStyles,
  removeStyle,
  setMaskHidesEffects,
  setStyleBlending,
  setStyleGradient,
  setStyleParams,
  type StyleWords,
} from '@/lib/creative/modes/forge/editor/layerStyles'
import { embedLinked, linkStatusOf, outdatedSources, refreshLinked, type LinkWords } from '@/lib/creative/modes/forge/editor/linkedObjects'
import { gradientFill, hexOr, PATTERN_KINDS, patternFill, solidFill, type FillSpec } from '@/lib/creative/modes/forge/model/fill'
import { isComputedLayer, isTiledLayer, LAYER_LABELS, type ForgeLayer, type ForgeSmartDomain, type LayerLabel } from '@/lib/creative/modes/forge/model/types'
import { registerCoreStyles } from '@/lib/creative/modes/forge/styles/core'
import { deleteStylePreset, presetStyles, projectStylePresets, saveStylePreset, type StylePreset } from '@/lib/creative/modes/forge/styles/presets'
import { registeredStyles, styleDefinition, type LayerStyles, type ParamSpec, type ParamValue, type StyleEffect } from '@/lib/creative/modes/forge/styles/registry'
import type { ForgeCatalog } from '@/lib/creative/modes/forge/i18n/messages'
import type { LinkStatus } from '@/lib/creative/services/links'
import { useForgeText } from './useForgeText'
import { ActionButton, Divider, NumberField, PanelBody, Row, SectionTitle, SelectField, SliderField, ToggleRow } from './forgeControls'
import { blendOptions, useEditorVersion } from './ForgePanels'

/**
 * The layer kinds of 28.3 in the interface: fill layers and smart objects in
 * the Layer menu and in Properties, layer styles and layer comps as panels, the
 * colour labels on the rows, and the banner that says a smart object's contents
 * are open. Each reads the catalogue (`forge.layerKinds`) and drives the editor
 * through `editor/layerKinds.ts`, `layerStyles.ts` and `linkedObjects.ts` — the
 * same functions a test calls.
 */

registerCoreStyles()

/** The CSS colour of a label. The label's name is always shown beside it: a colour is never the only cue. */
export const LABEL_COLORS: Readonly<Record<LayerLabel, string>> = {
  red: '#e5484d',
  orange: '#f76b15',
  yellow: '#d6a300',
  green: '#30a46c',
  blue: '#3e63dd',
  violet: '#8e4ec6',
  gray: '#8b8d98',
}

export function kindWords(text: ForgeCatalog): LayerKindWords {
  const h = text.layerKinds.history
  return {
    newFill: h.newFill,
    editFill: h.editFill,
    convertSmart: h.convertSmart,
    rasterize: h.rasterize,
    label: h.label,
    fillName: (kind) => h.fillNames[kind],
    smartName: h.smartName,
    comp: h.comp,
  }
}

export function styleWords(text: ForgeCatalog): StyleWords {
  const h = text.layerKinds.history.style
  return {
    name: (id) => styleName(text, id),
    add: h.add,
    change: h.change,
    remove: h.remove,
    reorder: h.reorder,
    maskEffects: h.maskEffects,
    paste: h.paste,
    clear: h.clear,
  }
}

export function linkWords(text: ForgeCatalog): LinkWords {
  const h = text.layerKinds.history
  return { place: h.placeLinked, update: h.updateLinked, embed: h.embedLinked, relink: h.relink, name: h.linkedName }
}

export function styleName(text: ForgeCatalog, id: string): string {
  const def = styleDefinition(id)
  return (def && (text.layerKinds.styles.names as Record<string, string>)[def.nameKey]) || id
}

/** Tell the person something short on the canvas, and take it down after a few seconds. */
export function announce(editor: ForgeEditor, message: string): void {
  editor.notice = { kind: 'info', detail: message }
  editor.touch(true)
  setTimeout(() => {
    if (editor.notice?.kind === 'info' && editor.notice.detail === message) {
      editor.notice = null
      editor.touch(true)
    }
  }, 5000)
}

/** The foreground colour as the hex a solid fill takes. */
function foregroundHex(editor: ForgeEditor): string {
  try {
    return toHex(editor.colors.fg)
  } catch {
    return '#808080'
  }
}

/* ------------------------------------------------------------------ */
/* The Layer menu                                                      */
/* ------------------------------------------------------------------ */

/** The entries the Layer menu adds for fill layers, smart objects, styles and labels. */
export function layerKindMenu(editor: ForgeEditor, text: ForgeCatalog, readOnly: boolean, say: (message: string) => void = (m) => announce(editor, m), onPlaceLinked: () => void = () => {}): MenuEntry[] {
  const k = text.layerKinds
  const words = kindWords(text)
  const active = editor.activeLayer
  const tiled = isTiledLayer(active ?? undefined)
  const smart = active && active.domain.type === 'forge.smart' ? (active.domain as ForgeSmartDomain) : null
  const linked = smart?.smart.source.kind === 'linked'
  const computed = isComputedLayer(active ?? undefined)
  return [
    {
      id: 'fill',
      label: k.menu.newFill,
      disabled: readOnly,
      submenu: [
        { id: 'solid', label: k.menu.solid, onSelect: () => addFillLayer(editor, solidFill(foregroundHex(editor)), words) },
        { id: 'gradient', label: k.menu.gradient, onSelect: () => addFillLayer(editor, gradientFill(), words) },
        { id: 'pattern', label: k.menu.pattern, onSelect: () => addFillLayer(editor, patternFill(), words) },
      ],
    },
    {
      id: 'smart',
      label: k.menu.smart,
      disabled: readOnly,
      submenu: [
        { id: 'convert', label: k.menu.convert, onSelect: () => void convertToSmartObject(editor, words) },
        { id: 'placeLinked', label: k.menu.placeLinked, onSelect: onPlaceLinked },
        { id: 'edit', label: k.menu.edit, disabled: !smart || linked, onSelect: () => void editor.beginSmartEdit(active?.id ?? null) },
        { id: 'update', label: k.menu.update, disabled: !linked, onSelect: () => active && void updateLinkedWithMessage(editor, active.id, text, say) },
        { id: 'embed', label: k.menu.embed, disabled: !linked, onSelect: () => active && void embedLinked(editor, active.id, linkWords(text)) },
        { id: 'rasterize', label: k.menu.rasterize, disabled: !computed, onSelect: () => active && void rasterizeLayer(editor, active.id, words) },
      ],
    },
    {
      id: 'style',
      label: k.menu.style,
      disabled: readOnly || !tiled,
      submenu: [
        ...registeredStyles()
          .filter((d) => !!(k.styles.names as Record<string, string>)[d.nameKey])
          .map((d) => ({ id: d.id, label: styleName(text, d.id), onSelect: () => active && addStyle(editor, active.id, d.id, styleWords(text)) })),
        { id: 'sepStyle', separator: true as const },
        { id: 'copyStyle', label: k.menu.copyStyle, disabled: !active?.domain.styles?.effects.length, onSelect: () => active && stash(copyStyles(editor, active.id)) },
        { id: 'pasteStyle', label: k.menu.pasteStyle, disabled: !styleClipboard, onSelect: () => styleClipboard && pasteStyles(editor, selectedIds(editor), styleClipboard, styleWords(text)) },
        { id: 'clearStyle', label: k.menu.clearStyle, disabled: !active?.domain.styles?.effects.length, danger: true, onSelect: () => clearStyles(editor, selectedIds(editor), styleWords(text)) },
      ],
    },
    {
      id: 'label',
      label: k.menu.label,
      disabled: readOnly || !active,
      submenu: [
        { id: 'none', label: k.labels.none, checked: !active?.domain.label, onSelect: () => setLabel(editor, selectedIds(editor), null, words) },
        ...LAYER_LABELS.map((l) => ({ id: l, label: k.labels[l], checked: active?.domain.label === l, onSelect: () => setLabel(editor, selectedIds(editor), l, words) })),
      ],
    },
  ]
}

let styleClipboard: LayerStyles | null = null
function stash(styles: LayerStyles | null): void {
  styleClipboard = styles
}

function selectedIds(editor: ForgeEditor): string[] {
  return editor.selectedLayers.size ? [...editor.selectedLayers] : editor.activeLayerId ? [editor.activeLayerId] : []
}

/** Update a linked layer and say what happened, in words the person reads. */
export async function updateLinkedWithMessage(editor: ForgeEditor, id: string, text: ForgeCatalog, say: (message: string) => void): Promise<void> {
  const r = await refreshLinked(editor, id, undefined, linkWords(text), true)
  const s = text.layerKinds.smart
  say(r === 'updated' ? s.updated : r === 'current' ? s.isCurrent : s.couldNot[r])
}

/* ------------------------------------------------------------------ */
/* Rows                                                                */
/* ------------------------------------------------------------------ */

/** What a layer's row says beyond its name: its kind, its label, its effects, the state of its link. */
export function kindRowFacts(layer: ForgeLayer, text: ForgeCatalog): { badges: string[]; color?: string; colorName?: string } {
  const k = text.layerKinds
  const d = layer.domain
  const badges: string[] = []
  if (d.type === 'forge.smart') badges.push(d.smart.source.kind === 'linked' ? k.kinds.linked : k.kinds.smart)
  if (d.type === 'forge.fill') badges.push(k.kinds.fill)
  if (d.type === 'forge.shape') badges.push(text.vector.kinds.shape)
  if (d.type === 'forge.text') badges.push(text.vector.kinds.text)
  if (d.styles?.effects.length) badges.push(k.styles.badge(d.styles.effects.length))
  if (d.label) return { badges, color: LABEL_COLORS[d.label], colorName: k.labels[d.label] }
  return { badges }
}

/* ------------------------------------------------------------------ */
/* Fill                                                                */
/* ------------------------------------------------------------------ */

function ColorInput({ label, value, onChange, disabled }: { label: string; value: string; onChange: (hex: string) => void; disabled?: boolean }) {
  return (
    <label className="flex items-center justify-between text-[12px] text-ink">
      {label}
      <input type="color" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className="h-7 w-10 cursor-pointer rounded border border-bord bg-panel2 disabled:cursor-not-allowed" />
    </label>
  )
}

const hexOf = (c: CreativeColor): string => {
  try {
    return toHex(c).slice(0, 7)
  } catch {
    return '#000000'
  }
}

/** A gradient's stops: each a colour and a place, as many as the ramp has. */
export function GradientStopsEditor({ gradient, onChange, readOnly, text }: { gradient: Gradient; onChange: (g: Gradient) => void; readOnly: boolean; text: ForgeCatalog }) {
  const f = text.layerKinds.fill
  const stops = gradient.stops
  const set = (i: number, change: Partial<Gradient['stops'][number]>) => onChange({ ...gradient, stops: stops.map((s, n) => (n === i ? { ...s, ...change } : s)) })
  return (
    <ul className="flex flex-col gap-2" aria-label={f.color}>
      {stops.map((s, i) => (
        <li key={i} className="flex items-center gap-2">
          <input
            type="color"
            aria-label={`${i === 0 ? f.startColor : i === stops.length - 1 ? f.endColor : f.color} ${i + 1}`}
            value={hexOf(s.color)}
            disabled={readOnly}
            onChange={(e) => {
              const c = fromHex(e.target.value)
              if (c) set(i, { color: { ...c, alpha: s.color.alpha } })
            }}
            className="h-7 w-10 flex-none cursor-pointer rounded border border-bord bg-panel2"
          />
          <input
            type="range"
            aria-label={`${f.color} ${i + 1}`}
            min={0}
            max={100}
            value={Math.round(s.offset * 100)}
            disabled={readOnly}
            onChange={(e) => set(i, { offset: Number(e.target.value) / 100 })}
            className="h-1 min-w-0 flex-1 cursor-pointer accent-accent"
          />
          <span className="w-9 flex-none text-right text-[11px] text-muted tabular-nums">{Math.round(s.offset * 100)} %</span>
        </li>
      ))}
    </ul>
  )
}

/** A fill layer's properties: its type, and what each type paints with. */
export function FillSection({ editor, layer, readOnly }: { editor: ForgeEditor; layer: ForgeLayer; readOnly: boolean }) {
  const text = useForgeText()
  const f = text.layerKinds.fill
  const words = kindWords(text)
  if (layer.domain.type !== 'forge.fill') return null
  const paint = layer.domain.paint
  const set = (next: FillSpec) => !readOnly && setFillPaint(editor, layer.id, next, words)
  const point = (label: string, value: number, apply: (v: number) => FillSpec) => (
    <NumberField label={label} value={Math.round(value * 1000) / 10} unit="%" min={-1000} max={1000} onChange={(v) => Number.isFinite(v) && set(apply(v / 100))} />
  )
  return (
    <>
      <SectionTitle>{f.title}</SectionTitle>
      <SelectField
        label={f.kind}
        value={paint.kind}
        options={(['solid', 'gradient', 'pattern'] as const).map((kind) => ({ value: kind, label: f.kinds[kind] }))}
        onChange={(v) => {
          if (v === paint.kind) return
          set(v === 'solid' ? solidFill(foregroundHex(editor)) : v === 'gradient' ? gradientFill() : patternFill())
        }}
      />
      {paint.kind === 'solid' && (
        <>
          <ColorInput label={f.color} value={paint.color} disabled={readOnly} onChange={(hex) => set({ ...paint, color: hexOr(hex, paint.color) })} />
          <SliderField label={f.alpha} value={Math.round(paint.alpha * 100)} onChange={(v) => set({ ...paint, alpha: v / 100 })} />
        </>
      )}
      {paint.kind === 'gradient' && (
        <>
          <SelectField label={f.shape} value={paint.style} options={RASTER_GRADIENT_STYLES.map((s) => ({ value: s, label: f.shapes[s] }))} onChange={(v) => set({ ...paint, style: v as typeof paint.style })} />
          <GradientStopsEditor gradient={paint.gradient} readOnly={readOnly} text={text} onChange={(g) => set({ ...paint, gradient: g })} />
          <Row>
            {point(f.startX, paint.from.x, (v) => ({ ...paint, from: { ...paint.from, x: v } }))}
            {point(f.startY, paint.from.y, (v) => ({ ...paint, from: { ...paint.from, y: v } }))}
          </Row>
          <Row>
            {point(f.endX, paint.to.x, (v) => ({ ...paint, to: { ...paint.to, x: v } }))}
            {point(f.endY, paint.to.y, (v) => ({ ...paint, to: { ...paint.to, y: v } }))}
          </Row>
          <ToggleRow label={f.reverse} on={paint.reverse} onChange={(on) => set({ ...paint, reverse: on })} />
        </>
      )}
      {paint.kind === 'pattern' && (
        <>
          <SelectField label={f.pattern} value={paint.pattern} options={PATTERN_KINDS.map((p) => ({ value: p, label: f.patterns[p] }))} onChange={(v) => set({ ...paint, pattern: v as typeof paint.pattern })} />
          <Row>
            <NumberField label={f.cell} value={paint.scale} unit="px" min={2} max={2048} onChange={(v) => Number.isFinite(v) && set({ ...paint, scale: v })} />
            <NumberField label={f.angle} value={paint.angle} unit="°" min={-360} max={360} onChange={(v) => Number.isFinite(v) && set({ ...paint, angle: v })} />
          </Row>
          <ColorInput label={f.color} value={paint.color} disabled={readOnly} onChange={(hex) => set({ ...paint, color: hexOr(hex, paint.color) })} />
          <ColorInput label={f.second} value={paint.color2} disabled={readOnly} onChange={(hex) => set({ ...paint, color2: hexOr(hex, paint.color2) })} />
          {paint.pattern === 'noise' && <NumberField label={f.seed} value={paint.seed} min={0} max={1_000_000_000} onChange={(v) => Number.isFinite(v) && set({ ...paint, seed: Math.round(v) })} />}
        </>
      )}
      <p className="text-[10px] leading-snug text-muted">{f.hint}</p>
      <ActionButton icon={<CreativeIcon id="forge.layers.pixel" size={13} />} label={text.layerKinds.smart.rasterize} onClick={() => !readOnly && void rasterizeLayer(editor, layer.id, kindWords(text))} />
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Smart object                                                        */
/* ------------------------------------------------------------------ */

/** A smart object's properties: where its content is, how its link stands, and what can be done with it. */
export function SmartSection({ editor, layer, readOnly }: { editor: ForgeEditor; layer: ForgeLayer; readOnly: boolean }) {
  const text = useForgeText()
  const s = text.layerKinds.smart
  const shared = useI18n().creative
  const [status, setStatus] = useState<LinkStatus | null>(null)
  const [outdated, setOutdated] = useState<string[]>([])
  const [message, setMessage] = useState('')
  const linked = layer.domain.type === 'forge.smart' && layer.domain.smart.source.kind === 'linked'
  const seen = layer.domain.type === 'forge.smart' && layer.domain.smart.source.kind === 'linked' ? layer.domain.smart.source.ref.seenAt : 0
  // how the link stands against its source, whenever this layer or what it last saw changes
  useEffect(() => {
    if (!linked) return
    let alive = true
    void linkStatusOf(editor, layer.id).then((st) => alive && setStatus(st))
    void outdatedSources(editor, layer.id).then((r) => alive && setOutdated(r.map((d) => d.title)), () => undefined)
    return () => {
      alive = false
    }
  }, [editor, layer.id, linked, seen])
  if (layer.domain.type !== 'forge.smart') return null
  const smart = layer.domain.smart
  const source = smart.source
  const m = smart.matrix
  const scale = Math.round(Math.hypot(m[0], m[3]) * 1000) / 10
  // the document a link points at, and the environment that owns it: "Edit original" opens it there (25.6)
  const original = source.kind === 'linked' && source.ref.target.type === 'document' ? { kind: source.documentKind, id: source.ref.target.documentId } : null
  const openOriginal = () => {
    const owner = original ? creativeModes.ownerOf(original.kind) : undefined
    if (original && owner) useStore.getState().openCreativeDocument(owner.id, original.id)
  }
  const converted = source.kind === 'linked' ? source.converted : undefined
  return (
    <>
      <SectionTitle>{s.title}</SectionTitle>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[12px]">
        <dt className="text-muted">{s.source}</dt>
        <dd className="text-ink">{source.kind === 'embedded' ? s.embedded : s.linked(source.title)}</dd>
        <dt className="text-muted">{s.rendition}</dt>
        <dd className="text-ink tabular-nums">
          {smart.width} × {smart.height} px
        </dd>
        <dt className="text-muted">{s.shownAt}</dt>
        <dd className="text-ink tabular-nums">{scale} %</dd>
        {source.kind === 'linked' && (
          <>
            <dt className="text-muted">{s.title}</dt>
            <dd className="text-ink" role="status">
              {status ? s.status[status] : '—'}
              {outdated.length > 0 && <span className="block">{text.interop.links.outdated(outdated.join(', '))}</span>}
            </dd>
            <dt className="text-muted">{s.colour}</dt>
            <dd className="text-ink">{converted?.length ? s.colourConverted(converted.map((c) => `${c.from} → ${c.to}`).join(', ')) : s.colourKept}</dd>
          </>
        )}
      </dl>
      {source.kind === 'embedded' ? (
        <ActionButton icon={<CreativeIcon id="forge.layers.smart" size={13} />} label={s.edit} onClick={() => !readOnly && void editor.beginSmartEdit(layer.id)} />
      ) : (
        <>
          <p className="text-[10px] leading-snug text-muted">{s.linkedHint}</p>
          <ActionButton
            icon={<CreativeIcon id="forge.layers.smart" size={13} />}
            label={s.update}
            onClick={() => {
              if (readOnly) return
              void (async () => {
                await updateLinkedWithMessage(editor, layer.id, text, setMessage)
                setStatus(await linkStatusOf(editor, layer.id))
              })()
            }}
          />
          {original && <ActionButton label={shared.link.editOriginal} onClick={openOriginal} />}
          <ActionButton label={s.embed} onClick={() => !readOnly && void embedLinked(editor, layer.id, linkWords(text))} />
          <p className="text-[10px] leading-snug text-muted">{s.embedWarn}</p>
        </>
      )}
      <ActionButton icon={<CreativeIcon id="forge.layers.pixel" size={13} />} label={s.rasterize} onClick={() => !readOnly && void rasterizeLayer(editor, layer.id, kindWords(text))} />
      <p className="text-[10px] leading-snug text-muted">{s.rasterizeWarn}</p>
      <p className="text-[10px] leading-snug text-muted">{s.hint}</p>
      {message && (
        <p role="status" aria-live="polite" className="text-[11px] text-ink">
          {message}
        </p>
      )}
    </>
  )
}

/** The bar over the canvas while a smart object's contents are open: where you are, and the two ways out. */
export function SmartEditBanner({ editor }: { editor: ForgeEditor }) {
  const text = useForgeText()
  const s = text.layerKinds.smart
  useEditorVersion(editor)
  const editing = editor.editingSmart
  if (!editing) return null
  return (
    <div role="region" aria-label={s.banner(editing.name)} className="flex h-9 flex-none items-center gap-2 border-b border-accent/60 bg-panel2 px-3 text-[12px] text-ink">
      <CreativeIcon id="forge.layers.smart" size={14} />
      <span className="min-w-0 flex-1 truncate font-medium">{s.banner(editing.name)}</span>
      <button
        type="button"
        onClick={() => void editor.finishSmartEdit(text.layerKinds.history.editSmart)}
        className="h-7 cursor-pointer rounded-md bg-[var(--active-fill)] px-3 text-[12px] font-medium text-[var(--on-active-fill)] focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        {s.returnToImage}
      </button>
      <button type="button" onClick={() => editor.cancelSmartEdit()} className="h-7 cursor-pointer rounded-md px-3 text-[12px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">
        {s.discard}
      </button>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Layer styles                                                        */
/* ------------------------------------------------------------------ */

function StyleParam({ spec, value, onChange, text, readOnly }: { spec: ParamSpec; value: ParamValue; onChange: (v: ParamValue) => void; text: ForgeCatalog; readOnly: boolean }) {
  const t = text.layerKinds.styles
  const label = (t.params as Record<string, string>)[spec.labelKey] ?? spec.key
  if (spec.kind === 'boolean') return <ToggleRow label={label} on={value === true} onChange={(on) => !readOnly && onChange(on)} />
  if (spec.kind === 'choice')
    return (
      <SelectField
        label={label}
        value={String(value)}
        options={(spec.choices ?? []).map((c) => ({ value: c, label: (t.choices as Record<string, string>)[c] ?? (text.blends as Record<string, string>)[c] ?? c }))}
        onChange={(v) => !readOnly && onChange(v)}
      />
    )
  if (spec.kind === 'color') return <ColorInput label={label} value={String(value)} disabled={readOnly} onChange={onChange} />
  const n = value as number
  return (
    <SliderField
      label={label}
      value={n}
      min={spec.min ?? 0}
      max={spec.max ?? 100}
      step={spec.step ?? 1}
      format={(v) => `${Math.round(v * 10) / 10}${spec.unit ? ` ${spec.unit}` : ''}`}
      onChange={(v) => !readOnly && onChange(v)}
    />
  )
}

function EffectRow({ effect, selected, onSelect, editor, layerId, readOnly, index, count, text }: { effect: StyleEffect; selected: boolean; onSelect: () => void; editor: ForgeEditor; layerId: string; readOnly: boolean; index: number; count: number; text: ForgeCatalog }) {
  const t = text.layerKinds.styles
  const words = styleWords(text)
  const known = !!styleDefinition(effect.style)
  const button = 'flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted hover:bg-panel hover:text-ink disabled:cursor-not-allowed disabled:opacity-40'
  return (
    <li className={`flex items-center gap-1 rounded-md border px-1.5 py-1 ${selected ? 'border-accent bg-panel2' : 'border-transparent'}`}>
      <input type="checkbox" aria-label={t.shown} checked={effect.enabled} disabled={readOnly} onChange={(e) => setStyleBlending(editor, layerId, effect.id, { enabled: e.target.checked }, words)} className="accent-accent" />
      <button type="button" aria-pressed={selected} onClick={onSelect} className={`min-w-0 flex-1 cursor-pointer truncate text-left text-[12px] ${known ? 'text-ink' : 'text-muted italic'}`}>
        {styleName(text, effect.style)}
      </button>
      <button type="button" aria-label={t.moveUp} title={t.moveUp} disabled={readOnly || index === count - 1} onClick={() => moveStyle(editor, layerId, effect.id, 'up', words)} className={button}>
        ↑
      </button>
      <button type="button" aria-label={t.moveDown} title={t.moveDown} disabled={readOnly || index === 0} onClick={() => moveStyle(editor, layerId, effect.id, 'down', words)} className={button}>
        ↓
      </button>
      <button type="button" aria-label={t.remove} title={t.remove} disabled={readOnly} onClick={() => removeStyle(editor, layerId, effect.id, words)} className={button}>
        <CreativeIcon id="forge.ui.delete" size={12} />
      </button>
    </li>
  )
}

function useStylePresets(projectId: string): StylePreset[] {
  const [list, setList] = useState(() => projectStylePresets.get(projectId))
  useEffect(() => projectStylePresets.subscribe(projectId, setList), [projectId])
  return list
}

export function ForgeStylesPanelLive({ editor, readOnly }: { editor: ForgeEditor; readOnly: boolean }) {
  useEditorVersion(editor)
  const presets = useStylePresets(editor.projectId)
  const [presetName, setPresetName] = useState('')
  const text = useForgeText()
  const t = text.layerKinds.styles
  const words = styleWords(text)
  const layer = editor.activeLayer
  const [selected, setSelected] = useState<string | null>(null)
  const tiled = isTiledLayer(layer ?? undefined)
  if (!layer || !tiled) {
    return (
      <PanelBody label={t.title}>
        <p className="text-[11px] leading-snug text-muted">{t.notTiled}</p>
      </PanelBody>
    )
  }
  const styles = layer.domain.styles
  const effects = styles?.effects ?? []
  const current = effects.find((e) => e.id === selected) ?? effects[effects.length - 1]
  const def = current ? styleDefinition(current.style) : undefined
  const options = registeredStyles()
    .filter((d) => !!(t.names as Record<string, string>)[d.nameKey])
    .map((d) => ({ value: d.id, label: styleName(text, d.id) }))
  return (
    <PanelBody label={t.title}>
      {editor.filterProxy && effects.length > 0 && (
        <p role="note" className="rounded-md border border-dashed border-bord px-2 py-1.5 text-[11px] leading-snug text-muted">
          {t.proxy}
        </p>
      )}
      <SelectField
        label={t.add}
        value=""
        options={[{ value: '', label: '—' }, ...options]}
        onChange={(v) => {
          if (!v || readOnly) return
          const id = addStyle(editor, layer.id, v, words)
          if (id) setSelected(id)
        }}
      />
      {effects.length === 0 ? (
        <p className="text-[11px] text-muted">{t.none}</p>
      ) : (
        <ul className="flex flex-col gap-1" aria-label={t.title}>
          {[...effects].reverse().map((e) => (
            <EffectRow key={e.id} effect={e} selected={e.id === current?.id} onSelect={() => setSelected(e.id)} editor={editor} layerId={layer.id} readOnly={readOnly} index={effects.indexOf(e)} count={effects.length} text={text} />
          ))}
        </ul>
      )}
      {current && def && (
        <>
          <Divider />
          <SectionTitle>{styleName(text, current.style)}</SectionTitle>
          {def.params.map((spec) => (
            <StyleParam key={spec.key} spec={spec} text={text} readOnly={readOnly} value={current.params[spec.key] ?? spec.default} onChange={(v) => setStyleParams(editor, layer.id, current.id, { [spec.key]: v }, words)} />
          ))}
          {def.gradient && current.gradient && <GradientStopsEditor gradient={current.gradient} readOnly={readOnly} text={text} onChange={(g) => setStyleGradient(editor, layer.id, current.id, g, words)} />}
          <SelectField label={t.blend} value={current.blend} options={blendOptions(text, false)} onChange={(v) => !readOnly && setStyleBlending(editor, layer.id, current.id, { blend: v as RasterBlendMode }, words)} />
          <SliderField label={t.opacity} value={Math.round(current.opacity * 100)} onChange={(v) => !readOnly && setStyleBlending(editor, layer.id, current.id, { opacity: v / 100 }, words)} />
        </>
      )}
      {effects.length > 0 && (
        <>
          <Divider />
          <ToggleRow label={t.maskHides} on={!!styles?.maskHidesEffects} onChange={(on) => !readOnly && setMaskHidesEffects(editor, layer.id, on, words)} />
          <p className="-mt-2 text-[10px] leading-snug text-muted">{t.maskHidesHint}</p>
          <div className="flex items-center gap-1">
            <ActionButton label={t.copy} onClick={() => stash(copyStyles(editor, layer.id))} />
            <ActionButton label={t.paste} onClick={() => !readOnly && styleClipboard && pasteStyles(editor, selectedIds(editor), styleClipboard, words)} />
            <ActionButton label={t.clear} onClick={() => !readOnly && clearStyles(editor, selectedIds(editor), words)} />
          </div>
        </>
      )}
      <Divider />
      <SectionTitle>{t.presets}</SectionTitle>
      {effects.length > 0 && (
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault()
            if (!readOnly && styles && presetName.trim()) {
              saveStylePreset(editor.projectId, presetName, styles)
              setPresetName('')
            }
          }}
        >
          <input aria-label={t.presetName} value={presetName} onChange={(e) => setPresetName(e.target.value)} placeholder={t.presetName} className="h-7 min-w-0 flex-1 rounded bg-panel2 px-2 text-[12px] text-ink" />
          <button type="submit" disabled={readOnly || !presetName.trim()} className="h-7 cursor-pointer rounded px-2 text-[11px] font-medium text-ink hover:bg-panel2 disabled:cursor-not-allowed disabled:opacity-40">
            {t.savePreset}
          </button>
        </form>
      )}
      {presets.length === 0 ? (
        <p className="text-[11px] text-muted">{t.noPresets}</p>
      ) : (
        <ul className="flex flex-col gap-1" aria-label={t.presets}>
          {presets.map((p) => (
            <li key={p.id} className="flex items-center gap-1 text-[12px] text-ink">
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <button type="button" disabled={readOnly} onClick={() => pasteStyles(editor, selectedIds(editor), presetStyles(p), words)} className="h-6 cursor-pointer rounded px-2 text-[11px] text-muted hover:bg-panel2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40">
                {t.applyPreset}
              </button>
              <button type="button" aria-label={t.deletePreset} title={t.deletePreset} disabled={readOnly} onClick={() => deleteStylePreset(editor.projectId, p.id)} className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted hover:bg-panel2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40">
                <CreativeIcon id="forge.ui.delete" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </PanelBody>
  )
}

/* ------------------------------------------------------------------ */
/* Layer comps                                                         */
/* ------------------------------------------------------------------ */

export function ForgeCompsPanelLive({ editor, readOnly }: { editor: ForgeEditor; readOnly: boolean }) {
  useEditorVersion(editor)
  const text = useForgeText()
  const c = text.layerKinds.comps
  const words = kindWords(text)
  const comps = editor.payload?.comps ?? []
  const [missing, setMissing] = useState(0)
  const button = 'flex h-7 cursor-pointer items-center justify-center rounded px-2 text-[11px] text-muted hover:bg-panel hover:text-ink disabled:cursor-not-allowed disabled:opacity-40'
  return (
    <PanelBody label={c.title}>
      <ActionButton icon={<CreativeIcon id="ui.add" size={13} />} label={c.add} onClick={() => !readOnly && saveComp(editor, c.defaultName(comps.length + 1), '', words)} />
      {comps.length === 0 ? (
        <p className="text-[11px] leading-snug text-muted">{c.none}</p>
      ) : (
        <ul className="flex flex-col gap-2" aria-label={c.title}>
          {comps.map((comp) => (
            <li key={comp.id} className="flex flex-col gap-1 rounded-md border border-bord p-2">
              <input
                aria-label={c.name}
                defaultValue={comp.name}
                disabled={readOnly}
                onBlur={(e) => e.target.value.trim() && e.target.value !== comp.name && renameComp(editor, comp.id, e.target.value, undefined, words)}
                className="h-7 w-full rounded bg-panel2 px-2 text-[12px] text-ink"
              />
              <div className="flex items-center gap-1">
                <button type="button" disabled={readOnly} onClick={() => setMissing(applyComp(editor, comp.id, words).missing.length)} className={button}>
                  {c.apply}
                </button>
                <button type="button" disabled={readOnly} onClick={() => updateComp(editor, comp.id, words)} className={button}>
                  {c.update}
                </button>
                <span className="flex-1" />
                <button type="button" aria-label={c.remove} title={c.remove} disabled={readOnly} onClick={() => deleteComp(editor, comp.id, words)} className={button}>
                  <CreativeIcon id="forge.ui.delete" size={12} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {missing > 0 && (
        <p role="status" className="text-[11px] text-ink">
          {c.missing(missing)}
        </p>
      )}
      <p className="text-[10px] leading-snug text-muted">{c.hint}</p>
    </PanelBody>
  )
}

