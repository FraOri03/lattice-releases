import type { Matrix } from '../../../object/transform'
import { EMPTY_TYPE_STYLES } from '../../../services/typeStyles'
import { batch, type TracePatch } from './patch'
import type { TraceObject, TracePayload } from './types'

/**
 * The difference between two drawings, as one patch (26.13).
 *
 * Three things need it, and all three need the same answer:
 *
 *  - **binding a document to its shared state** — what was edited before the
 *    shared state had loaded is replayed onto it, and a stored document the
 *    shared state has not seen (saved on a device realtime never reached) is
 *    written into it, field by field, never as a wholesale replacement;
 *  - **restoring a version** — the snapshot becomes one undoable step that
 *    goes through the shared state like any edit, so every collaborator
 *    converges on the restored drawing rather than one person's copy of it;
 *  - **the tests** that hold both to "apply the difference, get the target".
 *
 * The patch is fine across objects and coarse within one, like every patch
 * (`patch.ts`): only what differs is written, so an object that is the same on
 * both sides is not a concurrent edit to anybody.
 */

/** Structural equality over JSON-like values, key order ignored. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') {
    // NaN is not stored; -0 and 0 are the same number a document can hold
    return typeof a === 'number' && typeof b === 'number' ? a === b : false
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false
    return true
  }
  if (Array.isArray(b)) return false
  const ra = a as Record<string, unknown>
  const rb = b as Record<string, unknown>
  let count = 0
  for (const k in ra) {
    if (ra[k] === undefined) continue
    count++
    if (!deepEqual(ra[k], rb[k])) return false
  }
  for (const k in rb) if (rb[k] !== undefined) count--
  return count === 0
}

function sameMatrix(a: Matrix, b: Matrix): boolean {
  for (let i = 0; i < 6; i++) if (a[i] !== b[i]) return false
  return true
}

/**
 * The patch that turns `from` into `to`, or `null` when they are the same
 * drawing. Applied to `from` it gives a document whose fingerprint is `to`'s.
 *
 * Order inside the batch is what makes it applicable at all: inserts first (a
 * moved object may be moving into a new group), then moves, then the fields,
 * and removals last — a group that is going may still hold an object that is
 * staying, and removing the group first would take that object with it.
 */
export function diffPayloads(from: TracePayload, to: TracePayload): TracePatch | null {
  const a = from.tree.objects
  const b = to.tree.objects
  const inserted: TraceObject[] = []
  const reparent: { id: string; parentId: string | null; order: string }[] = []
  const transforms: { id: string; transform: Matrix }[] = []
  const domains: { id: string; domain: TraceObject['domain'] }[] = []
  const meta: { id: string; name?: string; flags?: TraceObject['flags']; metadata?: TraceObject['metadata'] }[] = []
  for (const id in b) {
    const next = b[id]
    const prev = a[id]
    if (!prev) {
      inserted.push(next)
      continue
    }
    if (prev === next) continue
    if (prev.parentId !== next.parentId || prev.order !== next.order) reparent.push({ id, parentId: next.parentId, order: next.order })
    if (prev.transform !== next.transform && !sameMatrix(prev.transform, next.transform)) transforms.push({ id, transform: next.transform })
    if (prev.domain !== next.domain && !deepEqual(prev.domain, next.domain)) domains.push({ id, domain: next.domain })
    const m: (typeof meta)[number] = { id }
    if (prev.name !== next.name) m.name = next.name
    if (prev.flags !== next.flags && !deepEqual(prev.flags, next.flags)) m.flags = next.flags
    if (prev.metadata !== next.metadata && !deepEqual(prev.metadata, next.metadata)) m.metadata = next.metadata
    if (Object.keys(m).length > 1) meta.push(m)
  }
  const gone = new Set<string>()
  for (const id in a) if (!b[id]) gone.add(id)
  // only the roots of what goes: a removal takes its subtree, as it was when the step runs
  const removed = [...gone].filter((id) => {
    const parent = a[id].parentId
    return !parent || !gone.has(parent)
  })
  const document: TracePatch[] = []
  if (!deepEqual(from.settings, to.settings)) document.push({ op: 'setSettings', settings: to.settings })
  if (!deepEqual(from.artboards, to.artboards)) document.push({ op: 'setArtboards', artboards: to.artboards })
  if (!deepEqual(from.guides ?? [], to.guides ?? [])) document.push({ op: 'setGuides', guides: to.guides ?? [] })
  if (!deepEqual(from.patterns ?? [], to.patterns ?? [])) document.push({ op: 'setPatterns', patterns: to.patterns ?? [] })
  if (!deepEqual(from.styles ?? [], to.styles ?? [])) document.push({ op: 'setStyles', styles: to.styles ?? [] })
  if (!deepEqual(from.typeStyles ?? EMPTY_TYPE_STYLES, to.typeStyles ?? EMPTY_TYPE_STYLES)) document.push({ op: 'setTypeStyles', typeStyles: to.typeStyles ?? EMPTY_TYPE_STYLES })
  if (!deepEqual(bySymbolId(from), bySymbolId(to))) document.push({ op: 'setSymbols', symbols: to.symbols ?? [] })
  return batch([
    // symbols before objects: an inserted instance may place a symbol that arrives with it
    ...document.filter((p) => p.op === 'setSymbols' || p.op === 'setTypeStyles' || p.op === 'setPatterns' || p.op === 'setStyles'),
    { op: 'insert', objects: inserted },
    { op: 'reparent', entries: reparent },
    { op: 'setTransform', entries: transforms },
    { op: 'setDomain', entries: domains },
    { op: 'setMeta', entries: meta },
    { op: 'remove', ids: removed },
    ...document.filter((p) => !(p.op === 'setSymbols' || p.op === 'setTypeStyles' || p.op === 'setPatterns' || p.op === 'setStyles')),
  ])
}

/** The symbols as a map, so two lists in different orders compare equal. */
function bySymbolId(payload: TracePayload): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const s of payload.symbols ?? []) out[s.id] = s
  return out
}

/**
 * How many objects one drawing adds, removes and changes on the way to
 * another — what a version says changed since the one before it (26.13).
 */
export function changeCounts(from: TracePayload, to: TracePayload): { added: number; removed: number; changed: number } {
  const a = from.tree.objects
  const b = to.tree.objects
  let added = 0
  let changed = 0
  let removed = 0
  for (const id in b) {
    const prev = a[id]
    if (!prev) added++
    else if (prev !== b[id] && !deepEqual(prev, b[id])) changed++
  }
  for (const id in a) if (!b[id]) removed++
  return { added, removed, changed }
}
