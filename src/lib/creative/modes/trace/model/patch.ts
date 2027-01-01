import type { CreativeObjectFlags, CreativeObjectMetadata } from '../../../object/node'
import { childrenOf, insertMany, removeMany, updateObjects } from '../../../object/tree'
import type { Matrix } from '../../../object/transform'
import type { Artboard, GraphicStyle, TraceDomain, TraceGuide, TraceObject, TracePattern, TracePayload, TraceSettings, TraceSymbol, TraceTree } from './types'
import { shapeGeometry } from '../geometry/shapes'
import { EMPTY_TYPE_STYLES, type TypeStyles } from '../../../services/typeStyles'
import { bindTypeStyles } from './text'
import { bindSymbols } from './symbols'

/**
 * Trace patches (26.1) — the unit of change, of undo and of sync.
 *
 * Every edit to a Trace document is one of these, applied through
 * `runtime.applyPatch` and undone through the patch `invertPatch` computes
 * against the state *before* it. That is the 25.1 contract: the Core sequences
 * transactions and never interprets them, so the history service and the
 * generic undo property harness work on Trace without knowing what a path is.
 *
 * One user action is one patch — usually a `batch` — so one drag is one undo
 * step however many pointer moves it took (26.2, 26.3: "one user action
 * equals one undo step").
 *
 * The operations are deliberately coarse per object (a whole domain payload,
 * a whole transform) and fine across objects (only the objects touched). The
 * CRDT binding (`crdt.ts`) turns a coarse `setDomain` into fine-grained edits
 * by diffing, so two people moving different anchors of one path still merge.
 */

export type TracePatch =
  | { op: 'insert'; objects: TraceObject[] }
  | { op: 'remove'; ids: string[] }
  | { op: 'setTransform'; entries: { id: string; transform: Matrix }[] }
  | { op: 'setDomain'; entries: { id: string; domain: TraceDomain }[] }
  | { op: 'reparent'; entries: { id: string; parentId: string | null; order: string }[] }
  | {
      op: 'setMeta'
      entries: {
        id: string
        name?: string
        flags?: CreativeObjectFlags
        metadata?: CreativeObjectMetadata
      }[]
    }
  | { op: 'setArtboards'; artboards: Artboard[] }
  /** The document's guides (26.10), replaced whole: a guide is small and edited one at a time. */
  | { op: 'setGuides'; guides: TraceGuide[] }
  | { op: 'setPatterns'; patterns: TracePattern[] }
  | { op: 'setStyles'; styles: GraphicStyle[] }
  /** The document's character and paragraph styles (26.8), replaced whole. */
  | { op: 'setTypeStyles'; typeStyles: TypeStyles }
  /** The document's symbols (26.9), replaced whole: a definition's edit is one step. */
  | { op: 'setSymbols'; symbols: TraceSymbol[] }
  | { op: 'setSettings'; settings: TraceSettings }
  | { op: 'batch'; patches: TracePatch[] }

export class PatchRefused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PatchRefused'
  }
}

/** An object and everything under it, parents first. */
export function subtree(tree: TraceTree, id: string): TraceObject[] {
  const root = tree.objects[id]
  if (!root) return []
  const out: TraceObject[] = [root]
  for (let i = 0; i < out.length; i++) out.push(...childrenOf(tree, out[i].id))
  return out
}

function insertAll(tree: TraceTree, objects: readonly TraceObject[], preview: boolean): TraceTree {
  // One copy of the map for the whole batch, parents allowed in any order:
  // undoing a delete replays a subtree, and pasting ten thousand objects must
  // not copy the document ten thousand times (see `insertMany`)
  return insertMany(tree, objects, { preview })
}

/**
 * How a patch is applied: `preview` for a gesture's preview, shown and thrown
 * away — the document's object map is read through rather than copied (26.14,
 * see the Core's `updateObjects`). Never for anything that is kept.
 */
export interface ApplyOptions {
  preview?: boolean
}

function applyOne(payload: TracePayload, patch: TracePatch, options: ApplyOptions = {}): TracePayload {
  const preview = !!options.preview
  switch (patch.op) {
    case 'insert':
      return { ...payload, tree: insertAll(payload.tree, patch.objects, preview) }
    case 'remove':
      return { ...payload, tree: removeMany(payload.tree, patch.ids, { preview }).tree }
    case 'setTransform': {
      const objects = payload.tree.objects
      const updated: TraceObject[] = []
      for (const e of patch.entries) {
        const o = objects[e.id]
        if (o) updated.push({ ...o, transform: e.transform })
      }
      return { ...payload, tree: updateObjects(payload.tree, updated, { preview }) }
    }
    case 'setDomain': {
      const objects = payload.tree.objects
      const updated: TraceObject[] = []
      for (const e of patch.entries) {
        const o = objects[e.id]
        if (o) updated.push({ ...o, domain: liveShape(o.domain, e.domain) })
      }
      return { ...payload, tree: updateObjects(payload.tree, updated, { preview }) }
    }
    case 'reparent': {
      // each move checked against the ones before it, then all of them made in
      // one update — which records them as a step (26.14), so what is derived
      // from the tree follows the moved objects rather than starting over
      const objects = payload.tree.objects
      const moved = new Map<string, TraceObject>()
      const at = (id: string) => moved.get(id) ?? objects[id]
      for (const e of patch.entries) {
        const o = at(e.id)
        if (!o) continue
        if (e.parentId && !at(e.parentId)) {
          throw new PatchRefused(`cannot move ${e.id} under missing ${e.parentId}`)
        }
        for (let p: string | null = e.parentId, guard = 0; p; p = at(p)?.parentId ?? null, guard++) {
          if (p === e.id || guard > 10_000) throw new PatchRefused(`${e.id} cannot become a descendant of itself`)
        }
        moved.set(e.id, { ...o, parentId: e.parentId, order: e.order })
      }
      return { ...payload, tree: updateObjects(payload.tree, [...moved.values()], { preview }) }
    }
    case 'setMeta': {
      const objects = payload.tree.objects
      const updated: TraceObject[] = []
      for (const e of patch.entries) {
        const o = objects[e.id]
        if (!o) continue
        updated.push({
          ...o,
          ...(e.name !== undefined ? { name: e.name } : {}),
          ...(e.flags !== undefined ? { flags: e.flags } : {}),
          ...(e.metadata !== undefined ? { metadata: e.metadata } : {}),
        })
      }
      return { ...payload, tree: updateObjects(payload.tree, updated, { preview }) }
    }
    case 'setArtboards':
      return { ...payload, artboards: patch.artboards }
    case 'setGuides':
      return { ...payload, guides: patch.guides }
    case 'setPatterns':
      return { ...payload, patterns: patch.patterns }
    case 'setStyles':
      return { ...payload, styles: patch.styles }
    case 'setTypeStyles':
      // a new tree, so undo and redo never share one: text geometry is asked
      // of the tree, and the styles are bound to it (model/text.ts)
      return { ...payload, tree: { objects: payload.tree.objects }, typeStyles: patch.typeStyles }
    case 'setSymbols':
      // a new tree, as for type styles: what an instance draws is asked of the tree
      return { ...payload, tree: { objects: payload.tree.objects }, symbols: patch.symbols }
    case 'setSettings':
      return { ...payload, settings: patch.settings }
    case 'batch': {
      let next = payload
      for (const p of patch.patches) next = applyOne(next, p, options)
      return next
    }
  }
}

/**
 * The rule that keeps a live shape's parameters and geometry agreeing (26.4),
 * applied wherever a domain is replaced — so no tool has to remember it:
 *
 *  - new parameters: the geometry is regenerated from them;
 *  - the same parameters with new geometry — an anchor moved, a handle pulled:
 *    the geometry was edited directly, and the shape is **expanded** into a
 *    plain path, its parameters dropped. Undo puts both back.
 */
export function liveShape(before: TraceDomain, after: TraceDomain): TraceDomain {
  if (after.type !== 'trace.path' || !after.shape) return after
  const same = before.type === 'trace.path' && before.shape === after.shape
  if (!same) return { ...after, geometry: shapeGeometry(after.shape) }
  if (before.type === 'trace.path' && before.geometry !== after.geometry) {
    const { shape: _expanded, ...plain } = after
    return plain
  }
  return after
}

/** One step, without moving the revision — for code that walks a batch itself. */
export function applyTracePatchStep(payload: TracePayload, patch: TracePatch, options: ApplyOptions = {}): TracePayload {
  return bindDocument(applyOne(payload, patch, options))
}

/** Record a document's type styles and symbols against its tree — see `text.ts` and `symbols.ts`. */
export function bindDocument<P extends Pick<TracePayload, 'tree' | 'typeStyles' | 'symbols'>>(payload: P): P {
  return bindSymbols(bindTypeStyles(payload))
}

/** Apply a patch. The revision moves once per call, however many steps a batch has. */
export function applyTracePatch(payload: TracePayload, patch: TracePatch, options: ApplyOptions = {}): TracePayload {
  const next = applyOne(payload, patch, options)
  return bindDocument({ ...next, revision: payload.revision + 1 })
}

/**
 * The patch that undoes `patch`, computed against `payload` — the state
 * *before* `patch` is applied.
 */
export function invertTracePatch(payload: TracePayload, patch: TracePatch): TracePatch {
  const tree = payload.tree
  switch (patch.op) {
    case 'insert': {
      // only the roots of the inserted set need removing; their subtrees follow.
      // A set, not a scan per object: at the 25.7 target an insert is fifty
      // thousand objects, and a scan per object is over a billion comparisons
      const inserted = new Set(patch.objects.map((o) => o.id))
      return {
        op: 'remove',
        ids: patch.objects.filter((o) => !o.parentId || !inserted.has(o.parentId)).map((o) => o.id),
      }
    }
    case 'remove': {
      const seen = new Set<string>()
      const objects: TraceObject[] = []
      for (const id of patch.ids) {
        for (const o of subtree(tree, id)) {
          if (seen.has(o.id)) continue
          seen.add(o.id)
          objects.push(o)
        }
      }
      return { op: 'insert', objects }
    }
    case 'setTransform':
      return {
        op: 'setTransform',
        entries: patch.entries
          .filter((e) => tree.objects[e.id])
          .map((e) => ({ id: e.id, transform: tree.objects[e.id].transform })),
      }
    case 'setDomain':
      return {
        op: 'setDomain',
        entries: patch.entries
          .filter((e) => tree.objects[e.id])
          .map((e) => ({ id: e.id, domain: tree.objects[e.id].domain })),
      }
    case 'reparent':
      return {
        op: 'reparent',
        entries: patch.entries
          .filter((e) => tree.objects[e.id])
          .map((e) => ({
            id: e.id,
            parentId: tree.objects[e.id].parentId,
            order: tree.objects[e.id].order,
          }))
          .reverse(),
      }
    case 'setMeta':
      return {
        op: 'setMeta',
        entries: patch.entries
          .filter((e) => tree.objects[e.id])
          .map((e) => {
            const o = tree.objects[e.id]
            return {
              id: e.id,
              ...(e.name !== undefined ? { name: o.name } : {}),
              ...(e.flags !== undefined ? { flags: o.flags } : {}),
              ...(e.metadata !== undefined ? { metadata: o.metadata } : {}),
            }
          }),
      }
    case 'setArtboards':
      return { op: 'setArtboards', artboards: payload.artboards }
    case 'setGuides':
      return { op: 'setGuides', guides: payload.guides ?? [] }
    case 'setPatterns':
      return { op: 'setPatterns', patterns: payload.patterns ?? [] }
    case 'setStyles':
      return { op: 'setStyles', styles: payload.styles ?? [] }
    case 'setTypeStyles':
      return { op: 'setTypeStyles', typeStyles: payload.typeStyles ?? EMPTY_TYPE_STYLES }
    case 'setSymbols':
      return { op: 'setSymbols', symbols: payload.symbols ?? [] }
    case 'setSettings':
      return { op: 'setSettings', settings: payload.settings }
    case 'batch': {
      const inverses: TracePatch[] = []
      let state = payload
      for (const p of patch.patches) {
        inverses.push(invertTracePatch(state, p))
        state = applyOne(state, p)
      }
      return { op: 'batch', patches: inverses.reverse() }
    }
  }
}

/** Every object id a patch touches, for CRDT origin scoping and damage. */
export function touchedIds(patch: TracePatch): string[] {
  const out = new Set<string>()
  const visit = (p: TracePatch) => {
    switch (p.op) {
      case 'insert':
        for (const o of p.objects) out.add(o.id)
        break
      case 'remove':
        for (const id of p.ids) out.add(id)
        break
      case 'setTransform':
      case 'setDomain':
      case 'reparent':
      case 'setMeta':
        for (const e of p.entries) out.add(e.id)
        break
      case 'batch':
        for (const q of p.patches) visit(q)
        break
      default:
        break
    }
  }
  visit(patch)
  return [...out]
}

/**
 * Two patches as one, without what the first put in and the second takes out
 * again: a board drawn over and over in one step of the history (26.21) is
 * then as large as what it leaves, and not as everything it ever was.
 */
export function joined(first: TracePatch, then: TracePatch): TracePatch {
  const both = { op: 'batch' as const, patches: [first, then] }
  const steps = both.patches.flatMap((p) => (p.op === 'batch' ? p.patches : [p]))
  const from = first.op === 'batch' ? first.patches.length : 1
  // moved objects are not where they were inserted: then nothing is worked out
  if (!steps.slice(from).some((p) => p.op === 'remove') || steps.some((p) => p.op === 'reparent' || p.op === 'batch')) return both
  const inserted = new Map<string, TraceObject>()
  /** For each step, what of it is taken back later. */
  const lost = new Map<TracePatch, Set<string>>()
  const home = new Map<string, TracePatch>()
  for (const p of steps) {
    if (p.op === 'insert') {
      for (const o of p.objects) {
        inserted.set(o.id, o)
        home.set(o.id, p)
      }
    } else if (p.op === 'remove') {
      const gone = new Set(p.ids)
      const isGone = (id: string | null): boolean => id !== null && (gone.has(id) || isGone(inserted.get(id)?.parentId ?? null))
      for (const id of [...inserted.keys()]) if (isGone(id)) gone.add(id)
      for (const id of gone) {
        const at = home.get(id)
        if (!at || !inserted.delete(id)) continue
        lost.set(at, (lost.get(at) ?? new Set()).add(id))
        if (p.ids.includes(id)) lost.set(p, (lost.get(p) ?? new Set()).add(id))
      }
    }
  }
  if (!lost.size) return both
  const left = steps.map((p): TracePatch => {
    const out = lost.get(p)
    if (!out) return p
    return p.op === 'insert' ? { op: 'insert', objects: p.objects.filter((o) => !out.has(o.id)) } : p.op === 'remove' ? { op: 'remove', ids: p.ids.filter((id) => !out.has(id)) } : p
  })
  return batch(left) ?? { op: 'batch', patches: [] }
}

/** A batch, flattened one level, with empty steps dropped. `null` when nothing is left. */
export function batch(patches: readonly (TracePatch | null | undefined)[]): TracePatch | null {
  const steps: TracePatch[] = []
  for (const p of patches) {
    if (!p) continue
    if (p.op === 'batch') steps.push(...p.patches)
    else if ('entries' in p && p.entries.length === 0) continue
    else if (p.op === 'insert' && p.objects.length === 0) continue
    else if (p.op === 'remove' && p.ids.length === 0) continue
    else steps.push(p)
  }
  if (!steps.length) return null
  return steps.length === 1 ? steps[0] : { op: 'batch', patches: steps }
}
