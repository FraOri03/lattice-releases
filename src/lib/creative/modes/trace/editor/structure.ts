import { orderBetween } from '../../../object/node'
import { ancestorsOf, childrenOf, effectiveFlags, worldTransform } from '../../../object/tree'
import { compose, IDENTITY, invert, type Matrix } from '../../../object/transform'
import { painted } from '../model/compound'
import { groupObject, LAYER_COLORS, layerObject, layersOf } from '../model/document'
import { batch, subtree, type TracePatch } from '../model/patch'
import { EMPTY_SELECTION, objectSelection, type TraceSelection } from '../model/selection'
import type { OpacityMask, TraceDomain, TraceObject, TracePayload, TraceTree } from '../model/types'
import type { Edit } from './pathOps'
import { transformTargets } from './transform'

/**
 * Document structure (26.7): groups, locking and visibility, stacking order,
 * clipping and opacity masks, layers and sublayers — as patches, each one
 * undoable step, the way every other Trace edit is.
 *
 * ## Structure lives in the shared tree
 *
 * A layer is a `trace.layer` object, a sublayer a layer whose parent is a
 * layer, a group a `trace.group`; order among siblings is the Core's
 * fractional order key (25.4). So a move is a `reparent` — one field on one
 * object — and two people reordering at once converge: the last move of an
 * object wins, two moves to the same gap get the same key and sort by id,
 * nothing is duplicated or dropped (tested in `structure.test.ts`).
 *
 * ## Clipping and masks are groups with a flag
 *
 * A **clipping group**'s topmost child is its clipping path; a **masked
 * group**'s topmost child is the mask artwork. Neither paints: the renderer
 * applies them to the rest (26.7's render graph). Keeping them as ordinary
 * children is what makes "edit contents in place" free — the clipping path is
 * a path, selected, reshaped and restyled with every tool that edits paths —
 * and releasing is removing one flag.
 *
 * ## Locked means not mutable
 *
 * Every operation here leaves locked objects where they are, and the editor's
 * commit refuses a patch that would change one (`touchesLocked`), so the rule
 * holds for edits made anywhere, not only here.
 */

/** The selected objects an operation acts on: unlocked, not layers, none inside another. */
function editableRoots(payload: TracePayload, selection: TraceSelection): string[] {
  const tree = payload.tree
  const ids = transformTargets(payload, selection).filter((id) => {
    const o = tree.objects[id]
    return !!o && o.domain.type !== 'trace.layer' && !!o.parentId && !effectiveFlags(tree, id).locked
  })
  const set = new Set(ids)
  return ids.filter((id) => !ancestorsOf(tree, id).some((a) => set.has(a.id)))
}

/** Every object's position in paint order, bottom first. */
export function paintIndex(tree: TraceTree): Map<string, number> {
  const order = new Map<string, number>()
  let i = 0
  const visit = (parent: string | null) => {
    for (const c of childrenOf(tree, parent)) {
      order.set(c.id, i++)
      visit(c.id)
    }
  }
  visit(null)
  return order
}

/** An order key just above `object` among its siblings. */
export function keyAbove(tree: TraceTree, object: TraceObject): string {
  const siblings = childrenOf(tree, object.parentId)
  const at = siblings.findIndex((s) => s.id === object.id)
  return orderBetween(object.order, siblings[at + 1]?.order ?? null)
}

/**
 * Put `roots` (in paint order) into a new container that takes the topmost's
 * place, each keeping where it is on the page.
 */
export function wrap(payload: TracePayload, roots: string[], container: TraceObject): TracePatch {
  const tree = payload.tree
  const world = worldTransform({ objects: { ...tree.objects, [container.id]: container } }, container.id)
  const inverse = invert(world) ?? IDENTITY
  let key: string | null = null
  const moves = roots.map((id) => {
    key = orderBetween(key, null)
    return { id, parentId: container.id, order: key }
  })
  const transforms = roots.map((id) => ({ id, transform: compose(inverse, worldTransform(tree, id)) as Matrix }))
  return batch([{ op: 'insert', objects: [container] }, { op: 'reparent', entries: moves }, { op: 'setTransform', entries: transforms }])!
}

/** The selected objects an operation acts on, in paint order, bottom first. */
export function sortedRoots(payload: TracePayload, selection: TraceSelection): string[] {
  const roots = editableRoots(payload, selection)
  const order = paintIndex(payload.tree)
  return roots.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
}

/* ------------------------------------------------------------------ */
/* Groups                                                              */
/* ------------------------------------------------------------------ */

/** Group the selection, in the topmost selected object's place. */
export function groupSelection(payload: TracePayload, selection: TraceSelection, name: string): Edit {
  const roots = sortedRoots(payload, selection)
  if (!roots.length) return { patch: null }
  const top = payload.tree.objects[roots[roots.length - 1]]
  const group = groupObject(name, top.parentId!, keyAbove(payload.tree, top))
  return { patch: wrap(payload, roots, group), selection: objectSelection([group.id], selection.scope) }
}

/**
 * Ungroup the selected groups: their children take the group's place, in
 * order, each where it was on the page. A group's own appearance goes with it
 * — as in every editor — and a clipping or masked group releases its clip or
 * mask, which becomes an ordinary object. A compound shape is released with
 * Expand, not here: its children are operands, not artwork.
 */
export function ungroupSelection(payload: TracePayload, selection: TraceSelection): Edit {
  const tree = payload.tree
  const groups = selection.objects
    .map((id) => tree.objects[id])
    // a main component (37.10) is a component, not a group: it is not ungrouped
    .filter((o): o is TraceObject => !!o && o.domain.type === 'trace.group' && !o.domain.boolean && !o.domain.component && !effectiveFlags(tree, o.id).locked)
  if (!groups.length) return { patch: null }
  const moves: { id: string; parentId: string | null; order: string }[] = []
  const transforms: { id: string; transform: Matrix }[] = []
  const released: string[] = []
  for (const g of groups) {
    const siblings = childrenOf(tree, g.parentId)
    const next = siblings[siblings.findIndex((s) => s.id === g.id) + 1]?.order ?? null
    let key = g.order
    for (const child of childrenOf(tree, g.id)) {
      key = orderBetween(key, next)
      moves.push({ id: child.id, parentId: g.parentId, order: key })
      transforms.push({ id: child.id, transform: compose(g.transform, child.transform) as Matrix })
      released.push(child.id)
    }
  }
  return {
    patch: batch([
      moves.length ? { op: 'reparent', entries: moves } : null,
      transforms.length ? { op: 'setTransform', entries: transforms } : null,
      { op: 'remove', ids: groups.map((g) => g.id) },
    ]),
    selection: objectSelection(released, selection.scope),
  }
}

/* ------------------------------------------------------------------ */
/* Locking and visibility                                              */
/* ------------------------------------------------------------------ */

type Flag = 'locked' | 'hidden'

/** Set one flag on objects, leaving those already so alone. */
export function setFlag(payload: TracePayload, ids: readonly string[], flag: Flag, value: boolean): TracePatch | null {
  const entries = ids
    .map((id) => payload.tree.objects[id])
    .filter((o): o is TraceObject => !!o && o.flags[flag] !== value)
    .map((o) => ({ id: o.id, flags: { ...o.flags, [flag]: value } }))
  return entries.length ? { op: 'setMeta', entries } : null
}

/**
 * Lock or hide what is selected — objects, and layers selected as layers.
 * What is locked or hidden cannot stay selected on the canvas, so the
 * selection empties; the Layers panel still reaches it.
 */
export function flagSelection(payload: TracePayload, selection: TraceSelection, flag: Flag): Edit {
  const ids = selection.objects.filter((id) => !!payload.tree.objects[id])
  return { patch: setFlag(payload, ids, flag, true), selection: { ...EMPTY_SELECTION, scope: selection.scope } }
}

/**
 * Unlock (or show) every object in the scope — the whole drawing outside any
 * group — and select them. Layers keep their own lock and visibility: those
 * are switched in the Layers panel, where the state of each is visible.
 */
export function clearFlagInScope(payload: TracePayload, scope: string | null, flag: Flag): Edit {
  const tree = payload.tree
  const pool = scope ? subtree(tree, scope).slice(1) : Object.values(tree.objects)
  const ids = pool.filter((o) => o.domain.type !== 'trace.layer' && o.flags[flag]).map((o) => o.id)
  if (!ids.length) return { patch: null }
  return { patch: setFlag(payload, ids, flag, false), selection: objectSelection(ids, scope) }
}

/* ------------------------------------------------------------------ */
/* Stacking order                                                      */
/* ------------------------------------------------------------------ */

export type ArrangeOp = 'forward' | 'backward' | 'front' | 'back'
export const ARRANGE_OPS: readonly ArrangeOp[] = ['front', 'forward', 'backward', 'back']

/** The topmost child of a clipping or masked group, which must stay on top: it is the clip or the mask. */
export function specialChild(tree: TraceTree, group: TraceObject | undefined): TraceObject | null {
  if (!group || group.domain.type !== 'trace.group' || !(group.domain.clip || group.domain.mask)) return null
  const kids = childrenOf(tree, group.id)
  return kids[kids.length - 1] ?? null
}

/**
 * Bring forward, send backward, to the front, to the back — among siblings,
 * the way every editor stacks. Several selected objects move as they are
 * ordered among themselves; only the moved ones get new keys.
 */
export function arrange(payload: TracePayload, selection: TraceSelection, op: ArrangeOp): Edit {
  const tree = payload.tree
  const ids = selection.objects.filter((id) => tree.objects[id] && !effectiveFlags(tree, id).locked)
  const selected = new Set(ids)
  const byParent = new Map<string | null, string[]>()
  for (const id of ids) {
    const parent = tree.objects[id].parentId
    if (ancestorsOf(tree, id).some((a) => selected.has(a.id))) continue
    byParent.set(parent, [...(byParent.get(parent) ?? []), id])
  }
  const entries: { id: string; parentId: string | null; order: string }[] = []
  for (const parent of byParent.keys()) {
    const special = specialChild(tree, parent ? tree.objects[parent] : undefined)
    const list = childrenOf(tree, parent).filter((c) => c !== special)
    const sel = (o: TraceObject) => selected.has(o.id)
    let next = [...list]
    if (op === 'front') next = [...list.filter((o) => !sel(o)), ...list.filter(sel)]
    else if (op === 'back') next = [...list.filter(sel), ...list.filter((o) => !sel(o))]
    else if (op === 'forward') {
      for (let i = next.length - 2; i >= 0; i--) if (sel(next[i]) && !sel(next[i + 1])) [next[i], next[i + 1]] = [next[i + 1], next[i]]
    } else {
      for (let i = 1; i < next.length; i++) if (sel(next[i]) && !sel(next[i - 1])) [next[i], next[i - 1]] = [next[i - 1], next[i]]
    }
    if (next.every((o, i) => o === list[i])) continue
    // the unselected keep their keys; each selected one gets a key between
    // what now precedes it and the next unselected one
    let prev: string | null = null
    for (let i = 0; i < next.length; i++) {
      const o = next[i]
      if (!sel(o)) {
        prev = o.order
        continue
      }
      let bound: string | null = special?.order ?? null
      for (let j = i + 1; j < next.length; j++) {
        if (!sel(next[j])) {
          bound = next[j].order
          break
        }
      }
      const key = orderBetween(prev, bound)
      entries.push({ id: o.id, parentId: parent, order: key })
      prev = key
    }
  }
  return { patch: entries.length ? { op: 'reparent', entries } : null, selection }
}

/* ------------------------------------------------------------------ */
/* Clipping and opacity masks                                          */
/* ------------------------------------------------------------------ */

/** Why a make-mask command did nothing, for the person who asked. */
export type MaskRefusal = 'needsTwo' | 'clipNotPath'

/**
 * Make a clipping mask: the topmost selected object becomes the clipping
 * path of a new clipping group holding the rest. It must be a path, a
 * compound path or a compound shape — something with an inside.
 */
export function makeClippingMask(payload: TracePayload, selection: TraceSelection, name: string): Edit & { refused?: MaskRefusal } {
  const roots = sortedRoots(payload, selection)
  if (roots.length < 2) return { patch: null, refused: 'needsTwo' }
  const tree = payload.tree
  const top = tree.objects[roots[roots.length - 1]]
  if (!painted(tree, top)) return { patch: null, refused: 'clipNotPath' }
  const group: TraceObject = { ...groupObject(name, top.parentId!, keyAbove(tree, top)), domain: { type: 'trace.group', appearance: null, clip: true } }
  return { patch: wrap(payload, roots, group), selection: objectSelection([group.id], selection.scope) }
}

export const DEFAULT_OPACITY_MASK: OpacityMask = { invert: false, clip: true, linked: true }

/** Make an opacity mask: the topmost selected object's luminance masks the rest. */
export function makeOpacityMask(
  payload: TracePayload,
  selection: TraceSelection,
  name: string,
  mask: OpacityMask = DEFAULT_OPACITY_MASK,
): Edit & { refused?: MaskRefusal } {
  const roots = sortedRoots(payload, selection)
  if (roots.length < 2) return { patch: null, refused: 'needsTwo' }
  const tree = payload.tree
  const top = tree.objects[roots[roots.length - 1]]
  const group: TraceObject = { ...groupObject(name, top.parentId!, keyAbove(tree, top)), domain: { type: 'trace.group', appearance: null, mask: { ...mask } } }
  return { patch: wrap(payload, roots, group), selection: objectSelection([group.id], selection.scope) }
}

/**
 * The clipping or masked groups a release means: those selected, else the
 * one the selection is inside (the entered group, or a selected child's).
 */
export function maskedGroupsFor(payload: TracePayload, selection: TraceSelection, kind: 'clip' | 'mask'): TraceObject[] {
  const tree = payload.tree
  const is = (o: TraceObject | undefined): o is TraceObject => !!o && o.domain.type === 'trace.group' && (kind === 'clip' ? !!o.domain.clip : !!o.domain.mask)
  const direct = selection.objects.map((id) => tree.objects[id]).filter(is)
  if (direct.length) return direct
  const scope = selection.scope ? tree.objects[selection.scope] : undefined
  if (is(scope)) return [scope]
  const parents = selection.objects.map((id) => tree.objects[tree.objects[id]?.parentId ?? ''])
  return [...new Set(parents.filter(is))]
}

/**
 * Release: the group stays a group, and its clipping path or mask artwork is
 * an ordinary object again, drawn with its own appearance.
 */
export function releaseMask(payload: TracePayload, selection: TraceSelection, kind: 'clip' | 'mask'): Edit {
  const tree = payload.tree
  const groups = maskedGroupsFor(payload, selection, kind).filter((g) => !effectiveFlags(tree, g.id).locked)
  if (!groups.length) return { patch: null }
  const entries = groups.map((g) => {
    const d = g.domain as Extract<TraceDomain, { type: 'trace.group' }>
    const { clip, mask, ...rest } = d
    const domain: TraceDomain = kind === 'clip' ? { ...rest, ...(mask ? { mask } : {}) } : { ...rest, ...(clip ? { clip } : {}) }
    return { id: g.id, domain }
  })
  return { patch: { op: 'setDomain', entries }, selection: objectSelection(groups.map((g) => g.id), selection.scope) }
}

/** Change a masked group's options — invert, clip, linked. */
export function setOpacityMask(payload: TracePayload, groupId: string, change: Partial<OpacityMask>): Edit {
  const g = payload.tree.objects[groupId]
  if (!g || g.domain.type !== 'trace.group' || !g.domain.mask || effectiveFlags(payload.tree, groupId).locked) return { patch: null }
  const mask = { ...g.domain.mask, ...change }
  if (mask.invert === g.domain.mask.invert && mask.clip === g.domain.mask.clip && mask.linked === g.domain.mask.linked) return { patch: null }
  return { patch: { op: 'setDomain', entries: [{ id: groupId, domain: { ...g.domain, mask } }] } }
}

/* ------------------------------------------------------------------ */
/* Layers                                                              */
/* ------------------------------------------------------------------ */

function allLayers(tree: TraceTree): TraceObject[] {
  return Object.values(tree.objects).filter((o) => o.domain.type === 'trace.layer')
}

/**
 * A new layer — above `above` among its siblings, or at the top of the
 * drawing — or, with `parentId`, a sublayer at the top of that layer.
 */
export function newLayer(payload: TracePayload, name: string, options: { above?: string | null; parentId?: string | null } = {}): Edit {
  const tree = payload.tree
  const parentId = options.parentId ?? (options.above ? (tree.objects[options.above]?.parentId ?? null) : null)
  if (parentId && tree.objects[parentId]?.domain.type !== 'trace.layer') return { patch: null }
  const siblings = childrenOf(tree, parentId)
  const above = options.above ? tree.objects[options.above] : null
  const key = above && above.parentId === parentId ? keyAbove(tree, above) : orderBetween(siblings[siblings.length - 1]?.order ?? null, null)
  const color = LAYER_COLORS[allLayers(tree).length % LAYER_COLORS.length]
  const layer = layerObject(name, key, color, undefined, parentId)
  return { patch: { op: 'insert', objects: [layer] }, selection: objectSelection([layer.id]) }
}

/** What a layer's options dialog changes. */
export interface LayerOptions {
  name: string
  color: string
  template: boolean
  printable: boolean
  locked: boolean
  hidden: boolean
}

export function layerOptions(payload: TracePayload, id: string): LayerOptions | null {
  const o = payload.tree.objects[id]
  if (!o || o.domain.type !== 'trace.layer') return null
  return { name: o.name, color: o.domain.color, template: o.domain.template, printable: o.domain.printable, locked: o.flags.locked, hidden: o.flags.hidden }
}

/** Set a layer's options in one step. */
export function setLayerOptions(payload: TracePayload, id: string, change: Partial<LayerOptions>): Edit {
  const o = payload.tree.objects[id]
  if (!o || o.domain.type !== 'trace.layer') return { patch: null }
  // a template layer is there to trace over: making one locks it, as every
  // editor does — with the ordinary lock, so every service honours it and a
  // person can still unlock it
  if (change.template && !o.domain.template && change.locked === undefined) change = { ...change, locked: true }
  const d = o.domain
  const domain = {
    ...d,
    ...(change.color !== undefined ? { color: change.color } : {}),
    ...(change.template !== undefined ? { template: change.template } : {}),
    ...(change.printable !== undefined ? { printable: change.printable } : {}),
  }
  const flags = {
    ...o.flags,
    ...(change.locked !== undefined ? { locked: change.locked } : {}),
    ...(change.hidden !== undefined ? { hidden: change.hidden } : {}),
  }
  const name = change.name !== undefined && change.name.trim() ? change.name.trim() : o.name
  const steps: (TracePatch | null)[] = [
    domain.color !== d.color || domain.template !== d.template || domain.printable !== d.printable ? { op: 'setDomain', entries: [{ id, domain }] } : null,
    name !== o.name || flags.locked !== o.flags.locked || flags.hidden !== o.flags.hidden ? { op: 'setMeta', entries: [{ id, name, flags }] } : null,
  ]
  return { patch: batch(steps) }
}

/** Rename any object — a layer, a group, a path. Blank names are refused, not stored. */
export function renameObject(payload: TracePayload, id: string, name: string): Edit {
  const o = payload.tree.objects[id]
  const trimmed = name.trim()
  if (!o || !trimmed || trimmed === o.name) return { patch: null }
  return { patch: { op: 'setMeta', entries: [{ id, name: trimmed }] } }
}

/* ------------------------------------------------------------------ */
/* Moving in the tree — the Layers panel's drag and its keyboard       */
/* ------------------------------------------------------------------ */

export type DropPosition = 'before' | 'after' | 'inside'

/**
 * Where a drop lands, as a parent and a place among its children — or null
 * when it cannot land there. "Before" and "after" are in the panel's order,
 * which is topmost first: *before* a row is above it in the stack.
 */
export function dropTarget(
  payload: TracePayload,
  ids: readonly string[],
  targetId: string,
  position: DropPosition,
): { parentId: string | null; after: string | null; before: string | null } | null {
  const tree = payload.tree
  const target = tree.objects[targetId]
  if (!target || !ids.length) return null
  const moving = ids.map((id) => tree.objects[id]).filter((o): o is TraceObject => !!o)
  if (moving.length !== ids.length) return null
  const container = (o: TraceObject) => o.domain.type === 'trace.layer' || (o.domain.type === 'trace.group')
  let parentId: string | null
  let after: string | null = null
  let before: string | null = null
  if (position === 'inside') {
    if (!container(target)) return null
    parentId = target.id
    // at the top of the container — below its clip or mask, which stays on top
    const special = specialChild(tree, target)
    const kids = childrenOf(tree, target.id).filter((k) => k !== special && !ids.includes(k.id))
    after = kids[kids.length - 1]?.id ?? null
    before = special && !ids.includes(special.id) ? special.id : null
  } else {
    parentId = target.parentId
    const siblings = childrenOf(tree, parentId).filter((s) => !ids.includes(s.id) || s.id === targetId)
    const at = siblings.findIndex((s) => s.id === targetId)
    // the panel lists topmost first: "before" a row is above it — after it in paint order
    if (position === 'before') {
      after = targetId
      before = siblings[at + 1]?.id ?? null
    } else {
      before = targetId
      after = siblings[at - 1]?.id ?? null
    }
    if (ids.includes(targetId)) return null
    // nothing goes above a clipping path or a mask inside its group
    const special = specialChild(tree, parentId ? tree.objects[parentId] : undefined)
    if (special && after === special.id) return null
  }
  const parent = parentId ? tree.objects[parentId] : null
  for (const o of moving) {
    // layers go at the top level or into layers; everything else into a layer or a group
    if (o.domain.type === 'trace.layer' ? parent !== null && parent.domain.type !== 'trace.layer' : parent === null) return null
    if (effectiveFlags(tree, o.id).locked) return null
    if (parentId && (parentId === o.id || ancestorsOf(tree, parentId).some((a) => a.id === o.id))) return null
  }
  if (parentId && effectiveFlags(tree, parentId).locked) return null
  return { parentId, after, before }
}

/**
 * Move objects to a drop target, in their current paint order, each keeping
 * where it is on the page.
 */
export function moveObjects(payload: TracePayload, ids: readonly string[], targetId: string, position: DropPosition): Edit {
  const place = dropTarget(payload, ids, targetId, position)
  if (!place) return { patch: null }
  const tree = payload.tree
  const order = paintIndex(tree)
  const set = new Set(ids)
  const roots = ids.filter((id) => !ancestorsOf(tree, id).some((a) => set.has(a.id))).sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
  const lo = place.after ? tree.objects[place.after].order : null
  const hi = place.before ? tree.objects[place.before].order : null
  const parentWorld = place.parentId ? worldTransform(tree, place.parentId) : IDENTITY
  const inverse = invert(parentWorld) ?? IDENTITY
  let key = lo
  const moves: { id: string; parentId: string | null; order: string }[] = []
  const transforms: { id: string; transform: Matrix }[] = []
  for (const id of roots) {
    key = orderBetween(key, hi)
    moves.push({ id, parentId: place.parentId, order: key })
    if (tree.objects[id].parentId !== place.parentId) transforms.push({ id, transform: compose(inverse, worldTransform(tree, id)) as Matrix })
  }
  return {
    patch: batch([{ op: 'reparent', entries: moves }, transforms.length ? { op: 'setTransform', entries: transforms } : null]),
  }
}

/**
 * One step up or down among siblings, or out of / into a container — the
 * Layers panel's keyboard reorder. Up is towards the top of the stack.
 */
export function nudgeInTree(payload: TracePayload, ids: readonly string[], direction: 'up' | 'down' | 'out' | 'in'): Edit {
  const tree = payload.tree
  const first = tree.objects[ids[0]]
  if (!first) return { patch: null }
  if (direction === 'up' || direction === 'down') {
    const special = specialChild(tree, first.parentId ? tree.objects[first.parentId] : undefined)
    const siblings = childrenOf(tree, first.parentId).filter((s) => s !== special)
    const moving = siblings.filter((s) => ids.includes(s.id))
    if (!moving.length) return { patch: null }
    if (direction === 'up') {
      const top = moving[moving.length - 1]
      const above = siblings[siblings.indexOf(top) + 1]
      return above ? moveObjects(payload, ids, above.id, 'before') : { patch: null }
    }
    const bottom = moving[0]
    const below = siblings[siblings.indexOf(bottom) - 1]
    return below ? moveObjects(payload, ids, below.id, 'after') : { patch: null }
  }
  if (direction === 'out') {
    // out of its container, just above it
    const parent = first.parentId ? tree.objects[first.parentId] : null
    return parent ? moveObjects(payload, ids, parent.id, 'before') : { patch: null }
  }
  // into the container just below it in the stack, at its top
  const siblings = childrenOf(tree, first.parentId)
  const below = siblings[siblings.findIndex((s) => s.id === first.id) - 1]
  return below ? moveObjects(payload, ids, below.id, 'inside') : { patch: null }
}

/** The layers of a drawing, topmost first, with their sublayers — for "move to layer". */
export function layerChoices(payload: TracePayload): { id: string; name: string; depth: number }[] {
  const out: { id: string; name: string; depth: number }[] = []
  const visit = (layers: TraceObject[], depth: number) => {
    for (const l of [...layers].reverse()) {
      out.push({ id: l.id, name: l.name, depth })
      visit(childrenOf(payload.tree, l.id).filter((c) => c.domain.type === 'trace.layer'), depth + 1)
    }
  }
  visit(layersOf(payload.tree), 0)
  return out
}

/* ------------------------------------------------------------------ */
/* The lock guard                                                      */
/* ------------------------------------------------------------------ */

/**
 * Does a patch change a locked object (25.4: locked means not mutable)?
 * Names and flags are not the object's content: unlocking, hiding and
 * renaming a locked object are how a person gets it back, so `setMeta` is
 * allowed, and so is a layer's options (its domain holds nothing else). Everything else — moving, reshaping, restyling, deleting,
 * reparenting it, or putting something into a locked container — is refused.
 */
export function touchesLocked(payload: TracePayload, patch: TracePatch): boolean {
  const tree = payload.tree
  const locked = (id: string | null | undefined) => !!id && !!tree.objects[id] && effectiveFlags(tree, id).locked
  switch (patch.op) {
    case 'insert':
      return patch.objects.some((o) => !tree.objects[o.id] && locked(o.parentId))
    case 'remove':
      return patch.ids.some(locked)
    case 'setTransform':
      return patch.entries.some((e) => locked(e.id))
    case 'setDomain':
      // a layer's domain is its options — colour, template, print — not artwork
      return patch.entries.some((e) => locked(e.id) && tree.objects[e.id]?.domain !== e.domain && tree.objects[e.id]?.domain.type !== 'trace.layer')
    case 'reparent':
      return patch.entries.some((e) => {
        const o = tree.objects[e.id]
        if (!o || (o.parentId === e.parentId && o.order === e.order)) return false
        return locked(e.id) || locked(e.parentId)
      })
    case 'batch':
      return patch.patches.some((p) => touchesLocked(payload, p))
    default:
      return false
  }
}

/** Is this object on the chain from the root to `id`, or `id` itself? — for panels asking "is it inside?". */
export function isWithin(tree: TraceTree, id: string, container: string): boolean {
  return id === container || ancestorsOf(tree, id).some((a) => a.id === container)
}
