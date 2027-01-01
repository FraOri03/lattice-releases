import { fontsEpoch, textShapeIn } from './text'
import { expandTree, symbolsEpoch, type Expansion } from './symbols'
import { EMPTY_RECT, inflate, union, type Rect } from '../../../object/bounds'
import { changesBetween, childIdsOf, childrenOf, type TreeChanges } from '../../../object/tree'
import { compose, IDENTITY, type Matrix } from '../../../object/transform'
import { geometryBounds } from '../geometry/path'
import { appearanceReach, appearanceReachFor, geometryStrokeReach, paints, strokeReach } from './appearance'
import {
  expandByRaster,
  geometricEffects,
  hasGeometricEffects,
  itemGeometry,
  NO_SCOPES,
  rasterEffects,
  scopesBelow,
  type EffectScope,
} from './effects'
import type { RasterEffect } from './types'

/** Does `m` preserve angles — rotation, uniform scale, reflection, translation? */
export function isSimilarity(m: Matrix): boolean {
  const [a, b, c, d] = m
  const sx = a * a + b * b
  const sy = c * c + d * d
  const tol = 1e-9 * Math.max(1, sx, sy)
  return Math.abs(a * c + b * d) <= tol && Math.abs(sx - sy) <= tol
}
import { SpatialGrid } from './spatialGrid'
import { isCompoundShape, painted } from './compound'
import type { TraceObject, TracePayload, TraceTree } from './types'

/**
 * The scene index (26.1): everything about a document that is derived rather
 * than stored — world transforms, effective flags, paint order, bounds and a
 * spatial index — computed once per document revision and shared by the
 * renderer, hit testing, selection and snapping.
 *
 * ## Incremental by identity
 *
 * The payload is immutable: an edit replaces the objects it touches and keeps
 * every other object *identical*. So an index built from the previous one
 * reuses an entry whenever its object and its parent's world transform are the
 * same values as last time, and only recomputes bounds for what changed. At
 * 50,000 paths that is the difference between re-measuring every curve on every
 * frame of a drag and re-measuring one.
 *
 * The spatial grid is handed from one index to the next and updated in place
 * with the differences. The previous index is retired when that happens —
 * querying it afterwards is a programming error and throws — because two
 * indexes sharing one mutable grid would otherwise disagree silently.
 *
 * ## Bounds, both kinds
 *
 * `geometric` is the tight box of the curves in world space: selection,
 * snapping and alignment read it. `rendered` is conservative — the geometric
 * box grown by the furthest any stroke can reach — and culling and damage
 * read it. Exact visual bounds come from the tessellated stroke in
 * `render/bounds.ts`, where the cost is worth paying.
 *
 * ## Built over the expanded tree (26.9)
 *
 * `tree` is the document with every symbol instance's content in it
 * (`symbols.ts`): the content is drawn, measured, indexed and picked like any
 * object, under ids that name their instance. An instance's box is its
 * content's, as a group's is its children's.
 */

export interface SceneEntry {
  object: TraceObject
  parentWorld: Matrix
  world: Matrix
  depth: number
  /** Position in paint order: parents before children, siblings by order. */
  index: number
  hidden: boolean
  locked: boolean
  hitTestable: boolean
  excludeFromExport: boolean
  /**
   * A child of a compound shape (26.4): it paints nothing of its own — the
   * shape paints the combination — and so is not in the spatial grid, though
   * it can still be selected and edited.
   */
  operand: boolean
  geometric: Rect
  rendered: Rect
  /**
   * The geometric effects of the groups above (26.6), innermost first — what
   * the renderer applies after the object's own, in each group's space.
   */
  scopes: readonly EffectScope[]
  /** The raster effects of the groups above (26.6), which widen what it can paint (26.14: kept to revisit it alone). */
  raster: readonly RasterEffect[]
}

function sameMatrix(a: Matrix, b: Matrix): boolean {
  return (
    a === b ||
    (a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3] && a[4] === b[4] && a[5] === b[5])
  )
}

function unionKeep(a: Rect, b: Rect, aSet: boolean): Rect {
  if (!aSet) return b
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  }
}

/**
 * Own bounds of a painting object in world space, before any children are
 * added: a path's, or a compound shape's result's.
 */
function leafBounds(
  tree: TraceTree,
  object: TraceObject,
  world: Matrix,
  scopes: readonly EffectScope[] = NO_SCOPES,
  inheritedRaster: readonly RasterEffect[] = [],
): { geometric: Rect; rendered: Rect; has: boolean } {
  if (object.domain.type === 'trace.image') {
    // an image is its rectangle (26.12); its raster effects spread past it
    const d = object.domain
    const geometric = transformRect({ x: 0, y: 0, width: d.width, height: d.height }, world)
    return { geometric, rendered: expandByRaster(expandByRaster(geometric, rasterEffects(d.appearance.effects)), inheritedRaster), has: true }
  }
  const text = object.domain.type === 'trace.text' ? textShapeIn(tree, object.domain) : null
  const p = object.domain.type === 'trace.path' || object.domain.type === 'trace.text' || isCompoundShape(object) ? painted(tree, object) : null
  if (text && p) {
    // a text's box is its frame or its lines (26.8) — what the person placed —
    // and what it draws is its glyphs, which a stroke or an effect can widen
    if (text.box === EMPTY_RECT) return { geometric: EMPTY_RECT, rendered: EMPTY_RECT, has: false }
    const geometric = transformRect(text.box, world)
    if (!p.geometry.subpaths.length) return { geometric, rendered: geometric, has: true }
    const app = p.appearance
    const effects = hasGeometricEffects(app, scopes) || inheritedRaster.length || rasterEffects(app.effects).length || app.items.some((i) => rasterEffects(i.effects).length)
    if (!effects) {
      // the ink's box, grown by what the strokes reach: no curve of thousands
      // of outlines is measured on a keystroke
      const reach = appearanceReach(app) * Math.max(Math.hypot(world[0], world[1]), Math.hypot(world[2], world[3]))
      const ink = transformRect(text.ink, world)
      return { geometric, rendered: union(geometric, reach > 0 ? inflate(ink, reach) : ink), has: true }
    }
    const inner = leafBounds(tree, { ...object, domain: { type: 'trace.path', geometry: p.geometry, fillRule: 'nonzero', appearance: p.appearance } } as TraceObject, world, scopes, inheritedRaster)
    return { geometric, rendered: union(geometric, inner.rendered), has: true }
  }
  if (p) {
    if (!p.geometry.subpaths.length) return { geometric: EMPTY_RECT, rendered: EMPTY_RECT, has: false }
    const geometric = geometryBounds(p.geometry, world)
    const app = p.appearance
    const ownRaster = [...rasterEffects(app.effects), ...app.items.flatMap((i) => rasterEffects(i.effects))]
    if (hasGeometricEffects(app, scopes) || ownRaster.length || inheritedRaster.length) {
      // effects move the outline and spread past it (26.6): the rendered box is
      // what each item draws, through its effects, plus what the raster ones reach
      let rendered: Rect = EMPTY_RECT
      let any = false
      for (const item of app.items) {
        if (!paints(item)) continue
        const g = itemGeometry({ geometry: p.geometry, fillRule: p.fillRule, world }, app, item, scopes)
        if (!g.geometry.subpaths.length) continue
        let b = geometryBounds(g.geometry, g.world)
        const reach =
          item.kind === 'stroke'
            ? isSimilarity(g.world)
              ? geometryStrokeReach(g.geometry, item.stroke) * Math.sqrt(Math.abs(g.world[0] * g.world[3] - g.world[1] * g.world[2]))
              : strokeReach(item.stroke) * Math.max(Math.hypot(g.world[0], g.world[1]), Math.hypot(g.world[2], g.world[3]))
            : g.scribble
              ? g.scribble.width / 2
              : 0
        if (reach > 0) b = inflate(b, reach)
        b = expandByRaster(b, rasterEffects(item.effects))
        rendered = unionKeep(rendered, b, any)
        any = true
      }
      if (!any) rendered = geometric
      rendered = expandByRaster(expandByRaster(rendered, rasterEffects(app.effects)), inheritedRaster)
      return { geometric, rendered, has: true }
    }
    // corner angles survive a similarity; a shear or a non-uniform scale can
    // sharpen a corner, so there the conservative reach is the honest one
    const reach = isSimilarity(world) ? appearanceReachFor(p.appearance, p.geometry) : appearanceReach(p.appearance)
    return { geometric, rendered: reach > 0 ? inflate(geometric, reach) : geometric, has: true }
  }
  return { geometric: EMPTY_RECT, rendered: EMPTY_RECT, has: false }
}

const INDEX_OF = new WeakMap<TraceTree, SceneIndex>()

const NO_RASTER: readonly RasterEffect[] = []

/** What a parent hands its children. */
interface Inherited {
  hidden: boolean
  locked: boolean
  hitTestable: boolean
  exclude: boolean
  operand: boolean
}

const ROOT: Inherited = { hidden: false, locked: false, hitTestable: true, exclude: false, operand: false }

const NOTHING = { geometric: EMPTY_RECT, rendered: EMPTY_RECT, has: false }

/** How a node's children count towards its box, read off the node itself. */
interface Structure {
  compound: boolean
  /** The child that paints nothing of its own: a clipping group's clipping path, a masked group's mask. */
  special: string | null
  clipping: boolean
  /** The group's own raster effects, which widen every child's box. */
  groupRaster: readonly RasterEffect[]
}

/**
 * What changed between two revisions of an index, in document space (26.14):
 * every box an object revisited was drawn in, before and after. A view drawn
 * from the revision `from` is brought up to date by redrawing these places —
 * an object's `rendered` box holds everything it can paint, its effects
 * included, so outside them nothing it draws can have changed.
 */
interface Damage {
  from: number
  rects: readonly Rect[]
  prev: Damage | null
  depth: number
}

/** Past this many touched ids, an index is built in full rather than revisited. */
const REVISIT_LIMIT = 20_000

/** Every id in paint order — parents before children, siblings by order — read off the shape index alone. */
function paintOrder(tree: TraceTree): string[] {
  const out: string[] = []
  const walk = (parentId: string | null) => {
    for (const id of childIdsOf(tree, parentId)) {
      out.push(id)
      walk(id)
    }
  }
  walk(null)
  return out
}

/**
 * The paint order after a change of shape, and the first place it differs
 * (26.14). What was deleted is filtered out; what was drawn on top of
 * everything — the usual place for a new path, on the top layer — is appended
 * after the last thing drawn. Anything else (a move, a path drawn under
 * others) walks the order again from the child index.
 */
function orderAfter(previous: SceneIndex, tree: TraceTree, changes: TreeChanges): { order: string[]; from: number } {
  const was = previous.tree.objects
  const objects = tree.objects
  const gone = new Set<string>()
  const arrived: string[] = []
  for (const id of changes.ids) {
    const o = objects[id]
    const p = was[id]
    if (o && p) {
      if (o.parentId !== p.parentId || o.order !== p.order) return { order: paintOrder(tree), from: 0 }
    } else if (o) {
      // a root of what arrived: its parent was already there
      if (!o.parentId || was[o.parentId]) arrived.push(id)
    } else if (p) gone.add(id)
  }
  let order = previous.order
  let from = order.length
  if (gone.size) {
    for (const id of gone) from = Math.min(from, previous.entries.get(id)?.index ?? from)
    order = order.filter((id) => !gone.has(id))
  }
  if (!arrived.length) return { order, from }
  if (order === previous.order) order = [...order]
  const start = order.length
  const lastDescendant = (id: string): string => {
    for (let kids = childIdsOf(tree, id); kids.length; kids = childIdsOf(tree, id)) id = kids[kids.length - 1]
    return id
  }
  const subtree = (id: string) => {
    order.push(id)
    for (const child of childIdsOf(tree, id)) subtree(child)
  }
  const pending = new Set(arrived)
  while (pending.size) {
    let appended = false
    for (const id of pending) {
      // drawn right after the last thing drawn: its previous sibling's last descendant, or its parent
      const parentId = objects[id].parentId
      const siblings = childIdsOf(tree, parentId)
      const at = siblings.indexOf(id)
      const before = at > 0 ? lastDescendant(siblings[at - 1]) : parentId
      if (before !== (order.length ? order[order.length - 1] : null)) continue
      subtree(id)
      pending.delete(id)
      appended = true
    }
    if (!appended) return { order: paintOrder(tree), from: 0 }
  }
  return { order, from: Math.min(from, start) }
}

/** How many revisions back damage is kept: a view older than that is drawn again whole. */
const DAMAGE_DEPTH = 32
/** Past this many boxes, one revision's damage is kept as their union. */
const DAMAGE_RECTS = 256

let serials = 0

export class SceneIndex {
  /** The fonts epoch this index's text boxes were measured at (26.8). */
  readonly fontsEpoch = fontsEpoch()
  /** The project symbol library's epoch this index's instances were expanded at (26.9). */
  readonly symbolsEpoch = symbolsEpoch()
  /** This revision of the index, for asking what changed since another (26.14). */
  readonly serial = ++serials
  private damage: Damage | null = null
  private retired = false

  private constructor(
    /** The expanded tree: the document's objects and its instances' content. */
    readonly tree: TraceTree,
    readonly grid: SpatialGrid,
    readonly expansion: Expansion,
    readonly entries: Map<string, SceneEntry> = new Map(),
    /** Every object id, in paint order. */
    readonly order: string[] = [],
  ) {}

  /** The document's own tree, as stored. */
  get stored(): TraceTree {
    return this.expansion.stored
  }

  /**
   * The index for `tree`, built from `previous` when one is given. Memoised per
   * tree value, so every consumer of one revision shares one index.
   *
   * ## Revisiting what changed (26.14)
   *
   * When the steps that made the tree from the previous one's are known
   * (`changesBetween` — a move, a recolour, an anchor dragged, a shape drawn,
   * a selection deleted or moved to another group, a collaborator's edit of
   * any of those), no entry outside the touched objects' subtrees and the
   * boxes above them can have changed. The index then takes the previous one's
   * entries over and revisits only those — an edit at the 25.7 target costs
   * what it touched, not fifty thousand entries. When the shape changed, the
   * paint order is walked again from the shape index, which only reads ids,
   * and every entry renumbered in place. Anything not known is built in full,
   * as before. A test holds the two to the same answer over random edits.
   */
  static of(tree: TraceTree, previous?: SceneIndex | null): SceneIndex {
    const cached = INDEX_OF.get(tree)
    // a font arriving changes every text's box (26.8): the index is rebuilt, reusing the rest
    // so does the project's symbol library changing (26.9): every instance of a project symbol is expanded again
    if (cached && !cached.retired && cached.fontsEpoch === fontsEpoch() && cached.symbolsEpoch === symbolsEpoch()) return cached
    const reuse = previous && !previous.retired ? previous : cached && !cached.retired ? cached : null
    const grid = reuse ? reuse.grid : new SpatialGrid()
    const expansion = expandTree(tree, reuse?.expansion ?? null)
    const changes =
      reuse && reuse.fontsEpoch === fontsEpoch() && reuse.symbolsEpoch === symbolsEpoch() ? changesBetween(reuse.tree, expansion.tree) : null
    let index: SceneIndex
    if (reuse && changes && changes.ids.size <= REVISIT_LIMIT) {
      const { order, from } = changes.structural ? orderAfter(reuse, expansion.tree, changes) : { order: reuse.order, from: reuse.order.length }
      index = new SceneIndex(expansion.tree, grid, expansion, reuse.entries, order)
      reuse.retired = true
      index.revisit(reuse, changes, from)
    } else {
      index = new SceneIndex(expansion.tree, grid, expansion)
      index.build(reuse)
      if (reuse) reuse.retired = true
    }
    INDEX_OF.set(tree, index)
    return index
  }

  static forPayload(payload: TracePayload, previous?: SceneIndex | null): SceneIndex {
    return SceneIndex.of(payload.tree, previous)
  }

  private assertLive(): void {
    if (this.retired) throw new Error('this scene index has been superseded by a newer revision')
  }

  /**
   * Where the drawing may look different from the revision `serial` — the
   * boxes to redraw in a view drawn from it — or `null` when that is not known
   * (a revision built in full in between, or too long ago), and the view has to
   * be drawn again whole.
   */
  changedSince(serial: number): readonly Rect[] | null {
    if (serial === this.serial) return []
    const out: Rect[] = []
    for (let d = this.damage; d; d = d.prev) {
      for (const r of d.rects) out.push(r)
      if (d.from === serial) return out
    }
    return null
  }

  /* -------------------------------------------------------------- */
  /* One node                                                        */
  /* -------------------------------------------------------------- */

  private structureOf(object: TraceObject): Structure {
    const compound = isCompoundShape(object)
    const groupAppearance = object.domain.type === 'trace.group' && !compound ? object.domain.appearance : null
    // a clipping group's or a masked group's topmost child paints nothing of
    // its own (26.7): it is an operand, like a compound shape's children, and
    // a clipping group's box is its clipping path's
    const special =
      object.domain.type === 'trace.group' && (object.domain.clip || object.domain.mask) ? childrenOf(this.tree, object.id).at(-1)?.id ?? null : null
    return {
      compound,
      special,
      clipping: object.domain.type === 'trace.group' && !!object.domain.clip && special !== null,
      groupRaster: groupAppearance ? rasterEffects(groupAppearance.effects) : NO_RASTER,
    }
  }

  /** What `entry` hands its children: flags, the effect scopes they run in, the raster effects that widen them. */
  private childContext(entry: SceneEntry, s: Structure): { flags: Inherited; scopes: readonly EffectScope[]; raster: readonly RasterEffect[] } {
    const object = entry.object
    // a group's effects reach its children: geometric ones run in its space,
    // raster ones widen every child's box so culling keeps what they spread
    const groupAppearance = object.domain.type === 'trace.group' && !s.compound ? object.domain.appearance : null
    return {
      flags: {
        hidden: entry.hidden,
        locked: entry.locked,
        hitTestable: entry.hitTestable,
        exclude: entry.excludeFromExport,
        // below a compound shape everything is an operand
        operand: entry.operand || s.compound,
      },
      scopes: groupAppearance ? scopesBelow(this.tree, object, entry.world, entry.scopes) : entry.scopes,
      raster: s.groupRaster.length ? [...entry.raster, ...s.groupRaster] : entry.raster,
    }
  }

  /**
   * One object's entry, its subtree visited below it. `old` is its entry in
   * the index this one is built from, reused where nothing it depends on
   * changed. A full build counts paint positions as it goes (`position`); a
   * revisit is told each one (`position` is then a lookup).
   */
  private visit(
    object: TraceObject,
    parentWorld: Matrix,
    depth: number,
    inherited: Inherited,
    scopes: readonly EffectScope[],
    raster: readonly RasterEffect[],
    old: SceneEntry | undefined,
    position: { next: number } | ((id: string) => number),
    oldOf: (id: string) => SceneEntry | undefined,
    damage: Rect[] | null,
  ): SceneEntry {
    const world = old && old.object.transform === object.transform && sameMatrix(old.parentWorld, parentWorld)
      ? old.world
      : compose(parentWorld, object.transform)
    const hidden = inherited.hidden || object.flags.hidden
    let index: number
    if (typeof position === 'function') index = position(object.id)
    else {
      index = position.next++
      this.order.push(object.id)
    }

    let geometric: Rect
    let rendered: Rect
    let has: boolean
    // reused only where no group's raster effect widened it, then or now: a
    // box kept from under a blur that has since been taken off stays too wide
    // (found by the 26.14 property test — the full build reused it too)
    const reusable = !!old && old.object.domain === object.domain && old.world === world && old.scopes === scopes && !raster.length && !old.raster.length
    if (reusable && object.domain.type === 'trace.path') {
      // a path has no children, so its stored box is its own box
      geometric = old.geometric
      rendered = old.rendered
      has = object.domain.geometry.subpaths.length > 0
    } else {
      const own = leafBounds(this.tree, object, world, scopes, raster)
      geometric = own.geometric
      rendered = own.rendered
      has = own.has
    }

    const entry: SceneEntry = {
      object,
      parentWorld,
      world,
      depth,
      index,
      hidden,
      locked: inherited.locked || object.flags.locked,
      hitTestable: inherited.hitTestable && object.flags.hitTestable && !hidden,
      excludeFromExport: inherited.exclude || object.flags.excludeFromExport || hidden,
      operand: inherited.operand,
      geometric,
      rendered,
      scopes,
      raster,
    }
    const s = this.structureOf(object)
    const context = this.childContext(entry, s)
    const children: SceneEntry[] = []
    for (const child of childrenOf(this.tree, object.id)) {
      children.push(
        this.visit(
          child,
          world,
          depth + 1,
          child.id === s.special ? { ...context.flags, operand: true } : context.flags,
          context.scopes,
          context.raster,
          oldOf(child.id),
          position,
          oldOf,
          damage,
        ),
      )
    }
    this.settle(entry, s, children, has)
    if (damage) {
      // where it was drawn, and where it is drawn now
      if (old && old.rendered !== EMPTY_RECT) damage.push(old.rendered)
      if (entry.rendered !== EMPTY_RECT && entry.rendered !== old?.rendered) damage.push(entry.rendered)
    }
    return entry
  }

  /** Fold the children's boxes into `entry`'s own, store it, and file it in the grid. */
  private settle(entry: SceneEntry, s: Structure, children: readonly SceneEntry[], ownHas: boolean): void {
    let geometric = entry.geometric
    let rendered = entry.rendered
    let has = ownHas
    for (const c of children) {
      if (s.clipping && c.object.id === s.special) {
        // the clipping path's own box, painted or not, bounds the group
        if (!c.hidden) {
          geometric = c.geometric
          rendered = expandByRaster(expandByRaster(c.geometric, s.groupRaster), entry.raster)
          has = c.geometric !== EMPTY_RECT
        }
      }
      // a compound shape's box is its result's, not its operands'
      if (c.hidden || s.compound || c.object.id === s.special) continue
      const childHas = !(c.geometric === EMPTY_RECT && c.rendered === EMPTY_RECT)
      if (!childHas) continue
      geometric = unionKeep(geometric, c.geometric, has)
      rendered = unionKeep(rendered, c.rendered, has)
      has = true
    }
    entry.geometric = has ? geometric : EMPTY_RECT
    entry.rendered = has ? rendered : EMPTY_RECT
    this.entries.set(entry.object.id, entry)
    // only what paints goes in the grid: a path, or a compound shape as one
    // object — a group is found through its children, a layer covering the
    // whole document would be in every cell, and an operand paints nothing
    const object = entry.object
    const paints =
      (object.domain.type === 'trace.path' || object.domain.type === 'trace.text' || object.domain.type === 'trace.image' || s.compound) &&
      has &&
      !entry.operand
    if (paints) this.grid.set(object.id, entry.rendered)
    else this.grid.delete(object.id)
  }

  /**
   * A plain group's or layer's box brought up to date without reading its
   * other children (26.14): when every changed child was strictly inside the
   * old box, taking it out cannot have shrunk the box, so the box is the old one
   * grown by what those children cover now. A layer of fifty thousand paths
   * keeps its box this way when one of them moves. `null` when that does not
   * hold — a child on the edge, a clipping or masked group, a compound shape —
   * and the box is folded again from every child.
   */
  private widened(entry: SceneEntry, s: Structure, changed: readonly string[], replaced: ReadonlyMap<string, SceneEntry>): SceneEntry | null {
    if (s.compound || s.special !== null || entry.geometric === EMPTY_RECT) return null
    // a child counts towards this box only while it is here: one that arrived
    // was not, one that left or moved away is not now
    const parent = entry.object.id
    const counts = (e: SceneEntry | undefined): e is SceneEntry =>
      !!e && e.object.parentId === parent && !e.hidden && !(e.geometric === EMPTY_RECT && e.rendered === EMPTY_RECT)
    for (const id of changed) {
      const was = replaced.get(id)
      if (counts(was) && !(strictlyInside(was.geometric, entry.geometric) && strictlyInside(was.rendered, entry.rendered))) return null
    }
    let geometric = entry.geometric
    let rendered = entry.rendered
    for (const id of changed) {
      const now = this.entries.get(id)
      if (!counts(now)) continue
      geometric = unionKeep(geometric, now.geometric, true)
      rendered = unionKeep(rendered, now.rendered, true)
    }
    return { ...entry, geometric, rendered }
  }

  /* -------------------------------------------------------------- */
  /* Building                                                        */
  /* -------------------------------------------------------------- */

  private build(previous: SceneIndex | null): void {
    const position = { next: 0 }
    const oldOf = (id: string) => previous?.entries.get(id)
    for (const root of childrenOf(this.tree, null)) {
      this.visit(root, IDENTITY, 0, ROOT, NO_SCOPES, NO_RASTER, oldOf(root.id), position, oldOf, null)
    }
    if (previous) {
      for (const id of previous.entries.keys()) if (!this.entries.has(id)) this.grid.delete(id)
    }
  }

  /**
   * Bring the previous index's entries — now this one's — up to date with what
   * the steps between the two trees touched. Every entry outside those subtrees
   * keeps its world, its flags and its box; what can change is the touched
   * objects, everything below them, and the boxes above. An object that left
   * is dropped where it was drawn; one that arrived is visited in its parent's
   * context; one that moved is visited under its new parent, and both parents'
   * boxes are settled again.
   */
  private revisit(previous: SceneIndex, changes: TreeChanges, renumberFrom: number): void {
    const tree = this.tree
    const objects = tree.objects
    const was = previous.tree.objects
    const entries = this.entries
    const damage: Rect[] = []
    const starts = new Set<string>()
    // what each revisited root, each object that left and each box re-settled was before
    const replaced = new Map<string, SceneEntry>()
    // the children of each surviving parent that arrived, left, moved or changed
    const changedBelow = new Map<string, string[]>()
    const note = (child: string, parentId: string | null) => {
      if (!parentId || !objects[parentId]) return
      const list = changedBelow.get(parentId)
      if (list) list.push(child)
      else changedBelow.set(parentId, [child])
    }
    // A group with geometric effects measures them against its own box, which
    // is every painting descendant's (effects.ts `groupBox`): a change anywhere
    // below one is a change to everything below it. Start from the outermost.
    const warps = (o: TraceObject | undefined) =>
      !!o && o.domain.type === 'trace.group' && !o.domain.boolean && geometricEffects(o.domain.appearance?.effects).length > 0
    const raise = (id: string): string => {
      let start = id
      for (let p = objects[id].parentId; p; p = objects[p]?.parentId ?? null) {
        const o = objects[p]
        if (!o) break
        if (warps(o)) start = p
      }
      return start
    }
    // a child leaving a group changes the group's box: when the group, or a
    // group above it, measures geometric effects against its box, everything
    // under the outermost such group is visited again
    const left = (parentId: string | null) => {
      if (!parentId || !objects[parentId]) return
      let start: string | null = warps(objects[parentId]) ? parentId : null
      for (let p = objects[parentId].parentId; p; p = objects[p]?.parentId ?? null) if (warps(objects[p])) start = p
      if (start) starts.add(start)
      if (special(parentId)) starts.add(raise(parentId))
    }
    // a clipping or masked group's topmost child is its clip or mask: a child
    // arriving, leaving or moving can change which one, so the group is visited whole
    const special = (id: string | null) => {
      const o = id ? objects[id] : undefined
      return !!o && o.domain.type === 'trace.group' && !!(o.domain.clip || o.domain.mask)
    }

    // what left: drawn no more, out of the grid and the entries
    for (const id of changes.ids) {
      if (objects[id]) continue
      const old = entries.get(id)
      if (!old) continue
      if (old.rendered !== EMPTY_RECT) damage.push(old.rendered)
      replaced.set(id, old)
      entries.delete(id)
      this.grid.delete(id)
      const parentId = was[id]?.parentId ?? null
      note(id, parentId)
      left(parentId)
    }
    // the paint order is the new tree's: from where it changed, every entry
    // renumbered and every arrival told its place
    const arrived = new Map<string, number>()
    if (changes.structural) {
      const order = this.order
      for (let i = renumberFrom; i < order.length; i++) {
        const e = entries.get(order[i])
        if (e) e.index = i
        else arrived.set(order[i], i)
      }
    }
    const position = (id: string) => entries.get(id)?.index ?? arrived.get(id)!

    for (const id of changes.ids) {
      const o = objects[id]
      if (!o) continue
      // what it was, before any visit replaces it: a parent it left asks whether it was on the edge
      const old = entries.get(id)
      if (old && !replaced.has(id)) replaced.set(id, old)
      const before = was[id]
      const moved = !!before && (before.parentId !== o.parentId || before.order !== o.order)
      if (!before || moved) {
        if (special(o.parentId)) starts.add(raise(o.parentId!))
        if (moved) {
          note(id, before.parentId)
          left(before.parentId)
        }
      }
      starts.add(raise(id))
    }
    // revisit each subtree that is not inside another one being revisited
    const roots: string[] = []
    for (const id of starts) {
      let inside = false
      for (let p = objects[id].parentId; p && !inside; p = objects[p]?.parentId ?? null) inside = starts.has(p)
      if (!inside) roots.push(id)
    }
    // the old entries of a subtree are read before they are replaced: a child is visited before it is set
    const oldOf = (id: string) => entries.get(id)
    for (const id of roots) {
      const object = objects[id]
      const old = entries.get(id)
      if (old && !replaced.has(id)) replaced.set(id, old)
      const parent = object.parentId ? entries.get(object.parentId) : undefined
      if (parent) {
        const s = this.structureOf(parent.object)
        const context = this.childContext(parent, s)
        this.visit(object, parent.world, parent.depth + 1, id === s.special ? { ...context.flags, operand: true } : context.flags, context.scopes, context.raster, old, position, oldOf, damage)
      } else {
        this.visit(object, IDENTITY, 0, ROOT, NO_SCOPES, NO_RASTER, old, position, oldOf, damage)
      }
      note(id, object.parentId)
    }
    // then the boxes above, deepest first, each once: a box is its children's,
    // and a compound shape's is what its operands now combine to — which can
    // change under a box that did not move, so no ancestor is skipped
    const above = new Map<string, number>()
    for (const p of changedBelow.keys()) {
      for (let q: string | null = p; q && !above.has(q); q = objects[q]?.parentId ?? null) above.set(q, entries.get(q)!.depth)
    }
    for (const p of [...above.keys()].sort((a, b) => above.get(b)! - above.get(a)!)) {
      const entry = entries.get(p)!
      // what it was before this revision: kept from the first time it was replaced
      if (!replaced.has(p)) replaced.set(p, entry)
      note(p, objects[p].parentId)
      const s = this.structureOf(entry.object)
      const widened = this.widened(entry, s, changedBelow.get(p) ?? [], replaced)
      if (widened) {
        entries.set(p, widened)
        continue
      }
      // its own box: nothing for a group, the result for a compound shape
      const own = s.compound ? leafBounds(tree, entry.object, entry.world, entry.scopes, entry.raster) : NOTHING
      const next: SceneEntry = { ...entry, geometric: own.geometric, rendered: own.rendered }
      this.settle(next, s, childrenOf(tree, p).map((c) => entries.get(c.id)!), own.has)
      if (s.compound) {
        // what a compound shape paints is its operands' combination: drawn again where it was and is
        if (entry.rendered !== EMPTY_RECT) damage.push(entry.rendered)
        if (next.rendered !== EMPTY_RECT) damage.push(next.rendered)
      }
    }
    this.damage = {
      from: previous.serial,
      rects: damage.length > DAMAGE_RECTS ? [damage.reduce((a, r) => union(a, r))] : damage,
      prev: previous.damage && previous.damage.depth < DAMAGE_DEPTH ? previous.damage : null,
      depth: (previous.damage?.depth ?? 0) + 1,
    }
  }

  get(id: string): SceneEntry | undefined {
    this.assertLive()
    return this.entries.get(id)
  }

  /** Paintable leaves whose rendered box meets `rect`, in paint order. */
  queryRendered(rect: Rect): SceneEntry[] {
    this.assertLive()
    return this.grid
      .query(rect)
      .map((id) => this.entries.get(id))
      .filter((e): e is SceneEntry => !!e)
      .sort((a, b) => a.index - b.index)
  }

  /** The union of every visible root's rendered box — what "fit" frames. */
  contentBounds(kind: 'geometric' | 'rendered' = 'rendered'): Rect {
    this.assertLive()
    let acc: Rect = EMPTY_RECT
    let has = false
    for (const root of childrenOf(this.tree, null)) {
      const e = this.entries.get(root.id)
      if (!e || e.hidden) continue
      const r = e[kind]
      if (r === EMPTY_RECT) continue
      acc = unionKeep(acc, r, has)
      has = true
    }
    return acc
  }

  /** The paint-order position of each id, for sorting a selection. */
  paintIndex(id: string): number {
    return this.entries.get(id)?.index ?? -1
  }
}

/**
 * Is `a` inside `b` without touching its edges — so that without it, `b` would
 * be no smaller? A box's far edge is its `x + width`, which floating point does
 * not give back exactly from a union: an edge within a hair of `b`'s counts as
 * touching it, so the answer errs towards folding the box again.
 */
function strictlyInside(a: Rect, b: Rect): boolean {
  const eps = 1e-9 * (1 + Math.abs(b.x) + Math.abs(b.y) + b.width + b.height)
  return a.x > b.x + eps && a.y > b.y + eps && a.x + a.width < b.x + b.width - eps && a.y + a.height < b.y + b.height - eps
}

/** The axis-aligned box of a rectangle carried by a matrix. */
function transformRect(r: Rect, m: Matrix): Rect {
  const xs: number[] = []
  const ys: number[] = []
  for (const [x, y] of [
    [r.x, r.y],
    [r.x + r.width, r.y],
    [r.x, r.y + r.height],
    [r.x + r.width, r.y + r.height],
  ]) {
    xs.push(m[0] * x + m[2] * y + m[4])
    ys.push(m[1] * x + m[3] * y + m[5])
  }
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}
