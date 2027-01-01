import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import type { BrushSettings } from '@/lib/creative/modes/forge/brush/brush'
import { anchorOffset, CLONE_SLOTS, withOffset } from '@/lib/creative/modes/forge/retouch/cloneMath'
import type { HealKind } from '@/lib/creative/modes/forge/retouch/toolState'
import type { SampleMode } from '@/lib/creative/modes/forge/retouch/source'
import { useForgeText } from './useForgeText'
import { ActionButton, Divider, NumberField, PanelBody, Row, SectionTitle, SelectField, SliderField, ToggleRow } from './forgeControls'
import { useEditorVersion } from './ForgePanels'

/**
 * The retouching tools' panel and options bar (28.7), from the owner's
 * "Ritocco e clone" inspector: the tool, its brush, what it samples, aligned,
 * retouch on an empty layer, the clone source (offset, rotation, scale and
 * its preview), the healing's diffusion — and, for the tools the frame does
 * not draw, the patch's direction, spot healing's source and red eye's
 * amounts.
 */

type RetouchKind = 'clone' | HealKind

const KINDS: readonly RetouchKind[] = ['clone', 'spot', 'healing', 'patch', 'redEye']
const SAMPLES: readonly SampleMode[] = ['current', 'currentAndBelow', 'all']
const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo)
const pct = (v: number) => Math.round(v * 100)

export function retouchKind(editor: ForgeEditor): RetouchKind {
  return editor.retouch.tool === 'clone' ? 'clone' : editor.retouch.healKind
}

/** Choose a retouching tool: the clone stamp is a tool of its own, the healing ones are one tool's kinds. */
export function chooseRetouchKind(editor: ForgeEditor, kind: RetouchKind, setTool?: (id: string) => void): void {
  if (kind === 'clone') {
    editor.setRetouch({ tool: 'clone' })
    setTool?.('forge.clone')
    return
  }
  editor.setRetouch({ tool: 'heal', healKind: kind })
  setTool?.('forge.heal')
}

function brushOf(editor: ForgeEditor): { brush: BrushSettings; set: (change: Partial<BrushSettings>) => void } {
  const clone = editor.retouch.tool === 'clone'
  const brush = clone ? editor.retouch.clone : editor.retouch.heal
  return { brush, set: (change) => editor.setRetouch(clone ? { clone: { ...brush, ...change } } : { heal: { ...brush, ...change } }) }
}

export function ForgeRetouchPanel({ editor, setTool }: { editor: ForgeEditor; setTool?: (id: string) => void }) {
  useEditorVersion(editor)
  const text = useForgeText()
  const r = text.retouch
  const f = text.fields
  const st = editor.retouch
  const kind = retouchKind(editor)
  const { brush, set } = brushOf(editor)
  const cloning = kind === 'clone' || kind === 'healing'
  const slot = st.slots[st.slot]
  const offset = anchorOffset(slot?.anchor ?? null)
  return (
    <PanelBody label={text.panel.retouch}>
      <SelectField label={r.tool} value={kind} options={KINDS.map((k) => ({ value: k, label: r.kinds[k] }))} onChange={(v) => chooseRetouchKind(editor, v as RetouchKind, setTool)} />
      {kind !== 'patch' && kind !== 'redEye' && (
        <Row>
          <NumberField label={f.size} value={Math.round(brush.size)} unit="px" min={1} max={5000} onChange={(v) => set({ size: clamp(v, 1, 5000) })} />
          <NumberField label={f.hardness} value={pct(brush.tip.hardness)} unit="%" min={0} max={100} onChange={(v) => set({ tip: { ...brush.tip, hardness: clamp(v, 0, 100) / 100 } })} />
        </Row>
      )}
      <SelectField label={r.sample} value={st.sample} options={SAMPLES.map((s) => ({ value: s, label: r.samples[s] }))} onChange={(v) => editor.setRetouch({ sample: v as SampleMode })} />
      {cloning && <ToggleRow label={r.aligned} on={st.aligned} onChange={(on) => editor.setRetouch({ aligned: on, slots: st.slots.map((s) => ({ ...s, anchor: null })) })} />}
      <ToggleRow label={r.emptyLayer} on={st.emptyLayer} onChange={(on) => editor.setRetouch({ emptyLayer: on })} />
      {(kind === 'healing' || kind === 'spot' || kind === 'patch') && (
        <NumberField label={r.diffusion} value={st.diffusion} min={1} max={7} onChange={(v) => editor.setRetouch({ diffusion: Math.round(clamp(v, 1, 7)) })} />
      )}
      {kind === 'spot' && (
        <SelectField label={r.spotType} value={st.spot} options={(['proximity', 'content'] as const).map((s) => ({ value: s, label: r.spotTypes[s] }))} onChange={(v) => editor.setRetouch({ spot: v === 'content' ? 'content' : 'proximity' })} />
      )}
      {kind === 'patch' && (
        <>
          <SelectField label={r.patchMode} value={st.patchMode} options={(['source', 'destination'] as const).map((s) => ({ value: s, label: r.patchModes[s] }))} onChange={(v) => editor.setRetouch({ patchMode: v === 'destination' ? 'destination' : 'source' })} />
          <p className="text-[11px] leading-snug text-muted">{r.patchHint}</p>
        </>
      )}
      {kind === 'redEye' && (
        <>
          <SliderField label={r.pupil} value={pct(st.pupil)} onChange={(v) => editor.setRetouch({ pupil: v / 100 })} />
          <SliderField label={r.darken} value={pct(st.darken)} onChange={(v) => editor.setRetouch({ darken: v / 100 })} />
        </>
      )}
      {cloning && slot && (
        <>
          <Divider />
          <SectionTitle>{r.source}</SectionTitle>
          <div className="flex gap-1" role="radiogroup" aria-label={r.source}>
            {Array.from({ length: CLONE_SLOTS }, (_, i) => (
              <button
                key={i}
                type="button"
                role="radio"
                aria-checked={st.slot === i}
                aria-label={r.sourceSlot(i + 1)}
                title={r.sourceSlot(i + 1)}
                onClick={() => editor.setRetouch({ slot: i })}
                className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border text-[11px] tabular-nums focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${st.slot === i ? 'border-accent bg-panel2 text-ink' : 'border-bord text-muted hover:text-ink'} ${st.slots[i].source ? 'font-semibold' : ''}`}
              >
                {i + 1}
              </button>
            ))}
          </div>
          <ActionButton
            icon={<CreativeIcon id="tool.eyedropper" size={14} />}
            label={r.setSource}
            pressed={editor.cloneArmed}
            onClick={() => {
              editor.cloneArmed = !editor.cloneArmed
              editor.touch()
            }}
          />
          <Row>
            <NumberField label={r.offsetX} value={offset ? Math.round(offset.x) : 0} unit="px" disabled={!offset} onChange={(v) => slot.anchor && editor.setCloneSlot({ anchor: withOffset(slot.anchor, { x: Number.isFinite(v) ? v : 0, y: offset?.y ?? 0 }) })} />
            <NumberField label={r.offsetY} value={offset ? Math.round(offset.y) : 0} unit="px" disabled={!offset} onChange={(v) => slot.anchor && editor.setCloneSlot({ anchor: withOffset(slot.anchor, { x: offset?.x ?? 0, y: Number.isFinite(v) ? v : 0 }) })} />
          </Row>
          <Row>
            <NumberField label={r.rotation} value={Math.round(slot.rotation)} unit="°" min={-180} max={180} onChange={(v) => editor.setCloneSlot({ rotation: clamp(v, -180, 180) })} />
            <NumberField label={r.scale} value={pct(slot.scale)} unit="%" min={10} max={1000} onChange={(v) => editor.setCloneSlot({ scale: clamp(v, 10, 1000) / 100 })} />
          </Row>
          <ToggleRow label={r.showOverlay} on={st.overlay} onChange={(on) => editor.setRetouch({ overlay: on })} />
          <SliderField label={r.overlayOpacity} value={pct(st.overlayOpacity)} onChange={(v) => editor.setRetouch({ overlayOpacity: v / 100 })} />
        </>
      )}
    </PanelBody>
  )
}

/** The retouching tools' options bar: the same choices, one line. */
export function RetouchOptions({ editor, setTool }: { editor: ForgeEditor; setTool: (id: string) => void }) {
  const text = useForgeText()
  const r = text.retouch
  const f = text.fields
  const st = editor.retouch
  const kind = retouchKind(editor)
  const { brush, set } = brushOf(editor)
  const number = (label: string, value: number, min: number, max: number, onChange: (v: number) => void, unit: string) => (
    <label className="flex items-center gap-1 px-1">
      {label}
      <input type="number" value={value} min={min} max={max} onChange={(e) => onChange(clamp(Number(e.target.value), min, max))} className="h-5 w-12 rounded bg-panel px-1 text-ink tabular-nums" />
      {unit}
    </label>
  )
  const check = (label: string, on: boolean, change: (v: boolean) => void) => (
    <label className="flex cursor-pointer items-center gap-1 px-1 text-ink">
      <input type="checkbox" checked={on} onChange={(e) => change(e.target.checked)} className="accent-accent" />
      {label}
    </label>
  )
  return (
    <>
      <select aria-label={r.tool} value={kind} onChange={(e) => chooseRetouchKind(editor, e.target.value as RetouchKind, setTool)} className="cursor-pointer rounded bg-panel px-1 text-ink">
        {KINDS.map((k) => (
          <option key={k} value={k}>
            {r.kinds[k]}
          </option>
        ))}
      </select>
      {kind !== 'patch' && kind !== 'redEye' && number(f.size, Math.round(brush.size), 1, 5000, (v) => set({ size: v }), 'px')}
      {kind !== 'patch' && kind !== 'redEye' && number(f.hardness, pct(brush.tip.hardness), 0, 100, (v) => set({ tip: { ...brush.tip, hardness: v / 100 } }), '%')}
      <select aria-label={r.sample} value={st.sample} onChange={(e) => editor.setRetouch({ sample: e.target.value as SampleMode })} className="cursor-pointer rounded bg-panel px-1 text-ink">
        {SAMPLES.map((s) => (
          <option key={s} value={s}>
            {r.samples[s]}
          </option>
        ))}
      </select>
      {(kind === 'clone' || kind === 'healing') && check(r.aligned, st.aligned, (on) => editor.setRetouch({ aligned: on, slots: st.slots.map((s) => ({ ...s, anchor: null })) }))}
      {check(r.emptyLayer, st.emptyLayer, (on) => editor.setRetouch({ emptyLayer: on }))}
      {(kind === 'healing' || kind === 'spot' || kind === 'patch') && number(r.diffusion, st.diffusion, 1, 7, (v) => editor.setRetouch({ diffusion: Math.round(v) }), '')}
      {kind === 'spot' && (
        <select aria-label={r.spotType} value={st.spot} onChange={(e) => editor.setRetouch({ spot: e.target.value === 'content' ? 'content' : 'proximity' })} className="cursor-pointer rounded bg-panel px-1 text-ink">
          <option value="proximity">{r.spotTypes.proximity}</option>
          <option value="content">{r.spotTypes.content}</option>
        </select>
      )}
      {kind === 'patch' && (
        <select aria-label={r.patchMode} value={st.patchMode} onChange={(e) => editor.setRetouch({ patchMode: e.target.value === 'destination' ? 'destination' : 'source' })} className="cursor-pointer rounded bg-panel px-1 text-ink">
          <option value="source">{r.patchModes.source}</option>
          <option value="destination">{r.patchModes.destination}</option>
        </select>
      )}
      {kind === 'redEye' && number(r.pupil, pct(st.pupil), 0, 100, (v) => editor.setRetouch({ pupil: v / 100 }), '%')}
      {kind === 'redEye' && number(r.darken, pct(st.darken), 0, 100, (v) => editor.setRetouch({ darken: v / 100 }), '%')}
      {(kind === 'clone' || kind === 'healing') && <span className="flex-none px-1">{st.slots[st.slot]?.source ? r.sourceSlot(st.slot + 1) : r.needSource}</span>}
    </>
  )
}
