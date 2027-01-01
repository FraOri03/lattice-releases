import { memo, useState, useSyncExternalStore } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { toCss, type CreativeColor } from '@/lib/creative/services/color'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { ColorPickerDialog } from '../paint/ColorPickerDialog'
import { useForgeText } from './useForgeText'

/**
 * The painting colours at the foot of the tool rail — Trace's fill and stroke
 * well (26.18), drawn from the owner's frame ("Colora", 841:128779) and
 * answering for Forge's own pair: the **foreground** in front, the
 * **background** behind it, the swap arrow, and the default colours.
 *
 * What it keeps from Trace is the look, the sizes and the picker: a click opens
 * the colour picker (26.16) on that colour, every change previewing and OK
 * committing it, Cancel putting it back. What it does not keep is the row of
 * Color, Gradient and None under the swatches: those say what the *fill* of a
 * vector object is, and a raster image has no such setting — the gradient
 * tool draws foreground to background, and "none" is what the eraser and the
 * transparent background already say.
 *
 * The colours are tool state (the same as the Colour panel's), so a viewer may
 * change them; nothing here touches the document.
 */

const SWATCH = 'absolute h-6 w-6 cursor-pointer rounded-[3px] border focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'

function css(color: CreativeColor): string {
  try {
    return toCss(color)
  } catch {
    return '#000000'
  }
}

export const ForgeColorWell = memo(function ForgeColorWell({ editor }: { editor: ForgeEditor }) {
  const text = useForgeText()
  const f = text.fields
  useSyncExternalStore(
    (fn) => editor.subscribe(fn),
    () => editor.getVersion(),
  )
  // the colour being edited, and what it was: Cancel puts it back
  const [picking, setPicking] = useState<{ which: 'fg' | 'bg'; original: CreativeColor } | null>(null)
  const { fg, bg } = editor.colors
  const open = (which: 'fg' | 'bg') => setPicking({ which, original: editor.colors[which] })
  const set = (which: 'fg' | 'bg', color: CreativeColor) => (which === 'fg' ? editor.setForeground(color) : editor.setBackground(color))

  const swatch = (which: 'fg' | 'bg') => {
    const name = which === 'fg' ? f.foreground : text.newImage.background
    const color = which === 'fg' ? fg : bg
    return (
      <button
        type="button"
        aria-label={name}
        aria-haspopup="dialog"
        title={name}
        className={`${SWATCH} ${which === 'fg' ? 'top-0 left-0 z-[2] border-ink' : 'top-4 left-4 z-[1] border-bord'}`}
        style={{ background: css(color) }}
        onClick={() => open(which)}
      />
    )
  }

  return (
    <div role="group" aria-label={f.colorTitle} className="flex flex-col items-center gap-1">
      <div className="relative h-10 w-10">
        {swatch('bg')}
        {swatch('fg')}
        <button
          type="button"
          aria-label={f.swapColors}
          title={`${f.swapColors} — X`}
          className="absolute -top-0.5 right-[-2px] z-[3] flex h-4 w-4 cursor-pointer items-center justify-center rounded-sm text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          onClick={() => editor.swapColors()}
        >
          <CreativeIcon id="forge.ui.swap" size={11} />
        </button>
        <button
          type="button"
          aria-label={f.resetColors}
          title={`${f.resetColors} — D`}
          className="absolute bottom-[-2px] left-[-2px] z-[3] h-4 w-4 cursor-pointer rounded-sm focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          onClick={() => editor.resetColors()}
        >
          {/* black in front of white: the defaults, drawn small */}
          <span aria-hidden className="absolute right-0.5 bottom-0.5 h-2 w-2 border border-ink bg-white" />
          <span aria-hidden className="absolute top-0.5 left-0.5 h-2 w-2 border border-ink bg-black" />
        </button>
      </div>
      {picking ? (
        <ColorPickerDialog
          color={editor.colors[picking.which]}
          label={picking.which === 'fg' ? f.foreground : text.newImage.background}
          onPreview={(c) => set(picking.which, c)}
          onCommit={(c) => set(picking.which, c)}
          onCancel={() => set(picking.which, picking.original)}
          onClose={() => setPicking(null)}
        />
      ) : null}
    </div>
  )
})
