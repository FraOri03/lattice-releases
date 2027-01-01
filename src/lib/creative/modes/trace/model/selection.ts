import { effectiveFlags } from '../../../object/tree'
import { anchorCount, segmentCount } from '../geometry/path'
import type { TracePayload } from './types'

/**
 * The selection (26.2) — what is selected, and at what level.
 *
 * A selection holds three things:
 *
 *  - **objects**, selected whole: a path, a group, a layer;
 *  - **parts** of paths, per path: anchors and segments. This is the
 *    sub-object level 26.3's node editing works on, and it is modelled here,
 *    with the transforms that already move it, so 26.3 adds tools rather than
 *    a second selection;
 *  - the **scope** — the group the person has entered by double-clicking it.
 *    Inside a scope a click selects the scope's children instead of the group
 *    itself; outside every scope a click selects a layer's direct children.
 *
 * Both lists can be non-empty at once — a mixed selection, one rectangle
 * selected whole and two anchors of another path — and every transform in
 * `editor/transform.ts` accepts it.
 *
 * ## A value, compared by content
 *
 * A selection is immutable and small, and `sameSelection` compares it by
 * content, so the editor can tell a real change (announce it, record it
 * against the undo step) from a click that selected what was already selected.
 *
 * ## It survives what can be survived
 *
 * Undo, redo and reloading the document all restore a selection through
 * {@link normalizeSelection}: an object that no longer exists is dropped, an
 * anchor index past the end of its (edited) path is dropped, a scope whose
 * group was deleted is left. What remains is always a selection the document
 * can show — never an id pointing at nothing.
 */

export type PartKind = 'anchor' | 'segment'

export interface PartRef {
  kind: PartKind
  subpath: number
  /** Anchor index, or the index of the segment's first anchor. */
  index: number
}

export interface TraceSelection {
  readonly objects: readonly string[]
  readonly parts: Readonly<Record<string, readonly PartRef[]>>
  readonly scope: string | null
}

export const EMPTY_SELECTION: TraceSelection = Object.freeze({ objects: [], parts: {}, scope: null })

export function objectSelection(ids: readonly string[], scope: string | null = null): TraceSelection {
  return { objects: [...new Set(ids)], parts: {}, scope }
}

export function partKey(p: PartRef): string {
  return `${p.kind}:${p.subpath}:${p.index}`
}

function sortParts(parts: readonly PartRef[]): PartRef[] {
  const seen = new Map<string, PartRef>()
  for (const p of parts) seen.set(partKey(p), p)
  return [...seen.values()].sort(
    (a, b) => a.subpath - b.subpath || a.index - b.index || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0),
  )
}

export function isEmptySelection(sel: TraceSelection): boolean {
  return sel.objects.length === 0 && Object.keys(sel.parts).length === 0
}

/** Paths with a sub-object selection, in a stable order. */
export function partOwners(sel: TraceSelection): string[] {
  return Object.keys(sel.parts).sort()
}

/** Every object the selection touches: whole objects, then paths with parts. */
export function touchedObjects(sel: TraceSelection): string[] {
  const out = [...sel.objects]
  for (const id of partOwners(sel)) if (!out.includes(id)) out.push(id)
  return out
}

export function partCount(sel: TraceSelection): number {
  let n = 0
  for (const id of Object.keys(sel.parts)) n += sel.parts[id].length
  return n
}

export function sameSelection(a: TraceSelection, b: TraceSelection): boolean {
  if (a === b) return true
  if (a.scope !== b.scope) return false
  if (a.objects.length !== b.objects.length) return false
  for (let i = 0; i < a.objects.length; i++) if (a.objects[i] !== b.objects[i]) return false
  const ak = Object.keys(a.parts)
  const bk = Object.keys(b.parts)
  if (ak.length !== bk.length) return false
  for (const id of ak) {
    const x = a.parts[id]
    const y = b.parts[id]
    if (!y || x.length !== y.length) return false
    for (let i = 0; i < x.length; i++) if (partKey(x[i]) !== partKey(y[i])) return false
  }
  return true
}

/**
 * Restore a selection against a document: keep what still exists and can be
 * shown, drop the rest. Hidden objects are dropped — there is nothing on the
 * canvas to point at (the runtime's `select` rule); locked ones are kept, so
 * they can be inspected and unlocked (25.4).
 */
export function normalizeSelection(payload: TracePayload, sel: TraceSelection): TraceSelection {
  const objects = payload.tree.objects
  const keep = (id: string) => !!objects[id] && !effectiveFlags(payload.tree, id).hidden
  const whole = sel.objects.filter(keep)
  const wholeSet = new Set(whole)
  const parts: Record<string, PartRef[]> = {}
  for (const id of Object.keys(sel.parts)) {
    if (wholeSet.has(id) || !keep(id)) continue
    const o = objects[id]
    if (o.domain.type !== 'trace.path') continue
    const subpaths = o.domain.geometry.subpaths
    const valid = sel.parts[id].filter((p) => {
      const sp = subpaths[p.subpath]
      if (!sp) return false
      return p.kind === 'anchor' ? p.index >= 0 && p.index < anchorCount(sp) : p.index >= 0 && p.index < segmentCount(sp)
    })
    if (valid.length) parts[id] = sortParts(valid)
  }
  const scopeObject = sel.scope ? objects[sel.scope] : undefined
  const scope = scopeObject && scopeObject.domain.type === 'trace.group' && keep(sel.scope!) ? sel.scope : null
  const next: TraceSelection = { objects: [...new Set(whole)], parts, scope }
  return sameSelection(next, sel) ? sel : next
}

export type CombineMode = 'replace' | 'add' | 'subtract' | 'intersect' | 'toggle'

/**
 * Combine a selection with another, by the modifier conventions of 25.3:
 * shift adds (toggles, for a click), alt subtracts, shift+alt intersects.
 */
export function combineSelections(base: TraceSelection, next: TraceSelection, mode: CombineMode): TraceSelection {
  // the scope is the one the new pick resolved: a click outside the entered
  // group leaves it, even when it adds to what was selected inside
  const scope = next.scope
  if (mode === 'replace') return next
  const baseObjects = new Set(base.objects)
  const nextObjects = new Set(next.objects)
  let objects: string[]
  switch (mode) {
    case 'add':
      objects = [...base.objects, ...next.objects.filter((id) => !baseObjects.has(id))]
      break
    case 'subtract':
      objects = base.objects.filter((id) => !nextObjects.has(id))
      break
    case 'intersect':
      objects = base.objects.filter((id) => nextObjects.has(id))
      break
    case 'toggle':
      objects = [
        ...base.objects.filter((id) => !nextObjects.has(id)),
        ...next.objects.filter((id) => !baseObjects.has(id)),
      ]
      break
  }
  const parts: Record<string, PartRef[]> = {}
  const ids = new Set([...Object.keys(base.parts), ...Object.keys(next.parts)])
  for (const id of ids) {
    const a = base.parts[id] ?? []
    const b = next.parts[id] ?? []
    const bKeys = new Set(b.map(partKey))
    const aKeys = new Set(a.map(partKey))
    let merged: PartRef[]
    switch (mode) {
      case 'add':
        merged = [...a, ...b]
        break
      case 'subtract':
        merged = a.filter((p) => !bKeys.has(partKey(p)))
        break
      case 'intersect':
        merged = a.filter((p) => bKeys.has(partKey(p)))
        break
      case 'toggle':
        merged = [...a.filter((p) => !bKeys.has(partKey(p))), ...b.filter((p) => !aKeys.has(partKey(p)))]
        break
    }
    if (merged.length) parts[id] = sortParts(merged)
  }
  return { objects, parts, scope }
}

/** A selection of parts of one path. */
export function partSelection(pathId: string, parts: readonly PartRef[], scope: string | null = null): TraceSelection {
  return parts.length ? { objects: [], parts: { [pathId]: sortParts(parts) }, scope } : { ...EMPTY_SELECTION, scope }
}

export type SelectionLevel = 'none' | 'object' | 'group' | 'instance' | 'layer' | 'part' | 'mixed'

/**
 * The level a selection is at — what the context bar, the announcement and
 * the overlay each say in their own way, so the level is never carried by
 * colour alone.
 */
export function selectionLevel(payload: TracePayload, sel: TraceSelection): SelectionLevel {
  const hasParts = Object.keys(sel.parts).length > 0
  if (!sel.objects.length) return hasParts ? 'part' : 'none'
  if (hasParts) return 'mixed'
  const kinds = new Set(sel.objects.map((id) => payload.tree.objects[id]?.domain.type))
  if (kinds.size === 1) {
    const [only] = kinds
    if (only === 'trace.group') return 'group'
    // a symbol instance (26.9) is its own level: what it shows is its symbol's
    if (only === 'trace.instance') return 'instance'
    if (only === 'trace.layer') return 'layer'
  }
  if (kinds.has('trace.layer')) return 'mixed'
  return 'object'
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

/**
 * Past this many entries the selection is not written for the next session.
 * Selecting all of a 50,000-path drawing is a real thing to do and a poor
 * thing to write to storage on every change; reopening with nothing selected
 * is the clean way for it to degrade.
 */
export const PERSISTED_SELECTION_LIMIT = 2000

export function serializeSelection(sel: TraceSelection): string | null {
  if (sel.objects.length + partCount(sel) > PERSISTED_SELECTION_LIMIT) return null
  return JSON.stringify({ v: 1, o: sel.objects, p: sel.parts, s: sel.scope })
}

export function parseSelection(raw: string | null | undefined): TraceSelection {
  if (!raw) return EMPTY_SELECTION
  try {
    const value = JSON.parse(raw) as { v?: number; o?: unknown; p?: unknown; s?: unknown }
    if (value?.v !== 1 || !Array.isArray(value.o)) return EMPTY_SELECTION
    const objects = value.o.filter((x): x is string => typeof x === 'string')
    const parts: Record<string, PartRef[]> = {}
    if (value.p && typeof value.p === 'object') {
      for (const [id, list] of Object.entries(value.p as Record<string, unknown>)) {
        if (!Array.isArray(list)) continue
        const valid = list.filter(
          (p): p is PartRef =>
            !!p &&
            typeof p === 'object' &&
            ((p as PartRef).kind === 'anchor' || (p as PartRef).kind === 'segment') &&
            Number.isInteger((p as PartRef).subpath) &&
            Number.isInteger((p as PartRef).index),
        )
        if (valid.length) parts[id] = sortParts(valid)
      }
    }
    return { objects, parts, scope: typeof value.s === 'string' ? value.s : null }
  } catch {
    return EMPTY_SELECTION
  }
}
