import { childrenOf } from '../../../object/tree'
import { symbolClosure, symbolCycle, symbolsUsedBy } from './symbols'
import type { TracePatch } from './patch'
import type { TraceObject, TracePayload, TraceSymbol, TraceTree } from './types'

/**
 * Components as in Figma (37.10), on the symbol engine of 26.9.
 *
 * ## The main is on the canvas
 *
 * A component's **main** is a group marked with the symbol it defines
 * (`GroupDomain.component`). It is drawn, picked, moved and arranged as any
 * group is, and its children are the component: what every instance draws, in
 * the group's own space — which is the symbol's. Editing them in place, with
 * every tool, is editing the component; there is no session to open.
 *
 * ## The definition follows the main, in the same step
 *
 * Instances are still drawn from the symbol's `objects` (26.9's expansion,
 * unchanged), so every edit that touches a main's content carries, in the same
 * undoable step, the symbol's definition derived again from it — {@link
 * syncMains}, which the editor's commit adds. An undo takes both back; a
 * collaborator receives both; a project component's library entry is published
 * from it as before. Derivation keeps an unchanged object's identity, so an
 * edit elsewhere in a large main does not redefine what it did not change.
 *
 * ## A main that is gone
 *
 * Deleting the main leaves the definition as it was — its instances keep
 * drawing it — and records where the main was (`lastMain`), for *Restore main
 * component*. A symbol made before mains were on the canvas (26.9) has none
 * until it is restored.
 */

/** The symbol a main component defines, if `o` is one. */
export function mainSymbolOf(o: TraceObject | undefined): string | null {
  return o && o.domain.type === 'trace.group' && o.domain.component ? o.domain.component : null
}

const MAINS = new WeakMap<TraceTree, ReadonlyMap<string, TraceObject>>()

/** Every main component in a tree, by the symbol it defines — found once per tree. */
export function mainsOf(tree: TraceTree): ReadonlyMap<string, TraceObject> {
  let mains = MAINS.get(tree)
  if (!mains) {
    const found = new Map<string, TraceObject>()
    for (const id in tree.objects) {
      const o = tree.objects[id]
      const symbolId = mainSymbolOf(o)
      if (symbolId && !found.has(symbolId)) found.set(symbolId, o)
    }
    mains = found
    MAINS.set(tree, mains)
  }
  return mains
}

/** The main components `id` is inside, nearest first — itself not counted. */
export function enclosingMains(tree: TraceTree, id: string): TraceObject[] {
  const out: TraceObject[] = []
  let parent = tree.objects[id]?.parentId ?? null
  // a hierarchy is never this deep; a damaged one must not hang the edit
  for (let guard = 0; parent && guard < 1024; guard++) {
    const p = tree.objects[parent]
    if (!p) break
    if (mainSymbolOf(p)) out.push(p)
    parent = p.parentId
  }
  return out
}

/** Is `id` part of a main component's content? */
export function insideMain(tree: TraceTree, id: string): boolean {
  return enclosingMains(tree, id).length > 0
}

/** A main's child as a root of the definition — the same object for the same child, so an unchanged one compares equal. */
const AS_ROOT = new WeakMap<TraceObject, TraceObject>()
function asRoot(o: TraceObject): TraceObject {
  let root = AS_ROOT.get(o)
  if (!root) {
    root = { ...o, parentId: null }
    AS_ROOT.set(o, root)
  }
  return root
}

/** A main's content as its symbol's definition: its descendants, parents first, its children made roots. */
export function definitionOf(tree: TraceTree, mainId: string): TraceObject[] {
  const out: TraceObject[] = []
  const visit = (parent: string) => {
    for (const c of childrenOf(tree, parent)) {
      out.push(c.parentId === mainId ? asRoot(c) : c)
      visit(c.id)
    }
  }
  visit(mainId)
  return out
}

/**
 * A definition's next time: now, or just after the one it replaces when that is
 * not earlier — two edits in one millisecond are still one after the other to
 * the library and to every copy, which keep the newer.
 */
export function later(symbol: TraceSymbol, now: number): number {
  return Math.max(now, symbol.updatedAt + 1)
}

function sameObjects(a: readonly TraceObject[], b: readonly TraceObject[]): boolean {
  return a.length === b.length && a.every((o, i) => o === b[i])
}

/** Why an edit of a main's content was not made. */
export type MainRefusal =
  /** The content would place the component inside itself: the chain, by symbol id. */
  | { kind: 'cycle'; chain: string[] }
  /** A main would be inside another: two definitions in one. */
  | { kind: 'mainInsideMain' }

export interface MainSync {
  /** The `setSymbols` to commit with the edit, or null when no definition changed. */
  patch: TracePatch | null
  refused?: MainRefusal
}

/**
 * What keeps every symbol in line with its main after an edit took `before`
 * to `after`, touching `touched`: the definitions of the mains the edit
 * reached, derived again from their content. A main the edit took away keeps
 * its definition, with where it was; one that came back is the definition
 * again, home in `documentId`.
 */
export function syncMains(before: TracePayload, after: TracePayload, touched: readonly string[], now: number, documentId: string | null): MainSync {
  const mains = new Set<string>()
  for (const id of touched) {
    for (const tree of [after.tree, before.tree]) {
      const o = tree.objects[id]
      if (!o) continue
      if (mainSymbolOf(o)) mains.add(o.id)
      for (const m of enclosingMains(tree, id)) mains.add(m.id)
    }
  }
  if (!mains.size) return { patch: null }
  const own = after.symbols ?? []
  const changed = new Map<string, TraceSymbol>()
  for (const mainId of mains) {
    const current = after.tree.objects[mainId] as TraceObject | undefined
    const was = before.tree.objects[mainId] as TraceObject | undefined
    const symbolId = mainSymbolOf(current) ?? mainSymbolOf(was)
    if (!symbolId) continue
    // a main whose symbol this document does not keep has nothing to keep in line
    const symbol = own.find((s) => s.id === symbolId)
    if (!symbol) continue
    if (!mainSymbolOf(current)) {
      // gone — deleted, or no longer marked — while no other main of it is here
      if (was && was.parentId && !mainsOf(after.tree).has(symbolId)) {
        // a change the library carries to every drawing, which reads it by its time
        changed.set(symbolId, { ...symbol, lastMain: { parentId: was.parentId, order: was.order, transform: was.transform }, updatedAt: later(symbol, now) })
      }
      continue
    }
    const objects = definitionOf(after.tree, mainId)
    if (objects.some((o) => mainSymbolOf(o))) return { patch: null, refused: { kind: 'mainInsideMain' } }
    for (const used of symbolsUsedBy({ objects })) {
      const chain = symbolCycle(after.tree, symbolId, used)
      if (chain) return { patch: null, refused: { kind: 'cycle', chain } }
    }
    const same = sameObjects(objects, symbol.objects)
    const home = documentId ?? symbol.home
    const name = current!.name || symbol.name
    if (same && !symbol.lastMain && symbol.home === home && symbol.name === name) continue
    const { lastMain: _gone, ...rest } = symbol
    changed.set(symbolId, {
      ...rest,
      name,
      objects: same ? symbol.objects : objects,
      // the library, and every drawing's copy, follow a definition by its time — where its main is included
      updatedAt: later(symbol, now),
      ...(home ? { home } : {}),
    })
    // a project component may only place project symbols: what it places goes to the project with it
    if (symbol.scope === 'project' && !same) {
      for (const s of symbolClosure(after.tree, symbolsUsedBy({ objects }))) {
        if (s.scope !== 'project' && !changed.has(s.id)) changed.set(s.id, { ...s, scope: 'project' })
      }
    }
  }
  if (!changed.size) return { patch: null }
  const list = own.map((s) => changed.get(s.id) ?? s)
  for (const s of changed.values()) if (!own.some((x) => x.id === s.id)) list.push(s)
  return { patch: { op: 'setSymbols', symbols: list } }
}
