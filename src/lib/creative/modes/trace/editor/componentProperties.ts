import { nid } from '@/lib/id'
import { later, mainsOf } from '../model/components'
import { withoutAddress, wordsInType } from '../model/overrides'
import { batch, type TracePatch } from '../model/patch'
import { canTarget, propertyDefault, replacedBy, setProperties, valueFits, variantFor } from '../model/properties'
import { resolveSymbol, symbolClosure, symbolCycle, symbolLibrary, symbolsOf } from '../model/symbols'
import type {
  ComponentProperty,
  ComponentPropertyKind,
  ComponentPropertyValue,
  InstanceDomain,
  SymbolOverride,
  TraceObject,
  TracePayload,
  TraceSymbol,
  TraceTree,
} from '../model/types'
import type { Edit } from './pathOps'
import { redefineSymbol, swapInstances, withSymbols, type SymbolEdit } from './symbols'

/**
 * Component properties and variants (37.12), as patches — each one undoable
 * step. The rules are in `model/properties.ts`.
 *
 * - **Declare** a Boolean, Text or Instance swap property on a component,
 *   bound to objects of its definition; **rename** it; **remove** it, and
 *   with it the values instances here gave it.
 * - **Set** an instance's value; one equal to the main's is not stored, and
 *   setting one clears the overrides it replaces.
 * - **Change a default** — the main's own value — by editing the main, or
 *   the definition when the component has no main anywhere.
 * - **Combine** components as variants of one set; name the set, its
 *   properties and each variant's values; **switch** an instance's variant.
 */

function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

/** This drawing's own copy of a symbol — the one a change is made to. */
function own(payload: TracePayload, symbolId: string): TraceSymbol | undefined {
  return (payload.symbols ?? []).find((s) => s.id === symbolId)
}

function withSymbol(payload: TracePayload, symbol: TraceSymbol): TracePatch {
  return { op: 'setSymbols', symbols: withSymbols(payload, [symbol]) }
}

/* ------------------------------------------------------------------ */
/* Declaring                                                           */
/* ------------------------------------------------------------------ */

/**
 * Declare a property on a component, bound to `targets` — the definition's
 * objects it drives, which must be of a kind it can drive. Returns the new
 * property's id.
 */
export function addComponentProperty(
  payload: TracePayload,
  symbolId: string,
  kind: ComponentPropertyKind,
  targets: readonly string[],
  name: string,
  now: number,
): Edit & { id: string | null } {
  const symbol = own(payload, symbolId)
  if (!symbol) return { patch: null, id: null }
  const objects = new Map(symbol.objects.map((o) => [o.id, o]))
  const bound = [...new Set(targets)].filter((t) => canTarget(kind, objects.get(t)))
  if (!bound.length) return { patch: null, id: null }
  const property: ComponentProperty = { id: nid('cprop'), name: name.trim() || name, kind, targets: bound }
  return {
    patch: withSymbol(payload, { ...symbol, properties: [...(symbol.properties ?? []), property], updatedAt: later(symbol, now) }),
    id: property.id,
  }
}

export function renameComponentProperty(payload: TracePayload, symbolId: string, propertyId: string, name: string, now: number): Edit {
  const symbol = own(payload, symbolId)
  const trimmed = name.trim()
  const property = symbol?.properties?.find((p) => p.id === propertyId)
  if (!symbol || !property || !trimmed || trimmed === property.name) return { patch: null }
  return {
    patch: withSymbol(payload, {
      ...symbol,
      properties: symbol.properties!.map((p) => (p.id === propertyId ? { ...p, name: trimmed } : p)),
      updatedAt: later(symbol, now),
    }),
  }
}

/** Remove a property, and the values this drawing's instances gave it. */
export function removeComponentProperty(payload: TracePayload, symbolId: string, propertyId: string, now: number): Edit {
  const symbol = own(payload, symbolId)
  if (!symbol?.properties?.some((p) => p.id === propertyId)) return { patch: null }
  const properties = symbol.properties.filter((p) => p.id !== propertyId)
  const next: TraceSymbol = { ...symbol, updatedAt: later(symbol, now) }
  if (properties.length) next.properties = properties
  else delete next.properties
  const entries: { id: string; domain: InstanceDomain }[] = []
  for (const o of Object.values(payload.tree.objects)) {
    if (o.domain.type !== 'trace.instance' || o.domain.symbolId !== symbolId || o.domain.properties?.[propertyId] === undefined) continue
    entries.push({ id: o.id, domain: withValues(o.domain, omit(o.domain.properties, propertyId)) })
  }
  return { patch: batch([withSymbol(payload, next), entries.length ? { op: 'setDomain', entries } : null]) }
}

function omit<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const out = { ...record }
  delete out[key]
  return out
}

/** An instance's domain with these values — without the field when there are none. */
function withValues(domain: InstanceDomain, values: Record<string, ComponentPropertyValue>): InstanceDomain {
  const { properties: _was, ...rest } = domain
  return Object.keys(values).length ? { ...rest, properties: values } : rest
}

/* ------------------------------------------------------------------ */
/* Values                                                              */
/* ------------------------------------------------------------------ */

/**
 * Give an instance's property a value — or `undefined`, which follows the
 * main again. A value equal to the main's is not stored. Setting a value
 * clears what it replaces among the instance's overrides of its targets: a
 * text changed by hand takes the property's words. An Instance swap that
 * would put a component inside itself is refused, with the chain; a project
 * component this drawing does not have yet comes with every symbol it places.
 */
export function setComponentPropertyValue(
  payload: TracePayload,
  instanceId: string,
  propertyId: string,
  value: ComponentPropertyValue | undefined,
): SymbolEdit {
  const tree = payload.tree
  const inst = tree.objects[instanceId]
  if (!inst || inst.domain.type !== 'trace.instance') return { patch: null }
  const symbol = resolveSymbol(tree, inst.domain.symbolId)
  const property = symbol?.properties?.find((p) => p.id === propertyId)
  if (!symbol || !property) return { patch: null }
  if (value !== undefined && !valueFits(property.kind, value)) return { patch: null }
  const steps: (TracePatch | null)[] = []
  if (value !== undefined && property.kind === 'swap') {
    const swapTo = value as string
    if (!resolveSymbol(tree, swapTo)) return { patch: null }
    const chain = symbolCycle(tree, symbol.id, swapTo)
    if (chain) return { patch: null, refused: { kind: 'cycle', chain } }
    const have = new Set(symbolsOf(tree).map((s) => s.id))
    const copies = symbolClosure(tree, [swapTo]).filter((s) => !have.has(s.id))
    if (copies.length) steps.push({ op: 'setSymbols', symbols: withSymbols(payload, copies) })
  }
  const values = { ...inst.domain.properties }
  if (value === undefined || same(value, propertyDefault(symbol, property))) delete values[propertyId]
  else values[propertyId] = value
  // what the value replaces, on its targets, is the property's now
  const overrides: Record<string, SymbolOverride> = { ...inst.domain.overrides }
  if (value !== undefined) {
    for (const target of property.targets) {
      let entry: SymbolOverride | undefined = overrides[target]
      for (const p of replacedBy(property.kind)) entry = entry && withoutAddress(entry, p)
      if (entry) overrides[target] = entry
      else delete overrides[target]
    }
  }
  const { overrides: _o, properties: _p, ...rest } = inst.domain
  const domain: InstanceDomain = {
    ...rest,
    ...(Object.keys(overrides).length ? { overrides } : {}),
    ...(Object.keys(values).length ? { properties: values } : {}),
  }
  if (same(domain, inst.domain)) return { patch: null }
  steps.push({ op: 'setDomain', entries: [{ id: inst.id, domain }] })
  return { patch: batch(steps) }
}

/**
 * Change a property's default — what the main shows at its targets — by
 * editing the main, which every instance that has not set it follows; the
 * definition itself when the component has no main anywhere. Refused when the
 * main is in another drawing: it is edited there.
 */
export function setPropertyDefault(
  payload: TracePayload,
  symbolId: string,
  propertyId: string,
  value: ComponentPropertyValue,
  now: number,
  documentId: string | null,
): SymbolEdit {
  const tree = payload.tree
  const symbol = resolveSymbol(tree, symbolId)
  const property = symbol?.properties?.find((p) => p.id === propertyId)
  if (!symbol || !property || !valueFits(property.kind, value)) return { patch: null }
  const main = mainsOf(tree).get(symbolId)
  if (!main && symbol.home && symbol.home !== documentId && !symbol.lastMain) return { patch: null, refused: { kind: 'mainElsewhere' } }
  if (property.kind === 'swap') {
    const chain = symbolCycle(tree, symbolId, value as string)
    if (chain) return { patch: null, refused: { kind: 'cycle', chain } }
  }
  const change = (o: TraceObject): TraceObject => {
    if (!canTarget(property.kind, o)) return o
    switch (property.kind) {
      case 'boolean':
        return o.flags.hidden === !value ? o : { ...o, flags: { ...o.flags, hidden: !value } }
      case 'text':
        return o.domain.type === 'trace.text' ? { ...o, domain: { ...o.domain, content: wordsInType(value as string, o.domain.content) } } : o
      case 'swap':
        return o.domain.type === 'trace.instance' && o.domain.symbolId !== value ? { ...o, domain: { ...o.domain, symbolId: value as string } } : o
    }
  }
  if (main) {
    const changed = property.targets.map((id) => tree.objects[id]).filter((o): o is TraceObject => !!o).map((o) => [o, change(o)] as const).filter(([a, b]) => a !== b)
    if (!changed.length) return { patch: null }
    const flags = changed.filter(([a, b]) => a.flags !== b.flags).map(([, b]) => ({ id: b.id, flags: b.flags }))
    const domains = changed.filter(([a, b]) => a.domain !== b.domain).map(([, b]) => ({ id: b.id, domain: b.domain }))
    // the commit redefines the component from its main (37.10), so every instance follows
    return { patch: batch([flags.length ? { op: 'setMeta', entries: flags } : null, domains.length ? { op: 'setDomain', entries: domains } : null]) }
  }
  const targets = new Set(property.targets)
  return redefineSymbol(payload, symbolId, symbol.objects.map((o) => (targets.has(o.id) ? change(o) : o)), now)
}

/* ------------------------------------------------------------------ */
/* Variants                                                            */
/* ------------------------------------------------------------------ */

/** The variants of a set this drawing can see — its own, and the project's — by name. */
export function variantsOf(tree: TraceTree, setId: string): TraceSymbol[] {
  const byId = new Map<string, TraceSymbol>()
  for (const s of [...symbolsOf(tree), ...symbolLibrary()]) {
    if (s.variantOf?.set !== setId || byId.has(s.id)) continue
    byId.set(s.id, resolveSymbol(tree, s.id) ?? s)
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1))
}

/**
 * Combine components as variants of one component set (37.12). Components in
 * no set make a new one, named as the first, with one property — named
 * `propertyName` — whose values are their names; added to a set one of them
 * is already in, each takes its name for the set's first property and the
 * first variant's value for the others. Refused across two sets.
 */
export function combineAsVariants(payload: TracePayload, symbolIds: readonly string[], propertyName: string, now: number): SymbolEdit {
  const symbols = [...new Set(symbolIds)].map((id) => own(payload, id)).filter((s): s is TraceSymbol => !!s)
  if (symbols.length < 2) return { patch: null, refused: { kind: 'variantsNeedTwo' } }
  const sets = new Set(symbols.map((s) => s.variantOf?.set).filter((x): x is string => !!x))
  if (sets.size > 1) return { patch: null, refused: { kind: 'variantsTwoSets' } }
  const existing = sets.size ? [...sets][0] : null
  const members = existing ? variantsOf(payload.tree, existing) : []
  const setId = existing ?? nid('cset')
  const setName = existing ? (members[0]?.variantOf?.setName ?? symbols[0].name) : symbols[0].name
  const properties = setProperties(members)
  const changed = symbols
    .filter((s) => !s.variantOf)
    .map((s) => {
      const values: Record<string, string> = existing
        ? Object.fromEntries(properties.map((p, i) => [p.name, i === 0 ? s.name : p.values[0]]))
        : { [propertyName]: s.name }
      return { ...s, variantOf: { set: setId, setName, values }, updatedAt: later(s, now) }
    })
  if (!changed.length) return { patch: null }
  return { patch: { op: 'setSymbols', symbols: withSymbols(payload, changed) } }
}

/** Every variant of a set this drawing keeps, changed by `change`. */
function eachVariant(payload: TracePayload, setId: string, now: number, change: (s: TraceSymbol) => TraceSymbol): Edit {
  const changed: TraceSymbol[] = []
  for (const s of payload.symbols ?? []) {
    if (s.variantOf?.set !== setId) continue
    const next = change(s)
    if (next !== s) changed.push({ ...next, updatedAt: later(s, now) })
  }
  return { patch: changed.length ? { op: 'setSymbols', symbols: withSymbols(payload, changed) } : null }
}

export function renameComponentSet(payload: TracePayload, setId: string, name: string, now: number): Edit {
  const trimmed = name.trim()
  if (!trimmed) return { patch: null }
  return eachVariant(payload, setId, now, (s) => (s.variantOf!.setName === trimmed ? s : { ...s, variantOf: { ...s.variantOf!, setName: trimmed } }))
}

/** Rename a property of a set, in every variant, keeping its place among the others. */
export function renameVariantProperty(payload: TracePayload, setId: string, from: string, to: string, now: number): Edit {
  const name = to.trim()
  if (!name || name === from) return { patch: null }
  return eachVariant(payload, setId, now, (s) => {
    const values = s.variantOf!.values
    if (!(from in values) || name in values) return s
    return { ...s, variantOf: { ...s.variantOf!, values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k === from ? name : k, v])) } }
  })
}

/** Give a set another property, with `value` in every variant. */
export function addVariantProperty(payload: TracePayload, setId: string, name: string, value: string, now: number): Edit {
  const key = name.trim()
  if (!key) return { patch: null }
  return eachVariant(payload, setId, now, (s) => (key in s.variantOf!.values ? s : { ...s, variantOf: { ...s.variantOf!, values: { ...s.variantOf!.values, [key]: value } } }))
}

/** This variant's value of one of its set's properties. */
export function setVariantValue(payload: TracePayload, symbolId: string, property: string, value: string, now: number): Edit {
  const symbol = own(payload, symbolId)
  const v = value.trim()
  if (!symbol?.variantOf || !(property in symbol.variantOf.values) || !v || symbol.variantOf.values[property] === v) return { patch: null }
  return { patch: withSymbol(payload, { ...symbol, variantOf: { ...symbol.variantOf, values: { ...symbol.variantOf.values, [property]: v } }, updatedAt: later(symbol, now) }) }
}

/** Take a component out of its set: it is a component of its own again. */
export function leaveSet(payload: TracePayload, symbolId: string, now: number): Edit {
  const symbol = own(payload, symbolId)
  if (!symbol?.variantOf) return { patch: null }
  const { variantOf: _gone, ...rest } = symbol
  return { patch: withSymbol(payload, { ...rest, updatedAt: later(symbol, now) }) }
}

/**
 * Switch instances to the variant whose values are theirs with `property`
 * set to `value` (37.12) — a swap (37.11), which keeps what they change of
 * the objects that match by name, and names what it cannot keep.
 */
export function switchVariant(payload: TracePayload, instanceIds: readonly string[], property: string, value: string): SymbolEdit & { dropped: string[] } {
  const tree = payload.tree
  const first = instanceIds.map((id) => tree.objects[id]).find((o) => o?.domain.type === 'trace.instance')
  if (!first || first.domain.type !== 'trace.instance') return { patch: null, dropped: [] }
  const symbol = resolveSymbol(tree, first.domain.symbolId)
  if (!symbol?.variantOf) return { patch: null, dropped: [] }
  const target = variantFor(variantsOf(tree, symbol.variantOf.set), symbol.variantOf.values, property, value)
  if (!target || target.id === symbol.id) return { patch: null, dropped: [] }
  const same = instanceIds.filter((id) => {
    const o = tree.objects[id]
    return o?.domain.type === 'trace.instance' && o.domain.symbolId === symbol.id
  })
  return swapInstances(payload, same, target.id)
}
