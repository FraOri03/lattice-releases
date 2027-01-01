import { memo, useId, useRef, useState, type ReactNode } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { srgb, toCss, type ColorSpace, type CreativeColor } from '@/lib/creative/services/color'
import { spotTint } from '@/lib/creative/services/colorManagement'
import type { Gradient } from '@/lib/creative/services/gradients'
import { paintText } from '@/lib/creative/services/paintMessages'
import type { Swatch } from '@/lib/creative/services/swatches'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import {
  addItem,
  appearanceOf,
  appearanceTargets,
  applyPattern,
  moveItem,
  paintTargets,
  placementMatrix,
  placementOf,
  removePattern,
  sameStacks,
  setAppearanceProps,
  setPatternTransform,
  setSlotPaint,
  slotIndex,
  updateItem,
  updatePattern,
  type PaintSlot,
} from '@/lib/creative/modes/trace/editor/paint'
import { gradientOf, solidColor, spotOf } from '@/lib/creative/modes/trace/render/displayList'
import { gradientPaint, NONE, PROFILES, profileId, solid, type ProfileId } from '@/lib/creative/modes/trace/model/appearance'
import {
  BLEND_MODES,
  PATTERN_TILINGS,
  type Appearance,
  type AppearanceItem,
  type BlendMode,
  type Paint,
  type PatternTiling,
  type StrokeItem,
  type StrokeProps,
  type TracePayload,
} from '@/lib/creative/modes/trace/model/types'
import { runTraceCommand } from '@/lib/creative/modes/trace/editor/commands'
import { ColorEditor, type ColorManager } from '../paint/ColorEditor'
import { ColorPickerDialog, type ColorCardRequest } from '../paint/ColorPickerDialog'
import { insertColorCard, type ColorCardWords } from '@/lib/creative/modes/trace/editor/colorCard'
import { GradientEditor, rampCss } from '../paint/GradientEditor'
import { SwatchesPanel } from '../paint/SwatchesPanel'
import { PatternTile } from './PatternTile'
import { MeasureField } from './TraceTransform'
import { usePanelVersion } from './usePanelVersion'
import { EffectsSection, ExpandSection, StylesSection } from './TraceEffects'
import { useTraceText } from './useTraceText'

/**
 * Trace's paint panels (26.5): Colors, Swatches, and the Appearance section of
 * Properties.
 *
 * The editors inside Colors and Swatches are the Core's shared ones — the same
 * layout and words in every environment. What is Trace's is what they edit:
 * the focused slot (fill or stroke) of every selected path, or, with nothing
 * selected, the appearance the next object is drawn with. The Appearance
 * section lays the whole stack out, item by item, so how an object is painted
 * is legible without opening anything.
 */

const BUTTON =
  'flex h-6 cursor-pointer items-center justify-center gap-1 rounded-md border border-bord bg-panel px-1.5 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'
const FIELD =
  'h-6 min-w-0 rounded border border-bord bg-panel px-1.5 text-[11px] text-ink tabular-nums focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50'
/** The Colors panel's fill and stroke chips and the swap (37.4): 32 px, rounded 8, room for the chip. */
const SLOT_BUTTON = BUTTON.replace('h-6 ', 'h-8 ').replace('gap-1 ', 'gap-2 ').replace('rounded-md', 'rounded-lg').replace('px-1.5', 'px-2.5')
/** The paint kinds (37.4): 28 px, rounded 8. */
const KIND_BUTTON = BUTTON.replace('h-6 ', 'h-7 ').replace('rounded-md', 'rounded-lg')

/**
 * The document's colour management for the shared editors (26.11): CMYK
 * edited and shown through the document's profile, and whether a colour
 * prints as it looks.
 */
export function colorManager(editor: TraceEditor): ColorManager {
  const engine = editor.colorEngine
  return {
    convert: (c, s) => engine.convert(c, s),
    css: (c) => {
      const d = engine.display(c)
      return toCss(srgb(d.r, d.g, d.b, d.a))
    },
    managed: (c) => engine.managed(c),
    cmyk: !!engine.cmykProfile,
    outOfPrint: (c) => {
      const g = engine.gamut(c)
      return g ? !g.inGamut : null
    },
  }
}

/** The space a new colour is made in: the document's mode's (26.11). */
export function newColorSpace(editor: TraceEditor): ColorSpace {
  const doc = editor.documentColor
  if (doc.mode === 'cmyk' && editor.colorEngine.cmykProfile) return 'cmyk'
  if (doc.mode === 'gray') return 'gray'
  return doc.rgb
}

/** The CSS of a paint, for a chip: a colour, a ramp, or the diagonal of "none". */
export function paintCss(paint: Paint | null, editor: TraceEditor): string {
  if (!paint || paint.type === 'none') return 'linear-gradient(135deg, transparent 45%, #f24822 45%, #f24822 55%, transparent 55%)'
  try {
    if (paint.type === 'solid') return colorManager(editor).css(solidColor(paint, editor.paintContext()))
    if (paint.type === 'gradient') return rampCss(gradientOf(paint, editor.paintContext()))
  } catch {
    return 'transparent'
  }
  return 'repeating-linear-gradient(45deg, rgba(128,128,128,.5) 0 3px, transparent 3px 6px)'
}

function slotPaintOf(appearance: Appearance | null, slot: PaintSlot): Paint | null {
  if (!appearance) return null
  const i = slotIndex(appearance, slot)
  return i >= 0 ? appearance.items[i].paint : null
}

/** What the focused slot holds across the targets: one paint, or null for "mixed". */
export function focusedPaint(editor: TraceEditor, payload: TracePayload | null, ids: readonly string[], slot: PaintSlot): { paint: Paint | null; mixed: boolean } {
  if (!payload || !ids.length) return { paint: slotPaintOf(editor.newAppearance(), slot), mixed: false }
  const paints = ids.map((id) => slotPaintOf(appearanceOf(payload.tree.objects[id]), slot))
  const first = JSON.stringify(paints[0] ?? null)
  const mixed = paints.some((p) => JSON.stringify(p ?? null) !== first)
  return { paint: mixed ? null : (paints[0] ?? null), mixed }
}

/**
 * Put paint into the focused slot — of the selection, or of the current
 * appearance when nothing is selected.
 */
export function usePaintWriter(editor: TraceEditor) {
  const { tt } = useTraceText()
  const payload = editor.payload
  const ids = payload ? paintTargets(payload, editor.selection) : []
  const slot = editor.paintSlot
  const label = slot === 'fill' ? tt.paint.history.fill : tt.paint.history.stroke
  const commit = (paint: Paint | ((current: Paint | null) => Paint | null), historyLabel = label) => {
    if (payload && ids.length) {
      editor.applyPaint(setSlotPaint(payload, ids, slot, paint), historyLabel)
      return
    }
    const current = editor.newAppearance()
    const i = slotIndex(current, slot)
    const next = typeof paint === 'function' ? paint(i >= 0 ? current.items[i].paint : null) : paint
    if (!next || i < 0) return
    current.items[i] = { ...current.items[i], paint: next }
    editor.setCurrentAppearance(current)
  }
  const preview = (paint: Paint | ((current: Paint | null) => Paint | null)) => {
    if (payload && ids.length) editor.previewPatch(setSlotPaint(payload, ids, slot, paint).patch)
  }
  const cancel = () => editor.previewPatch(null)
  return { payload, ids, slot, commit, preview, cancel }
}

/* ------------------------------------------------------------------ */
/* Colors                                                             */
/* ------------------------------------------------------------------ */

/** The project's swatches and the libraries imported into it, for the picker's nearest match (26.16). */
export function pickerSwatches(editor: TraceEditor): Swatch[] {
  const palette = editor.palette
  const local = editor.documentId ? (palette.local[editor.documentId] ?? []) : []
  return [...palette.global, ...local]
}

/** What the picker's "Insert color card" does here (26.16): a card in the middle of the view, one step. */
export function useColorCard(editor: TraceEditor): (card: ColorCardRequest) => void {
  const { t, tt } = useTraceText()
  const p = paintText(t).picker
  return (card) => {
    const words: ColorCardWords = {
      primary: p.card.primary,
      libraries: p.card.libraries,
      diagram: p.diagram,
      responses: p.responses,
      models: { hex: p.models.hex, rgb: p.models.rgb, hsb: p.models.hsb, cmyk: p.models.cmyk, css: p.models.css, lab: p.models.lab, oklch: p.models.oklch, xy: p.models.xy },
      legend: p.legend,
      deltaE: p.deltaE,
      wavelength: p.wavelength,
    }
    insertColorCard(editor, card, words, tt.paint.history.colorCard, colorManager(editor))
  }
}

export const TraceColorsPanel = memo(function TraceColorsPanel({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  const { t, tt } = useTraceText()
  const pt = paintText(t)
  usePanelVersion(editor)
  const w = usePaintWriter(editor)
  const { paint, mixed } = focusedPaint(editor, w.payload, w.ids, w.slot)
  const fill = focusedPaint(editor, w.payload, w.ids, 'fill')
  const stroke = focusedPaint(editor, w.payload, w.ids, 'stroke')
  const ctx = editor.paintContext()
  const kind = mixed ? null : (paint?.type ?? 'none')
  const insertCard = useColorCard(editor)
  const swatches = pickerSwatches(editor)
  // a chip double-clicked opens the picker on its slot (26.16) — a gradient is picked by its stops
  const [picking, setPicking] = useState<PaintSlot | null>(null)
  const baseColor: CreativeColor =
    paint?.type === 'solid' ? solidColor(paint, ctx) : paint?.type === 'gradient' ? (gradientOf(paint, ctx).stops[0]?.color ?? srgb(0, 0, 0)) : srgb(0, 0, 0)

  const chip = (slot: PaintSlot, p: { paint: Paint | null; mixed: boolean }) => (
    <button
      type="button"
      aria-pressed={w.slot === slot}
      className={`${SLOT_BUTTON} flex-1 justify-start font-medium ${w.slot === slot ? 'border-accent text-ink' : 'text-ink'}`}
      title={pt.picker.openHint}
      onClick={() => editor.setPaintSlot(slot)}
      onDoubleClick={() => {
        if (readOnly || (!p.mixed && p.paint?.type !== 'solid' && p.paint?.type !== 'none' && p.paint)) return
        editor.setPaintSlot(slot)
        setPicking(slot)
      }}
    >
      <span
        aria-hidden
        className={`h-4 w-4 shrink-0 border border-bord ${slot === 'stroke' ? 'rounded-full' : 'rounded-sm'}`}
        style={{ background: p.mixed ? 'transparent' : paintCss(p.paint, editor) }}
      />
      {slot === 'fill' ? tt.paint.fill : tt.paint.stroke}
      {p.mixed ? <span className="text-muted">{pt.mixed}</span> : null}
    </button>
  )

  const setKind = (next: Paint['type']) => {
    if (next === 'none') w.commit(NONE, tt.paint.history.none)
    else if (next === 'solid') w.commit(solid(baseColor))
    else if (next === 'gradient') w.commit((current) => (current?.type === 'gradient' ? current : gradientPaint(baseColor, srgb(1, 1, 1))), tt.paint.history.gradient)
    else {
      const first = w.payload?.patterns?.[0]
      if (first && w.payload) editor.applyPaint(applyPattern(w.payload, w.ids, w.slot, first.id), tt.paint.history.pattern)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2" role="group" aria-label={tt.paint.slot}>
        {chip('fill', fill)}
        {chip('stroke', stroke)}
        <button
          type="button"
          className={`${SLOT_BUTTON} w-8 flex-none px-0`}
          aria-label={tt.paint.commands.swap}
          title={tt.paint.commands.swap}
          disabled={readOnly}
          onClick={() => runTraceCommand(editor, 'trace.paint.swap')}
        >
          <CreativeIcon id="trace.ui.swapPaint" size={14} />
        </button>
      </div>
      <p className="text-[10px] text-muted">{w.ids.length ? tt.paint.slotHint : tt.paint.nothing}</p>
      <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label={pt.kind}>
        {(['none', 'solid', 'gradient', 'pattern'] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            disabled={readOnly || (k === 'pattern' && (!w.ids.length || !w.payload?.patterns?.length))}
            className={`${KIND_BUTTON} ${kind === k ? 'border-accent text-ink' : ''}`}
            onClick={() => setKind(k)}
          >
            {pt.kinds[k]}
          </button>
        ))}
      </div>
      {picking && picking === w.slot ? (
        <ColorPickerDialog
          color={paint?.type === 'solid' ? solidColor(paint, ctx) : null}
          label={w.slot === 'fill' ? tt.paint.fill : tt.paint.stroke}
          manager={colorManager(editor)}
          swatches={swatches}
          disabled={readOnly}
          onPreview={(c) => w.preview(solid(c))}
          onCommit={(c) => w.commit(solid(c))}
          onCancel={w.cancel}
          onClose={() => setPicking(null)}
          onInsertCard={insertCard}
        />
      ) : null}
      {paint?.type === 'solid' ? (
        <ColorEditor
          color={solidColor(paint, ctx)}
          label={w.slot === 'fill' ? tt.paint.fill : tt.paint.stroke}
          disabled={readOnly}
          onPreview={(c) => w.preview(solid(c))}
          onCommit={(c) => w.commit(solid(c))}
          onCancel={w.cancel}
          manager={colorManager(editor)}
          defaultSpace={newColorSpace(editor)}
          swatches={swatches}
          onInsertCard={insertCard}
          size="large"
        />
      ) : null}
      {/* 26.11: a spot ink is mixed by its tint, not by its numbers */}
      {paint?.type === 'solid' && spotOf(paint, ctx) ? <SpotTint editor={editor} readOnly={readOnly} paint={paint} writer={w} /> : null}
      {mixed ? (
        <ColorEditor
          color={null}
          label={w.slot === 'fill' ? tt.paint.fill : tt.paint.stroke}
          disabled={readOnly}
          onPreview={(c) => w.preview(solid(c))}
          onCommit={(c) => w.commit(solid(c))}
          onCancel={w.cancel}
          manager={colorManager(editor)}
          defaultSpace={newColorSpace(editor)}
          swatches={swatches}
          onInsertCard={insertCard}
          size="large"
        />
      ) : null}
      {paint?.type === 'gradient' ? <GradientSection editor={editor} readOnly={readOnly} gradient={gradientOf(paint, ctx)} writer={w} /> : null}
      {paint?.type === 'pattern' || (w.ids.length > 0 && kind === 'pattern') ? <PatternSection editor={editor} readOnly={readOnly} writer={w} /> : null}
      {w.ids.length > 0 && paint?.type !== 'pattern' ? <PatternLibrary editor={editor} readOnly={readOnly} writer={w} /> : null}
    </div>
  )
})

type Writer = ReturnType<typeof usePaintWriter>

/** A spot ink's tint (26.11): dragged previews, let go commits — one step. */
function SpotTint({ editor, readOnly, paint, writer: w }: { editor: TraceEditor; readOnly: boolean; paint: Extract<Paint, { type: 'solid' }>; writer: Writer }) {
  const { tt } = useTraceText()
  const id = useId()
  const spot = spotOf(paint, editor.paintContext())!
  const pending = useRef<number | null>(null)
  const at = (tint: number): Paint => ({ ...paint, color: spotTint(spot.alternate, tint), spot: { ...spot, tint } })
  const settle = () => {
    if (pending.current === null) return
    const t = pending.current
    pending.current = null
    w.commit(at(t), tt.paint.history.tint)
  }
  const percent = Math.round(spot.tint * 100)
  return (
    <div className="flex flex-col gap-1" role="group" aria-label={tt.color.spotOf(spot.name)}>
      <span className="text-[11px] text-ink">{tt.color.spotOf(spot.name)}</span>
      <div className="grid grid-cols-[4.5rem_1fr_3rem] items-center gap-1.5">
        <label htmlFor={id} className="text-[10px] text-muted">
          {tt.color.tint}
        </label>
        <input
          id={id}
          type="range"
          min={0}
          max={100}
          step={1}
          disabled={readOnly}
          value={percent}
          aria-valuetext={`${percent} %`}
          className="h-6 w-full accent-accent"
          onChange={(e) => {
            pending.current = Number(e.currentTarget.value) / 100
            w.preview(at(pending.current))
          }}
          onPointerUp={settle}
          onKeyUp={settle}
          onBlur={() => (pending.current === null ? w.cancel() : settle())}
        />
        <span className="text-[10px] text-muted tabular-nums">{`${percent} %`}</span>
      </div>
    </div>
  )
}

function GradientSection({ editor, readOnly, gradient, writer: w }: { editor: TraceEditor; readOnly: boolean; gradient: Gradient; writer: Writer }) {
  const { tt } = useTraceText()
  // editing a gradient that came from a swatch makes it this object's own
  const withGradient = (g: Gradient) => (current: Paint | null) => (current?.type === 'gradient' ? { ...current, gradient: g, swatchId: undefined } : null)
  const payload = w.payload
  const first = payload && w.ids.length ? slotPaintOf(appearanceOf(payload.tree.objects[w.ids[0]]), w.slot) : null
  const handles = first?.type === 'gradient' ? first : null
  const handleField = (label: string, value: number, apply: (v: number) => (p: Paint | null) => Paint | null) => (
    <label className="flex items-center gap-1 text-[10px] text-muted">
      <span className="w-14 truncate">{label}</span>
      <input
        type="number"
        step={1}
        disabled={readOnly || !handles}
        className={`${FIELD} w-14`}
        value={Math.round(value * 100)}
        onChange={(e) => {
          const n = Number(e.currentTarget.value)
          if (Number.isFinite(n)) w.commit(apply(n / 100), tt.paint.history.gradient)
        }}
      />
    </label>
  )
  return (
    <div className="flex flex-col gap-2">
      <GradientEditor
        gradient={gradient}
        selected={editor.gradientStop}
        onSelect={(i) => editor.setGradientStop(i)}
        disabled={readOnly}
        onPreview={(g) => w.preview(withGradient(g))}
        onCommit={(g) => w.commit(withGradient(g), tt.paint.history.gradient)}
        onCancel={w.cancel}
      />
      {handles && gradient.kind !== 'freeform' ? (
        <fieldset className="flex flex-col gap-1 border-t border-bord pt-2">
          <legend className="text-[10px] font-semibold tracking-wide text-muted uppercase">{tt.paint.handles}</legend>
          <p className="text-[10px] text-muted">{tt.paint.handlesHint}</p>
          <div className="grid grid-cols-2 gap-1">
            {handleField(`${tt.paint.origin} x`, handles.origin.x, (v) => (p) => (p?.type === 'gradient' ? { ...p, origin: { ...p.origin, x: v } } : null))}
            {handleField(`${tt.paint.origin} y`, handles.origin.y, (v) => (p) => (p?.type === 'gradient' ? { ...p, origin: { ...p.origin, y: v } } : null))}
            {handleField(`${tt.paint.end} x`, handles.end.x, (v) => (p) => (p?.type === 'gradient' ? { ...p, end: { ...p.end, x: v } } : null))}
            {handleField(`${tt.paint.end} y`, handles.end.y, (v) => (p) => (p?.type === 'gradient' ? { ...p, end: { ...p.end, y: v } } : null))}
          </div>
        </fieldset>
      ) : null}
    </div>
  )
}

function PatternLibrary({ editor, readOnly, writer: w }: { editor: TraceEditor; readOnly: boolean; writer: Writer }) {
  const { tt } = useTraceText()
  const patterns = w.payload?.patterns ?? []
  return (
    <section aria-label={tt.paint.patterns} className="flex flex-col gap-1 border-t border-bord pt-2">
      <h3 className="text-[10px] font-semibold tracking-wide text-muted uppercase">{tt.paint.patterns}</h3>
      {patterns.length ? (
        <div className="flex flex-wrap gap-1">
          {patterns.map((p) => (
            <button
              key={p.id}
              type="button"
              className={BUTTON}
              disabled={readOnly || !w.ids.length}
              aria-label={tt.paint.usePattern(p.name)}
              onClick={() => w.payload && editor.applyPaint(applyPattern(w.payload, w.ids, w.slot, p.id), tt.paint.history.pattern)}
            >
              <CreativeIcon id="trace.ui.pattern" size={12} />
              {p.name}
            </button>
          ))}
        </div>
      ) : (
        <p className="text-[10px] text-muted">{tt.paint.noPatterns}</p>
      )}
      <button type="button" className={BUTTON} disabled={readOnly || !w.ids.length} onClick={() => runTraceCommand(editor, 'trace.pattern.make')}>
        {tt.paint.makePattern}
      </button>
    </section>
  )
}

function PatternSection({ editor, readOnly, writer: w }: { editor: TraceEditor; readOnly: boolean; writer: Writer }) {
  const { tt } = useTraceText()
  const id = useId()
  const payload = w.payload
  const first = payload && w.ids.length ? slotPaintOf(appearanceOf(payload.tree.objects[w.ids[0]]), w.slot) : null
  if (!payload || first?.type !== 'pattern') return <PatternLibrary editor={editor} readOnly={readOnly} writer={w} />
  const pattern = payload.patterns?.find((p) => p.id === first.patternId)
  const placement = placementOf(first.transform)
  const unit = payload.settings.unit
  const place = (change: Partial<typeof placement>) =>
    editor.applyPaint(setPatternTransform(payload, w.ids, w.slot, placementMatrix({ ...placement, ...change })), tt.paint.history.patternTransform)
  return (
    <div className="flex flex-col gap-2">
      {pattern ? (
        <div className="grid grid-cols-[1fr_8rem] items-center gap-1">
          <label htmlFor={`${id}-tiling`} className="text-[10px] text-muted">
            {tt.paint.tiling}
          </label>
          <select
            id={`${id}-tiling`}
            className={FIELD}
            disabled={readOnly}
            value={pattern.tiling}
            onChange={(e) => editor.applyEdit(updatePattern(payload, pattern.id, { tiling: e.currentTarget.value as PatternTiling }), tt.paint.history.patternProps)}
          >
            {PATTERN_TILINGS.map((k) => (
              <option key={k} value={k}>
                {tt.paint.tilings[k]}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <p className="text-[10px] text-muted">{tt.paint.missingPattern}</p>
      )}
      <p className="text-[10px] text-muted">{tt.paint.patternHint}</p>
      <div className="grid grid-cols-[1fr_7rem] items-center gap-1">
        <span className="text-[10px] text-muted">{tt.paint.patternScale}</span>
        <input
          type="number"
          step={5}
          min={1}
          aria-label={tt.paint.patternScale}
          className={FIELD}
          disabled={readOnly}
          value={Math.round(placement.scale * 100)}
          onChange={(e) => {
            const n = Number(e.currentTarget.value)
            if (Number.isFinite(n) && n > 0) place({ scale: n / 100 })
          }}
        />
        <span className="text-[10px] text-muted">{tt.paint.patternAngle}</span>
        <MeasureField label="" longLabel={tt.paint.patternAngle} value={placement.rotation} unit={unit} kind="angle" disabled={readOnly} onCommit={(v) => (place({ rotation: v }), true)} />
        <span className="text-[10px] text-muted">{tt.paint.patternX}</span>
        <MeasureField label="" longLabel={tt.paint.patternX} value={placement.x} unit={unit} kind="length" disabled={readOnly} onCommit={(v) => (place({ x: v }), true)} />
        <span className="text-[10px] text-muted">{tt.paint.patternY}</span>
        <MeasureField label="" longLabel={tt.paint.patternY} value={placement.y} unit={unit} kind="length" disabled={readOnly} onCommit={(v) => (place({ y: v }), true)} />
      </div>
      {pattern ? (
        <button type="button" className={BUTTON} disabled={readOnly} onClick={() => editor.applyEdit(removePattern(payload, pattern.id), tt.paint.history.deletePattern)}>
          {tt.paint.deletePattern}
        </button>
      ) : null}
      <PatternLibrary editor={editor} readOnly={readOnly} writer={w} />
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Swatches                                                           */
/* ------------------------------------------------------------------ */

export const TraceSwatchesPanel = memo(function TraceSwatchesPanel({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  const { tt } = useTraceText()
  usePanelVersion(editor)
  const w = usePaintWriter(editor)
  const { paint } = focusedPaint(editor, w.payload, w.ids, w.slot)
  const ctx = editor.paintContext()
  const current = {
    color: paint?.type === 'solid' ? solidColor(paint, ctx) : null,
    gradient: paint?.type === 'gradient' ? gradientOf(paint, ctx) : null,
  }
  const activeId = paint?.type === 'solid' || paint?.type === 'gradient' ? (paint.swatchId ?? null) : null
  const apply = (s: Swatch) => {
    const link = s.scope === 'global' ? { swatchId: s.id } : {}
    if (s.spot && !s.gradient) {
      // 26.11: a spot ink stays an ink — its name, alternate and tint go with the paint
      w.commit({ type: 'solid', color: s.color, ...link, spot: { name: s.name, alternate: s.color, tint: 1 } }, tt.paint.history.swatch)
      return
    }
    if (s.gradient) {
      const g = s.gradient
      w.commit((cur) => (cur?.type === 'gradient' ? { ...cur, gradient: g, ...link } : { ...gradientPaint(g.stops[0]?.color ?? s.color, srgb(1, 1, 1)), gradient: g, ...link }), tt.paint.history.swatch)
    } else w.commit({ ...solid(s.color), ...link }, tt.paint.history.swatch)
  }
  // the document's patterns are swatches too (36.24): a tile each, applied as a color is
  const tileColor = (fill: Paint): string | null => {
    if (fill.type !== 'solid') return null
    try {
      return colorManager(editor).css(solidColor(fill, ctx))
    } catch {
      return null
    }
  }
  const patterns = (w.payload?.patterns ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    chip: <PatternTile pattern={p} colorOf={tileColor} />,
    active: paint?.type === 'pattern' && paint.patternId === p.id,
    apply: () => {
      if (w.payload && w.ids.length) editor.applyPaint(applyPattern(w.payload, w.ids, w.slot, p.id), tt.paint.history.pattern)
    },
  }))
  return (
    <SwatchesPanel
      palettes={editor.paletteService}
      projectId={editor.projectId}
      documentId={editor.documentId}
      current={current}
      activeId={activeId}
      onApply={apply}
      readOnly={readOnly}
      manager={colorManager(editor)}
      patterns={patterns}
      onNewPattern={() => runTraceCommand(editor, 'trace.pattern.make')}
      onNone={() => w.commit(NONE, tt.paint.history.none)}
      noneActive={!!w.ids.length && paint?.type === 'none'}
    />
  )
})

/* ------------------------------------------------------------------ */
/* Appearance (in Properties)                                         */
/* ------------------------------------------------------------------ */

function strokeSummary(item: StrokeItem, unit: string, tt: ReturnType<typeof useTraceText>['tt']): string {
  const s = item.stroke
  const parts = [tt.paint.summary.stroke(`${Math.round(s.width * 100) / 100} ${unit}`, tt.paint.aligns[s.align])]
  if (s.dash.length) parts.push(tt.paint.summary.dashed)
  if (s.profile?.length) parts.push(tt.paint.summary.variable)
  return parts.join(' · ')
}

export const TraceAppearancePanel = memo(function TraceAppearancePanel({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  const { tt } = useTraceText()
  const id = useId()
  usePanelVersion(editor)
  const [open, setOpen] = useState<number | null>(null)
  const payload = editor.payload
  if (!payload) return null
  const own = appearanceTargets(payload, editor.selection)
  const paths = paintTargets(payload, editor.selection)
  if (!own.length && !paths.length) return null
  const firstOwn = payload.tree.objects[own[0]]
  const objectAppearance = appearanceOf(firstOwn) ?? { items: [], opacity: 1, blend: 'normal' as BlendMode }
  const isGroup = firstOwn?.domain.type === 'trace.group'
  const stackOwner = paths[0]
  const stack = appearanceOf(payload.tree.objects[stackOwner])
  const same = sameStacks(payload, paths)
  const h = tt.paint.history
  const unit = payload.settings.unit
  const set = (change: Parameters<typeof setAppearanceProps>[2], label: string) => editor.applyPaint(setAppearanceProps(payload, own, change), label)
  const item = (index: number, change: (i: AppearanceItem) => AppearanceItem | null, label = h.appearance) =>
    editor.applyPaint(updateItem(payload, paths, index, change), label)

  const row = (label: string, field: ReactNode) => (
    <div className="grid grid-cols-[1fr_8rem] items-center gap-1">
      <span className="text-[10px] text-muted">{label}</span>
      {field}
    </div>
  )
  const opacityField = (value: number, onValue: (v: number) => void) => (
    <input
      type="number"
      min={0}
      max={100}
      step={1}
      aria-label={tt.paint.opacity}
      disabled={readOnly}
      className={FIELD}
      value={Math.round(value * 100)}
      onChange={(e) => {
        const n = Number(e.currentTarget.value)
        if (Number.isFinite(n)) onValue(Math.min(1, Math.max(0, n / 100)))
      }}
    />
  )
  const blendField = (value: BlendMode, onValue: (b: BlendMode) => void) => (
    <select aria-label={tt.paint.blend} disabled={readOnly} className={FIELD} value={value} onChange={(e) => onValue(e.currentTarget.value as BlendMode)}>
      {BLEND_MODES.map((b) => (
        <option key={b} value={b}>
          {tt.paint.blends[b]}
        </option>
      ))}
    </select>
  )

  const strokeFields = (index: number, s: StrokeProps) => {
    const setStroke = (change: Partial<StrokeProps>) =>
      item(index, (i) => (i.kind === 'stroke' ? { ...i, stroke: { ...i.stroke, ...change } } : i), h.strokeOptions)
    const choice = <K extends string>(label: string, values: readonly K[], current: K, names: Record<K, string>, apply: (v: K) => void) => (
      <div role="radiogroup" aria-label={label} className="grid grid-cols-3 gap-1">
        {values.map((v) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={current === v}
            disabled={readOnly}
            className={`${BUTTON} ${current === v ? 'border-accent text-ink' : ''}`}
            onClick={() => apply(v)}
          >
            {names[v]}
          </button>
        ))}
      </div>
    )
    const prof = profileId(s)
    return (
      <div className="flex flex-col gap-1.5 pt-1">
        {row(tt.paint.weight, <MeasureField label="" longLabel={tt.paint.weight} value={s.width} unit={unit} kind="length" disabled={readOnly} onCommit={(v) => (v >= 0 ? (setStroke({ width: v }), true) : false)} />)}
        <span className="text-[10px] text-muted">{tt.paint.align}</span>
        {choice(tt.paint.align, ['center', 'inside', 'outside'] as const, s.align, tt.paint.aligns, (align) => setStroke({ align }))}
        <p className="text-[10px] text-muted">{tt.paint.alignHint}</p>
        <span className="text-[10px] text-muted">{tt.paint.cap}</span>
        {choice(tt.paint.cap, ['butt', 'round', 'square'] as const, s.cap, tt.paint.caps, (cap) => setStroke({ cap }))}
        <span className="text-[10px] text-muted">{tt.paint.join}</span>
        {choice(tt.paint.join, ['miter', 'round', 'bevel'] as const, s.join, tt.paint.joins, (join) => setStroke({ join }))}
        {row(
          tt.paint.miterLimit,
          <input
            type="number"
            min={1}
            step={1}
            aria-label={tt.paint.miterLimit}
            disabled={readOnly || s.join !== 'miter'}
            className={FIELD}
            value={s.miterLimit}
            onChange={(e) => {
              const n = Number(e.currentTarget.value)
              if (Number.isFinite(n) && n >= 1) setStroke({ miterLimit: n })
            }}
          />,
        )}
        <DashField value={s.dash} disabled={readOnly} onCommit={(dash) => setStroke({ dash })} />
        {row(tt.paint.dashOffset, <MeasureField label="" longLabel={tt.paint.dashOffset} value={s.dashOffset} unit={unit} kind="length" disabled={readOnly || !s.dash.length} onCommit={(v) => (setStroke({ dashOffset: v }), true)} />)}
        <label className="flex items-center gap-1.5 text-[11px] text-muted">
          <input
            type="checkbox"
            disabled={readOnly || !s.dash.length}
            checked={s.dashAlign === 'corners'}
            onChange={(e) => setStroke({ dashAlign: e.currentTarget.checked ? 'corners' : 'exact' })}
          />
          {tt.paint.dashAlign}
        </label>
        {row(
          tt.paint.profile,
          <select
            aria-label={tt.paint.profile}
            disabled={readOnly}
            className={FIELD}
            value={prof ?? 'custom'}
            onChange={(e) => {
              const v = e.currentTarget.value as ProfileId | 'custom'
              if (v !== 'custom') setStroke({ profile: PROFILES[v].map((p) => ({ ...p })) })
            }}
          >
            {(Object.keys(PROFILES) as ProfileId[]).map((k) => (
              <option key={k} value={k}>
                {tt.paint.profiles[k]}
              </option>
            ))}
            {prof === null ? <option value="custom">{tt.paint.profiles.custom}</option> : null}
          </select>,
        )}
      </div>
    )
  }

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-1.5">
      <h3 id={`${id}-title`} className="text-[10px] font-semibold tracking-wide text-muted uppercase">
        {tt.paint.appearance}
      </h3>
      {own.length ? (
        <>
          {row(isGroup ? tt.paint.group : tt.paint.object, <span />)}
          {row(tt.paint.opacity, opacityField(objectAppearance.opacity, (opacity) => set({ opacity }, h.opacity)))}
          {row(tt.paint.blend, blendField(objectAppearance.blend, (blend) => set({ blend }, h.blend)))}
          {isGroup ? (
            <>
              <label className="flex items-center gap-1.5 text-[11px] text-muted" title={tt.paint.isolateHint}>
                <input type="checkbox" disabled={readOnly} checked={!!objectAppearance.isolate} onChange={(e) => set({ isolate: e.currentTarget.checked }, h.isolate)} />
                {tt.paint.isolate}
              </label>
              <label className="flex items-center gap-1.5 text-[11px] text-muted" title={tt.paint.knockoutHint}>
                <input type="checkbox" disabled={readOnly} checked={!!objectAppearance.knockout} onChange={(e) => set({ knockout: e.currentTarget.checked }, h.knockout)} />
                {tt.paint.knockout}
              </label>
            </>
          ) : null}
          {/* 26.6: the object's own effects, on everything it paints */}
          <EffectsSection editor={editor} readOnly={readOnly} place={{}} effects={objectAppearance.effects ?? []} />
        </>
      ) : null}
      {stack && paths.length ? (
        <>
          {!same ? <p className="text-[10px] text-muted">{tt.paint.mixed}</p> : null}
          <ul className="flex flex-col gap-1" aria-label={tt.paint.appearance}>
            {[...stack.items.keys()].reverse().map((index) => {
              const it = stack.items[index]
              const label = it.kind === 'fill' ? tt.paint.fill : tt.paint.stroke
              const summary = it.kind === 'stroke' ? strokeSummary(it, unit, tt) : ''
              const expanded = open === index
              return (
                <li key={it.id} className="rounded border border-bord p-1">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label={it.visible ? tt.paint.hide : tt.paint.show}
                      aria-pressed={it.visible}
                      disabled={readOnly}
                      className={`${BUTTON} w-6 px-0`}
                      onClick={() => item(index, (i) => ({ ...i, visible: !i.visible }))}
                    >
                      <CreativeIcon id={it.visible ? 'ui.visible' : 'ui.hidden'} size={12} />
                    </button>
                    <span
                      aria-hidden
                      className={`h-4 w-4 shrink-0 border border-bord ${it.kind === 'stroke' ? 'rounded-full' : 'rounded-sm'}`}
                      style={{ background: paintCss(it.paint, editor), opacity: it.visible ? 1 : 0.35 }}
                    />
                    <button
                      type="button"
                      aria-expanded={expanded}
                      className="min-w-0 flex-1 truncate text-left text-[11px] text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                      onClick={() => {
                        setOpen(expanded ? null : index)
                        editor.setPaintSlot(it.kind)
                      }}
                    >
                      {label}
                      {summary ? <span className="ml-1 text-muted">{summary}</span> : null}
                      {it.opacity < 1 ? <span className="ml-1 text-muted">{Math.round(it.opacity * 100)}%</span> : null}
                      {it.blend !== 'normal' ? <span className="ml-1 text-muted">{tt.paint.blends[it.blend]}</span> : null}
                      {it.overprint ? <span className="ml-1 text-muted">{tt.color.overprint}</span> : null}
                    </button>
                    <button type="button" aria-label={tt.paint.up} disabled={readOnly || index === stack.items.length - 1} className={`${BUTTON} w-6 px-0`} onClick={() => editor.applyPaint(moveItem(payload, paths, index, 1), h.moveItem)}>
                      <CreativeIcon id="trace.ui.up" size={12} />
                    </button>
                    <button type="button" aria-label={tt.paint.down} disabled={readOnly || index === 0} className={`${BUTTON} w-6 px-0`} onClick={() => editor.applyPaint(moveItem(payload, paths, index, -1), h.moveItem)}>
                      <CreativeIcon id="trace.ui.down" size={12} />
                    </button>
                    <button type="button" aria-label={tt.paint.remove} disabled={readOnly} className={`${BUTTON} w-6 px-0`} onClick={() => item(index, () => null, h.removeItem)}>
                      <CreativeIcon id="trace.ui.remove" size={12} />
                    </button>
                  </div>
                  {expanded ? (
                    <div className="flex flex-col gap-1.5 pt-1.5">
                      {row(tt.paint.opacity, opacityField(it.opacity, (opacity) => item(index, (i) => ({ ...i, opacity }), h.opacity)))}
                      {row(tt.paint.blend, blendField(it.blend, (blend) => item(index, (i) => ({ ...i, blend }), h.blend)))}
                      {/* 26.11: over what is beneath, or knocking it out */}
                      <label className="flex items-center gap-1.5 text-[11px] text-muted" title={tt.color.overprintHint}>
                        <input
                          type="checkbox"
                          disabled={readOnly}
                          checked={!!it.overprint}
                          onChange={(e) => {
                            const on = e.currentTarget.checked
                            item(
                              index,
                              (i) => {
                                const { overprint: _was, ...rest } = i
                                return (on ? { ...rest, overprint: true } : rest) as AppearanceItem
                              },
                              h.overprint,
                            )
                          }}
                        />
                        {tt.color.overprintOf(label.toLowerCase())}
                      </label>
                      {it.kind === 'stroke' ? strokeFields(index, it.stroke) : null}
                      <EffectsSection editor={editor} readOnly={readOnly} place={{ item: index }} effects={it.effects ?? []} />
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
          <div className="flex gap-1">
            <button type="button" className={BUTTON} disabled={readOnly} onClick={() => editor.applyPaint(addItem(payload, paths, 'fill'), h.addFill)}>
              {tt.paint.addFill}
            </button>
            <button type="button" className={BUTTON} disabled={readOnly} onClick={() => editor.applyPaint(addItem(payload, paths, 'stroke'), h.addStroke)}>
              {tt.paint.addStroke}
            </button>
          </div>
        </>
      ) : null}
      <StylesSection editor={editor} readOnly={readOnly} />
      <ExpandSection editor={editor} readOnly={readOnly} />
    </section>
  )
})

function DashField({ value, disabled, onCommit }: { value: readonly number[]; disabled?: boolean; onCommit: (dash: number[]) => void }) {
  const { tt } = useTraceText()
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const numbers = draft
      .split(/[\s;]+/)
      .map((x) => Number(x.replace(',', '.')))
      .filter((n) => Number.isFinite(n) && n >= 0)
    setDraft(null)
    onCommit(numbers.some((n) => n > 0) ? numbers : [])
  }
  return (
    <div className="grid grid-cols-[1fr_8rem] items-center gap-1">
      <label htmlFor={id} className="text-[10px] text-muted">
        {tt.paint.dash}
      </label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        disabled={disabled}
        title={tt.paint.dashHint}
        aria-describedby={`${id}-hint`}
        className={FIELD}
        value={draft ?? value.join(' ')}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
          if (e.key === 'Escape') setDraft(null)
        }}
      />
      <span id={`${id}-hint`} className="sr-only">
        {tt.paint.dashHint}
      </span>
    </div>
  )
}
