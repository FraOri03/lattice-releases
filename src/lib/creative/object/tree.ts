import {
  EMPTY_BOUNDS,
  transformRect,
  unionBounds,
  type ObjectBounds,
  type Rect,
} from './bounds.js'
import { firstOrder, orderBetween, type CreativeObject, type DomainPayload } from './node.js'
import { compose, IDENTITY, type Matrix } from './transform.js'

/**
 * The object hierarchy (25.4): a flat map plus a parent pointer and a
 * fractional order key, rather than nested arrays of children.
 *
 * Flat, because every operation the four environments actually perform is
 * addressed by id — select this, transform that, comment on the other,
 * resolve a reference, apply a remote CRDT edit. A nested tree makes each of
 * those a search, and makes concurrent reparenting a structural merge instead
 * of two independent field writes.
 *
 * The invariants held here, and asserted by property tests:
 *
 *  - **no cycles** — an object can never become its own ancestor
 *  - **no orphans** — every `parentId` names an object that exists, or `null`
 *  - **stable sibling order under concurrent insert** — see `orderBetween`
 *  - **bounds propagate up, never down**
 */

export interface CreativeTree<D extends DomainPayload = DomainPayload> {
  /** Every object, by id. */
  objects: Readonly<Record<string, CreativeObject<D>>>
}

export const EMPTY_TREE: CreativeTree = { objects: {} }

/**
 * The child index, memoised per tree **value**.
 *
 * Every operation here returns a new tree object, so a `WeakMap` keyed on the
 * tree is exact: a cached index can never outlive the arrangement it describes,
 * and it is collected with it.
 *
 * This is not an optimisation, it is the difference between the object model
 * working and not working at the 25.7 scale target. Without it `childrenOf` is
 * a scan of every object, `walk` calls it once per node, and a flat document is
 * quadratic: **77 seconds for 20,000 objects**, measured, which puts the
 * 50,000-path vector target at roughly eight minutes for a single traversal.
 *
 * It is exactly the finding 25.7 exists to produce — "define it in 25.4,
 * measure it in 25.7" — and it was produced by writing the scale test rather
 * than by reading the code.
 *
 * ## Shape and contents are indexed separately (26.1)
 *
 * The index holds sibling **ids** — the tree's *shape* — and resolves them to
 * objects lazily, per tree. That split was forced by the first environment to
 * edit at scale: dragging one path replaces one object per frame, and a child
 * index that held objects had to be rebuilt and re-sorted for all 50,000 of
 * them sixty times a second, because every sibling list held a stale reference.
 * An edit that changes no parent and no order key (`updateObjects`) now hands
 * the shape to the new tree unchanged; only the resolution is redone, and only
 * for the lists somebody reads.
 */
type ShapeIndex = Map<string | null, string[]>

const SHAPE_INDEX = new WeakMap<CreativeTree<DomainPayload>, ShapeIndex>()
const RESOLVED = new WeakMap<
  CreativeTree<DomainPayload>,
  Map<string | null, CreativeObject<DomainPayload>[]>
>()

/** Siblings sort by their fractional key, ties broken by id — deterministically. */
function bySiblingOrder(a: CreativeObject<DomainPayload>, b: CreativeObject<DomainPayload>): number {
  return a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : 1
}

function shapeIndex<D extends DomainPayload>(tree: CreativeTree<D>): ShapeIndex {
  const key = tree as CreativeTree<DomainPayload>
  const cached = SHAPE_INDEX.get(key)
  if (cached) return cached
  const groups = new Map<string | null, CreativeObject<DomainPayload>[]>()
  for (const object of Object.values(tree.objects) as CreativeObject<DomainPayload>[]) {
    const siblings = groups.get(object.parentId)
    if (siblings) siblings.push(object)
    else groups.set(object.parentId, [object])
  }
  const index: ShapeIndex = new Map()
  for (const [parentId, siblings] of groups) {
    siblings.sort(bySiblingOrder)
    index.set(
      parentId,
      siblings.map((o) => o.id),
    )
  }
  SHAPE_INDEX.set(key, index)
  return index
}

const NO_IDS: readonly string[] = []

/** The ids of `parentId`'s children in sibling order — the shape alone, no object read (26.14). */
export function childIdsOf<D extends DomainPayload>(tree: CreativeTree<D>, parentId: string | null): readonly string[] {
  return shapeIndex(tree).get(parentId) ?? NO_IDS
}

export function childrenOf<D extends DomainPayload>(
  tree: CreativeTree<D>,
  parentId: string | null,
): CreativeObject<D>[] {
  const key = tree as CreativeTree<DomainPayload>
  let resolved = RESOLVED.get(key)
  if (!resolved) {
    resolved = new Map()
    RESOLVED.set(key, resolved)
  }
  let list = resolved.get(parentId)
  if (!list) {
    const ids = shapeIndex(tree).get(parentId) ?? []
    list = ids.map((id) => tree.objects[id] as CreativeObject<DomainPayload>)
    resolved.set(parentId, list)
  }
  return list as CreativeObject<D>[]
}

/**
 * What made a tree from another (26.14): the tree it was made from, the ids it
 * touched, and whether it changed the shape — an object added or removed, or
 * given a new parent or order key. Whatever was derived from the tree before (a
 * scene index, an expansion, a view already drawn) can then be brought up to
 * date by revisiting those ids rather than the whole document. Weak, like the
 * indexes: it goes with the tree. Recorded by `updateObjects`, `insertMany` and
 * `removeMany`; a tree made any other way is simply not known.
 */
interface Step {
  from: CreativeTree<DomainPayload>
  ids: readonly string[]
  structural: boolean
}

const STEPS = new WeakMap<CreativeTree<DomainPayload>, Step>()

/** How far back {@link changesBetween} follows steps before it gives up. */
const STEP_CHAIN = 32

/** What differs between two trees, as far as the steps that made them say. */
export interface TreeChanges {
  /** Every id a step touched on the way from one to the other: replaced, added or removed. */
  ids: ReadonlySet<string>
  /** Whether a step changed the shape — then some of `ids` are in one tree and not the other, or moved. */
  structural: boolean
}

/**
 * What differs between two trees — when each descends from a common tree
 * through recorded steps, within a few — or `null` when that is not known and
 * the caller has to look at everything. Two previews of one drag, a preview and
 * the document it was made from, a document and its next revision, a shape
 * added or a selection deleted: all answered by the steps themselves, not by
 * comparing fifty thousand objects. An id is listed if any step touched it; the
 * two trees say what became of it.
 */
export function changesBetween<D extends DomainPayload>(a: CreativeTree<D>, b: CreativeTree<D>): TreeChanges | null {
  if (a === b) return { ids: new Set(), structural: false }
  // every tree a descends from, with its place in the chain
  const above = new Map<CreativeTree<DomainPayload>, number>()
  const chainA: CreativeTree<DomainPayload>[] = [a as CreativeTree<DomainPayload>]
  above.set(chainA[0], 0)
  for (let step = STEPS.get(chainA[0]); step && chainA.length <= STEP_CHAIN; step = STEPS.get(step.from)) {
    if (above.has(step.from)) break
    above.set(step.from, chainA.length)
    chainA.push(step.from)
  }
  let common: number | undefined = above.get(b as CreativeTree<DomainPayload>)
  const chainB: CreativeTree<DomainPayload>[] = [b as CreativeTree<DomainPayload>]
  for (let step = STEPS.get(chainB[0]); common === undefined && step && chainB.length <= STEP_CHAIN; step = STEPS.get(step.from)) {
    chainB.push(step.from)
    common = above.get(step.from)
  }
  if (common === undefined) return null
  const ids = new Set<string>()
  let structural = false
  const take = (tree: CreativeTree<DomainPayload>) => {
    const step = STEPS.get(tree)!
    if (step.structural) structural = true
    for (const id of step.ids) ids.add(id)
  }
  for (let i = 0; i < common; i++) take(chainA[i])
  for (let i = 0; i < chainB.length - 1; i++) take(chainB[i])
  return { ids, structural }
}

/**
 * The ids whose objects differ between two trees of one shape — see
 * {@link changesBetween} — or `null` when the shape changed on the way, or the
 * way is not known.
 */
export function changedBetween<D extends DomainPayload>(a: CreativeTree<D>, b: CreativeTree<D>): ReadonlySet<string> | null {
  const changes = changesBetween(a, b)
  return changes && !changes.structural ? changes.ids : null
}

/**
 * The ids of an object map, in the map's own order (26.14) — listed once per
 * map and handed on to every map an update, a batch insert or a batch removal
 * makes from it. A copy made key by key from a list it already has costs a
 * quarter of a spread in Chromium at the 25.7 target — about 14 ms against 53
 * for fifty thousand objects, measured — because listing a large map's keys is
 * most of what spreading it costs. Keyed by the map, so trees that share one
 * (a new tree for new type styles or symbols) share its list.
 */
const KEYS = new WeakMap<object, readonly string[]>()

function keysOf<D extends DomainPayload>(objects: Readonly<Record<string, CreativeObject<D>>>): readonly string[] {
  let keys = KEYS.get(objects)
  if (!keys) {
    const overlay = OVERLAYS.get(objects)
    keys = overlay ? overlayKeys(overlay) : Object.keys(objects)
    KEYS.set(objects, keys)
  }
  return keys
}

/**
 * A map shown, not kept (26.14): an object map that is another one with a few
 * objects replaced, added or taken away, read through rather than copied. A
 * gesture's preview is made sixty times a second from the document and thrown
 * away; at the 25.7 target copying the document's map for each was most of a
 * frame. Read-only (a write throws), never stored, never sent anywhere — the
 * steps a preview is committed with are applied to the document as usual.
 */
interface Overlay {
  base: Readonly<Record<string, CreativeObject<DomainPayload>>>
  changed: ReadonlyMap<string, CreativeObject<DomainPayload>>
  gone: ReadonlySet<string>
}

const OVERLAYS = new WeakMap<object, Overlay>()

/** Past this many replaced, added or removed objects a preview's map is copied after all. */
const OVERLAY_LIMIT = 4096

function overlayKeys(o: Overlay): string[] {
  const base = keysOf(o.base)
  const keys = o.gone.size ? base.filter((id) => !o.gone.has(id)) : [...base]
  for (const id of o.changed.keys()) if (!Object.prototype.hasOwnProperty.call(o.base, id)) keys.push(id)
  return keys
}

/**
 * `source` with `set` in place (replacing or adding) and `drop` taken away, as
 * an overlay — or `null` past the limit, when the caller copies instead.
 */
function overlaid<D extends DomainPayload>(
  source: Readonly<Record<string, CreativeObject<D>>>,
  set: readonly CreativeObject<D>[],
  drop: Iterable<string>,
): Record<string, CreativeObject<D>> | null {
  const parent = OVERLAYS.get(source)
  const base = parent ? parent.base : (source as Readonly<Record<string, CreativeObject<DomainPayload>>>)
  const changed = new Map(parent?.changed)
  const gone = new Set(parent?.gone)
  for (const id of drop) {
    changed.delete(id)
    if (Object.prototype.hasOwnProperty.call(base, id)) gone.add(id)
  }
  for (const object of set) {
    changed.set(object.id, object as CreativeObject<DomainPayload>)
    gone.delete(object.id)
  }
  if (changed.size + gone.size > OVERLAY_LIMIT) return null
  const own = (key: string): CreativeObject<DomainPayload> | undefined =>
    changed.has(key) ? changed.get(key) : !gone.has(key) && Object.prototype.hasOwnProperty.call(base, key) ? base[key] : undefined
  const overlay: Overlay = { base, changed, gone }
  const refuse = () => {
    throw new TypeError('a preview of a creative tree is read-only')
  }
  const record: Record<string, CreativeObject<D>> = new Proxy(Object.create(null) as Record<string, CreativeObject<D>>, {
    get: (_target, key) => (typeof key === 'string' ? (own(key) as CreativeObject<D> | undefined) : undefined),
    has: (_target, key) => typeof key === 'string' && own(key) !== undefined,
    ownKeys: (): string[] => [...keysOf(record)],
    getOwnPropertyDescriptor: (_target, key) => {
      const value = typeof key === 'string' ? own(key) : undefined
      return value === undefined ? undefined : { value, writable: false, enumerable: true, configurable: true }
    },
    set: refuse,
    deleteProperty: refuse,
    defineProperty: refuse,
  })
  OVERLAYS.set(record, overlay)
  return record
}

/** A copy of an object map holding exactly `keys`, in that order, recorded as its list. */
function copyObjects<D extends DomainPayload>(
  source: Readonly<Record<string, CreativeObject<D>>>,
  keys: readonly string[],
): Record<string, CreativeObject<D>> {
  const out: Record<string, CreativeObject<D>> = {}
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]
    out[k] = source[k]
  }
  KEYS.set(out, keys)
  return out
}

/**
 * Replace objects in place of themselves. When none of them changes its parent
 * or its order key — a move, a recolour, an anchor drag — the new tree shares
 * the old one's shape index, which is what keeps an edit at the 25.7 scale
 * target from re-sorting the whole document (see the index comment above), and
 * records what it replaced (see {@link changesBetween}).
 * An object that is not in the tree is ignored: it was removed by the time the
 * update arrived, which under concurrency is ordinary.
 */
export function updateObjects<D extends DomainPayload>(
  tree: CreativeTree<D>,
  updated: readonly CreativeObject<D>[],
  options: { preview?: boolean } = {},
): CreativeTree<D> {
  if (!updated.length) return tree
  let sameShape = true
  const ids: string[] = []
  const present: CreativeObject<D>[] = []
  for (const object of updated) {
    const previous = tree.objects[object.id]
    if (!previous) continue
    if (previous.parentId !== object.parentId || previous.order !== object.order) sameShape = false
    present.push(object)
    ids.push(object.id)
  }
  // a preview reads through the document's map; anything else is a copy of it,
  // the same ids in the same order, made from the list the map already has
  let objects = options.preview ? overlaid(tree.objects, present, []) : null
  if (!objects) {
    objects = copyObjects(tree.objects, keysOf(tree.objects))
    for (const object of present) objects[object.id] = object
  }
  const next: CreativeTree<D> = { objects }
  const key = next as CreativeTree<DomainPayload>
  const shape = SHAPE_INDEX.get(tree as CreativeTree<DomainPayload>)
  if (sameShape && shape) SHAPE_INDEX.set(key, shape)
  STEPS.set(key, { from: tree as CreativeTree<DomainPayload>, ids, structural: !sameShape })
  return next
}

export function ancestorsOf<D extends DomainPayload>(
  tree: CreativeTree<D>,
  id: string,
): CreativeObject<D>[] {
  const chain: CreativeObject<D>[] = []
  const seen = new Set<string>()
  let cur = tree.objects[id]?.parentId ?? null
  while (cur) {
    if (seen.has(cur)) break // a cycle that somehow got in stops the walk
    seen.add(cur)
    const parent = tree.objects[cur]
    if (!parent) break
    chain.push(parent)
    cur = parent.parentId
  }
  return chain.reverse()
}

/** Depth-first, in paint order (siblings by `order`, parents before children). */
export function walk<D extends DomainPayload>(
  tree: CreativeTree<D>,
  visit: (o: CreativeObject<D>, depth: number) => void,
  parentId: string | null = null,
  depth = 0,
): void {
  for (const child of childrenOf(tree, parentId)) {
    visit(child, depth)
    walk(tree, visit, child.id, depth + 1)
  }
}

/** Would making `parentId` the parent of `id` create a cycle? */
export function wouldCycle<D extends DomainPayload>(
  tree: CreativeTree<D>,
  id: string,
  parentId: string | null,
): boolean {
  let cur = parentId
  const seen = new Set<string>()
  while (cur) {
    if (cur === id) return true
    if (seen.has(cur)) return true
    seen.add(cur)
    cur = tree.objects[cur]?.parentId ?? null
  }
  return false
}

export class HierarchyViolation extends Error {}

export function insert<D extends DomainPayload>(
  tree: CreativeTree<D>,
  object: CreativeObject<D>,
): CreativeTree<D> {
  if (tree.objects[object.id]) {
    throw new HierarchyViolation(`object ${object.id} is already in the tree`)
  }
  if (object.parentId && !tree.objects[object.parentId]) {
    throw new HierarchyViolation(`object ${object.id} names a parent that is not here`)
  }
  return { objects: { ...tree.objects, [object.id]: object } }
}

/**
 * Insert many objects at once — parents may be among them, in any order.
 *
 * `insert` copies the object map, which is right for one edit and quadratic for
 * ten thousand: opening a document or pasting a large selection through it
 * copies the map once per object. This copies it once, then holds the batch to
 * the same invariants `insert` does — no duplicate, no missing parent, no
 * cycle — checked across the whole batch rather than one object at a time.
 */
export function insertMany<D extends DomainPayload>(
  tree: CreativeTree<D>,
  objects: readonly CreativeObject<D>[],
  options: { preview?: boolean } = {},
): CreativeTree<D> {
  if (!objects.length) return tree
  const added: string[] = []
  const seen = new Set<string>()
  for (const object of objects) {
    if (tree.objects[object.id] || seen.has(object.id)) throw new HierarchyViolation(`object ${object.id} is already in the tree`)
    seen.add(object.id)
    added.push(object.id)
  }
  let next = options.preview ? overlaid(tree.objects, objects, []) : null
  if (!next) {
    const keys = keysOf(tree.objects)
    next = copyObjects(tree.objects, keys)
    for (const object of objects) next[object.id] = object
    KEYS.set(next, keys.concat(added))
  }
  for (const object of objects) {
    if (object.parentId && !next[object.parentId]) {
      throw new HierarchyViolation(`object ${object.id} names a parent that is not here`)
    }
  }
  // a cycle can only pass through the batch, so only the batch is walked
  const settled = new Set<string>()
  for (const object of objects) {
    const path = new Set<string>()
    let cur: string | null = object.id
    while (cur && !settled.has(cur)) {
      if (path.has(cur)) throw new HierarchyViolation(`${cur} would become a descendant of itself`)
      path.add(cur)
      cur = next[cur]?.parentId ?? null
    }
    for (const id of path) settled.add(id)
  }
  const result: CreativeTree<D> = { objects: next }
  const key = result as CreativeTree<DomainPayload>
  STEPS.set(key, { from: tree as CreativeTree<DomainPayload>, ids: added, structural: true })
  // the shape index, carried over with the new ids filed among their siblings
  // (26.14): drawing one shape into a layer of fifty thousand need not sort them again
  const shape = SHAPE_INDEX.get(tree as CreativeTree<DomainPayload>)
  if (shape) {
    const index: ShapeIndex = new Map(shape)
    const byParent = new Map<string | null, CreativeObject<D>[]>()
    for (const object of objects) {
      const list = byParent.get(object.parentId)
      if (list) list.push(object)
      else byParent.set(object.parentId, [object])
    }
    for (const [parentId, arriving] of byParent) {
      const existing = shape.get(parentId) ?? []
      if (arriving.length > 32) {
        const all = [...existing.map((id) => next[id]), ...arriving] as CreativeObject<DomainPayload>[]
        index.set(parentId, all.sort(bySiblingOrder).map((o) => o.id))
        continue
      }
      const ids = [...existing]
      for (const object of arriving) {
        let lo = 0
        let hi = ids.length
        while (lo < hi) {
          const mid = (lo + hi) >>> 1
          if (bySiblingOrder(next[ids[mid]] as CreativeObject<DomainPayload>, object as CreativeObject<DomainPayload>) < 0) lo = mid + 1
          else hi = mid
        }
        ids.splice(lo, 0, object.id)
      }
      index.set(parentId, ids)
    }
    SHAPE_INDEX.set(key, index)
  }
  return result
}

/** A whole tree from a flat list, validated once. See {@link insertMany}. */
export function treeFromObjects<D extends DomainPayload>(
  objects: readonly CreativeObject<D>[],
): CreativeTree<D> {
  return insertMany({ objects: {} } as CreativeTree<D>, objects)
}

/**
 * Move `id` under `parentId`, between the two named siblings.
 *
 * Refuses a cycle rather than producing one: a group dragged into its own
 * child is a gesture a person can make with a mouse, and the honest answer is
 * to decline it, not to render a tree that stack-overflows the next time
 * anything walks it.
 */
export function reparent<D extends DomainPayload>(
  tree: CreativeTree<D>,
  id: string,
  parentId: string | null,
  between: { after?: string | null; before?: string | null } = {},
): CreativeTree<D> {
  const object = tree.objects[id]
  if (!object) throw new HierarchyViolation(`no such object: ${id}`)
  if (parentId && !tree.objects[parentId]) {
    throw new HierarchyViolation(`no such parent: ${parentId}`)
  }
  if (wouldCycle(tree, id, parentId)) {
    throw new HierarchyViolation(`${id} cannot become a descendant of itself`)
  }
  const after = between.after ? (tree.objects[between.after]?.order ?? null) : null
  const before = between.before ? (tree.objects[between.before]?.order ?? null) : null
  const order =
    after === null && before === null
      ? nextOrderIn(tree, parentId)
      : orderBetween(after, before)
  return { objects: { ...tree.objects, [id]: { ...object, parentId, order } } }
}

/** A key that sorts after every current child of `parentId`. */
export function nextOrderIn<D extends DomainPayload>(
  tree: CreativeTree<D>,
  parentId: string | null,
): string {
  const siblings = childrenOf(tree, parentId)
  const last = siblings.length ? siblings[siblings.length - 1].order : null
  return last === null ? firstOrder() : orderBetween(last, null)
}

/** Remove an object and everything under it. Returns the removed ids. */
export function remove<D extends DomainPayload>(
  tree: CreativeTree<D>,
  id: string,
): { tree: CreativeTree<D>; removed: string[] } {
  if (!tree.objects[id]) return { tree, removed: [] }
  const removed: string[] = []
  const collect = (target: string) => {
    removed.push(target)
    for (const child of childrenOf(tree, target)) collect(child.id)
  }
  collect(id)
  const objects = { ...tree.objects }
  for (const r of removed) delete objects[r]
  return { tree: { objects }, removed }
}

/**
 * Remove several objects and everything under them, copying the map once —
 * the bulk counterpart of {@link remove}, for the same reason `insertMany`
 * exists: deleting a large selection one `remove` at a time rebuilds the child
 * index and copies the document once per object.
 */
export function removeMany<D extends DomainPayload>(
  tree: CreativeTree<D>,
  ids: readonly string[],
  options: { preview?: boolean } = {},
): { tree: CreativeTree<D>; removed: string[] } {
  const removed = new Set<string>()
  const stack = ids.filter((id) => !!tree.objects[id])
  while (stack.length) {
    const id = stack.pop() as string
    if (removed.has(id)) continue
    removed.add(id)
    for (const child of childrenOf(tree, id)) stack.push(child.id)
  }
  if (!removed.size) return { tree, removed: [] }
  const objects =
    (options.preview ? overlaid(tree.objects, [], removed) : null) ?? copyObjects(tree.objects, keysOf(tree.objects).filter((id) => !removed.has(id)))
  const result: CreativeTree<D> = { objects }
  const key = result as CreativeTree<DomainPayload>
  const gone = [...removed]
  STEPS.set(key, { from: tree as CreativeTree<DomainPayload>, ids: gone, structural: true })
  // the shape index, carried over without the removed ids (26.14)
  const shape = SHAPE_INDEX.get(tree as CreativeTree<DomainPayload>)
  if (shape) {
    const index: ShapeIndex = new Map(shape)
    const parents = new Set<string | null>()
    for (const id of gone) {
      index.delete(id)
      const parentId = tree.objects[id].parentId
      if (!removed.has(parentId as string)) parents.add(parentId)
    }
    for (const parentId of parents) index.set(parentId, (shape.get(parentId) ?? []).filter((id) => !removed.has(id)))
    SHAPE_INDEX.set(key, index)
  }
  return { tree: result, removed: gone }
}

/** The transform from an object local space into document space. */
export function worldTransform<D extends DomainPayload>(
  tree: CreativeTree<D>,
  id: string,
): Matrix {
  const object = tree.objects[id]
  if (!object) return IDENTITY
  let m: Matrix = IDENTITY
  for (const ancestor of ancestorsOf(tree, id)) m = compose(m, ancestor.transform)
  return compose(m, object.transform)
}

/**
 * Bounds of a subtree in the coordinate space of `id` parent, given a way to
 * measure a leaf.
 *
 * The measurer is supplied by the mode because measuring is the one thing here
 * that is genuinely domain knowledge — a path bounding box, a tile extent, a
 * text frame, a clip duration projected onto a track. Everything above it,
 * including the union and the propagation, is shared.
 */
export function subtreeBounds<D extends DomainPayload>(
  tree: CreativeTree<D>,
  id: string,
  measure: (o: CreativeObject<D>) => ObjectBounds,
): ObjectBounds {
  const object = tree.objects[id]
  if (!object || object.flags.hidden) return EMPTY_BOUNDS
  const own = measure(object)
  let acc: ObjectBounds = own
  for (const child of childrenOf(tree, id)) {
    const childBounds = subtreeBounds(tree, child.id, measure)
    acc = unionBounds(acc, {
      geometric: transformRect(child.transform, childBounds.geometric),
      rendered: transformRect(child.transform, childBounds.rendered),
    })
  }
  return acc
}

/**
 * The ancestors whose cached bounds a change to `id` invalidates — up, never
 * down. Returned innermost-first so a caller can stop early once it reaches
 * a node whose box did not actually move.
 */
export function invalidationChain<D extends DomainPayload>(
  tree: CreativeTree<D>,
  id: string,
): string[] {
  return ancestorsOf(tree, id)
    .map((o) => o.id)
    .reverse()
}

/**
 * Effective flags: a hidden group hides its children, a locked group locks
 * them, and an ancestor excluded from export excludes them.
 *
 * Inheritance is one-way. A child cannot un-hide itself inside a hidden
 * parent, because the alternative — a visible child of a hidden group — is a
 * layer panel that shows an eye icon next to something nobody can see. Every
 * service (hit-testing, selection, export, snapping) reads *this*, not the
 * stored flag, which is what makes the flags mean the same thing in all four
 * environments.
 */
export function effectiveFlags<D extends DomainPayload>(
  tree: CreativeTree<D>,
  id: string,
): { hidden: boolean; locked: boolean; excludeFromExport: boolean; hitTestable: boolean } {
  const object = tree.objects[id]
  if (!object) {
    return { hidden: true, locked: true, excludeFromExport: true, hitTestable: false }
  }
  const chain = [...ancestorsOf(tree, id), object]
  return {
    hidden: chain.some((o) => o.flags.hidden),
    locked: chain.some((o) => o.flags.locked),
    excludeFromExport: chain.some((o) => o.flags.excludeFromExport || o.flags.hidden),
    hitTestable: chain.every((o) => o.flags.hitTestable) && !chain.some((o) => o.flags.hidden),
  }
}

/** The objects a pointer at a document-space point may pick, topmost first. */
export function hitTest<D extends DomainPayload>(
  tree: CreativeTree<D>,
  point: { x: number; y: number },
  measure: (o: CreativeObject<D>) => ObjectBounds,
): string[] {
  const hits: string[] = []
  walk(tree, (o) => {
    if (!effectiveFlags(tree, o.id).hitTestable) return
    const box: Rect = transformRect(worldTransform(tree, o.id), measure(o).geometric)
    if (
      point.x >= box.x &&
      point.y >= box.y &&
      point.x <= box.x + box.width &&
      point.y <= box.y + box.height
    ) {
      hits.push(o.id)
    }
  })
  return hits.reverse()
}
