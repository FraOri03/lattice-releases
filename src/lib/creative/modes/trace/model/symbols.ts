import type { CreativeReference } from '../../../core/document'
import { changesBetween, insertMany, removeMany, treeFromObjects, updateObjects } from '../../../object/tree'
import { DependencyGraph } from '../../../interop/dependencyGraph'
import { bindTypeStyles, typeStylesOf } from './text'
import { mergeOverride, overriddenDomain } from './overrides'
import { propertyOverrides } from './properties'
import type { InstanceDomain, SymbolOverride, TraceObject, TracePayload, TraceSymbol, TraceTree } from './types'

// 37.11: what an override is, applied, and whether it applies, live in `overrides.ts`
export { overriddenDomain, overrideApplies, sparseOverride } from './overrides'

/**
 * Symbols (26.9): definitions placed as instances.
 *
 * ## An instance is drawn from its definition, never copied
 *
 * A `trace.instance` stores which symbol it shows and what it changes of it,
 * and nothing else. Everything that draws, measures or picks — the scene
 * index, the renderer, hit testing — works on the **expanded tree**: the
 * document's objects plus, under every instance, the objects of its
 * definition, with the instance's overrides applied. Those objects exist only
 * there. Their ids are the instance's id and the object's path inside the
 * definition joined with `/` (`cobj_a/cobj_b`, and through a nested instance
 * `cobj_a/cobj_card/cobj_label`), so every one is addressable, and none of
 * them is ever saved, synced or undone.
 *
 * So an edit to a definition reaches every instance by being the definition
 * they are all drawn from; the propagation is the next expansion.
 *
 * ## The expansion is incremental
 *
 * An edit replaces the objects it touches and keeps every other identical. An
 * expansion built from the previous one compares the two documents by
 * identity: when no instance changed and nothing moved in the hierarchy, the
 * expanded tree is the previous one with the changed objects swapped in —
 * sharing its sibling index — which is what keeps dragging one path in a
 * drawing of a thousand instances at the cost of one path. An instance's own
 * objects are kept per instance and per definition, so rebuilding the tree
 * does not rebuild the instances nobody changed.
 *
 * ## Which definition an instance shows
 *
 * A document symbol's, from the document's library. A project symbol's, from
 * the project's library — live, the same value in every open document of the
 * project — or, where the project's library does not have it, from the copy
 * the document keeps.
 */

/* ------------------------------------------------------------------ */
/* Ids of the objects inside instances                                 */
/* ------------------------------------------------------------------ */

export const INSTANCE_SEPARATOR = '/'

/** Is this the id of an object inside an instance — drawn, never stored? */
export function isInstanceContent(id: string): boolean {
  return id.includes(INSTANCE_SEPARATOR)
}

/** The stored object an id belongs to: itself, or the instance whose content it is. */
export function instanceOwner(id: string): string {
  const i = id.indexOf(INSTANCE_SEPARATOR)
  return i < 0 ? id : id.slice(0, i)
}

/** An object's path inside its instance's definition — what its overrides are keyed by. */
export function pathInInstance(id: string): string {
  const i = id.indexOf(INSTANCE_SEPARATOR)
  return i < 0 ? '' : id.slice(i + 1)
}

export function contentId(instanceId: string, path: string): string {
  return `${instanceId}${INSTANCE_SEPARATOR}${path}`
}

/* ------------------------------------------------------------------ */
/* The document's symbols, by tree                                     */
/* ------------------------------------------------------------------ */

const SYMBOLS = new WeakMap<TraceTree, readonly TraceSymbol[]>()
const NONE: readonly TraceSymbol[] = []

/**
 * Record a document's symbols against its tree, as its type styles are
 * (26.8): everything that asks what an object paints is given the tree, and
 * an instance paints its symbol. Returns the document.
 */
export function bindSymbols<P extends Pick<TracePayload, 'tree' | 'symbols'>>(payload: P): P {
  if (payload.symbols?.length) SYMBOLS.set(payload.tree, payload.symbols)
  return payload
}

export function symbolsOf(tree: TraceTree): readonly TraceSymbol[] {
  return SYMBOLS.get(tree) ?? NONE
}

/* ------------------------------------------------------------------ */
/* The project's library, live                                          */
/* ------------------------------------------------------------------ */

let library: ReadonlyMap<string, TraceSymbol> = new Map()
let libraryList: readonly TraceSymbol[] = NONE
let epoch = 0
const listeners = new Set<() => void>()

/**
 * The project library the open drawing resolves project symbols through —
 * set by the editor from the project's record, and again whenever it
 * changes, here or in another document.
 */
export function setSymbolLibrary(symbols: readonly TraceSymbol[] | null): void {
  const list = symbols ?? NONE
  if (list === libraryList) return
  libraryList = list
  library = new Map(list.map((s) => [s.id, s]))
  epoch++
  for (const fn of listeners) fn()
}

export function symbolLibrary(): readonly TraceSymbol[] {
  return libraryList
}

/** Moves when the project library changes — every instance of a project symbol is drawn again. */
export function symbolsEpoch(): number {
  return epoch
}

export function onSymbolLibraryChanged(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** The definition an instance of `symbolId` shows in this document, or null when there is none. */
export function resolveSymbol(tree: TraceTree, symbolId: string): TraceSymbol | null {
  const own = symbolsOf(tree).find((s) => s.id === symbolId) ?? null
  if (own && own.scope === 'document') return own
  return library.get(symbolId) ?? own
}

/** A definition as a tree, once per definition. */
const TREES = new WeakMap<TraceSymbol, TraceTree>()

export function symbolTree(symbol: TraceSymbol): TraceTree {
  let tree = TREES.get(symbol)
  if (!tree) {
    try {
      tree = treeFromObjects(symbol.objects)
    } catch {
      // a definition whose hierarchy does not hold together draws nothing,
      // rather than taking the drawing down with it
      tree = { objects: {} }
    }
    TREES.set(symbol, tree)
  }
  return tree
}

/** The symbols a definition places directly, by id. */
export function symbolsUsedBy(symbol: Pick<TraceSymbol, 'objects'>): string[] {
  const out = new Set<string>()
  for (const o of symbol.objects) if (o.domain.type === 'trace.instance') out.add(o.domain.symbolId)
  return [...out]
}

/* ------------------------------------------------------------------ */
/* Overrides                                                           */
/* ------------------------------------------------------------------ */

/** Overrides keyed below `prefix/`, re-keyed relative to it — what reaches a nested instance. */
function below(overrides: Readonly<Record<string, SymbolOverride>> | undefined, prefix: string): Record<string, SymbolOverride> | undefined {
  if (!overrides) return undefined
  const lead = prefix + INSTANCE_SEPARATOR
  let out: Record<string, SymbolOverride> | undefined
  for (const key in overrides) {
    if (!key.startsWith(lead)) continue
    ;(out ??= {})[key.slice(lead.length)] = overrides[key]
  }
  return out
}

/** Two override maps as one, the outer one winning property by property — and, since 37.11, item by item. */
function mergeOverrides(
  inner: Readonly<Record<string, SymbolOverride>> | undefined,
  outer: Readonly<Record<string, SymbolOverride>> | undefined,
): Readonly<Record<string, SymbolOverride>> | undefined {
  if (!outer) return inner
  if (!inner) return outer
  const out: Record<string, SymbolOverride> = { ...inner }
  for (const key in outer) out[key] = mergeOverride(inner[key], outer[key])
  return out
}

/* ------------------------------------------------------------------ */
/* Expansion                                                           */
/* ------------------------------------------------------------------ */

/** Why an instance draws nothing. */
export type InstanceProblem = 'missing' | 'cycle'

interface Expanded {
  /** The instance's content, parents first. */
  objects: TraceObject[]
  /** Every definition the content was drawn from, by symbol id, as resolved. */
  deps: Map<string, TraceSymbol | null>
  problem: InstanceProblem | null
}

const CONTENT = new WeakMap<TraceObject, { epoch: number; symbols: readonly TraceSymbol[]; result: Expanded }>()

function depsCurrent(tree: TraceTree, deps: Map<string, TraceSymbol | null>): boolean {
  for (const [id, symbol] of deps) if (resolveSymbol(tree, id) !== symbol) return false
  return true
}

/**
 * The content of one instance: its definition's objects with ids under the
 * instance, parents under it, overrides applied — and, through nested
 * instances, theirs. A symbol already being expanded further up is a cycle,
 * and its instance is left empty.
 */
function expandInstance(tree: TraceTree, instance: TraceObject): Expanded {
  const cached = CONTENT.get(instance)
  const symbols = symbolsOf(tree)
  if (cached && ((cached.symbols === symbols && cached.epoch === epoch) || depsCurrent(tree, cached.result.deps))) {
    return cached.result
  }
  const result: Expanded = { objects: [], deps: new Map(), problem: null }
  const visit = (owner: TraceObject, prefix: string, outer: Readonly<Record<string, SymbolOverride>> | undefined, stack: readonly string[]) => {
    const d = owner.domain as InstanceDomain
    if (stack.includes(d.symbolId)) {
      if (!result.problem) result.problem = 'cycle'
      return
    }
    const symbol = resolveSymbol(tree, d.symbolId)
    result.deps.set(d.symbolId, symbol)
    if (!symbol) {
      if (!result.problem && owner === instance) result.problem = 'missing'
      return
    }
    // 37.12: its property values, under its own overrides, under an outer instance's
    const overrides = mergeOverrides(mergeOverrides(propertyOverrides(symbol, d.properties), d.overrides), outer)
    const definition = symbolTree(symbol)
    for (const o of Object.values(definition.objects)) {
      const override = overrides?.[o.id]
      const hidden = override?.hidden
      const content: TraceObject = {
        ...o,
        id: prefix + INSTANCE_SEPARATOR + o.id,
        parentId: o.parentId ? prefix + INSTANCE_SEPARATOR + o.parentId : prefix,
        domain: overriddenDomain(o.domain, override),
        flags: hidden === undefined || hidden === o.flags.hidden ? o.flags : { ...o.flags, hidden },
      }
      result.objects.push(content)
      if (o.domain.type === 'trace.instance') visit(content, content.id, below(overrides, o.id), [...stack, d.symbolId])
    }
  }
  visit(instance, instance.id, undefined, [])
  CONTENT.set(instance, { epoch, symbols, result })
  return result
}

/** A document's tree with every instance's content in it — what is drawn, measured and picked. */
export interface Expansion {
  /** The document's own tree. */
  readonly stored: TraceTree
  /** The stored objects and every instance's content. The stored tree itself when there are no instances. */
  readonly tree: TraceTree
  readonly epoch: number
  readonly symbols: readonly TraceSymbol[]
  /** The stored instances, by id. */
  readonly instances: ReadonlySet<string>
  /** Instances that draw nothing, and why. */
  readonly problems: ReadonlyMap<string, InstanceProblem>
  readonly count: number
}

const EXPANSIONS = new WeakMap<TraceTree, Expansion>()
/** Trees that are expansions: expanding one again would expand its content twice. */
const EXPANDED = new WeakSet<TraceTree>()

function build(stored: TraceTree, symbols: readonly TraceSymbol[]): Expansion {
  const instances = new Set<string>()
  const problems = new Map<string, InstanceProblem>()
  let objects: Record<string, TraceObject> | null = null
  let count = 0
  for (const id in stored.objects) {
    count++
    const o = stored.objects[id]
    if (o.domain.type !== 'trace.instance') continue
    instances.add(id)
    const content = expandInstance(stored, o)
    if (content.problem) problems.set(id, content.problem)
    if (!content.objects.length) continue
    objects ??= { ...stored.objects }
    for (const c of content.objects) objects[c.id] = c
  }
  const tree: TraceTree = objects ? { objects } : stored
  if (tree !== stored) {
    EXPANDED.add(tree)
    // the content's text is set in the document's styles, and its instances resolve through its library
    bindTypeStyles({ tree, typeStyles: typeStylesOf(stored) })
    if (symbols.length) SYMBOLS.set(tree, symbols)
  }
  return { stored, tree, epoch, symbols, instances, problems, count }
}

/**
 * The expansion of `stored`, built from `previous` — the expansion of the
 * revision before — when one is given. Memoised per tree.
 */
export function expandTree(stored: TraceTree, previous?: Expansion | null): Expansion {
  const cached = EXPANSIONS.get(stored)
  if (cached && cached.epoch === epoch) return cached
  const symbols = symbolsOf(stored)
  if (EXPANDED.has(stored)) {
    const same: Expansion = { stored, tree: stored, epoch, symbols, instances: new Set(), problems: new Map(), count: Object.keys(stored.objects).length }
    EXPANSIONS.set(stored, same)
    return same
  }
  let result: Expansion | null = null
  if (previous && previous.epoch === epoch && previous.symbols === symbols && previous.stored !== stored) {
    const before = previous.stored.objects
    const changed: TraceObject[] = []
    let structural = false
    let touchesInstance = false
    let count = 0
    // the steps that made the tree say what they touched (26.14): no need to compare every object
    const known = changesBetween(previous.stored, stored)
    const added: TraceObject[] = []
    const gone: string[] = []
    if (known) {
      count = previous.count
      structural = known.structural
      for (const id of known.ids) {
        const o = stored.objects[id] as TraceObject | undefined
        const p = before[id] as TraceObject | undefined
        if (o?.domain.type === 'trace.instance' || p?.domain.type === 'trace.instance') touchesInstance = true
        if (o && !p) {
          count++
          added.push(o)
        } else if (!o && p) {
          count--
          gone.push(id)
        } else if (o && p && o !== p) changed.push(o)
      }
    } else {
      let kept = 0
      for (const id in stored.objects) {
        count++
        const o = stored.objects[id]
        const p = before[id]
        if (p === o) {
          kept++
          continue
        }
        if (o.domain.type === 'trace.instance' || p?.domain.type === 'trace.instance') touchesInstance = true
        if (!p) {
          structural = true
          continue
        }
        kept++
        if (p.parentId !== o.parentId || p.order !== o.order) structural = true
        changed.push(o)
      }
      if (kept !== previous.count) {
        structural = true
        for (const id of previous.instances) if (!stored.objects[id]) touchesInstance = true
      }
    }
    if (!touchesInstance && !previous.instances.size) {
      result = { stored, tree: stored, epoch, symbols, instances: previous.instances, problems: previous.problems, count }
    } else if (!touchesInstance && (!structural || known)) {
      // the expanded tree takes the same steps, so what is derived from it can follow them too
      let tree = previous.tree
      if (gone.length) tree = removeMany(tree, gone).tree
      if (added.length) tree = insertMany(tree, added)
      tree = updateObjects(tree, changed)
      EXPANDED.add(tree)
      bindTypeStyles({ tree, typeStyles: typeStylesOf(stored) })
      if (symbols.length) SYMBOLS.set(tree, symbols)
      result = { stored, tree, epoch, symbols, instances: previous.instances, problems: previous.problems, count }
    }
  }
  result ??= build(stored, symbols)
  EXPANSIONS.set(stored, result)
  return result
}

/** The expanded tree of a document, for code that has no scene index at hand. */
export function expandedTree(tree: TraceTree): TraceTree {
  return expandTree(tree).tree
}

/* ------------------------------------------------------------------ */
/* Counting and dependencies                                           */
/* ------------------------------------------------------------------ */

/**
 * How many times each symbol is drawn in a document — its instances, and the
 * instances inside other symbols' instances. What "this edit changes 12
 * instances" counts.
 */
export function instanceCounts(tree: TraceTree): Map<string, number> {
  const out = new Map<string, number>()
  const expanded = expandTree(tree).tree
  for (const id in expanded.objects) {
    const d = expanded.objects[id].domain
    if (d.type === 'trace.instance') out.set(d.symbolId, (out.get(d.symbolId) ?? 0) + 1)
  }
  return out
}

/** The stored instances of a symbol, in this document. */
export function instancesOf(tree: TraceTree, symbolId: string): TraceObject[] {
  return Object.values(tree.objects).filter((o) => o.domain.type === 'trace.instance' && o.domain.symbolId === symbolId)
}

/** A node id for a symbol in a dependency graph, apart from documents' ids. */
export function symbolNode(symbolId: string): string {
  return `symbol:${symbolId}`
}

/**
 * The chain that placing `inner` inside `outer`'s definition would close —
 * `[outer, …, outer]` by symbol id — or null when there is none. Answered
 * over the 25.6 dependency graph, built from every definition this document
 * can see.
 */
export function symbolCycle(tree: TraceTree, outer: string, inner: string): string[] | null {
  const graph = new DependencyGraph()
  const seen = new Set<string>()
  const add = (id: string) => {
    if (seen.has(id)) return
    seen.add(id)
    const symbol = resolveSymbol(tree, id)
    if (!symbol) return
    for (const used of symbolsUsedBy(symbol)) {
      if (id === outer) continue
      graph.link({ from: symbolNode(id), to: symbolNode(used), toKind: 'symbol', objectId: '', referenceId: `${id}>${used}` })
      add(used)
    }
  }
  for (const s of [...symbolsOf(tree), ...libraryList]) add(s.id)
  add(inner)
  const path = graph.cyclePath(symbolNode(outer), symbolNode(inner))
  return path ? path.map((n) => n.slice('symbol:'.length)) : null
}

/**
 * A definition's symbols and every symbol they place, transitively — what a
 * project symbol takes with it into the project, and into another document.
 */
export function symbolClosure(tree: TraceTree, ids: readonly string[]): TraceSymbol[] {
  const out: TraceSymbol[] = []
  const seen = new Set<string>()
  const add = (id: string) => {
    if (seen.has(id)) return
    seen.add(id)
    const symbol = resolveSymbol(tree, id)
    if (!symbol) return
    out.push(symbol)
    for (const used of symbolsUsedBy(symbol)) add(used)
  }
  for (const id of ids) add(id)
  return out
}

/**
 * What a save records of the project symbols a document draws (26.9): one
 * reference per symbol, with how many times it is drawn — read by Find Usages
 * and the project graph from the envelope, without opening the drawing.
 */
export function symbolReferences(payload: Pick<TracePayload, 'tree' | 'symbols'>): CreativeReference[] {
  const project = (payload.symbols ?? []).filter((s) => s.scope === 'project')
  if (!project.length) return []
  const counts = instanceCounts(payload.tree)
  const out: CreativeReference[] = []
  for (const s of project) {
    const instances = counts.get(s.id) ?? 0
    if (!instances) continue
    out.push({ id: `symbol:${s.id}`, target: { type: 'symbol', symbolId: s.id, instances }, seenAt: s.updatedAt, mode: 'link' })
  }
  return out
}
