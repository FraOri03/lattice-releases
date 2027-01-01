import { normalizeRich, richFromPlain, type SpanAttributes, type TextSpan } from '../../../services/richText'
import {
  OVERRIDE_PROPERTIES,
  type Appearance,
  type AppearanceItem,
  type Effect,
  type EffectOverride,
  type ItemOverride,
  type OverrideAddress,
  type OverrideProperty,
  type Paint,
  type StrokeItem,
  type SymbolOverride,
  type TraceDomain,
  type TraceObject,
} from './types'

/**
 * What an instance changes of the objects its component draws (26.9,
 * widened by 37.11).
 *
 * 26.9 overrode four things: visibility, the topmost fill's paint, the
 * topmost stroke's, and a text's words. 37.11 makes it the **appearance** of
 * any object of the content, as Figma's instances have it: every fill and
 * stroke — paint, opacity, blend mode, visibility, overprint, and a stroke's
 * weight and style — the object's opacity and blend mode, every effect's
 * visibility and settings, and a text's words and its character and
 * paragraph attributes — and, since 37.12, which component a nested instance
 * shows. Geometry and structure stay the main's: which fills,
 * strokes and effects there are, and in what order, is part of the drawing,
 * as which objects there are is.
 *
 * ## Every override is a property of something the main has
 *
 * A fill is addressed by its item's id in the definition, an effect by its
 * effect's — ids the main keeps across edits, since the definition is the
 * main's own objects (37.10). So each property follows the main until the
 * instance sets it, and again after a reset; an edit of the main that does
 * not touch a property an instance set leaves the instance's value where it
 * is, and one that removes the item or effect leaves the override with
 * nothing to act on — kept, said not to apply, and alive again on an undo
 * (26.9's rule, unchanged).
 *
 * ## A text's words follow the main's type
 *
 * 26.9 stored the words with their formatting, so a change of the main's
 * font never reached an instance whose words had changed. 37.11 stores the
 * words alone, set at expansion in the definition's type — its first run's
 * character attributes, its first paragraph's — and the type an instance
 * changes as attributes laid over it. A main with mixed type gives changed
 * words its first run's: an instance's words are one run, as a label is.
 * 26.9's `content` is still read where a document has it.
 *
 * ## Synchronised a part at a time
 *
 * An override is synchronised as parts (`overrideParts`): each object
 * property, each item and each effect a key of its own, so two people
 * changing two properties of one object keep both (`model/crdt.ts`).
 */

/* ------------------------------------------------------------------ */
/* Addresses                                                           */
/* ------------------------------------------------------------------ */

export type ItemField = keyof ItemOverride

export type ParsedAddress = { property: OverrideProperty } | { item: string; field?: ItemField } | { effect: string; setting?: string }

const ITEM = 'item:'
const EFFECT = 'effect:'

export function itemAddress(item: string, field?: ItemField): OverrideAddress {
  return field ? `${ITEM}${item}:${field}` : `${ITEM}${item}`
}

export function effectAddress(effect: string, setting?: string): OverrideAddress {
  return setting ? `${EFFECT}${effect}:${setting}` : `${EFFECT}${effect}`
}

export function parseAddress(address: OverrideAddress): ParsedAddress {
  if (address.startsWith(ITEM)) {
    const rest = address.slice(ITEM.length)
    const at = rest.indexOf(':')
    return at < 0 ? { item: rest } : { item: rest.slice(0, at), field: rest.slice(at + 1) as ItemField }
  }
  if (address.startsWith(EFFECT)) {
    const rest = address.slice(EFFECT.length)
    const at = rest.indexOf(':')
    return at < 0 ? { effect: rest } : { effect: rest.slice(0, at), setting: rest.slice(at + 1) }
  }
  return { property: address as OverrideProperty }
}

/** The addresses an override sets: the object's properties, then each item and each effect whole. */
export function overrideAddresses(o: SymbolOverride | undefined): OverrideAddress[] {
  if (!o) return []
  const out: OverrideAddress[] = OVERRIDE_PROPERTIES.filter((p) => o[p] !== undefined)
  for (const id of Object.keys(o.items ?? {})) out.push(itemAddress(id))
  for (const id of Object.keys(o.effects ?? {})) out.push(effectAddress(id))
  return out
}

/** Is anything set at `address` of an override? */
export function hasAddress(o: SymbolOverride | undefined, address: OverrideAddress): boolean {
  if (!o) return false
  const a = parseAddress(address)
  if ('property' in a) return o[a.property] !== undefined
  if ('item' in a) {
    const io = o.items?.[a.item]
    return !!io && (a.field ? io[a.field] !== undefined : true)
  }
  const eo = o.effects?.[a.effect]
  return !!eo && (a.setting ? eo[a.setting] !== undefined : true)
}

/** An override with `address` cleared — sparse, or undefined when nothing is left. */
export function withoutAddress(o: SymbolOverride, address: OverrideAddress): SymbolOverride | undefined {
  const a = parseAddress(address)
  const next: SymbolOverride = { ...o }
  if ('property' in a) delete next[a.property]
  else if ('item' in a) {
    const items = { ...next.items }
    if (a.field && items[a.item]) {
      const io = { ...items[a.item] }
      delete io[a.field]
      items[a.item] = io
    } else delete items[a.item]
    next.items = items
  } else {
    const effects = { ...next.effects }
    if (a.setting && effects[a.effect]) {
      const eo = { ...effects[a.effect] } as Record<string, unknown>
      delete eo[a.setting]
      effects[a.effect] = eo
    } else delete effects[a.effect]
    next.effects = effects
  }
  return sparseOverride(next)
}

/* ------------------------------------------------------------------ */
/* Sparse and merged                                                   */
/* ------------------------------------------------------------------ */

function definedOnly<T extends object>(o: T | undefined): T | undefined {
  if (!o) return undefined
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v
  return Object.keys(out).length ? (out as T) : undefined
}

/** An override with only the properties that are set; undefined when none is. */
export function sparseOverride(o: SymbolOverride): SymbolOverride | undefined {
  const out: SymbolOverride = {}
  for (const p of OVERRIDE_PROPERTIES) {
    if (o[p] === undefined) continue
    if (p === 'character' || p === 'paragraph') {
      const attrs = definedOnly(o[p] as object)
      if (attrs) (out as Record<string, unknown>)[p] = attrs
    } else (out as Record<string, unknown>)[p] = o[p]
  }
  if (o.items) {
    const items: Record<string, ItemOverride> = {}
    for (const [id, io] of Object.entries(o.items)) {
      const stroke = definedOnly(io.stroke)
      const kept = definedOnly({ ...io, stroke })
      if (kept) items[id] = kept
    }
    if (Object.keys(items).length) out.items = items
  }
  if (o.effects) {
    const effects: Record<string, EffectOverride> = {}
    for (const [id, eo] of Object.entries(o.effects)) {
      const kept = definedOnly(eo as Record<string, unknown>)
      if (kept) effects[id] = kept
    }
    if (Object.keys(effects).length) out.effects = effects
  }
  return Object.keys(out).length ? out : undefined
}

/**
 * Two overrides of one object as one, `outer` winning field by field — an
 * outer instance's over a nested one's (26.9). Items, effects and type
 * attributes merge one level deeper: an outer instance recolouring a fill
 * keeps the nested one's change of that fill's opacity.
 */
export function mergeOverride(inner: SymbolOverride | undefined, outer: SymbolOverride | undefined): SymbolOverride {
  if (!inner) return outer ?? {}
  if (!outer) return inner
  const out: SymbolOverride = { ...inner, ...outer }
  // 26.9's words-with-type from outside replace the words from inside
  if (outer.content !== undefined && outer.words === undefined) delete out.words
  if (inner.items && outer.items) {
    const items: Record<string, ItemOverride> = { ...inner.items }
    for (const [id, io] of Object.entries(outer.items)) {
      const was = items[id]
      items[id] = was ? { ...was, ...io, ...(was.stroke || io.stroke ? { stroke: { ...was.stroke, ...io.stroke } } : {}) } : io
    }
    out.items = items
  }
  if (inner.effects && outer.effects) {
    const effects: Record<string, EffectOverride> = { ...inner.effects }
    for (const [id, eo] of Object.entries(outer.effects)) effects[id] = { ...effects[id], ...eo }
    out.effects = effects
  }
  if (inner.character && outer.character) out.character = { ...inner.character, ...outer.character }
  if (inner.paragraph && outer.paragraph) out.paragraph = { ...inner.paragraph, ...outer.paragraph }
  return out
}

/* ------------------------------------------------------------------ */
/* Applied                                                             */
/* ------------------------------------------------------------------ */

/** The appearance of a domain that has one, as the overrides read it. */
export function appearanceIn(domain: TraceDomain): Appearance | null {
  switch (domain.type) {
    case 'trace.path':
    case 'trace.text':
    case 'trace.image':
      return domain.appearance
    case 'trace.group':
      return domain.appearance
    default:
      return null
  }
}

/** Every effect of an appearance — the object's, then each item's — with where it is. */
export function effectsIn(appearance: Appearance | null): { effect: Effect; item: AppearanceItem | null }[] {
  if (!appearance) return []
  const out: { effect: Effect; item: AppearanceItem | null }[] = (appearance.effects ?? []).map((effect) => ({ effect, item: null }))
  for (const item of appearance.items) for (const effect of item.effects ?? []) out.push({ effect, item })
  return out
}

/** What a pass-through group is given when an instance sets its opacity or blend mode, as the Appearance panel gives it one. */
const PASS_THROUGH: Appearance = { items: [], opacity: 1, blend: 'normal' }

function withTopPaint(items: AppearanceItem[], kind: 'fill' | 'stroke', paint: Paint): AppearanceItem[] {
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].kind !== kind) continue
    const out = items.slice()
    out[i] = { ...items[i], paint }
    return out
  }
  return items
}

function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

/** Can `value` stand where `was` is? A number for a number, a list for a list. */
function sameKind(was: unknown, value: unknown): boolean {
  if (Array.isArray(was)) return Array.isArray(value)
  if (was === null || value === null) return was === value
  return typeof was === typeof value && !Array.isArray(value)
}

/** An effect with an override's settings — only those it has, of the kind it has them, and never its id or kind. */
export function overriddenEffect(effect: Effect, o: EffectOverride | undefined): Effect {
  if (!o) return effect
  const was = effect as unknown as Record<string, unknown>
  let out: Record<string, unknown> | null = null
  for (const key of Object.keys(o)) {
    if (key === 'id' || key === 'type' || !(key in was)) continue
    const value = o[key]
    if (!sameKind(was[key], value) || same(was[key], value)) continue
    ;(out ??= { ...was })[key] = value
  }
  return out ? (out as unknown as Effect) : effect
}

function overriddenEffects(list: Effect[], effects: Readonly<Record<string, EffectOverride>>): Effect[] {
  let changed = false
  const out = list.map((e) => {
    const r = overriddenEffect(e, effects[e.id])
    if (r !== e) changed = true
    return r
  })
  return changed ? out : list
}

/** A fill or stroke with what an instance changes of it. */
export function overriddenItem(item: AppearanceItem, io: ItemOverride | undefined, effects?: Readonly<Record<string, EffectOverride>>): AppearanceItem {
  let out = item
  if (io) {
    const next = { ...item } as AppearanceItem & { overprint?: boolean }
    if (io.paint !== undefined) next.paint = io.paint
    if (io.opacity !== undefined) next.opacity = io.opacity
    if (io.blend !== undefined) next.blend = io.blend
    if (io.visible !== undefined) next.visible = io.visible
    if (io.overprint === true) next.overprint = true
    else if (io.overprint === false) delete next.overprint
    if (io.stroke && next.kind === 'stroke') (next as StrokeItem).stroke = { ...next.stroke, ...io.stroke }
    out = same(next, item) ? item : next
  }
  if (effects && out.effects?.length) {
    const fx = overriddenEffects(out.effects, effects)
    if (fx !== out.effects) out = { ...out, effects: fx }
  }
  return out
}

/** An appearance with an override applied; the same value when there is nothing to apply. */
export function overriddenAppearance(a: Appearance, o: SymbolOverride): Appearance {
  let items = a.items
  if (o.fill) items = withTopPaint(items, 'fill', o.fill)
  if (o.stroke) items = withTopPaint(items, 'stroke', o.stroke)
  if (o.items || o.effects) {
    let changed = false
    const next = items.map((i) => {
      const r = overriddenItem(i, o.items?.[i.id], o.effects)
      if (r !== i) changed = true
      return r
    })
    if (changed) items = next
  }
  const effects = o.effects && a.effects?.length ? overriddenEffects(a.effects, o.effects) : a.effects
  const opacity = o.opacity ?? a.opacity
  const blend = o.blend ?? a.blend
  if (items === a.items && effects === a.effects && opacity === a.opacity && blend === a.blend) return a
  return { ...a, items, opacity, blend, ...(effects ? { effects } : {}) }
}

/** A span's attributes without its paragraph's. */
function characterOnly(a: SpanAttributes | undefined): SpanAttributes | undefined {
  if (!a) return undefined
  const { p: _p, ps: _ps, ...rest } = a
  return rest
}

/**
 * A text's words set in a content's type (37.11): its first run's character
 * attributes, its first paragraph's — what an instance's words look like.
 */
export function wordsInType(words: string, content: readonly TextSpan[]): TextSpan[] {
  const first = content.find((s) => s.insert !== '\n')?.attributes
  const end = content.find((s) => s.insert === '\n')?.attributes
  return richFromPlain(words, first ?? characterOnly(end), end && (end.p || end.ps) ? { p: end.p, ps: end.ps } : undefined)
}

/** A text's content with an override applied: its words, then its type. */
export function overriddenContent(content: TextSpan[], o: SymbolOverride): TextSpan[] {
  let out = content
  if (o.content) out = o.content
  if (o.words !== undefined) out = wordsInType(o.words, content)
  const character = o.character
  if (character && Object.keys(character).length) out = normalizeRich(out.map((s) => ({ ...s, attributes: { ...s.attributes, ...character } })))
  const paragraph = o.paragraph
  if (paragraph && Object.keys(paragraph).length) {
    out = out.map((s) => (s.insert === '\n' ? { ...s, attributes: { ...s.attributes, p: { ...s.attributes?.p, ...paragraph } } } : s))
  }
  return out
}

/** A domain with an override applied; the same value when there is nothing to apply. */
export function overriddenDomain(domain: TraceDomain, override: SymbolOverride | undefined): TraceDomain {
  if (!override) return domain
  switch (domain.type) {
    case 'trace.path':
    case 'trace.image': {
      const appearance = overriddenAppearance(domain.appearance, override)
      return appearance === domain.appearance ? domain : ({ ...domain, appearance } as TraceDomain)
    }
    case 'trace.text': {
      const appearance = overriddenAppearance(domain.appearance, override)
      const content = overriddenContent(domain.content, override)
      return appearance === domain.appearance && content === domain.content ? domain : { ...domain, appearance, content }
    }
    case 'trace.group': {
      if (!domain.appearance && override.opacity === undefined && override.blend === undefined) return domain
      const base = domain.appearance ?? PASS_THROUGH
      const appearance = overriddenAppearance(base, override)
      return appearance === base ? domain : { ...domain, appearance }
    }
    // 37.12: a nested instance swapped for another component
    case 'trace.instance':
      return override.swap && override.swap !== domain.symbolId ? { ...domain, symbolId: override.swap } : domain
    default:
      return domain
  }
}

/** Does `address` of an override have anything to act on in this definition object? */
export function overrideApplies(base: TraceObject | undefined, address: OverrideAddress): boolean {
  if (!base) return false
  const d = base.domain
  const a = parseAddress(address)
  if ('property' in a) {
    switch (a.property) {
      case 'hidden':
        return true
      case 'content':
      case 'words':
      case 'character':
      case 'paragraph':
        return d.type === 'trace.text'
      case 'fill':
      case 'stroke':
        return (d.type === 'trace.path' || d.type === 'trace.text') && d.appearance.items.some((i) => i.kind === a.property)
      case 'opacity':
      case 'blend':
        return d.type === 'trace.path' || d.type === 'trace.text' || d.type === 'trace.image' || d.type === 'trace.group'
      case 'swap':
        return d.type === 'trace.instance'
      default:
        return false
    }
  }
  const appearance = appearanceIn(d)
  if ('item' in a) {
    const item = appearance?.items.find((i) => i.id === a.item)
    return !!item && (a.field !== 'stroke' || item.kind === 'stroke')
  }
  const found = effectsIn(appearance).find((e) => e.effect.id === a.effect)
  return !!found && (a.setting === undefined || (a.setting !== 'id' && a.setting !== 'type' && a.setting in found.effect))
}

/* ------------------------------------------------------------------ */
/* Synchronised as parts                                               */
/* ------------------------------------------------------------------ */

/**
 * An override as the parts it is synchronised as (37.11): each object
 * property, each item and each effect a part — what two people can change at
 * once and both keep.
 */
export function overrideParts(o: SymbolOverride): [string, unknown][] {
  const out: [string, unknown][] = []
  for (const p of OVERRIDE_PROPERTIES) if (o[p] !== undefined) out.push([p, o[p]])
  for (const [id, io] of Object.entries(o.items ?? {})) out.push([itemAddress(id), io])
  for (const [id, eo] of Object.entries(o.effects ?? {})) out.push([effectAddress(id), eo])
  return out
}

/** An override put back together from its parts; a part this build does not know is left out. */
export function overrideFromParts(parts: Iterable<readonly [string, unknown]>): SymbolOverride | undefined {
  const o: SymbolOverride = {}
  for (const [part, value] of parts) {
    if (value === undefined || value === null) continue
    if (part.startsWith(ITEM)) {
      if (typeof value === 'object') (o.items ??= {})[part.slice(ITEM.length)] = value as ItemOverride
    } else if (part.startsWith(EFFECT)) {
      if (typeof value === 'object') (o.effects ??= {})[part.slice(EFFECT.length)] = value as EffectOverride
    } else if ((OVERRIDE_PROPERTIES as readonly string[]).includes(part)) (o as Record<string, unknown>)[part] = value
  }
  return sparseOverride(o)
}
