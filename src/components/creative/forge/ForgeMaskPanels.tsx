import { useEffect, useRef, useState } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { addMaskFrom, applyMask, invertMask, maskToChannel, maskToSelection, refineMask, setMaskProps, type MaskSource, type MaskWords } from '@/lib/creative/modes/forge/editor/masks'
import { maskThumbnail } from '@/lib/creative/modes/forge/editor/maskThumbnail'
import { editChannelAsMask, exitQuickMask, enterQuickMask, setQuickMaskLook } from '@/lib/creative/modes/forge/editor/quickMask'
import { loadChannel, deleteChannel } from '@/lib/creative/modes/forge/editor/selection'
import { addVectorMask, rasterizeMaskPath, setVectorOptions, vectorHasShape, vectorOf, type VectorMaskWords } from '@/lib/creative/modes/forge/editor/vectorMask'
import { MAX_FEATHER } from '@/lib/creative/modes/forge/raster/maskFeather'
import { isPixelLayer, isTiledLayer, type ForgeLayer } from '@/lib/creative/modes/forge/model/types'
import type { ForgeCatalog } from '@/lib/creative/modes/forge/i18n/messages'
import { useForgeText } from './useForgeText'
import { ActionButton, Divider, SectionTitle, Segmented, SelectField, SliderField, ToggleRow } from './forgeControls'
import { useEditorVersion } from './ForgePanels'

/**
 * Masks in the interface (28.4): the Mask section of Properties — what the mask
 * is made from, whether it is on and linked, its density and feather, invert,
 * apply (with its warning), refine, load and save, the vector mask's rule — the
 * alpha channels and the quick mask in the Document panel, and the pair of
 * chips on a layer's row that say which of the layer and its mask the tools are
 * editing.
 *
 * Which one has the edit focus is shown three ways that do not rest on colour:
 * the chip is pressed (a heavier border, `aria-pressed`, a letter), the canvas
 * says it in words in a corner and rings itself, and the key that swaps them is
 * on the menu.
 */

export function maskWords(text: ForgeCatalog): MaskWords {
  const h = text.masks.history
  return { add: h.add, remove: h.remove, apply: h.apply, invert: h.invert, enable: h.enable, disable: h.disable, link: h.link, unlink: h.unlink, density: h.density, feather: h.feather, refine: h.refine, toSelection: h.toSelection, toChannel: h.toChannel, channelName: h.channelName }
}

export function vectorWords(text: ForgeCatalog): VectorMaskWords {
  const v = text.masks.history.vector
  return { add: v.add, edit: v.edit, props: v.props, rasterize: v.rasterize, remove: v.remove, editShape: text.vector.history.editShape }
}

/* ------------------------------------------------------------------ */
/* The chips on a layer's row                                          */
/* ------------------------------------------------------------------ */

/** A mask's thumbnail, drawn from the mask itself; a flat square until it can be. */
function MaskThumb({ editor, layer }: { editor: ForgeEditor; layer: ForgeLayer }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const mask = layer.domain.mask
  const version = useEditorVersion(editor)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    const px = maskThumbnail(editor, layer.id, 24)
    if (!canvas || !ctx || !px) return
    ctx.putImageData(new ImageData(new Uint8ClampedArray(px), 24, 24), 0, 0)
  }, [editor, layer.id, mask, version])
  return <canvas ref={ref} width={24} height={24} className="h-full w-full rounded-[1px]" aria-hidden style={{ background: mask?.background ? '#fff' : '#000' }} />
}

/**
 * The pair of chips beside a layer's name: its pixels and its mask. Pressing
 * one makes it the edit target; Shift on the mask's turns the mask off and on,
 * and a mask that is off is crossed through. The chip of what is being edited
 * has the heavy border and a letter in the corner.
 */
export function LayerMaskChips({ editor, layer }: { editor: ForgeEditor; layer: ForgeLayer }) {
  const text = useForgeText()
  const m = text.masks
  const mask = layer.domain.mask
  useEditorVersion(editor)
  if (!mask) return null
  const target = editor.activeTarget(layer.id)
  const chip = (editing: boolean) => `relative flex h-6 w-6 flex-none cursor-pointer items-center justify-center rounded-[3px] bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${editing ? 'border-2 border-accent' : 'border border-bord opacity-80 hover:opacity-100'}`
  const stop = (e: React.SyntheticEvent) => e.stopPropagation()
  return (
    <span className="flex items-center gap-0.5" role="group" aria-label={m.chip.target}>
      <button
        type="button"
        aria-pressed={target === 'content'}
        aria-label={m.chip.pixels(layer.name)}
        title={m.chip.pixels(layer.name)}
        className={chip(target === 'content')}
        onClick={(e) => {
          stop(e)
          editor.setEditTarget('content', layer.id)
        }}
        onPointerDown={stop}
        onDoubleClick={stop}
      >
        <CreativeIcon id={layer.domain.type === 'forge.fill' ? 'forge.layers.fill' : layer.domain.type === 'forge.smart' ? 'forge.layers.smart' : layer.domain.type === 'forge.shape' ? 'forge.layers.shape' : layer.domain.type === 'forge.text' ? 'forge.layers.text' : layer.domain.type === 'forge.group' ? 'forge.layers.group' : 'forge.layers.pixel'} size={12} />
        {target === 'content' && <span className="absolute -right-0.5 -bottom-0.5 rounded bg-[var(--active-fill)] px-[2px] text-[8px] leading-[10px] font-bold text-[var(--on-active-fill)]">P</span>}
      </button>
      <button
        type="button"
        aria-pressed={target === 'mask'}
        aria-label={`${m.chip.mask(layer.name)}${mask.enabled ? '' : `, ${m.chip.maskOff}`}`}
        title={`${m.chip.mask(layer.name)}${mask.vector ? ` · ${m.chip.path}` : ''}${mask.enabled ? '' : ` · ${m.chip.maskOff}`}`}
        className={chip(target === 'mask')}
        onClick={(e) => {
          stop(e)
          // Shift turns the mask off and on, as the reference editors do; a plain press chooses it as the edit target
          if (e.shiftKey) setMaskProps(editor, layer.id, { enabled: !mask.enabled }, maskWords(text))
          else editor.setEditTarget('mask', layer.id)
        }}
        onPointerDown={stop}
        onDoubleClick={stop}
      >
        <span className={`h-4 w-4 overflow-hidden rounded-[1px] border border-bord ${mask.enabled ? '' : 'opacity-40'}`}>
          <MaskThumb editor={editor} layer={layer} />
        </span>
        {!mask.enabled && <span className="pointer-events-none absolute inset-0" aria-hidden style={{ background: 'linear-gradient(to top right, transparent calc(50% - 1px), #f24822 calc(50% - 1px), #f24822 calc(50% + 1px), transparent calc(50% + 1px))' }} />}
        {mask.vector && <span className="absolute -top-0.5 -left-0.5 rounded bg-panel px-[2px] text-[8px] leading-[10px] font-bold text-ink">V</span>}
        {target === 'mask' && <span className="absolute -right-0.5 -bottom-0.5 rounded bg-[var(--active-fill)] px-[2px] text-[8px] leading-[10px] font-bold text-[var(--on-active-fill)]">M</span>}
      </button>
    </span>
  )
}

/**
 * What the tools are editing, in words in a corner of the canvas whenever it is
 * not the plain pixels of a layer with no mask: the mask of a layer, the pixels
 * of one that has a mask, the quick mask, a channel. The canvas rings itself too
 * (`editTargetRing`), so the answer to "what am I painting" never rests on
 * reading a panel.
 */
export function EditTargetBadge({ editor }: { editor: ForgeEditor }) {
  const text = useForgeText()
  const m = text.masks
  useEditorVersion(editor)
  const label = editTargetLabel(editor, text)
  if (!label) return null
  return (
    <p role="status" className="pointer-events-none absolute top-3 left-3 rounded-md border border-accent bg-panel px-2.5 py-1 text-[11px] font-medium text-ink shadow-sm" data-target={editor.quickMask ? 'quick' : editor.activeTarget()}>
      <span className="sr-only">{m.chip.target}: </span>
      {label}
    </p>
  )
}

export function editTargetLabel(editor: ForgeEditor, text: ForgeCatalog): string | null {
  const m = text.masks
  const q = editor.quickMask
  if (q) {
    if (q.source === 'selection') return m.editingQuick
    const id = q.source.channel
    return m.editingChannel(editor.payload?.channels.find((c) => c.id === id)?.name ?? '')
  }
  const layer = editor.activeLayer
  if (!layer?.domain.mask) return null
  return editor.activeTarget(layer.id) === 'mask' ? m.editingMask(layer.name) : m.editingContent(layer.name)
}

/** True while the tools edit a mask, a channel or the quick mask: the canvas rings itself. */
export function editTargetRing(editor: ForgeEditor): boolean {
  return !!editor.quickMask || (!!editor.activeLayer?.domain.mask && editor.activeTarget() === 'mask')
}

/* ------------------------------------------------------------------ */
/* Properties: the Mask section                                        */
/* ------------------------------------------------------------------ */

function sourceOptions(editor: ForgeEditor, layer: ForgeLayer, m: ForgeCatalog['masks']): { value: string; label: string }[] {
  const p = editor.payload
  const out: { value: string; label: string }[] = [
    { value: 'revealAll', label: m.sources.revealAll },
    { value: 'hideAll', label: m.sources.hideAll },
  ]
  if (p?.selection) out.push({ value: 'selection', label: m.sources.selection })
  if (isTiledLayer(layer)) {
    out.push({ value: 'transparency', label: m.sources.transparency })
    out.push({ value: 'luminanceLayer', label: m.sources.luminanceLayer })
    out.push({ value: 'red', label: m.sources.red }, { value: 'green', label: m.sources.green }, { value: 'blue', label: m.sources.blue })
  }
  out.push({ value: 'luminanceMerged', label: m.sources.luminanceMerged })
  for (const c of p?.channels ?? []) out.push({ value: `channel:${c.id}`, label: m.sources.channel(c.name) })
  out.push({ value: 'path', label: m.sources.path })
  return out
}

function sourceOf(value: string): MaskSource | 'path' | null {
  if (value === 'path') return 'path'
  if (value === 'revealAll' || value === 'hideAll' || value === 'selection' || value === 'transparency') return value
  if (value === 'luminanceLayer') return { luminance: 'layer' }
  if (value === 'luminanceMerged') return { luminance: 'merged' }
  if (value === 'red' || value === 'green' || value === 'blue') return { channel: value, from: 'layer' }
  if (value.startsWith('channel:')) return { alphaChannel: value.slice('channel:'.length) }
  return null
}

/** A layer's mask in Properties: made from, on, linked, density, feather, and what can be done to it. */
export function MaskSection({ editor, layer, readOnly }: { editor: ForgeEditor; layer: ForgeLayer; readOnly: boolean }) {
  const text = useForgeText()
  const m = text.masks
  const words = maskWords(text)
  const mask = layer.domain.mask
  const [refine, setRefine] = useState({ smooth: 0, shift: 0, contrast: 0, feather: 0 })
  const target = editor.activeTarget(layer.id)
  if (!mask) {
    return (
      <>
        <SectionTitle>{m.title}</SectionTitle>
        <SelectField
          label={m.addFrom}
          value=""
          options={[{ value: '', label: '—' }, ...sourceOptions(editor, layer, m)]}
          onChange={(v) => {
            const source = sourceOf(v)
            if (!source || readOnly) return
            if (source === 'path') addVectorMask(editor, layer.id, undefined, vectorWords(text))
            else void addMaskFrom(editor, layer.id, source, words)
          }}
        />
      </>
    )
  }
  const vector = vectorOf(layer)
  const canApply = isPixelLayer(layer)
  return (
    <>
      <SectionTitle>{m.title}</SectionTitle>
      <Segmented
        label={m.chip.target}
        value={target}
        options={[
          { value: 'content', label: text.properties.pixels, icon: 'forge.layers.pixel' },
          { value: 'mask', label: m.title, icon: 'forge.layers.mask' },
        ]}
        onChange={(t) => editor.setEditTarget(t, layer.id)}
      />
      <ToggleRow label={m.enabled} on={mask.enabled} onChange={(on) => !readOnly && setMaskProps(editor, layer.id, { enabled: on }, words)} />
      <ToggleRow label={m.linked} on={mask.linked} onChange={(on) => !readOnly && setMaskProps(editor, layer.id, { linked: on }, words)} />
      <SliderField label={m.density} value={Math.round(mask.density * 100)} onChange={(v) => !readOnly && setMaskProps(editor, layer.id, { density: v / 100 }, words)} />
      <SliderField label={m.feather} value={mask.feather} min={0} max={MAX_FEATHER} format={(v) => `${v} px`} onChange={(v) => !readOnly && setMaskProps(editor, layer.id, { feather: v }, words)} />
      {vector && (
        <>
          <SelectField label={m.vector.rule} value={vector.rule} options={[{ value: 'nonzero', label: m.vector.rules.nonzero }, { value: 'evenodd', label: m.vector.rules.evenodd }]} onChange={(v) => !readOnly && setVectorOptions(editor, layer.id, { rule: v as 'nonzero' | 'evenodd' }, vectorWords(text))} />
          <ToggleRow label={m.vector.invert} on={vector.invert} onChange={(on) => !readOnly && setVectorOptions(editor, layer.id, { invert: on }, vectorWords(text))} />
          {!vectorHasShape(layer) && <p className="text-[11px] text-muted">{m.vector.empty}</p>}
          <ActionButton icon={<CreativeIcon id="forge.tool.pen" size={13} />} label={m.vector.rasterize} onClick={() => !readOnly && rasterizeMaskPath(editor, layer.id, vectorWords(text))} />
          <p className="text-[10px] leading-snug text-muted">{m.vector.rasterizeHint}</p>
        </>
      )}
      <Divider />
      <ActionButton label={m.invert} onClick={() => !readOnly && void invertMask(editor, layer.id, words)} />
      <ActionButton icon={<CreativeIcon id="forge.layers.merge" size={13} />} label={m.apply} onClick={() => !readOnly && canApply && void applyMask(editor, layer.id, words)} />
      <p className="text-[10px] leading-snug text-muted">{canApply ? m.applyWarn : m.applyNotPixels}</p>
      <ActionButton label={m.toSelection} onClick={() => void maskToSelection(editor, layer.id, words)} />
      <ActionButton label={m.toChannel} onClick={() => !readOnly && maskToChannel(editor, layer.id, `${layer.name}`, words)} />
      <ActionButton icon={<CreativeIcon id="forge.ui.delete" size={13} />} label={m.remove} onClick={() => !readOnly && editor.deleteMask(layer.id)} />
      {!vector && (
        <>
          <Divider />
          <SectionTitle>{m.refine.title}</SectionTitle>
          <SliderField label={m.refine.smooth} value={refine.smooth} min={0} max={20} format={(v) => `${v} px`} onChange={(v) => setRefine({ ...refine, smooth: v })} />
          <SliderField label={m.refine.shift} value={refine.shift} min={-50} max={50} format={(v) => `${v} px`} onChange={(v) => setRefine({ ...refine, shift: v })} />
          <SliderField label={m.refine.feather} value={refine.feather} min={0} max={50} format={(v) => `${v} px`} onChange={(v) => setRefine({ ...refine, feather: v })} />
          <SliderField label={m.refine.contrast} value={Math.round(refine.contrast * 100)} onChange={(v) => setRefine({ ...refine, contrast: v / 100 })} />
          <ActionButton
            label={m.refine.run}
            onClick={() => {
              if (readOnly) return
              void refineMask(editor, layer.id, refine, words).then((ok) => ok && setRefine({ smooth: 0, shift: 0, contrast: 0, feather: 0 }))
            }}
          />
          <p className="text-[10px] leading-snug text-muted">{m.refine.hint}</p>
        </>
      )}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Document: alpha channels, quick mask                                */
/* ------------------------------------------------------------------ */

/** The quick mask's switch and veil, and the image's saved channels with what can be done with each. */
export function ChannelsSection({ editor, readOnly }: { editor: ForgeEditor; readOnly: boolean }) {
  const text = useForgeText()
  const m = text.masks
  useEditorVersion(editor)
  const p = editor.payload
  if (!p) return null
  const q = editor.quickMask
  const active = editor.activeLayer
  return (
    <>
      <Divider />
      <SectionTitle>{m.quick.title}</SectionTitle>
      <ToggleRow label={q ? m.quick.off : m.quick.on} on={!!q} onChange={(on) => !readOnly && (on ? enterQuickMask(editor) : exitQuickMask(editor))} />
      {q && (
        <>
          <label className="flex items-center justify-between text-[12px] text-ink">
            {m.quick.color}
            <input type="color" value={q.color} onChange={(e) => setQuickMaskLook(editor, { color: e.target.value })} className="h-7 w-10 cursor-pointer rounded border border-bord bg-panel2" />
          </label>
          <SliderField label={m.quick.opacity} value={Math.round(q.opacity * 100)} min={5} max={100} onChange={(v) => setQuickMaskLook(editor, { opacity: v / 100 })} />
        </>
      )}
      <p className="text-[10px] leading-snug text-muted">{m.quick.hint}</p>
      <SectionTitle>{m.channels.title}</SectionTitle>
      {p.channels.length === 0 ? (
        <p className="text-[11px] text-muted">{m.channels.none}</p>
      ) : (
        <ul className="flex flex-col gap-1" aria-label={m.channels.title}>
          {p.channels.map((c) => (
            <li key={c.id} className="flex flex-col gap-1 rounded-md border border-bord p-1.5">
              <span className="truncate text-[12px] text-ink">{c.name}</span>
              <span className="flex flex-wrap gap-1">
                <button type="button" aria-pressed={!!q && typeof q.source === 'object' && q.source.channel === c.id} disabled={readOnly} onClick={() => (q && typeof q.source === 'object' && q.source.channel === c.id ? exitQuickMask(editor) : editChannelAsMask(editor, c.id))} className="h-6 cursor-pointer rounded px-1.5 text-[11px] text-muted hover:bg-panel2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40">
                  {m.channels.edit}
                </button>
                <button type="button" disabled={readOnly} onClick={() => void loadChannel(editor, c.id, 'new', text.selection)} className="h-6 cursor-pointer rounded px-1.5 text-[11px] text-muted hover:bg-panel2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40">
                  {m.channels.load}
                </button>
                <button type="button" disabled={readOnly || !active || !!active.domain.mask} onClick={() => active && void addMaskFrom(editor, active.id, { alphaChannel: c.id }, maskWords(text))} className="h-6 cursor-pointer rounded px-1.5 text-[11px] text-muted hover:bg-panel2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40">
                  {m.channels.asMask}
                </button>
                <button type="button" aria-label={m.channels.remove} title={m.channels.remove} disabled={readOnly} onClick={() => deleteChannel(editor, c.id, m.channels.remove)} className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted hover:bg-panel2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40">
                  <CreativeIcon id="forge.ui.delete" size={12} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
