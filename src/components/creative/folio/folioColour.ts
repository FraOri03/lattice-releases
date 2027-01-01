import { useMemo } from 'react'
import type { CreativeColor, SpotInk } from '@/lib/creative/services/color'
import { engineFor, spotTint } from '@/lib/creative/services/colorManagement'
import type { ColorReader } from '@/lib/creative/services/colorReading'
import type { Swatch } from '@/lib/creative/services/swatches'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { setFrames } from '@/lib/creative/modes/folio/editor/frames'
import { formatCharacters } from '@/lib/creative/modes/folio/editor/story'
import { cssOf } from '@/lib/creative/modes/folio/render/page'

/** Colours as Folio's controls give them (29.12): read through the publication's profiles, with a spot ink's name kept. */

/** What the colour window and the controls ask of the publication's colours. */
export type FolioColours = ColorReader & { css: (color: CreativeColor) => string }

export function useFolioColours(editor: FolioEditor): FolioColours {
  // the same one until the settings or the profiles that are here change
  const engine = engineFor(editor.payload?.color)
  return useMemo(
    () => ({
      css: cssOf(engine),
      convert: (c, space) => engine.convert(c, space),
      managed: (c) => engine.managed(c),
      cmyk: !!engine.cmykProfile,
      outOfPrint: (c) => {
        const g = engine.gamut(c)
        return g && !g.inGamut
      },
    }),
    [engine],
  )
}

/** A colour that is printed in an ink of its own, as much of it as `tint`. */
export function spotColour(name: string, alternate: SpotInk['alternate'], tint = 1): CreativeColor {
  return { ...spotTint(alternate, tint), spot: { name, tint, alternate } }
}

export const colourOf = (s: Swatch): CreativeColor => (s.spot ? spotColour(s.name, s.color) : s.color)

/** Colour what is worked on: the text selected, or the frames'. */
export function applyColour(editor: FolioEditor, which: 'fill' | 'stroke', color: CreativeColor | null): void {
  if (which === 'fill' && editor.textEdit) {
    if (color) formatCharacters(editor, { color })
    return
  }
  setFrames(editor, (d) => (which === 'fill' ? { fill: color } : { stroke: color, strokeWidth: color && !d.strokeWidth ? 1 : d.strokeWidth }), editor.text.appearance)
}
