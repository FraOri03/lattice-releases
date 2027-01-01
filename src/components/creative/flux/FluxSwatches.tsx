import { useState } from 'react'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { applySwatch, coloursHere, type ColourHere } from '@/lib/creative/modes/flux/editor/swatches'
import { fromHex } from '@/lib/creative/services/color'
import { SwatchesPanel, usePalette } from '../paint/SwatchesPanel'
import { Note, Panel, Select } from './fluxFields'
import { useFlux, useFluxText } from './useFlux'

/** The project's swatches, the same ones its drawings and its pages have, on the colours of the clip selected (30.11, 30.13). */
export default function FluxSwatchesPanel({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFlux(editor)
  const text = useFluxText()
  const w = text.shaping.swatches
  const palette = usePalette(editor.palettes, editor.projectId)
  const places = coloursHere(editor)
  const [chosen, setChosen] = useState<string | null>(null)
  const here = places.find((p) => p.key === chosen) ?? places[0]
  const name = (p: ColourHere) => ('slot' in p.place ? w.slot[p.place.slot] : `${text.effects.kinds[p.place.effect.kind]}: ${text.effects.params[p.place.param] ?? p.place.param}`)
  const swatch = here?.swatch ? palette.global.find((s) => s.id === here.swatch) : undefined
  return (
    <Panel>
      {here ? <Select label={w.of} value={here.key} options={places.map((p) => ({ value: p.key, label: name(p) }))} onChange={setChosen} /> : <Note>{w.nothing}</Note>}
      {swatch && <Note>{w.follows(swatch.name)}</Note>}
      <SwatchesPanel
        palettes={editor.palettes}
        projectId={editor.projectId}
        documentId={editor.documentId}
        current={{ color: here ? fromHex(here.hex) : null, gradient: null }}
        activeId={here?.swatch}
        readOnly={readOnly}
        onApply={(s) => {
          if (here && !readOnly && !applySwatch(editor, here.place, s)) editor.say('said', w.cannot)
        }}
      />
    </Panel>
  )
}
