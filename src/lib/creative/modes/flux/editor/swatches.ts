import { toHex, type CreativeColor } from '../../../services/color'
import type { Palette, Swatch } from '../../../services/swatches'
import { valueOf, hexOf, type Effect } from '../model/look'
import { keysOf } from '../model/properties'
import { colourIn, effectColours, recoloured, recolouredEffect, slotsOf, type Slot, type SwatchColours } from '../model/swatches'
import type { ClipObject } from '../model/types'
import type { FluxEditor } from './editor'
import { each, effectTargets, setValues } from './motion'

/** The project's swatches, and the colours of what is selected (30.11, 30.13). */

/** A colour as a film has it: sRGB, eight bits a channel. Null for one that cannot be told, an ink without its profile. */
export function hexOfColour(c: CreativeColor): string | null {
  try {
    return toHex({ ...c, alpha: 1 }).slice(0, 7).toLowerCase()
  } catch {
    return null
  }
}

export function coloursOf(palette: Palette): SwatchColours {
  const by = new Map(palette.global.map((s) => [s.id, hexOfColour(s.color)]))
  return (id) => by.get(id) ?? null
}

/** Somewhere the selection has a colour: of its graphic, or of one of its effects. */
export type ColourPlace = { slot: Slot } | { effect: Effect; param: string }
export interface ColourHere {
  key: string
  place: ColourPlace
  hex: string
  /** The swatch it is of. */
  swatch: string | null
}

/** The colours of the clip selected, the graphic's own first. */
export function coloursHere(e: FluxEditor): ColourHere[] {
  const [id] = effectTargets(e, 'video')
  const c = e.payload?.tree.objects[id] as ClipObject | undefined
  if (!c) return []
  const g = c.domain.source.kind === 'graphic' ? c.domain.source.graphic : null
  const own = g ? slotsOf(g).map((slot): ColourHere => ({ key: slot, place: { slot }, hex: colourIn(g, slot)!, swatch: ('swatches' in g && g.swatches?.[slot]) || null })) : []
  const done = (c.domain.effects ?? []).flatMap((effect) => effectColours(effect).map((param): ColourHere => ({ key: `${effect.id}.${param}`, place: { effect, param }, hex: hexOf(valueOf(effect, param)), swatch: effect.swatches?.[param] ?? null })))
  return [...own, ...done]
}

/** Paint with a swatch. One of the project's is named, and followed; one of this document's is a colour and no more, as in the other environments. */
export function applySwatch(e: FluxEditor, place: ColourPlace, s: Pick<Swatch, 'id' | 'scope' | 'color'>): boolean {
  const hex = hexOfColour(s.color)
  if (!hex) return false
  const link = s.scope === 'global' ? s.id : null
  const ids = effectTargets(e, 'video')
  if ('slot' in place)
    return each(e, 'graphic', (c) => {
      const { source } = c.domain
      if (source.kind !== 'graphic') return c.domain
      const graphic = recoloured(source.graphic, place.slot, hex, link)
      return graphic === source.graphic ? c.domain : { ...c.domain, source: { kind: 'graphic', graphic } }
    }, { ids })
  const name = `fx.${place.effect.id}.${place.param}`
  const c = e.payload?.tree.objects[ids[0]] as ClipObject
  // one that moves has a colour at every key: there it is a colour like any other
  if (keysOf(c.domain, name).length) return setValues(e, 'effect', { [name]: parseInt(hex.slice(1), 16) }, [c.id])
  return each(e, 'effect', (at) => ({ ...at.domain, effects: at.domain.effects?.map((x) => (x.id === place.effect.id ? recolouredEffect(x, place.param, hex, link) : x)) }), { ids: [c.id] })
}
