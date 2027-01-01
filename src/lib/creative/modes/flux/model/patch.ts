import { insertMany, removeMany, treeFromObjects, updateObjects } from '../../../object/tree.js'
import type { FluxObject, FluxPayload, FluxTree } from './types.js'

/**
 * Flux's patches: what one undo step is.
 *
 * Every one carries both sides, so taking it back is a swap and never a
 * working-out. A ripple that moves four hundred clips is one patch of four
 * hundred objects, and one step.
 */
export type FluxPatch =
  | { op: 'insert'; objects: readonly FluxObject[] }
  | { op: 'remove'; objects: readonly FluxObject[] }
  | { op: 'update'; before: readonly FluxObject[]; after: readonly FluxObject[] }
  | { op: 'batch'; patches: readonly FluxPatch[] }

function put(tree: FluxTree, objects: readonly FluxObject[]): FluxTree {
  // somebody else may have deleted where it went
  const here = objects.filter((o) => tree.objects[o.id] && (o.parentId === null || tree.objects[o.parentId]))
  return updateObjects(tree, here)
}

export function applyFluxPatch(payload: FluxPayload, patch: FluxPatch): FluxPayload {
  switch (patch.op) {
    case 'insert': {
      const { objects } = payload.tree
      const coming = new Set(patch.objects.map((o) => o.id))
      const fresh = patch.objects.filter((o) => !objects[o.id] && (o.parentId === null || objects[o.parentId] || coming.has(o.parentId)))
      return fresh.length ? { ...payload, tree: insertMany(payload.tree, fresh) } : payload
    }
    case 'remove':
      return { ...payload, tree: removeMany(payload.tree, patch.objects.map((o) => o.id)).tree }
    case 'update':
      return { ...payload, tree: put(payload.tree, patch.after) }
    case 'batch':
      return patch.patches.reduce(applyFluxPatch, payload)
  }
}

export function invertFluxPatch(patch: FluxPatch): FluxPatch {
  switch (patch.op) {
    case 'insert':
      return { op: 'remove', objects: patch.objects }
    case 'remove':
      return { op: 'insert', objects: patch.objects }
    case 'update':
      return { op: 'update', before: patch.after, after: patch.before }
    case 'batch':
      return { op: 'batch', patches: [...patch.patches].reverse().map(invertFluxPatch) }
  }
}

export function batch(patches: readonly (FluxPatch | null | undefined)[]): FluxPatch | null {
  const list = patches.filter((p): p is FluxPatch => !!p)
  if (!list.length) return null
  return list.length === 1 ? list[0] : { op: 'batch', patches: list }
}

export const insertPatch = (objects: readonly FluxObject[]): FluxPatch => ({ op: 'insert', objects })

/** What makes one tree of another. Null when they are the same. */
export function patchBetween(from: FluxTree, to: FluxTree): FluxPatch | null {
  if (from === to) return null
  const [gone, come, before, after]: FluxObject[][] = [[], [], [], []]
  for (const [id, o] of Object.entries(from.objects)) {
    const now = to.objects[id]
    if (!now) gone.push(o)
    else if (now !== o) before.push(o), after.push(now)
  }
  for (const [id, o] of Object.entries(to.objects)) if (!from.objects[id]) come.push(o)
  // what comes first, so that what moves into it finds it; what goes last, so that what leaves it has left
  return batch([come.length ? { op: 'insert', objects: come } : null, after.length ? { op: 'update', before, after } : null, gone.length ? { op: 'remove', objects: gone } : null])
}

/** Replace objects, naming what they were. The ones that are as they were, or not here, are left out. */
export function updateIn(tree: FluxTree, after: readonly FluxObject[]): FluxPatch | null {
  const changed = after.filter((o) => tree.objects[o.id] && tree.objects[o.id] !== o)
  return changed.length ? { op: 'update', before: changed.map((o) => tree.objects[o.id]), after: changed } : null
}

const parts = (p: FluxPatch): readonly FluxPatch[] => (p.op === 'batch' ? p.patches : [p])

/** Two patches one after the other as one: a field dragged for a minute is one edit of it. */
export function foldPatches(a: FluxPatch, b: FluxPatch): FluxPatch {
  const out = [...parts(a)]
  for (const q of parts(b)) {
    const last = out[out.length - 1]
    if (last?.op === 'update' && q.op === 'update' && last.after.length === q.after.length && last.after.every((o, i) => o.id === q.after[i].id)) out[out.length - 1] = { op: 'update', before: last.before, after: q.after }
    else out.push(q)
  }
  return batch(out)!
}

export function touchedObjects(patch: FluxPatch, into = new Set<string>()): Set<string> {
  if (patch.op === 'batch') for (const p of patch.patches) touchedObjects(p, into)
  else for (const o of patch.op === 'update' ? patch.after : patch.objects) into.add(o.id)
  return into
}

/** An object is a few hundred bytes whatever it is, and both sides of an edit share what did not change. */
const OBJECT_BYTES = 400
export const patchBytes = (patch: FluxPatch): number => (patch.op === 'batch' ? patch.patches.reduce((n, p) => n + patchBytes(p), 0) : (patch.op === 'update' ? 2 * patch.after.length : patch.objects.length) * OBJECT_BYTES)

export const rebuilt = (objects: Iterable<FluxObject>): FluxTree => treeFromObjects([...objects])
