import { nid } from '@/lib/id'
import { newObjectId, orderBetween } from '../../../object/node'
import { childrenOf, effectiveFlags, worldTransform } from '../../../object/tree'
import { compose, IDENTITY, invert, translation, type Matrix, type Point } from '../../../object/transform'
import { EMPTY_RECT, type Rect } from '../../../object/bounds'
import { groupObject, instanceObject } from '../model/document'
import { applyTracePatch, batch, subtree, type TracePatch } from '../model/patch'
import { definitionOf, enclosingMains, mainsOf, mainSymbolOf } from '../model/components'
import {
  appearanceIn,
  effectAddress,
  effectsIn,
  itemAddress,
  mergeOverride,
  overriddenDomain,
  overrideAddresses,
  overrideApplies,
  sparseOverride,
  withoutAddress,
} from '../model/overrides'
import { SceneIndex } from '../model/scene'
import { objectSelection, type TraceSelection } from '../model/selection'
import { contentId, expandTree, INSTANCE_SEPARATOR, resolveSymbol, symbolClosure, symbolCycle, symbolsOf, symbolTree, symbolsUsedBy } from '../model/symbols'
import { typeStylesOf } from '../model/text'
import {
  OVERRIDE_PROPERTIES,
  type Appearance,
  type AppearanceItem,
  type ComponentPropertyValue,
  type InstanceDomain,
  type ItemOverride,
  type MainPlace,
  type OverrideAddress,
  type OverrideProperty,
  type Paint,
  type StrokeProps,
  type SymbolOverride,
  type SymbolScope,
  type TextDomain,
  type TraceDomain,
  type TraceObject,
  type TracePayload,
  type TraceSymbol,
  type TraceTree,
} from '../model/types'
import { plainText, type TextSpan } from '../../../services/richText'
import { resolveCharacter, resolveParagraph, type CharacterAttributes, type ParagraphAttributes } from '../../../services/typeStyles'
import type { Edit } from './pathOps'
import { keyAbove, sortedRoots, wrap } from './structure'

/**
 * Symbol operations (26.9), as patches — each one undoable step.
 *
 * - **Make a symbol** from the selection: the objects become the definition,
 *   and one instance takes their place, drawing exactly what they drew.
 * - **Place** an instance, of this document's symbol or the project's.
 * - **Detach** an instance — 26.9's Break link, renamed by 37.11 as Figma
 *   names it: it becomes a group of copies of what it showed, overrides and
 *   all, and no longer follows its component.
 * - **Override** one property of one object of an instance, and **reset** it
 *   — since 37.11 any of its appearance, item by item and effect by effect.
 * - **Redefine** a symbol from objects given — what 26.9's editing session
 *   committed, and code with a definition in hand still does.
 * - **Create a component** (37.10): the selection becomes, in place, the
 *   main of a new component — the same objects, where they were — and
 *   **restore** a main that was deleted, where it was.
 * - **Swap** the component an instance shows, keeping what it changed of the
 *   objects that match by name, and **push** what it changed to the main
 *   (37.11).
 *
 * The rules they share are in `model/symbols.ts` and `model/overrides.ts`;
 * the editor adds the project library and the counting across documents.
 */

export function newSymbolId(): string {
  return nid('sym')
}

/** Why a symbol operation was not done. */
export type SymbolRefusal =
  /** It would put a symbol inside itself: the chain, by symbol id, first and last the same. */
  | { kind: 'cycle'; chain: string[] }
  /** Nothing selected that can become a symbol. */
  | { kind: 'empty' }
  /** Another symbol's definition places it. */
  | { kind: 'inUse'; by: string[] }
  /** A main component would be inside another (37.10): two definitions in one. */
  | { kind: 'mainInsideMain' }
  /** Push changes to the main (37.11), whose main is in another drawing: the component is edited there. */
  | { kind: 'mainElsewhere' }
  /** Combine as variants (37.12) with fewer than two components selected. */
  | { kind: 'variantsNeedTwo' }
  /** Combine as variants (37.12) of components already in two different sets. */
  | { kind: 'variantsTwoSets' }

/**
 * What the symbol notice says: why an operation was refused, or — after a
 * swap (37.11) — which objects' changes the new component had nowhere to keep.
 */
export type SymbolNotice = SymbolRefusal | { kind: 'swapDropped'; names: string[] }

export interface SymbolEdit extends Edit {
  refused?: SymbolRefusal
}

function boundsOf(payload: TracePayload, ids: readonly string[]): Rect {
  const scene = SceneIndex.forPayload(payload)
  let acc: Rect | null = null
  for (const id of ids) {
    const r = scene.get(id)?.geometric
    if (!r || r === EMPTY_RECT) continue
    if (!acc) acc = r
    else {
      const x = Math.min(acc.x, r.x)
      const y = Math.min(acc.y, r.y)
      acc = { x, y, width: Math.max(acc.x + acc.width, r.x + r.width) - x, height: Math.max(acc.y + acc.height, r.y + r.height) - y }
    }
  }
  return acc ?? EMPTY_RECT
}

/** Fresh ids for an appearance's items: a copy's items are its own. */
function cloneDomain(domain: TraceDomain): TraceDomain {
  if ((domain.type === 'trace.path' || domain.type === 'trace.text') && domain.appearance) {
    return { ...domain, appearance: { ...domain.appearance, items: domain.appearance.items.map((i) => ({ ...i, id: nid('ap') })) } }
  }
  if (domain.type === 'trace.group' && domain.appearance) {
    return { ...domain, appearance: { ...domain.appearance, items: domain.appearance.items.map((i) => ({ ...i, id: nid('ap') })) } }
  }
  return domain
}

/** A document's symbols with `changed` in place of their namesakes, and any new ones after. */
export function withSymbols(payload: TracePayload, changed: readonly TraceSymbol[]): TraceSymbol[] {
  const byId = new Map(changed.map((s) => [s.id, s]))
  const list = (payload.symbols ?? []).map((s) => byId.get(s.id) ?? s)
  for (const s of changed) if (!list.some((x) => x.id === s.id)) list.push(s)
  return list
}

/* ------------------------------------------------------------------ */
/* Make, place, break                                                  */
/* ------------------------------------------------------------------ */

/**
 * The selection as a new symbol, replaced by an instance of it. The symbol's
 * origin — where an instance is placed from — is the selection's centre.
 */
export function createSymbol(
  payload: TracePayload,
  selection: TraceSelection,
  name: string,
  scope: SymbolScope,
  now: number,
): SymbolEdit {
  const tree = payload.tree
  const roots = sortedRoots(payload, selection)
  if (!roots.length) return { patch: null, refused: { kind: 'empty' } }
  const box = boundsOf(payload, roots)
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  const toSymbol = translation(-cx, -cy)
  const objects: TraceObject[] = []
  for (const id of roots) {
    for (const o of subtree(tree, id)) {
      objects.push(o.id === id ? { ...o, parentId: null, transform: compose(toSymbol, worldTransform(tree, id)) as Matrix } : o)
    }
  }
  const symbol: TraceSymbol = { id: newSymbolId(), name, scope, objects, updatedAt: now }
  const top = tree.objects[roots[roots.length - 1]]
  const parentWorld = top.parentId ? worldTransform(tree, top.parentId) : IDENTITY
  const instance = instanceObject(name, top.parentId!, top.order, symbol.id, compose(invert(parentWorld) ?? IDENTITY, translation(cx, cy)) as Matrix)
  // a project symbol takes the symbols it places into the project with it
  const nested = scope === 'project' ? symbolClosure(tree, symbolsUsedBy(symbol)).map((s) => ({ ...s, scope: 'project' as const })) : []
  return {
    patch: batch([
      { op: 'setSymbols', symbols: withSymbols(payload, [...nested, symbol]) },
      { op: 'remove', ids: roots },
      { op: 'insert', objects: [instance] },
    ]),
    selection: objectSelection([instance.id], selection.scope),
  }
}

/**
 * The selection as a new component, in place (37.10): its objects wrapped in
 * the component's main — a group marked with the symbol — which takes the
 * topmost's place, each object where it was. The main's own origin is the
 * selection's centre, which is the symbol's: an instance is placed from there.
 * Refused inside a main, or of one: a component has one main, and a main is
 * not inside another.
 */
export function createComponent(
  payload: TracePayload,
  selection: TraceSelection,
  name: string,
  scope: SymbolScope,
  now: number,
  documentId: string | null,
): SymbolEdit {
  const tree = payload.tree
  const roots = sortedRoots(payload, selection)
  if (!roots.length) return { patch: null, refused: { kind: 'empty' } }
  if (roots.some((id) => mainSymbolOf(tree.objects[id]) || enclosingMains(tree, id).length)) return { patch: null, refused: { kind: 'mainInsideMain' } }
  for (const id of roots) for (const o of subtree(tree, id)) if (mainSymbolOf(o)) return { patch: null, refused: { kind: 'mainInsideMain' } }
  const box = boundsOf(payload, roots)
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  const top = tree.objects[roots[roots.length - 1]]
  const parentWorld = top.parentId ? worldTransform(tree, top.parentId) : IDENTITY
  const symbolId = newSymbolId()
  const group = groupObject(name, top.parentId!, keyAbove(tree, top), compose(invert(parentWorld) ?? IDENTITY, translation(cx, cy)) as Matrix)
  const main: TraceObject = { ...group, domain: { type: 'trace.group', appearance: null, component: symbolId } }
  const wrapped = wrap(payload, roots, main)
  const objects = definitionOf(applyTracePatch(payload, wrapped).tree, main.id)
  const symbol: TraceSymbol = { id: symbolId, name, scope, objects, updatedAt: now, ...(documentId ? { home: documentId } : {}) }
  // a project component takes the symbols it places into the project with it
  const nested = scope === 'project' ? symbolClosure(tree, symbolsUsedBy(symbol)).map((s) => ({ ...s, scope: 'project' as const })) : []
  return {
    patch: batch([wrapped, { op: 'setSymbols', symbols: withSymbols(payload, [...nested, symbol]) }]),
    selection: objectSelection([main.id], selection.scope),
  }
}

/**
 * Put a component's main back (37.10): where it was when it was deleted, or —
 * for a symbol made before mains were on the canvas, or whose place is gone —
 * at `fallback`. Its content keeps the definition's ids, which its instances'
 * overrides are keyed by, unless one is taken here.
 */
export function restoreMain(payload: TracePayload, symbolId: string, fallback: MainPlace | null): Edit {
  const tree = payload.tree
  const symbol = resolveSymbol(tree, symbolId)
  if (!symbol || mainsOf(tree).has(symbolId)) return { patch: null }
  const kept = symbol.lastMain && tree.objects[symbol.lastMain.parentId] ? symbol.lastMain : null
  const place = kept ?? fallback
  if (!place || !tree.objects[place.parentId]) return { patch: null }
  const siblings = childrenOf(tree, place.parentId)
  const order = siblings.some((s) => s.order === place.order) ? orderBetween(siblings[siblings.length - 1]?.order ?? null, null) : place.order
  const main: TraceObject = { ...groupObject(symbol.name, place.parentId, order, place.transform), domain: { type: 'trace.group', appearance: null, component: symbolId } }
  const taken = symbol.objects.some((o) => tree.objects[o.id])
  const ids = new Map(symbol.objects.map((o) => [o.id, taken ? newObjectId() : o.id]))
  const content = symbol.objects.map((o) => ({ ...o, id: ids.get(o.id)!, parentId: o.parentId === null ? main.id : (ids.get(o.parentId) ?? main.id) }))
  return { patch: { op: 'insert', objects: [main, ...content] }, selection: objectSelection([main.id]) }
}

/**
 * An instance of `symbolId` centred on `at`, inside `parentId`, above
 * everything there. A project symbol this document does not have yet is
 * copied in, with every symbol it places. `editing` is the symbol whose
 * definition is being edited, if one is: placing it, or anything that places
 * it, inside itself is refused, with the chain it would close.
 */
export function placeSymbol(
  payload: TracePayload,
  symbolId: string,
  at: Point,
  parentId: string,
  editing: string | null = null,
): SymbolEdit {
  const tree = payload.tree
  const symbol = resolveSymbol(tree, symbolId)
  if (!symbol) return { patch: null }
  if (editing) {
    const chain = symbolCycle(tree, editing, symbolId)
    if (chain) return { patch: null, refused: { kind: 'cycle', chain } }
  }
  const have = new Set(symbolsOf(tree).map((s) => s.id))
  const copies = symbolClosure(tree, [symbolId]).filter((s) => !have.has(s.id))
  const parentWorld = worldTransform(tree, parentId)
  const siblings = childrenOf(tree, parentId)
  const instance = instanceObject(
    symbol.name,
    parentId,
    orderBetween(siblings[siblings.length - 1]?.order ?? null, null),
    symbolId,
    compose(invert(parentWorld) ?? IDENTITY, translation(at.x, at.y)) as Matrix,
  )
  return {
    patch: batch([copies.length ? { op: 'setSymbols', symbols: withSymbols(payload, copies) } : null, { op: 'insert', objects: [instance] }]),
    selection: objectSelection([instance.id]),
  }
}

/**
 * Break the link of the selected instances: each becomes a group, in its
 * place, of copies of what it showed — overrides applied — that no longer
 * follow the symbol. A symbol it places stays an instance, carrying the
 * overrides the outer instance gave it: breaking a link is one level, as in
 * every editor.
 */
export function breakLinks(payload: TracePayload, ids: readonly string[]): Edit {
  const tree = payload.tree
  const expanded = expandTree(tree).tree
  const removed: string[] = []
  const inserted: TraceObject[] = []
  const groups: string[] = []
  for (const id of ids) {
    const inst = tree.objects[id]
    if (!inst || inst.domain.type !== 'trace.instance' || effectiveFlags(tree, id).locked) continue
    const own = inst.domain.overrides ?? {}
    const map = new Map<string, string>([[id, newObjectId()]])
    const copy = (o: TraceObject) => {
      map.set(o.id, newObjectId())
      const path = o.id.slice(id.length + 1)
      let domain = cloneDomain(o.domain)
      if (domain.type === 'trace.instance') {
        // the overrides this instance gave the nested one's content go with it
        const lead = path + INSTANCE_SEPARATOR
        const passed: Record<string, SymbolOverride> = { ...(domain.overrides ?? {}) }
        for (const key in own) if (key.startsWith(lead)) passed[key.slice(lead.length)] = mergeOverride(passed[key.slice(lead.length)], own[key])
        const { overrides: _o, ...rest } = domain
        domain = Object.keys(passed).length ? { ...rest, overrides: passed } : rest
      }
      inserted.push({ ...o, id: map.get(o.id)!, parentId: map.get(o.parentId!)!, domain })
      if (o.domain.type !== 'trace.instance') for (const c of childrenOf(expanded, o.id)) copy(c)
    }
    const group: TraceObject = {
      ...inst,
      id: map.get(id)!,
      domain: { type: 'trace.group', appearance: null },
    }
    inserted.push(group)
    for (const c of childrenOf(expanded, id)) copy(c)
    removed.push(id)
    groups.push(group.id)
  }
  if (!removed.length) return { patch: null }
  return { patch: batch([{ op: 'remove', ids: removed }, { op: 'insert', objects: inserted }]), selection: objectSelection(groups) }
}

/* ------------------------------------------------------------------ */
/* Overrides                                                           */
/* ------------------------------------------------------------------ */

/**
 * The definition object at `path` of an instance — the object before any
 * override — following nested instances. Undefined when the definition no
 * longer has it.
 */
export function definitionObject(tree: TraceTree, instance: TraceObject, path: string): TraceObject | undefined {
  if (instance.domain.type !== 'trace.instance') return undefined
  let symbol = resolveSymbol(tree, instance.domain.symbolId)
  const steps = path.split(INSTANCE_SEPARATOR)
  for (let i = 0; i < steps.length; i++) {
    if (!symbol) return undefined
    const o = symbolTree(symbol).objects[steps[i]]
    if (!o) return undefined
    if (i === steps.length - 1) return o
    if (o.domain.type !== 'trace.instance') return undefined
    symbol = resolveSymbol(tree, o.domain.symbolId)
  }
  return undefined
}

/** What the definition says for one of the object's own properties — what an override equal to it is not. */
function definitionValue(base: TraceObject, property: OverrideProperty): unknown {
  const d = base.domain
  switch (property) {
    case 'hidden':
      return base.flags.hidden
    case 'content':
      return d.type === 'trace.text' ? d.content : undefined
    case 'words':
      return d.type === 'trace.text' ? plainText(d.content).replace(/\n$/, '') : undefined
    case 'fill':
    case 'stroke': {
      if (d.type !== 'trace.path' && d.type !== 'trace.text') return undefined
      return [...d.appearance.items].reverse().find((i) => i.kind === property)?.paint
    }
    // a pass-through group is opaque and normal: what the Appearance panel shows for one
    case 'opacity':
      return appearanceIn(d)?.opacity ?? 1
    case 'blend':
      return appearanceIn(d)?.blend ?? 'normal'
    default:
      return undefined
  }
}

function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

function withOverrides(inst: TraceObject, overrides: Record<string, SymbolOverride>): TracePatch {
  const d = inst.domain as InstanceDomain
  const { overrides: _old, ...rest } = d
  const domain: InstanceDomain = Object.keys(overrides).length ? { ...rest, overrides } : rest
  return { op: 'setDomain', entries: [{ id: inst.id, domain }] }
}

/**
 * Change what an instance overrides of one object: `change` is given the
 * object's override as it is, and the definition's object, and returns the
 * override it should be. Nothing is done when `address` has nothing to act
 * on; what is stored stays only what is set.
 */
function writeOverride(
  payload: TracePayload,
  instanceId: string,
  path: string,
  address: OverrideAddress,
  change: (entry: SymbolOverride, base: TraceObject) => SymbolOverride,
): Edit {
  const tree = payload.tree
  const inst = tree.objects[instanceId]
  if (!inst || inst.domain.type !== 'trace.instance') return { patch: null }
  const base = definitionObject(tree, inst, path)
  if (!base || !overrideApplies(base, address)) return { patch: null }
  const current = inst.domain.overrides ?? {}
  const next = { ...current }
  const sparse = sparseOverride(change({ ...current[path] }, base))
  if (sparse) next[path] = sparse
  else delete next[path]
  if (same(next, current)) return { patch: null }
  return { patch: withOverrides(inst, next) }
}

export type OverrideValue = boolean | number | string | Paint | TextSpan[]

/**
 * Set one of an object's own properties in an instance — its visibility,
 * opacity, blend mode, a text's words (26.9, widened by 37.11). A value equal
 * to the definition's is no override: the property is reset instead, so what
 * is stored stays only what differs. New words take the place of 26.9's
 * words-with-type. A text's type is {@link setTextOverride}'s.
 */
export function setOverride(
  payload: TracePayload,
  instanceId: string,
  path: string,
  property: OverrideProperty,
  value: OverrideValue,
): Edit {
  if (property === 'character' || property === 'paragraph') return { patch: null }
  return writeOverride(payload, instanceId, path, property, (entry, base) => {
    const next: SymbolOverride = { ...entry }
    if (property === 'words') delete next.content
    if (same(value, definitionValue(base, property))) delete next[property]
    else (next as Record<string, unknown>)[property] = value
    return next
  })
}

/** What can change of one fill or stroke (37.11): any of its fields, and a stroke's style field by field. */
export type ItemChange = Omit<ItemOverride, 'stroke'> & { stroke?: Partial<StrokeProps> }

const ITEM_FIELDS = ['paint', 'opacity', 'blend', 'visible', 'overprint'] as const

/** The topmost item of a kind — what 26.9's `fill` and `stroke` overrides named. */
function topmost(items: readonly AppearanceItem[], kind: AppearanceItem['kind']): AppearanceItem | undefined {
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === kind) return items[i]
  return undefined
}

/**
 * Change one fill or stroke of an object in an instance (37.11). A field
 * set to the definition's value — or to `undefined` — follows the main again.
 * A new paint for the topmost fill or stroke takes the place of 26.9's
 * override of it.
 */
export function setItemOverride(payload: TracePayload, instanceId: string, path: string, itemId: string, change: ItemChange): Edit {
  return writeOverride(payload, instanceId, path, itemAddress(itemId, change.stroke ? 'stroke' : undefined), (entry, base) => {
    const items = appearanceIn(base.domain)!.items
    const item = items.find((i) => i.id === itemId)!
    const was = entry.items?.[itemId] ?? {}
    const next: ItemOverride = { ...was }
    for (const key of ITEM_FIELDS) {
      if (!(key in change)) continue
      const value = change[key]
      const definition = key === 'overprint' ? !!item.overprint : item[key]
      if (value === undefined || same(value, definition)) delete next[key]
      else (next as Record<string, unknown>)[key] = value
    }
    if (change.stroke && item.kind === 'stroke') {
      const stroke: Record<string, unknown> = { ...was.stroke }
      for (const [k, v] of Object.entries(change.stroke)) {
        if (v === undefined || same(v, item.stroke[k as keyof StrokeProps])) delete stroke[k]
        else stroke[k] = v
      }
      next.stroke = stroke as Partial<StrokeProps>
    }
    const out: SymbolOverride = { ...entry, items: { ...entry.items, [itemId]: next } }
    if ('paint' in change && topmost(items, item.kind) === item) delete out[item.kind]
    return out
  })
}

/**
 * Change one effect of an object in an instance (37.11): its visibility, or
 * any of its settings. A setting the effect does not have, a value of
 * another kind than the effect's, or its id or kind, is no override.
 */
export function setEffectOverride(payload: TracePayload, instanceId: string, path: string, effectId: string, change: Readonly<Record<string, unknown>>): Edit {
  return writeOverride(payload, instanceId, path, effectAddress(effectId), (entry, base) => {
    const effect = effectsIn(appearanceIn(base.domain)).find((e) => e.effect.id === effectId)!.effect as unknown as Record<string, unknown>
    const next: Record<string, unknown> = { ...entry.effects?.[effectId] }
    for (const [k, v] of Object.entries(change)) {
      if (k === 'id' || k === 'type' || !(k in effect)) continue
      if (v === undefined || same(v, effect[k])) delete next[k]
      else if (typeof v === typeof effect[k] && Array.isArray(v) === Array.isArray(effect[k])) next[k] = v
    }
    return { ...entry, effects: { ...entry.effects, [effectId]: next } }
  })
}

/**
 * Every run's character attributes — or every paragraph's attributes — of a
 * text, through its styles: what a text's type is, as a panel shows it.
 */
export function textAttributes(tree: TraceTree, content: readonly TextSpan[], kind: 'character'): CharacterAttributes[]
export function textAttributes(tree: TraceTree, content: readonly TextSpan[], kind: 'paragraph'): ParagraphAttributes[]
export function textAttributes(tree: TraceTree, content: readonly TextSpan[], kind: 'character' | 'paragraph'): (CharacterAttributes | ParagraphAttributes)[] {
  const styles = typeStylesOf(tree)
  const out: (CharacterAttributes | ParagraphAttributes)[] = []
  let run: TextSpan[] = []
  for (const span of content) {
    if (span.insert !== '\n') {
      run.push(span)
      continue
    }
    const end = span.attributes
    if (kind === 'paragraph') out.push(resolveParagraph(styles, end?.ps, end?.p ?? {}))
    else {
      for (const s of run.length ? run : [span]) {
        const { p: _p, ps: _ps, cs, ...local } = s.attributes ?? {}
        out.push(resolveCharacter(styles, end?.ps, cs, local))
      }
    }
    run = []
  }
  return out
}

/**
 * Lay character or paragraph attributes over a text in an instance (37.11).
 * An attribute every run — or every paragraph — of the definition already
 * has, through its styles, is no override; `undefined` follows the main again.
 */
export function setTextOverride(
  payload: TracePayload,
  instanceId: string,
  path: string,
  kind: 'character' | 'paragraph',
  change: Partial<CharacterAttributes> | Partial<ParagraphAttributes>,
): Edit {
  return writeOverride(payload, instanceId, path, kind, (entry, base) => {
    const content = (base.domain as TextDomain).content
    const resolved = (kind === 'character' ? textAttributes(payload.tree, content, 'character') : textAttributes(payload.tree, content, 'paragraph')) as unknown as Record<string, unknown>[]
    const next: Record<string, unknown> = { ...entry[kind] }
    for (const [k, v] of Object.entries(change)) {
      if (v === undefined || resolved.every((r) => same(r[k], v))) delete next[k]
      else next[k] = v
    }
    return { ...entry, [kind]: next }
  })
}

/**
 * Reset overrides of instances: what is at `address` of one object — or at
 * each of several addresses — every override of one object (`address`
 * omitted), or all of them (`path` omitted too).
 */
export function resetOverrides(
  payload: TracePayload,
  instanceIds: readonly string[],
  path?: string,
  address?: OverrideAddress | readonly OverrideAddress[],
): Edit {
  const tree = payload.tree
  const steps: TracePatch[] = []
  for (const id of instanceIds) {
    const inst = tree.objects[id]
    if (!inst || inst.domain.type !== 'trace.instance' || !inst.domain.overrides) continue
    const next = { ...inst.domain.overrides }
    if (path === undefined) for (const k of Object.keys(next)) delete next[k]
    else if (next[path]) {
      if (address === undefined) delete next[path]
      else {
        let entry: SymbolOverride | undefined = next[path]
        for (const a of typeof address === 'string' ? [address] : address) entry = entry && withoutAddress(entry, a)
        if (entry) next[path] = entry
        else delete next[path]
      }
    }
    if (!same(next, inst.domain.overrides)) steps.push(withOverrides(inst, next))
  }
  return { patch: batch(steps) }
}

/** An override that has nothing to act on — its object gone from the definition, or the item, effect or fill it changes. */
export interface StaleOverride {
  path: string
  property: OverrideAddress
  reason: 'gone' | 'inapplicable'
}

export function staleOverrides(tree: TraceTree, instance: TraceObject): StaleOverride[] {
  if (instance.domain.type !== 'trace.instance') return []
  const out: StaleOverride[] = []
  for (const [path, override] of Object.entries(instance.domain.overrides ?? {})) {
    const base = definitionObject(tree, instance, path)
    for (const property of overrideAddresses(override)) {
      if (!base) out.push({ path, property, reason: 'gone' })
      else if (!overrideApplies(base, property)) out.push({ path, property, reason: 'inapplicable' })
    }
  }
  return out
}

/** Clear the overrides that no longer act on anything. */
export function clearStaleOverrides(payload: TracePayload, instanceId: string): Edit {
  const inst = payload.tree.objects[instanceId]
  if (!inst || inst.domain.type !== 'trace.instance') return { patch: null }
  const stale = staleOverrides(payload.tree, inst)
  if (!stale.length) return { patch: null }
  const next = { ...inst.domain.overrides }
  for (const s of stale) {
    const entry = next[s.path] && withoutAddress(next[s.path], s.property)
    if (entry) next[s.path] = entry
    else delete next[s.path]
  }
  return { patch: withOverrides(inst, next) }
}

/** One object of an instance's content, as the panel lists it. */
export interface InstanceRow {
  /** Its path in the definition — what its overrides are keyed by. */
  path: string
  /** The object as the instance shows it, overrides applied. */
  shown: TraceObject
  /** The object as the definition has it. */
  base: TraceObject | undefined
  depth: number
  override: SymbolOverride | undefined
}

/** An instance's content, in paint order, top first as a layer list reads — nested instances' content under them. */
export function instanceRows(tree: TraceTree, instanceId: string): InstanceRow[] {
  const inst = tree.objects[instanceId]
  if (!inst || inst.domain.type !== 'trace.instance') return []
  const expanded = expandTree(tree).tree
  const overrides = inst.domain.overrides ?? {}
  const out: InstanceRow[] = []
  const visit = (parent: string, depth: number) => {
    for (const o of [...childrenOf(expanded, parent)].reverse()) {
      const path = o.id.slice(instanceId.length + 1)
      out.push({ path, shown: o, base: definitionObject(tree, inst, path), depth, override: overrides[path] })
      visit(o.id, depth + 1)
    }
  }
  visit(instanceId, 0)
  return out
}

/* ------------------------------------------------------------------ */
/* Swap, push                                                          */
/* ------------------------------------------------------------------ */

/**
 * Where each object of a definition is, by names (37.11): every ancestor's
 * name and which of its namesakes it is, from the top — what a swapped
 * component's objects are matched by, as Figma matches layers.
 */
interface NamePlaces {
  byId: Map<string, string>
  byPlace: Map<string, string>
  byName: Map<string, string[]>
}

const PLACES = new WeakMap<TraceSymbol, NamePlaces>()

function placesOf(symbol: TraceSymbol): NamePlaces {
  let places = PLACES.get(symbol)
  if (places) return places
  const tree = symbolTree(symbol)
  places = { byId: new Map(), byPlace: new Map(), byName: new Map() }
  const visit = (parentId: string | null, prefix: string) => {
    const seen = new Map<string, number>()
    for (const o of childrenOf(tree, parentId)) {
      const n = seen.get(o.name) ?? 0
      seen.set(o.name, n + 1)
      const place = `${prefix}/${o.name}#${n}`
      places!.byId.set(o.id, place)
      places!.byPlace.set(place, o.id)
      places!.byName.set(o.name, [...(places!.byName.get(o.name) ?? []), o.id])
      visit(o.id, place)
    }
  }
  visit(null, '')
  PLACES.set(symbol, places)
  return places
}

/** The path in `target` that matches `path` of `from` by names — through nested instances too — or null. */
function matchingPath(tree: TraceTree, from: TraceSymbol, path: string, target: TraceSymbol): string | null {
  const steps = path.split(INSTANCE_SEPARATOR)
  let a: TraceSymbol | null = from
  let b: TraceSymbol | null = target
  const out: string[] = []
  for (let i = 0; i < steps.length; i++) {
    if (!a || !b) return null
    const place = placesOf(a).byId.get(steps[i])
    if (place === undefined) return null
    let id = placesOf(b).byPlace.get(place)
    if (!id) {
      // not where it was: the one object of that name anywhere in the component
      const named = placesOf(b).byName.get(symbolTree(a).objects[steps[i]].name)
      if (named?.length === 1) id = named[0]
    }
    if (!id) return null
    out.push(id)
    if (i < steps.length - 1) {
      const oa = symbolTree(a).objects[steps[i]]
      const ob = symbolTree(b).objects[id]
      if (oa.domain.type !== 'trace.instance' || ob.domain.type !== 'trace.instance') return null
      a = resolveSymbol(tree, oa.domain.symbolId)
      b = resolveSymbol(tree, ob.domain.symbolId)
    }
  }
  return out.join(INSTANCE_SEPARATOR)
}

/** Which of its kind an item is, from the top — what a swapped component's fills and strokes are matched by. */
function itemSlot(items: readonly AppearanceItem[], item: AppearanceItem): string {
  let n = 0
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i] === item) return `${item.kind}#${n}`
    if (items[i].kind === item.kind) n++
  }
  return ''
}

/** Each effect of an appearance by where it is — the object, or which fill or stroke — and which of its kind there. */
function effectSlots(appearance: Appearance | null): Map<string, string> {
  const out = new Map<string, string>()
  const counts = new Map<string, number>()
  for (const { effect, item } of effectsIn(appearance)) {
    const at = `${item ? itemSlot(appearance!.items, item) : 'object'}|${effect.type}`
    const n = counts.get(at) ?? 0
    counts.set(at, n + 1)
    out.set(effect.id, `${at}#${n}`)
  }
  return out
}

/**
 * An override of `from` re-keyed for `to` (37.11): the object's properties
 * that apply to it, each item's change on the item in the same place, each
 * effect's on the effect in the same place. `lost` when anything had none.
 */
function rekeyOverride(o: SymbolOverride, from: TraceObject, to: TraceObject): { kept: SymbolOverride | undefined; lost: boolean } {
  let lost = false
  const out: SymbolOverride = {}
  for (const p of OVERRIDE_PROPERTIES) {
    if (o[p] === undefined) continue
    if (overrideApplies(to, p)) (out as Record<string, unknown>)[p] = o[p]
    else lost = true
  }
  const fa = appearanceIn(from.domain)
  const ta = appearanceIn(to.domain)
  for (const [itemId, io] of Object.entries(o.items ?? {})) {
    const item = fa?.items.find((i) => i.id === itemId)
    const slot = item ? itemSlot(fa!.items, item) : ''
    const match = slot && ta ? ta.items.find((i) => itemSlot(ta.items, i) === slot) : undefined
    if (match) (out.items ??= {})[match.id] = io
    else lost = true
  }
  if (o.effects) {
    const fe = effectSlots(fa)
    const te = new Map([...effectSlots(ta)].map(([id, slot]) => [slot, id]))
    for (const [effectId, eo] of Object.entries(o.effects)) {
      const match = te.get(fe.get(effectId) ?? '')
      if (match) (out.effects ??= {})[match] = eo
      else lost = true
    }
  }
  return { kept: sparseOverride(out), lost }
}

/**
 * Swap the component instances show (37.11): each one shows `symbolId`
 * instead, in its place, keeping the overrides whose objects match by name —
 * the same names from the component's top down, or the one object of that
 * name — and dropping the others, whose objects' names `dropped` lists. An
 * instance still named as its component takes the new one's name. A project
 * component this drawing does not have yet comes with every symbol it places.
 */
export function swapInstances(payload: TracePayload, ids: readonly string[], symbolId: string): SymbolEdit & { dropped: string[] } {
  const tree = payload.tree
  const target = resolveSymbol(tree, symbolId)
  if (!target) return { patch: null, dropped: [] }
  const domains: { id: string; domain: TraceDomain }[] = []
  const names: { id: string; name: string }[] = []
  const dropped = new Set<string>()
  for (const id of ids) {
    const inst = tree.objects[id]
    if (!inst || inst.domain.type !== 'trace.instance' || inst.domain.symbolId === symbolId || effectiveFlags(tree, id).locked) continue
    const from = resolveSymbol(tree, inst.domain.symbolId)
    const overrides: Record<string, SymbolOverride> = {}
    for (const [path, o] of Object.entries(inst.domain.overrides ?? {})) {
      const base = definitionObject(tree, inst, path)
      const to = from && base ? matchingPath(tree, from, path, target) : null
      const toBase = to ? definitionObject(tree, { ...inst, domain: { type: 'trace.instance', symbolId } }, to) : undefined
      if (!base || !to || !toBase) {
        dropped.add(base?.name ?? path)
        continue
      }
      const { kept, lost } = rekeyOverride(o, base, toBase)
      if (kept) overrides[to] = kept
      if (lost) dropped.add(base.name)
    }
    // 37.12: its property values, on the new component's properties of the same name and kind
    const { overrides: _old, properties: given, ...rest } = inst.domain
    const values: Record<string, ComponentPropertyValue> = {}
    for (const [propertyId, value] of Object.entries(given ?? {})) {
      const was = from?.properties?.find((p) => p.id === propertyId)
      const now = was ? target.properties?.find((p) => p.name === was.name && p.kind === was.kind) : undefined
      if (now) values[now.id] = value
      else if (was) dropped.add(was.name)
    }
    domains.push({
      id,
      domain: {
        ...rest,
        symbolId,
        ...(Object.keys(overrides).length ? { overrides } : {}),
        ...(Object.keys(values).length ? { properties: values } : {}),
      },
    })
    if (from && inst.name === from.name) names.push({ id, name: target.name })
  }
  if (!domains.length) return { patch: null, dropped: [] }
  const have = new Set(symbolsOf(tree).map((s) => s.id))
  const copies = symbolClosure(tree, [symbolId]).filter((s) => !have.has(s.id))
  return {
    patch: batch([
      copies.length ? { op: 'setSymbols', symbols: withSymbols(payload, copies) } : null,
      { op: 'setDomain', entries: domains },
      names.length ? { op: 'setMeta', entries: names } : null,
    ]),
    selection: objectSelection(domains.map((d) => d.id)),
    dropped: [...dropped],
  }
}

/**
 * Push what an instance changes to its main component (37.11): the overrides
 * become the main's own — the definition every instance draws — and the
 * instance follows the main again, all as one step. Done in the main when it
 * is on this canvas, which redefines the component as any edit of the main
 * does (37.10); in the definition itself when the component has no main
 * anywhere. Refused when the main is in another drawing: the component is
 * edited there, and a definition changed here would be undone by the next
 * edit made to it. An override with nothing to act on is not pushed, and
 * stays the instance's.
 */
export function pushOverrides(payload: TracePayload, instanceId: string, now: number, documentId: string | null): SymbolEdit {
  const tree = payload.tree
  const inst = tree.objects[instanceId]
  if (!inst || inst.domain.type !== 'trace.instance' || !inst.domain.overrides) return { patch: null }
  const symbol = resolveSymbol(tree, inst.domain.symbolId)
  if (!symbol) return { patch: null }
  const main = mainsOf(tree).get(symbol.id) ?? null
  if (!main && symbol.home && symbol.home !== documentId && !symbol.lastMain) return { patch: null, refused: { kind: 'mainElsewhere' } }
  const pushed = new Map<string, SymbolOverride>()
  const kept: Record<string, SymbolOverride> = {}
  for (const [path, o] of Object.entries(inst.domain.overrides)) {
    const base = definitionObject(tree, inst, path)
    let push: SymbolOverride | undefined = o
    let keep: SymbolOverride | undefined = o
    for (const address of overrideAddresses(o)) {
      if (overrideApplies(base, address)) keep = keep && withoutAddress(keep, address)
      else push = push && withoutAddress(push, address)
    }
    if (push) pushed.set(path, push)
    if (keep) kept[path] = keep
  }
  if (!pushed.size) return { patch: null }
  // the definition's objects where they are edited: the main's, or the symbol's own
  const current = new Map(symbol.objects.map((o) => [o.id, (main ? tree.objects[o.id] : undefined) ?? o]))
  const changed = new Map<string, TraceObject>()
  for (const [path, o] of pushed) {
    const at = path.indexOf(INSTANCE_SEPARATOR)
    const head = at < 0 ? path : path.slice(0, at)
    const object = changed.get(head) ?? current.get(head)
    if (!object) continue
    if (at < 0) {
      const { hidden, ...appearance } = o
      let next: TraceObject = { ...object, domain: overriddenDomain(object.domain, appearance) }
      if (hidden !== undefined && hidden !== object.flags.hidden) next = { ...next, flags: { ...next.flags, hidden } }
      changed.set(head, next)
    } else if (object.domain.type === 'trace.instance') {
      // a nested instance's content: the change becomes that instance's own override
      const rest = path.slice(at + 1)
      const own = { ...object.domain.overrides }
      const merged = sparseOverride(mergeOverride(own[rest], o))
      if (merged) own[rest] = merged
      changed.set(head, { ...object, domain: { ...object.domain, overrides: own } })
    }
  }
  const instance = withOverrides(inst, kept)
  if (main) {
    const domains = [...changed.values()].filter((c) => c.domain !== current.get(c.id)!.domain).map((c) => ({ id: c.id, domain: c.domain }))
    const flags = [...changed.values()].filter((c) => c.flags !== current.get(c.id)!.flags).map((c) => ({ id: c.id, flags: c.flags }))
    return {
      patch: batch([domains.length ? { op: 'setDomain', entries: domains } : null, flags.length ? { op: 'setMeta', entries: flags } : null, instance]),
    }
  }
  const redefined = redefineSymbol(payload, symbol.id, symbol.objects.map((o) => changed.get(o.id) ?? o), now)
  if (redefined.refused || !redefined.patch) return redefined
  return { patch: batch([redefined.patch, instance]) }
}

/* ------------------------------------------------------------------ */
/* The library                                                         */
/* ------------------------------------------------------------------ */

/**
 * A symbol with a new definition — what 26.9's editing session committed,
 * and Push changes does for a component with no main (37.11). A definition
 * that would place the symbol inside itself is refused, with the chain.
 */
export function redefineSymbol(payload: TracePayload, symbolId: string, objects: TraceObject[], now: number): SymbolEdit {
  const tree = payload.tree
  const symbol = resolveSymbol(tree, symbolId)
  if (!symbol) return { patch: null }
  for (const used of symbolsUsedBy({ objects })) {
    const chain = symbolCycle(tree, symbolId, used)
    if (chain) return { patch: null, refused: { kind: 'cycle', chain } }
  }
  const next: TraceSymbol = { ...symbol, objects, updatedAt: now }
  // a project symbol's definition may only place project symbols: what it
  // places goes to the project with it
  const nested = symbol.scope === 'project' ? symbolClosure(tree, symbolsUsedBy(next)).filter((s) => s.scope !== 'project').map((s) => ({ ...s, scope: 'project' as const })) : []
  return { patch: { op: 'setSymbols', symbols: withSymbols(payload, [next, ...nested]) } }
}

export function renameSymbol(payload: TracePayload, symbolId: string, name: string, now: number): Edit {
  const symbol = resolveSymbol(payload.tree, symbolId)
  const trimmed = name.trim()
  if (!symbol || !trimmed || trimmed === symbol.name) return { patch: null }
  // a component is named by its main (37.10): the two are renamed together
  const main = mainsOf(payload.tree).get(symbolId)
  return {
    patch: batch([
      { op: 'setSymbols', symbols: withSymbols(payload, [{ ...symbol, name: trimmed, updatedAt: now }]) },
      main ? { op: 'setMeta', entries: [{ id: main.id, name: trimmed }] } : null,
    ]),
  }
}

/** Move a document symbol to the project's library — with every symbol it places. */
export function promoteSymbol(payload: TracePayload, symbolId: string, now: number): Edit {
  const closure = symbolClosure(payload.tree, [symbolId]).filter((s) => s.scope !== 'project')
  if (!closure.length) return { patch: null }
  return { patch: { op: 'setSymbols', symbols: withSymbols(payload, closure.map((s) => ({ ...s, scope: 'project' as const, updatedAt: now }))) } }
}

/**
 * Delete a symbol from this document: every instance of it here becomes a
 * group of what it showed first. Refused while another symbol's definition
 * places it — deleting would empty that one's instances.
 */
export function deleteSymbol(payload: TracePayload, symbolId: string): SymbolEdit {
  const tree = payload.tree
  const by = symbolsOf(tree).filter((s) => s.id !== symbolId && symbolsUsedBy(s).includes(symbolId)).map((s) => s.id)
  if (by.length) return { patch: null, refused: { kind: 'inUse', by } }
  const instances = Object.values(tree.objects).filter((o) => o.domain.type === 'trace.instance' && o.domain.symbolId === symbolId).map((o) => o.id)
  const broken = breakLinks(payload, instances)
  return {
    patch: batch([broken.patch, { op: 'setSymbols', symbols: (payload.symbols ?? []).filter((s) => s.id !== symbolId) }]),
    selection: broken.selection,
  }
}

/** The id an instance's content object has in the expanded tree. */
export { contentId }
