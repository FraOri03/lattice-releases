import type { Effect, Graphic } from './look.js'
import { hexOf, numberOf, paramOf, paramsOf, valueOf } from './look.js'
import { isClip, type ClipDomain, type FluxObject, type FluxTree } from './types.js'

/**
 * The project's swatches on a film (30.11, 30.13), as Trace has them on a drawing:
 * a colour taken from one keeps which it was beside the colour itself. When the
 * swatch is edited, here or in a drawing, everything that names it is shown in
 * the new one; when it is deleted, the colour that was there stays.
 */

/** Where a graphic has a colour. */
export const SLOTS = ['color', 'to', 'fill', 'stroke', 'box'] as const
export type Slot = (typeof SLOTS)[number]
/** The swatch each colour was taken from. */
export type SwatchLinks = Readonly<Partial<Record<Slot, string>>>

type Coloured = Partial<Record<'color' | 'to' | 'fill', string | null>> & Partial<Record<'stroke' | 'box', { color: string } | null>>
export function colourIn(g: Graphic, slot: Slot): string | null {
  const v = (g as Coloured)[slot]
  return (typeof v === 'object' ? v?.color : v) ?? null
}
export const slotsOf = (g: Graphic): Slot[] => SLOTS.filter((s) => colourIn(g, s) !== null)
const linksOf = (g: Graphic): SwatchLinks => ('swatches' in g && g.swatches) || {}

/** With other links, or none. */
function linked(g: Graphic, links: SwatchLinks): Graphic {
  const { swatches: _was, ...rest } = g as Graphic & { swatches?: SwatchLinks }
  return (Object.keys(links).length ? { ...rest, swatches: links } : rest) as Graphic
}

/** A colour of a graphic changed, and the swatch it is of, or none. */
export function recoloured(g: Graphic, slot: Slot, hex: string, swatch: string | null): Graphic {
  const was = (g as Coloured)[slot]
  if (colourIn(g, slot) === null) return g
  const { [slot]: _gone, ...others } = linksOf(g)
  return linked({ ...g, [slot]: typeof was === 'object' ? { ...was, color: hex } : hex } as Graphic, swatch ? { ...others, [slot]: swatch } : others)
}

/** A graphic that was changed, without the links of the colours that are other ones now. */
export function relinked(was: Graphic, next: Graphic): Graphic {
  const links = linksOf(next)
  const kept = Object.entries(links).filter(([slot]) => colourIn(next, slot as Slot) !== null && colourIn(next, slot as Slot) === colourIn(was, slot as Slot))
  return kept.length === Object.keys(links).length ? next : linked(next, Object.fromEntries(kept))
}

/** An effect's, by the name of its number. */
export const effectColours = (e: Effect): string[] => paramsOf(e.kind).filter((p) => p.color).map((p) => p.id)
export function linkedEffect(e: Effect, links: Readonly<Record<string, string>>): Effect {
  const { swatches: _was, ...rest } = e
  return Object.keys(links).length ? { ...rest, swatches: links } : rest
}
export function relinkedEffect(was: Effect, next: Effect): Effect {
  if (!was.swatches) return next
  const kept = Object.entries(was.swatches).filter(([id]) => valueOf(was, id) === valueOf(next, id))
  return kept.length === Object.keys(was.swatches).length && next.swatches === was.swatches ? next : linkedEffect(next, Object.fromEntries(kept))
}
export const recolouredEffect = (e: Effect, id: string, hex: string, swatch: string | null): Effect => {
  if (!paramOf(e.kind, id)?.color) return e
  const { [id]: _gone, ...others } = e.swatches ?? {}
  return linkedEffect({ ...e, values: { ...e.values, [id]: numberOf(hex) } }, swatch ? { ...others, [id]: swatch } : others)
}

/** The colour a project's swatch is now, or null when there is none of that name any more. */
export type SwatchColours = (swatchId: string) => string | null

function paintedClip(d: ClipDomain, now: SwatchColours): ClipDomain {
  let out = d
  if (d.source.kind === 'graphic') {
    const { graphic } = d.source
    const next = Object.entries(linksOf(graphic)).reduce<Graphic>((g, [slot, id]) => {
      const hex = now(id)
      return hex && hex !== colourIn(g, slot as Slot) ? recoloured(g, slot as Slot, hex, id) : g
    }, graphic)
    if (next !== graphic) out = { ...out, source: { kind: 'graphic', graphic: next } }
  }
  if (d.effects?.some((e) => e.swatches)) {
    const effects = d.effects.map((e) =>
      Object.entries(e.swatches ?? {}).reduce((at, [p, id]) => {
        const hex = now(id)
        return hex && hex !== hexOf(valueOf(at, p)) ? recolouredEffect(at, p, hex, id) : at
      }, e),
    )
    if (effects.some((e, i) => e !== d.effects![i])) out = { ...out, effects }
  }
  return out
}

/** Shows a project in the colours its swatches have. What names none is itself, object for object, however often it is asked. */
export function painter(now: SwatchColours): (tree: FluxTree) => FluxTree {
  const objects = new WeakMap<FluxObject, FluxObject>()
  const trees = new WeakMap<FluxTree, FluxTree>()
  const paint = (o: FluxObject): FluxObject => {
    if (!isClip(o)) return o
    let made = objects.get(o)
    if (!made) {
      const domain = paintedClip(o.domain, now)
      objects.set(o, (made = domain === o.domain ? o : { ...o, domain }))
    }
    return made
  }
  return (tree) => {
    let made = trees.get(tree)
    if (!made) {
      const changed = Object.values(tree.objects).flatMap((o) => (paint(o) === o ? [] : [[o.id, paint(o)] as const]))
      trees.set(tree, (made = changed.length ? { ...tree, objects: { ...tree.objects, ...Object.fromEntries(changed) } } : tree))
    }
    return made
  }
}
