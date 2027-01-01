import { nid } from '@/lib/id'
import { newObjectId, orderBetween, orderKeysAfter } from '../../../object/node'
import { ancestorsOf, childrenOf, effectiveFlags, nextOrderIn, worldTransform } from '../../../object/tree'
import { applyToPoint, compose, IDENTITY, invert, rotation, translation, type Matrix, type Point } from '../../../object/transform'
import type { Rect } from '../../../object/bounds'
import { fromHex, srgb, type CreativeColor } from '../../../services/color'
import { formatMeasure } from '../../../services/rulers'
import { richFromPlain } from '../../../services/richText'
import {
  analyzeSelection,
  captureAnchors,
  constructionDrawing,
  decide,
  geometrizeSelection,
  preflight as census,
  reviewOverlay,
  startReview,
  type ConstructionConfig,
  type ConstructionDrawing,
  type ConstructionStyle,
  type ConstructionWords,
  type DrawShape,
  type Ink,
  type Pt,
  type ReviewOverlay,
  type ReviewSession,
  type ReviewStatus,
  type Strength,
  type StrokeLook,
  type VectorItem,
  type VectorPath,
} from '../../../services/construction'
import type { ConstructionHost, HostFailure, HostGeometrize, ReviewRef, ReviewState } from '../../../services/construction/host'
import { constructionWords, strengthWord, type ConstructionCatalog } from '../../../services/constructionMessages'
import { anchorAt, anchorCount, subpathFrom, type Anchor, type AnchorKind, type PathGeometry, type Subpath } from '../geometry/path'
import { shapeGeometry, type ShapeParams } from '../geometry/shapes'
import { basicAppearance } from '../model/appearance'
import { compoundResult, isCompoundShape } from '../model/compound'
import { groupObject, layerObject, pathObject, textObject } from '../model/document'
import { applyTracePatch, batch, subtree, type TracePatch } from '../model/patch'
import { objectSelection, touchedObjects } from '../model/selection'
import type { Appearance, PathDomain, TraceObject, TracePayload, TraceTree } from '../model/types'
import { touchesLocked } from './structure'
import { cloneDomain } from './transform'
import type { TraceEditor } from './editor'

/**
 * Construction in Trace (26.17): the Core's construction engine — Logo
 * Construction, the Illustrator plugin — on a Trace drawing.
 *
 * ## Coordinates
 *
 * The engine reasons y up, as Illustrator does; a Trace drawing is y down. So
 * every point goes in as `(x, −y)` in document space — each object's world
 * transform applied, groups and compound paths walked as the plugin walked
 * them, a compound shape read as the one shape it paints (37.24) — and comes
 * back out the same way. A reflection is an isometry: every
 * distance, radius, tolerance and test of the plugin holds unchanged, and a
 * board drawn above the mark in Illustrator is above it here.
 *
 * ## What is written, and how it is found again
 *
 * Every operation is one step to undo. A board is a layer of sublayers at the
 * top of the drawing — the plugin's "LC Construction" — and a geometrized copy
 * a layer of copies under it. Both are marked in their metadata
 * (`lattice.construction`) rather than recognised by name, so renaming one
 * does not lose it and a layer that happens to be called "Construction" is
 * never removed. "Lock source artwork" marks what it locks, and "Unlock" frees
 * that and nothing else — where the plugin unlocked every item in the
 * document.
 *
 * ## The guided review is not in the drawing
 *
 * The plugin drew its candidates on a review layer, the only place a panel
 * could draw in Illustrator. Here they are an overlay the canvas draws
 * (`TraceEditor.constructionReview`) and rows in the panel: preparing,
 * deciding and cancelling a review change nothing anybody else sees and leave
 * nothing to undo; applying it is one step, like geometrizing.
 */

/** The metadata key a board, a geometrized copy and a locked source carry. */
export const CONSTRUCTION_KEY = 'lattice.construction'

export type ConstructionRole = 'board' | 'geometrized' | 'source'

export function constructionRole(o: TraceObject | undefined): ConstructionRole | null {
  const v = o?.metadata.custom?.[CONSTRUCTION_KEY]
  return v === 'board' || v === 'geometrized' || v === 'source' ? v : null
}

function marked(o: TraceObject, role: ConstructionRole | null): TraceObject['metadata'] {
  const custom = { ...(o.metadata.custom ?? {}) }
  if (role) custom[CONSTRUCTION_KEY] = role
  else delete custom[CONSTRUCTION_KEY]
  return { ...o.metadata, custom }
}

/** Inside a board — a construction line is never construction evidence. */
function inBoard(tree: TraceTree, id: string): boolean {
  return constructionRole(tree.objects[id]) === 'board' || ancestorsOf(tree, id).some((a) => constructionRole(a) === 'board')
}

/* ------------------------------------------------------------------ */
/* Coordinates                                                         */
/* ------------------------------------------------------------------ */

const up = (p: Point): Pt => [p.x, -p.y]
const down = (p: Pt): Point => ({ x: p[0], y: -p[1] })

/** A document-space box as the engine's bounds: `[left, top, right, bottom]`, y up. */
function boundsUp(r: Rect): [number, number, number, number] {
  return [r.x, -r.y, r.x + r.width, -(r.y + r.height)]
}

/* ------------------------------------------------------------------ */
/* The drawing as vector items                                        */
/* ------------------------------------------------------------------ */

/**
 * The selection's roots, as the plugin's `doc.selection` was: an object
 * inside a selected group counts with the group, once; nothing inside a board.
 */
export function constructionSources(payload: TracePayload, ids: readonly string[]): string[] {
  const tree = payload.tree
  const chosen = new Set(ids.filter((id) => tree.objects[id] && !inBoard(tree, id)))
  return [...chosen].filter((id) => !ancestorsOf(tree, id).some((a) => chosen.has(a.id)))
}

function subpathItem(sp: Subpath, world: Matrix, key: string): VectorPath {
  const points: VectorPath['points'] = []
  for (let i = 0; i < anchorCount(sp); i++) {
    const a = anchorAt(sp, i)
    points.push({
      anchor: up(applyToPoint(world, a)),
      left: up(applyToPoint(world, { x: a.x + a.inX, y: a.y + a.inY })),
      right: up(applyToPoint(world, { x: a.x + a.outX, y: a.y + a.outY })),
    })
  }
  return { kind: 'path', key, closed: sp.closed, points }
}

/** A clipping path, or a mask's artwork: it shapes what shows, it is not construction evidence. */
function asClip(item: VectorItem): VectorItem {
  if (item.kind === 'path') return { ...item, clipping: true }
  if (item.kind === 'compound') return { ...item, paths: item.paths.map((p) => ({ ...p, clipping: true })) }
  if (item.kind === 'group') return { ...item, children: item.children.map(asClip) }
  return item
}

/**
 * A compound shape (26.4) as the one composite element it paints (37.24): its
 * boolean result, in world space, walked as a compound path is. Its operands
 * are how it is made, not what is on the page — what a subtraction removes or
 * an intersection hides is never construction evidence. In Illustrator a
 * compound shape is a plugin item, which Logo Construction skipped; here the
 * result is known.
 */
function compoundShapeItem(tree: TraceTree, o: TraceObject, hidden: boolean): VectorItem {
  const world = worldTransform(tree, o.id)
  const paths = (compoundResult(tree, o)?.geometry.subpaths ?? []).map((sp, i) => subpathItem(sp, world, `${o.id}#${i}`))
  if (paths.length === 1) return { ...paths[0], key: o.id, hidden }
  return { kind: 'compound', key: o.id, hidden, paths }
}

function itemOf(tree: TraceTree, o: TraceObject, hidden: boolean, measure: (id: string) => Rect | null): VectorItem {
  const other = (what: 'text' | 'raster' | 'symbol' | 'other'): VectorItem => {
    const r = measure(o.id)
    return { kind: 'other', key: o.id, what, hidden, bounds: r && r.width >= 0 && r.height >= 0 ? boundsUp(r) : null, offset: [0, 0] }
  }
  if (isCompoundShape(o)) return compoundShapeItem(tree, o, hidden)
  switch (o.domain.type) {
    case 'trace.layer':
    case 'trace.group': {
      const kids = childrenOf(tree, o.id)
      const group = o.domain.type === 'trace.group' ? o.domain : null
      // a clipping group's, or a masked group's, topmost child paints nothing of its own
      const special = group && (group.clip || group.mask) ? kids[kids.length - 1] : undefined
      // topmost first, as Illustrator lists page items
      const children = [...kids].reverse().map((c) => {
        const item = itemOf(tree, c, c.flags.hidden, measure)
        return c === special ? asClip(item) : item
      })
      return { kind: 'group', key: o.id, hidden, children }
    }
    case 'trace.path': {
      const world = worldTransform(tree, o.id)
      const paths = o.domain.geometry.subpaths.map((sp, i) => subpathItem(sp, world, `${o.id}#${i}`))
      if (paths.length === 1) return { ...paths[0], key: o.id, hidden }
      return { kind: 'compound', key: o.id, hidden, paths }
    }
    case 'trace.text':
      return other('text')
    case 'trace.image':
      return other('raster')
    case 'trace.instance':
      return other('symbol')
    default:
      return other('other')
  }
}

/** The vector items of `ids` — each a selection root — in the engine's coordinates. */
export function vectorItems(payload: TracePayload, ids: readonly string[], measure: (id: string) => Rect | null = () => null): VectorItem[] {
  const tree = payload.tree
  return ids.filter((id) => tree.objects[id]).map((id) => itemOf(tree, tree.objects[id], effectiveFlags(tree, id).hidden, measure))
}

/* ------------------------------------------------------------------ */
/* Writing a geometrized copy back                                    */
/* ------------------------------------------------------------------ */

const close = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9

function samePath(a: VectorPath, b: VectorPath): boolean {
  return a.points.length === b.points.length && a.points.every((p, i) => close(p.anchor, b.points[i].anchor) && close(p.left, b.points[i].left) && close(p.right, b.points[i].right))
}

/**
 * An anchor's kind after its handles moved: the author's intent where the
 * handles still honour it — a mirrored point whose handles are no longer
 * equal is smooth, a smooth point whose handles are no longer in line a corner.
 */
function keptKind(kind: AnchorKind, a: Anchor): AnchorKind {
  if (kind === 'c') return kind
  const li = Math.hypot(a.inX, a.inY)
  const lo = Math.hypot(a.outX, a.outY)
  if (li < 1e-9 || lo < 1e-9) return kind
  const cross = Math.abs(a.inX * a.outY - a.inY * a.outX) / (li * lo)
  const dot = (a.inX * a.outX + a.inY * a.outY) / (li * lo)
  if (cross > 1e-6 || dot > 0) return 'c'
  if (kind === 'm' && Math.abs(li - lo) > 1e-6 * Math.max(li, lo)) return 's'
  return kind
}

function subpathBack(path: VectorPath, inverse: Matrix, original: Subpath): Subpath {
  const anchors: Anchor[] = path.points.map((p, i) => {
    const at = applyToPoint(inverse, down(p.anchor))
    const inn = applyToPoint(inverse, down(p.left))
    const out = applyToPoint(inverse, down(p.right))
    const a: Anchor = { x: at.x, y: at.y, inX: inn.x - at.x, inY: inn.y - at.y, outX: out.x - at.x, outY: out.y - at.y, kind: 'c' }
    return { ...a, kind: keptKind(((original.kinds[i] as AnchorKind) ?? 'c') as AnchorKind, a) }
  })
  return subpathFrom(anchors, original.closed)
}

/** Every item of a source and its copy, by key — they have the same shape, item for item. */
function pairs(source: VectorItem, copy: VectorItem, out: Map<string, { source: VectorItem; copy: VectorItem }>): void {
  out.set(source.key, { source, copy })
  if (source.kind === 'group' && copy.kind === 'group') source.children.forEach((c, i) => pairs(c, copy.children[i], out))
}

/** Every anchor and handle of a path or a compound, in order. */
function pointsOf(item: VectorItem): Pt[] {
  const paths = item.kind === 'path' ? [item] : item.kind === 'compound' ? item.paths : []
  return paths.flatMap((p) => p.points.flatMap((q) => [q.anchor, q.left, q.right]))
}

/**
 * What the regularizer did to a compound shape's result (37.24): nothing, one
 * rigid move — a small part snapped whole to the grid — or a change of shape.
 */
function compoundChange(source: VectorItem, copy: VectorItem): { kind: 'same' } | { kind: 'moved'; by: Pt } | { kind: 'reshaped' } {
  const a = pointsOf(source)
  const b = pointsOf(copy)
  if (a.length !== b.length) return { kind: 'reshaped' }
  if (!a.length) return { kind: 'same' }
  const dx = b[0][0] - a[0][0]
  const dy = b[0][1] - a[0][1]
  if (!a.every((p, i) => Math.abs(b[i][0] - p[0] - dx) < 1e-7 && Math.abs(b[i][1] - p[1] - dy) < 1e-7)) return { kind: 'reshaped' }
  return Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9 ? { kind: 'same' } : { kind: 'moved', by: [dx, dy] }
}

/**
 * A reshaped compound shape as the path Expand would make of it, in the
 * shape's own space: the result's geometry with the copy's points, painted as
 * the result is — the topmost operand's appearance.
 */
function compoundBack(tree: TraceTree, o: TraceObject, copy: VectorItem): PathDomain | null {
  const result = compoundResult(tree, o)
  const inverse = invert(worldTransform(tree, o.id))
  if (!result || !inverse) return null
  const sp = result.geometry.subpaths
  const paths = copy.kind === 'path' ? [copy] : copy.kind === 'compound' ? copy.paths : []
  if (paths.length !== sp.length) return null
  return {
    type: 'trace.path',
    geometry: { subpaths: paths.map((p, i) => subpathBack(p, inverse, sp[i])) },
    fillRule: result.fillRule,
    appearance: result.appearance,
  }
}

/** The geometry a regularized path or compound writes back, or null when nothing moved. */
function geometryBack(tree: TraceTree, o: TraceObject & { domain: PathDomain }, source: VectorItem, copy: VectorItem): PathGeometry | null {
  const inverse = invert(worldTransform(tree, o.id))
  if (!inverse) return null
  const sp = o.domain.geometry.subpaths
  if (source.kind === 'path' && copy.kind === 'path' && sp.length === 1) return samePath(source, copy) ? null : { subpaths: [subpathBack(copy, inverse, sp[0])] }
  if (source.kind === 'compound' && copy.kind === 'compound' && copy.paths.length === sp.length) {
    if (source.paths.every((p, i) => samePath(p, copy.paths[i]))) return null
    return { subpaths: copy.paths.map((p, i) => subpathBack(p, inverse, sp[i])) }
  }
  return null
}

/**
 * The geometrized copy's objects: each selection root copied — new ids all
 * through it, its appearance items its own, as a duplicate is — into `layerId`,
 * its world placement kept; every path that moved given its new geometry (a
 * live shape becomes a plain path, as any direct edit makes it), every part
 * moved whole moved by its transform. A compound shape (37.24) is copied live
 * when its result kept its shape — moved whole by its transform if the grid
 * moved it — and as its expanded result when the grid reshaped it, its
 * operands left behind: the regularized outline is the result's, and no edit
 * of the operands would draw it.
 */
export function geometrizedObjects(
  payload: TracePayload,
  sources: readonly string[],
  items: readonly VectorItem[],
  copies: readonly VectorItem[],
  layerId: string,
): { objects: TraceObject[]; roots: string[] } {
  const tree = payload.tree
  const keys = orderKeysAfter(null, sources.length)
  const objects: TraceObject[] = []
  const roots: string[] = []
  sources.forEach((rootId, r) => {
    const byKey = new Map<string, { source: VectorItem; copy: VectorItem }>()
    pairs(items[r], copies[r], byKey)
    const ids = new Map<string, string>()
    const all = subtree(tree, rootId)
    for (const o of all) ids.set(o.id, newObjectId())
    // the expanded compound shapes, and everything under them: `all` lists a parent before its children
    const expanded = new Set<string>()
    for (const o of all) {
      if (o.parentId !== null && expanded.has(o.parentId)) {
        expanded.add(o.id)
        continue
      }
      const isRoot = o.id === rootId
      let transform: Matrix = isRoot ? worldTransform(tree, rootId) : o.transform
      let domain = cloneDomain(o.domain)
      const pair = byKey.get(o.id)
      let offset: Pt | null = pair && pair.copy.kind === 'other' ? pair.copy.offset : null
      if (pair && isCompoundShape(o)) {
        const change = compoundChange(pair.source, pair.copy)
        if (change.kind === 'moved') offset = change.by
        else if (change.kind === 'reshaped') {
          const path = compoundBack(tree, o, pair.copy)
          if (path) {
            domain = cloneDomain(path)
            expanded.add(o.id)
          }
        }
      }
      if (pair && o.domain.type === 'trace.path') {
        const geometry = geometryBack(tree, o as TraceObject & { domain: PathDomain }, pair.source, pair.copy)
        if (geometry) {
          const { shape: _shape, ...rest } = domain as PathDomain
          void _shape
          domain = { ...rest, geometry }
        }
      }
      if (offset && (offset[0] !== 0 || offset[1] !== 0)) {
        // moved whole: in document space by (dx, −dy), applied through the parent's frame
        const move = translation(offset[0], -offset[1])
        const parentWorld = isRoot ? IDENTITY : worldTransform(tree, o.parentId!)
        const inverse = invert(parentWorld) ?? IDENTITY
        transform = compose(inverse, compose(move, compose(parentWorld, transform)))
      }
      objects.push({
        ...o,
        id: ids.get(o.id)!,
        parentId: isRoot ? layerId : ids.get(o.parentId!)!,
        order: isRoot ? keys[r] : o.order,
        transform,
        domain,
        // what the panel locked is the source, not its copy: the copy starts unlocked and unmarked
        ...(constructionRole(o) === 'source' ? { flags: { ...o.flags, locked: false }, metadata: marked(o, null) } : {}),
      })
    }
    roots.push(ids.get(rootId)!)
  })
  return { objects, roots }
}

/* ------------------------------------------------------------------ */
/* Writing a board                                                     */
/* ------------------------------------------------------------------ */

function inkColor(style: ConstructionStyle, ink: Ink): CreativeColor {
  const hex = ink === 'primary' ? style.colorPrimary : ink === 'secondary' ? style.colorSecondary : style.colorAccent
  return fromHex(hex) ?? srgb(0, 0.63, 0.82)
}

function strokeAppearance(style: ConstructionStyle, look: StrokeLook): Appearance {
  const a = basicAppearance(null, inkColor(style, look.ink), { width: Math.max(0.01, look.width), dash: look.dash ? [...look.dash] : [] })
  return { ...a, opacity: Math.max(0, Math.min(1, look.opacity / 100)) }
}

/**
 * A board's objects: its layer at `order`, the sublayers bottom first, and
 * every line, circle, ellipse and rectangle as a live shape — a line, an
 * ellipse, a rectangle the Shape panel can edit — and every label as centred
 * point text, y flipped back to the page.
 */
export function boardObjects(
  drawing: ConstructionDrawing,
  style: ConstructionStyle,
  words: ConstructionWords,
  options: { name: string; order: string; lock: boolean },
): { root: TraceObject; objects: TraceObject[] } {
  const rootId = newObjectId()
  const base = layerObject(options.name, options.order, style.colorPrimary.toLowerCase(), rootId)
  const root: TraceObject = { ...base, flags: { ...base.flags, locked: options.lock }, metadata: marked(base, 'board') }
  const objects: TraceObject[] = [root]

  const shapeObject = (parentId: string, order: string, name: string, params: ShapeParams, look: StrokeLook, transform: Matrix = IDENTITY) => {
    const o = pathObject({ parentId, order, name, geometry: shapeGeometry(params), appearance: strokeAppearance(style, look), transform })
    objects.push({ ...o, domain: { ...(o.domain as PathDomain), shape: params } })
  }
  const write = (parentId: string, shapes: readonly DrawShape[]) => {
    const keys = orderKeysAfter(null, shapes.length)
    shapes.forEach((s, i) => {
      const order = keys[i]
      switch (s.kind) {
        case 'line':
          shapeObject(parentId, order, words.names[s.role], { kind: 'line', x1: s.a[0], y1: -s.a[1], x2: s.b[0], y2: -s.b[1] }, s.look)
          return
        case 'circle':
          shapeObject(parentId, order, words.names[s.role], { kind: 'ellipse', cx: s.cx, cy: -s.cy, rx: s.r, ry: s.r, start: 0, sweep: 360, closure: 'pie' }, s.look)
          return
        case 'ellipse':
          // the engine's angle is y up: on the page it turns the other way
          shapeObject(
            parentId,
            order,
            words.names[s.role],
            { kind: 'ellipse', cx: 0, cy: 0, rx: s.rx, ry: s.ry, start: 0, sweep: 360, closure: 'pie' },
            s.look,
            compose(translation(s.cx, -s.cy), rotation(-s.rotation)),
          )
          return
        case 'rect':
          shapeObject(parentId, order, s.name ?? words.names[s.role], { kind: 'rect', x: s.left, y: -s.top, width: s.width, height: s.height, radii: [0, 0, 0, 0] }, s.look)
          return
        case 'label':
          objects.push(
            textObject({
              name: s.text,
              parentId,
              order,
              kind: 'point',
              content: richFromPlain(s.text, { size: s.size }, { p: { align: 'center' } }),
              appearance: basicAppearance(inkColor(style, s.ink), null),
              transform: translation(s.x, -s.y),
            }),
          )
          return
        case 'group': {
          const g = groupObject(s.name, parentId, order, IDENTITY, { items: [], opacity: Math.max(0, Math.min(1, s.opacity / 100)), blend: 'normal' })
          objects.push(g)
          write(g.id, s.children)
          return
        }
      }
    })
  }

  const keys = orderKeysAfter(null, drawing.layers.length)
  drawing.layers.forEach((layer, i) => {
    const sub = layerObject(layer.name, keys[i], style.colorPrimary.toLowerCase(), undefined, rootId)
    objects.push(sub)
    write(sub.id, layer.shapes)
  })
  return { root, objects }
}

/* ------------------------------------------------------------------ */
/* The review, as the canvas draws it                                 */
/* ------------------------------------------------------------------ */

/** What the canvas draws of a guided review (26.17), in the engine's coordinates — the canvas flips them. */
export interface ConstructionReviewView {
  overlay: ReviewOverlay
  highlight: ReviewRef | null
  style: ConstructionStyle
  /** The word beside the highlighted reference: its name and its state. */
  label: (ref: ReviewRef) => string
}

/* ------------------------------------------------------------------ */
/* The host                                                            */
/* ------------------------------------------------------------------ */

interface ActiveReview {
  session: ReviewSession
  /** The reviewed artwork: the roots the review was prepared on. */
  sources: string[]
  highlight: ReviewRef | null
  style: ConstructionStyle
  words: ConstructionCatalog
}

/**
 * The Construction panel's host for one Trace editor: the selection in, one
 * commit out per operation. Created once per editor (`traceConstruction`).
 */
export class TraceConstruction implements ConstructionHost {
  private active: ActiveReview | null = null
  private readonly listeners = new Set<() => void>()
  private v = 0
  private autoKey: string | null = null

  constructor(readonly editor: TraceEditor) {}

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  version(): number {
    return this.v
  }

  private changed(): void {
    this.v++
    const a = this.active
    this.editor.setConstructionReview(
      a
        ? {
            overlay: reviewOverlay(a.session),
            highlight: a.highlight,
            style: a.style,
            label: (ref) => {
              const rec = ref.kind === 'circle' ? a.session.circles[ref.index] : a.session.diagonals[ref.index]
              const name = ref.kind === 'circle' ? a.words.review.circle(ref.index + 1) : a.words.review.diagonal(ref.index + 1)
              const status = rec?.status ?? 'candidate'
              const state = status === 'candidate' && rec?.ambiguous ? a.words.overlay.ambiguous : a.words.overlay[status]
              return `${name} · ${state}`
            },
          }
        : null,
    )
    for (const fn of this.listeners) fn()
  }

  private get writable(): HostFailure | null {
    if (!this.editor.payload) return { ok: false, code: 'READ_ONLY' }
    return null
  }

  private measure = (id: string): Rect | null => {
    const e = this.editor.scene?.get(id)
    return e ? e.geometric : null
  }

  private selectionRoots(): string[] {
    const payload = this.editor.payload
    if (!payload) return []
    const sel = this.editor.selection
    return constructionSources(payload, sel.objects.length ? sel.objects : touchedObjects(sel))
  }

  formatLength(value: number): string {
    return formatMeasure(value, this.editor.payload?.settings.unit ?? 'px', { decimals: 2 })
  }

  preflight() {
    const payload = this.editor.payload
    const roots = this.selectionRoots()
    if (!payload || !roots.length) return { ok: false as const, code: 'NO_SELECTION' as const }
    return { ok: true as const, ...census(vectorItems(payload, roots, this.measure)) }
  }

  /**
   * Commit `make(payload)` as one step: locked boards and copies being
   * replaced are unlocked first, folded into the same step — the plugin
   * unlocked its own layers before removing them, and so does this. Refused
   * when anything else in the way is locked.
   */
  private commitWith(
    label: string,
    unlockFirst: readonly TraceObject[],
    make: (payload: TracePayload) => TracePatch | null,
    selection: (() => string[]) | null,
    coalesce?: string,
  ): boolean {
    const editor = this.editor
    const before = editor.payload
    if (!before) return false
    const unlock: TracePatch | null = unlockFirst.length ? { op: 'setMeta', entries: unlockFirst.map((o) => ({ id: o.id, flags: { ...o.flags, locked: false } })) } : null
    const opened = unlock ? applyTracePatch(before, unlock) : before
    const patch = make(opened)
    if (!patch || touchesLocked(opened, patch)) return false
    const key = coalesce ?? `construction:${nid('op')}`
    if (unlock && !editor.commit(unlock, label, { coalesce: key })) return false
    return editor.commit(patch, label, { coalesce: key, ...(selection ? { selection: objectSelection(selection()) } : {}) })
  }

  private generated(role: 'board' | 'geometrized'): TraceObject[] {
    const tree = this.editor.payload?.tree
    if (!tree) return []
    return Object.values(tree.objects).filter((o) => constructionRole(o) === role && o.domain.type === 'trace.layer')
  }

  analyze(cfg: ConstructionConfig, words: ConstructionCatalog, options: { auto?: boolean } = {}) {
    const refused = this.writable
    if (refused) return refused
    const payload = this.editor.payload!
    const roots = this.selectionRoots()
    const items = vectorItems(payload, roots, this.measure)
    const result = analyzeSelection(items, cfg)
    if (!result.ok) return result
    const drawing = constructionDrawing(result.model, result.draw, constructionWords(words))
    const old = cfg.output.replacePrevious ? this.generated('board') : []
    const lockable = cfg.output.lockSource ? roots.map((id) => payload.tree.objects[id]).filter((o) => o && !o.flags.locked) : []
    // consecutive analyses a settings change made fold into one step
    const key = options.auto && this.autoKey ? this.autoKey : `construction:auto-${nid('a')}`
    const ok = this.commitWith(
      words.history.analyze,
      old.filter((o) => o.flags.locked),
      (p) => {
        const name = this.boardName(p, words, cfg.output.replacePrevious ? old : [])
        const { objects } = boardObjects(drawing, cfg.style, constructionWords(words), { name, order: nextOrderIn(p.tree, null), lock: cfg.output.lockResult })
        return batch([
          old.length ? { op: 'remove', ids: old.map((o) => o.id) } : null,
          { op: 'insert', objects },
          lockable.length ? { op: 'setMeta', entries: lockable.map((o) => ({ id: o.id, flags: { ...o.flags, locked: true }, metadata: marked(o, 'source') })) } : null,
        ])
      },
      null,
      key,
    )
    if (!ok) return { ok: false as const, code: 'REFUSED' as const }
    this.autoKey = key
    return { ok: true as const, stats: drawing.stats, points: result.snapshot.pointCount, paths: result.snapshot.pathCount, skipped: result.snapshot.skipped, truncated: result.snapshot.truncated }
  }

  /** The board's name: the plugin's, numbered when an earlier board stays. */
  private boardName(payload: TracePayload, words: ConstructionCatalog, replacing: readonly TraceObject[]): string {
    const base = words.board.layers.root
    const gone = new Set(replacing.map((o) => o.id))
    const taken = new Set(
      Object.values(payload.tree.objects)
        .filter((o) => o.parentId === null && !gone.has(o.id))
        .map((o) => o.name),
    )
    if (!taken.has(base)) return base
    for (let n = 2; n < 100; n++) if (!taken.has(`${base} (${n})`)) return `${base} (${n})`
    return `${base} ${Date.now()}`
  }

  geometrize(cfg: ConstructionConfig, strength: Strength, divisions: 16 | 64, words: ConstructionCatalog) {
    return this.makeCopy(cfg, strength, divisions, words, null)
  }

  private makeCopy(cfg: ConstructionConfig, strength: Strength, divisions: 16 | 64, words: ConstructionCatalog, review: ActiveReview | null): HostGeometrize | HostFailure {
    const refused = this.writable
    if (refused) return refused
    const payload = this.editor.payload!
    const roots = review ? review.sources : this.selectionRoots()
    if (review && roots.some((id) => !payload.tree.objects[id])) return { ok: false, code: 'REVIEW_GONE' }
    const items = vectorItems(payload, roots, this.measure)
    const result = geometrizeSelection(items, cfg, strength, divisions, review?.session ?? null)
    if (!result.ok) return result
    const drawing = constructionDrawing(result.resultModel, result.draw, constructionWords(words))
    const oldBoards = this.generated('board')
    const oldCopies = cfg.output.replacePrevious ? this.generated('geometrized') : []
    const layerName = words.geometrizedLayer(strengthWord(words, strength))
    let copyRoots: string[] = []
    const ok = this.commitWith(
      review ? words.history.review : words.history.geometrize,
      [...oldBoards, ...oldCopies].filter((o) => o.flags.locked),
      (p) => {
        const layerOrder = nextOrderIn(p.tree, null)
        const base = layerObject(layerName, layerOrder, cfg.style.colorAccent.toLowerCase())
        const layer: TraceObject = { ...base, metadata: marked(base, 'geometrized') }
        const copies = geometrizedObjects(p, roots, items, result.copies, layer.id)
        copyRoots = copies.roots
        // the board of the copy goes above it, replacing every earlier board, as the plugin's did
        const board = boardObjects(drawing, cfg.style, constructionWords(words), { name: this.boardName(p, words, oldBoards), order: orderBetween(layerOrder, null), lock: cfg.output.lockResult })
        return batch([
          oldBoards.length || oldCopies.length ? { op: 'remove', ids: [...oldBoards, ...oldCopies].map((o) => o.id) } : null,
          { op: 'insert', objects: [layer, ...copies.objects] },
          { op: 'insert', objects: board.objects },
        ])
      },
      // the copy is what is selected afterwards, as the plugin left it
      () => copyRoots,
    )
    if (!ok) return { ok: false, code: 'REFUSED' }
    return { ok: true, stats: result.stats, layer: layerName }
  }

  reviewStart(cfg: ConstructionConfig, strength: Strength, divisions: 16 | 64, words: ConstructionCatalog) {
    const payload = this.editor.payload
    if (!payload) return { ok: false as const, code: 'READ_ONLY' as const }
    const roots = this.selectionRoots()
    const result = startReview(vectorItems(payload, roots, this.measure), cfg, strength, divisions)
    if (!result.ok) return result
    this.active = { session: result.session, sources: roots, highlight: null, style: cfg.style, words }
    this.changed()
    const s = result.session
    return { ok: true as const, diagonals: s.diagonals.length, circles: s.circles.length, reliable: s.summary.reliable, ambiguous: s.summary.ambiguous }
  }

  review(): ReviewState | null {
    const a = this.active
    if (!a) return null
    return {
      rows: [
        ...a.session.diagonals.map((d, index) => ({ kind: 'diagonal' as const, index, status: d.status ?? 'candidate', ambiguous: !!d.ambiguous })),
        ...a.session.circles.map((c, index) => ({ kind: 'circle' as const, index, status: c.status ?? 'candidate', ambiguous: !!c.ambiguous })),
      ],
      protectedPoints: a.session.protectedPoints.length,
      forcedPoints: a.session.forcedPoints.length,
      highlight: a.highlight,
    }
  }

  reviewDecide(ref: ReviewRef, decision: ReviewStatus): void {
    if (this.active && decide(this.active.session, ref.kind, ref.index, decision)) this.changed()
  }

  reviewHighlight(ref: ReviewRef | null): void {
    const a = this.active
    if (!a || (a.highlight?.kind === ref?.kind && a.highlight?.index === ref?.index)) return
    a.highlight = ref ? { kind: ref.kind, index: ref.index } : null
    this.changed()
  }

  reviewCapture(mode: 'protect' | 'force') {
    const a = this.active
    const payload = this.editor.payload
    if (!a || !payload) return { ok: false as const, code: 'NO_REVIEW' as const }
    // only the reviewed artwork's anchors: never a stray selection elsewhere
    const tree = payload.tree
    const reviewed = (id: string) => a.sources.includes(id) || ancestorsOf(tree, id).some((o) => a.sources.includes(o.id))
    const selected: Pt[] = []
    for (const [id, parts] of Object.entries(this.editor.selection.parts)) {
      const o = tree.objects[id]
      if (!o || o.domain.type !== 'trace.path' || !reviewed(id)) continue
      const world = worldTransform(tree, id)
      for (const part of parts) {
        if (part.kind !== 'anchor') continue
        const sp = o.domain.geometry.subpaths[part.subpath]
        if (!sp || part.index >= anchorCount(sp)) continue
        selected.push(up(applyToPoint(world, anchorAt(sp, part.index))))
      }
    }
    if (!selected.length) return { ok: false as const, code: 'NO_ANCHOR_SELECTION' as const }
    const added = captureAnchors(a.session, mode, selected)
    this.changed()
    return { ok: true as const, added, protectedPoints: a.session.protectedPoints.length, forcedPoints: a.session.forcedPoints.length }
  }

  reviewApply(cfg: ConstructionConfig, words: ConstructionCatalog): HostGeometrize | HostFailure {
    const a = this.active
    if (!a) return { ok: false, code: 'NO_REVIEW' }
    const result = this.makeCopy(cfg, a.session.strength, a.session.divisions, words, a)
    if (result.ok) {
      this.active = null
      this.changed()
    }
    return result
  }

  reviewCancel(): void {
    if (!this.active) return
    this.active = null
    this.changed()
  }

  clear(words: ConstructionCatalog) {
    const refused = this.writable
    if (refused) return refused
    const all = [...this.generated('board'), ...this.generated('geometrized')]
    this.reviewCancel()
    if (!all.length) return { ok: true as const, removed: 0 }
    const ok = this.commitWith(
      words.history.clear,
      all.filter((o) => o.flags.locked),
      () => ({ op: 'remove', ids: all.map((o) => o.id) }),
      null,
    )
    return ok ? { ok: true as const, removed: all.length } : { ok: false as const, code: 'REFUSED' as const }
  }

  unlock(words: ConstructionCatalog) {
    const refused = this.writable
    if (refused) return refused
    const tree = this.editor.payload!.tree
    const locked = Object.values(tree.objects).filter((o) => constructionRole(o) === 'source')
    if (!locked.length) return { ok: true as const, unlocked: 0 }
    const ok = this.editor.commit({ op: 'setMeta', entries: locked.map((o) => ({ id: o.id, flags: { ...o.flags, locked: false }, metadata: marked(o, null) })) }, words.history.unlock)
    return ok ? { ok: true as const, unlocked: locked.length } : { ok: false as const, code: 'REFUSED' as const }
  }
}

const HOSTS = new WeakMap<TraceEditor, TraceConstruction>()

/** The Construction host of an editor, made once. */
export function traceConstruction(editor: TraceEditor): TraceConstruction {
  let host = HOSTS.get(editor)
  if (!host) HOSTS.set(editor, (host = new TraceConstruction(editor)))
  return host
}
