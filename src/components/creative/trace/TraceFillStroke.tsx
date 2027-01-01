import { memo, useState } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { srgb, type CreativeColor } from '@/lib/creative/services/color'
import { paintText } from '@/lib/creative/services/paintMessages'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { runTraceCommand } from '@/lib/creative/modes/trace/editor/commands'
import type { PaintSlot } from '@/lib/creative/modes/trace/editor/paint'
import { gradientOf, solidColor } from '@/lib/creative/modes/trace/render/displayList'
import { gradientPaint, NONE, solid } from '@/lib/creative/modes/trace/model/appearance'
import type { Paint } from '@/lib/creative/modes/trace/model/types'
import { ColorPickerDialog } from '../paint/ColorPickerDialog'
import { rampCss } from '../paint/GradientEditor'
import { colorManager, focusedPaint, paintCss, pickerSwatches, useColorCard, usePaintWriter } from './TracePaint'
import { usePanelVersion } from './usePanelVersion'
import { useTraceText } from './useTraceText'

/**
 * Fill and stroke at the foot of the tool rail (26.18), where every vector
 * editor keeps them: the fill in front of the stroke or behind it as either
 * is the one being painted, the swap arrow, the default colors, and Color,
 * Gradient and None for the slot in front.
 *
 * - A click brings fill or stroke to the front (X does too); a **double
 *   click opens the color picker** on it (26.16), Enter or Space opening it
 *   from the keyboard as on a chip.
 * - It shows the selection's paint — a question mark where the selected
 *   objects differ — or, with nothing selected, the paint the next object is
 *   drawn with, which is also what it changes then.
 *
 * Which of the two is in front is said by `aria-pressed` and by stacking, not
 * by colour.
 */

const SWATCH = 'absolute h-6 w-6 cursor-pointer rounded-[3px] border focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'
const SMALL =
  'flex h-5 w-3.5 cursor-pointer items-center justify-center rounded-sm border border-bord focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'

export const TraceFillStroke = memo(function TraceFillStroke({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  const { t, tt } = useTraceText()
  const pt = paintText(t)
  usePanelVersion(editor)
  const w = usePaintWriter(editor)
  const fill = focusedPaint(editor, w.payload, w.ids, 'fill')
  const stroke = focusedPaint(editor, w.payload, w.ids, 'stroke')
  const insertCard = useColorCard(editor)
  const [picking, setPicking] = useState<PaintSlot | null>(null)
  const ctx = editor.paintContext()
  const front = w.slot
  const focused = front === 'fill' ? fill : stroke

  // what Color and Gradient start from: the slot's own color, or the defaults' white fill and black stroke
  const base = (p: Paint | null, slot: PaintSlot): CreativeColor =>
    p?.type === 'solid' ? solidColor(p, ctx) : p?.type === 'gradient' ? (gradientOf(p, ctx).stops[0]?.color ?? srgb(0, 0, 0)) : slot === 'fill' ? srgb(1, 1, 1) : srgb(0, 0, 0)

  const open = (slot: PaintSlot) => {
    const p = slot === 'fill' ? fill : stroke
    editor.setPaintSlot(slot)
    // a gradient or a pattern is picked by its own editor, in the Colors panel; read-only,
    // the picker still opens — read-only — for the color's values
    if (!p.mixed && p.paint && p.paint.type !== 'solid' && p.paint.type !== 'none') return
    setPicking(slot)
  }

  const box = (slot: PaintSlot) => {
    const p = slot === 'fill' ? fill : stroke
    const name = slot === 'fill' ? tt.paint.fill : tt.paint.stroke
    const background = p.mixed ? 'transparent' : paintCss(p.paint, editor)
    return (
      <button
        type="button"
        aria-label={name}
        aria-pressed={front === slot}
        title={`${name} — ${pt.picker.openHint}`}
        className={`${SWATCH} ${slot === 'fill' ? 'top-0 left-0' : 'top-4 left-4'} ${front === slot ? 'z-[2] border-ink' : 'z-[1] border-bord'}`}
        style={{ background }}
        onClick={() => editor.setPaintSlot(slot)}
        onDoubleClick={() => open(slot)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            open(slot)
          }
        }}
      >
        {/* the stroke is a frame: the panel shows through it */}
        {slot === 'stroke' ? <span aria-hidden className="absolute inset-[5px] rounded-[1px] border border-bord bg-panel2" /> : null}
        {p.mixed ? (
          <span aria-hidden className="relative text-[11px] font-semibold text-ink">
            ?
          </span>
        ) : null}
      </button>
    )
  }

  const focusedName = front === 'fill' ? tt.paint.fill : tt.paint.stroke
  return (
    <div role="group" aria-label={tt.paint.slot} className="flex flex-col items-center gap-1">
      <div className="relative h-10 w-10">
        {box('fill')}
        {box('stroke')}
        <button
          type="button"
          aria-label={tt.paint.commands.swap}
          title={`${tt.paint.commands.swap} — Shift+X`}
          disabled={readOnly}
          className="absolute -top-0.5 right-[-2px] z-[3] flex h-4 w-4 cursor-pointer items-center justify-center rounded-sm text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
          onClick={() => runTraceCommand(editor, 'trace.paint.swap')}
        >
          <CreativeIcon id="trace.ui.swapPaint" size={11} />
        </button>
        <button
          type="button"
          aria-label={tt.paint.commands.defaults}
          title={`${tt.paint.commands.defaults} — D`}
          disabled={readOnly}
          className="absolute bottom-[-2px] left-[-2px] z-[3] h-4 w-4 cursor-pointer rounded-sm focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
          onClick={() => runTraceCommand(editor, 'trace.paint.defaults')}
        >
          {/* white fill before a black stroke: the defaults, drawn small */}
          <span aria-hidden className="absolute top-0.5 left-0.5 h-2 w-2 border border-ink bg-white" />
          <span aria-hidden className="absolute right-0.5 bottom-0.5 h-2 w-2 border-2 border-black" />
        </button>
      </div>
      <div role="radiogroup" aria-label={`${pt.kind} — ${focusedName}`} className="flex gap-0.5">
        <button
          type="button"
          role="radio"
          aria-checked={!focused.mixed && focused.paint?.type === 'solid'}
          aria-label={pt.kinds.solid}
          title={pt.kinds.solid}
          disabled={readOnly}
          className={SMALL}
          style={{ background: paintCss(solid(base(focused.paint, front)), editor) }}
          onClick={() => w.commit(solid(base(focused.paint, front)))}
        />
        <button
          type="button"
          role="radio"
          aria-checked={!focused.mixed && focused.paint?.type === 'gradient'}
          aria-label={pt.kinds.gradient}
          title={pt.kinds.gradient}
          disabled={readOnly}
          className={SMALL}
          style={{ background: focused.paint?.type === 'gradient' ? rampCss(gradientOf(focused.paint, ctx)) : 'linear-gradient(90deg, #fff, #000)' }}
          onClick={() =>
            w.commit((current) => (current?.type === 'gradient' ? current : gradientPaint(base(current, front), srgb(1, 1, 1))), tt.paint.history.gradient)
          }
        />
        <button
          type="button"
          role="radio"
          aria-checked={!focused.mixed && (!focused.paint || focused.paint.type === 'none')}
          aria-label={pt.kinds.none}
          title={`${pt.kinds.none} — /`}
          disabled={readOnly}
          className={SMALL}
          style={{ background: paintCss(NONE, editor) }}
          onClick={() => w.commit(NONE, tt.paint.history.none)}
        />
      </div>
      {picking ? (
        <ColorPickerDialog
          color={(picking === 'fill' ? fill : stroke).paint?.type === 'solid' ? solidColor((picking === 'fill' ? fill : stroke).paint as Extract<Paint, { type: 'solid' }>, ctx) : null}
          label={picking === 'fill' ? tt.paint.fill : tt.paint.stroke}
          manager={colorManager(editor)}
          swatches={pickerSwatches(editor)}
          disabled={readOnly}
          onPreview={(c) => w.preview(solid(c))}
          onCommit={(c) => w.commit(solid(c))}
          onCancel={w.cancel}
          onClose={() => setPicking(null)}
          onInsertCard={insertCard}
        />
      ) : null}
    </div>
  )
})
