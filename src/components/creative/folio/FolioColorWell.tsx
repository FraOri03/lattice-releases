import { useState } from 'react'
import { BLACK, type CreativeColor } from '@/lib/creative/services/color'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { setFrames } from '@/lib/creative/modes/folio/editor/frames'
import { ColorPickerDialog } from '../paint/ColorPickerDialog'
import { rampCss } from '../paint/GradientEditor'
import { applyColour, useFolioColours } from './folioColour'
import { useFolio, useFolioText } from './useFolioText'

const SWATCH = 'absolute h-6 w-6 cursor-pointer rounded-[3px] border disabled:cursor-not-allowed disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'
const NONE = 'linear-gradient(to top right, #fff 46%, #f24822 46%, #f24822 54%, #fff 54%)'

/** Fill and stroke at the foot of the tool rail, as in the other environments: of the frames selected, or — the fill — of the text being edited. */
export function FolioColorWell({ editor, readOnly }: { editor: FolioEditor; readOnly: boolean }) {
  useFolio(editor)
  const text = useFolioText()
  const f = text.frame
  const colours = useFolioColours(editor)
  const { css } = colours
  const [picking, setPicking] = useState<'fill' | 'stroke' | null>(null)
  const frame = editor.selection()[0]?.frame
  const typing = !!editor.textEdit
  const colors: Record<'fill' | 'stroke', CreativeColor | null> = { fill: frame?.domain.fill ?? null, stroke: frame?.domain.stroke ?? null }
  const disabled = readOnly || !frame
  const put = (which: 'fill' | 'stroke', color: CreativeColor | null) => {
    if (which === 'fill' && typing && !color) return
    applyColour(editor, which, color)
  }
  const swatch = (which: 'fill' | 'stroke') => (
    <button
      type="button"
      disabled={disabled || (which === 'stroke' && typing)}
      aria-label={f[which]}
      aria-haspopup="dialog"
      title={f[which]}
      className={`${SWATCH} ${which === 'fill' ? 'top-0 left-0 z-[2] border-ink' : 'top-4 left-4 z-[1] border-bord'}`}
      style={{ background: which === 'fill' && !typing && colors.fill && frame?.domain.gradient ? rampCss(frame.domain.gradient) : colors[which] ? css(colors[which]) : NONE }}
      onClick={() => setPicking(which)}
    />
  )
  return (
    <div role="group" aria-label={f.appearance} className="flex flex-col items-center">
      <div className="relative h-10 w-10">
        {swatch('stroke')}
        {swatch('fill')}
        <button
          type="button"
          disabled={disabled || typing}
          aria-label={text.swapPaint}
          title={text.swapPaint}
          className="absolute -top-0.5 right-[-2px] z-[3] flex h-4 w-4 cursor-pointer items-center justify-center rounded-sm text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-40"
          onClick={() => void setFrames(editor, (d) => ({ fill: d.stroke, stroke: d.fill, strokeWidth: d.fill && !d.strokeWidth ? 1 : d.strokeWidth }), editor.text.appearance)}
        >
          <CreativeIcon id="folio.swap" size={11} />
        </button>
      </div>
      {picking && (
        <ColorPickerDialog
          color={colors[picking] ?? BLACK}
          label={f[picking]}
          manager={colours}
          onPreview={() => {}}
          onCommit={(color) => {
            put(picking, color)
            setPicking(null)
          }}
          onCancel={() => setPicking(null)}
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  )
}
