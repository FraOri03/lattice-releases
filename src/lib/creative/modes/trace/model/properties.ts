import { plainText } from '../../../services/richText'
import type { ComponentProperty, ComponentPropertyKind, ComponentPropertyValue, SymbolOverride, TraceObject, TraceSymbol } from './types'

/**
 * Component properties and variants (37.12), as Figma has them, on 37.10's
 * components and 37.11's overrides.
 *
 * ## A property is a name for overrides
 *
 * A component declares a property — Boolean, Text, Instance swap — bound to
 * objects of its definition. An instance's value for it stands for the
 * overrides it means: a Boolean hides or shows its targets, a Text sets a
 * text's words, an Instance swap changes which component a nested instance
 * shows. They are applied **under** the instance's own overrides, so an
 * object changed by hand stays as it was changed; setting a property's value
 * clears what it replaces.
 *
 * ## Its default is the main
 *
 * A property stores no default: the default is what the main shows at its
 * first target. Changing it is editing the main, which every instance that
 * has not set the property follows, as it follows any edit of the main. A
 * value equal to the default is not stored.
 *
 * ## Variants are components that name their place in a set
 *
 * A component set is the components whose `variantOf` names it, each with its
 * value of each of the set's properties (*State=Default, Size=Large*). An
 * instance switches variant by swapping (37.11) to the variant whose values
 * are its own with one changed — keeping what it changed of the objects that
 * match by name.
 */

/** Can a property of this kind drive this object? */
export function canTarget(kind: ComponentPropertyKind, o: TraceObject | undefined): boolean {
  if (!o) return false
  switch (kind) {
    case 'boolean':
      return o.domain.type !== 'trace.layer'
    case 'text':
      return o.domain.type === 'trace.text'
    case 'swap':
      return o.domain.type === 'trace.instance'
  }
}

/** The object of a definition a property drives first — what its default is read from. */
export function firstTarget(symbol: TraceSymbol, property: ComponentProperty): TraceObject | undefined {
  for (const id of property.targets) {
    const o = symbol.objects.find((x) => x.id === id)
    if (o && canTarget(property.kind, o)) return o
  }
  return undefined
}

/** What a property is in the main, at its first target: its default. Undefined when it drives nothing left. */
export function propertyDefault(symbol: TraceSymbol, property: ComponentProperty): ComponentPropertyValue | undefined {
  const o = firstTarget(symbol, property)
  if (!o) return undefined
  switch (property.kind) {
    case 'boolean':
      return !o.flags.hidden
    case 'text':
      return o.domain.type === 'trace.text' ? plainText(o.domain.content).replace(/\n$/, '') : undefined
    case 'swap':
      return o.domain.type === 'trace.instance' ? o.domain.symbolId : undefined
  }
}

/** Is a value of the property's kind? */
export function valueFits(kind: ComponentPropertyKind, value: unknown): value is ComponentPropertyValue {
  return kind === 'boolean' ? typeof value === 'boolean' : typeof value === 'string' && (kind === 'text' || value.length > 0)
}

/** What one property's value means, as an override of one target. */
function overrideFor(kind: ComponentPropertyKind, value: ComponentPropertyValue): SymbolOverride | null {
  if (!valueFits(kind, value)) return null
  switch (kind) {
    case 'boolean':
      return { hidden: !value }
    case 'text':
      return { words: value as string }
    case 'swap':
      return { swap: value as string }
  }
}

/**
 * The overrides an instance's property values stand for, by definition
 * object — applied under its own. Undefined when it sets none.
 */
export function propertyOverrides(
  symbol: TraceSymbol,
  values: Readonly<Record<string, ComponentPropertyValue>> | undefined,
): Record<string, SymbolOverride> | undefined {
  if (!values || !symbol.properties?.length) return undefined
  let out: Record<string, SymbolOverride> | undefined
  for (const property of symbol.properties) {
    const value = values[property.id]
    if (value === undefined) continue
    const override = overrideFor(property.kind, value)
    if (!override) continue
    out ??= {}
    for (const target of property.targets) out[target] = { ...out[target], ...override }
  }
  return out
}

/** The override properties a component property of this kind replaces on its targets — what setting its value clears. */
export function replacedBy(kind: ComponentPropertyKind): ('hidden' | 'words' | 'content' | 'swap')[] {
  return kind === 'boolean' ? ['hidden'] : kind === 'text' ? ['words', 'content'] : ['swap']
}

/* ------------------------------------------------------------------ */
/* Variants                                                            */
/* ------------------------------------------------------------------ */

/** A variant's name as Figma writes it: *State=Default, Size=Large*. */
export function variantLabel(values: Readonly<Record<string, string>>): string {
  return Object.entries(values)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ')
}

/** The properties of a set, in the order its variants name them, each with every value they take. */
export function setProperties(variants: readonly TraceSymbol[]): { name: string; values: string[] }[] {
  const out = new Map<string, string[]>()
  for (const v of variants) {
    for (const [k, value] of Object.entries(v.variantOf?.values ?? {})) {
      const list = out.get(k) ?? []
      if (!list.includes(value)) list.push(value)
      out.set(k, list)
    }
  }
  return [...out].map(([name, values]) => ({ name, values }))
}

/**
 * The variant to switch to when `property` becomes `value`: the one with
 * exactly the current values and that one changed, or else — of those that
 * have that value — the one that keeps the most of the others. Null when no
 * variant has the value.
 */
export function variantFor(
  variants: readonly TraceSymbol[],
  current: Readonly<Record<string, string>>,
  property: string,
  value: string,
): TraceSymbol | null {
  const wanted = { ...current, [property]: value }
  let best: TraceSymbol | null = null
  let score = -1
  for (const v of variants) {
    const values = v.variantOf?.values ?? {}
    if (values[property] !== value) continue
    let n = 0
    for (const [k, x] of Object.entries(wanted)) if (values[k] === x) n++
    if (n > score) {
      best = v
      score = n
    }
  }
  return best
}
