import { nid } from '../../../../id.js'
import { createObject, newObjectId, orderKeysAfter, type CreativeObject, type CreativeObjectMetadata, type DomainPayload } from '../../../object/node.js'
import { ancestorsOf, childrenOf, effectiveFlags, worldTransform, type CreativeTree } from '../../../object/tree.js'
import { applyToPoint, compose, IDENTITY, invert, rotation, translation, type Matrix, type Point } from '../../../object/transform.js'
import type { Rect } from '../../../object/bounds.js'
import { fromHex, srgb, type CreativeColor } from '../../../services/color.js'
import { richFromPlain, type TextSpan } from '../../../services/richText.js'
import type { ConstructionDrawing, ConstructionStyle, ConstructionWords, DrawLayer, DrawShape, Ink, StrokeLook } from '../../../services/construction/drawing.js'
import type { Pt } from '../../../services/construction/geom.js'
import type { VectorItem, VectorPath } from '../../../services/construction/items.js'
import { anchorAt, anchorCount, subpathFrom, type Anchor, type AnchorKind, type FillRule, type PathGeometry, type Subpath } from '../geometry/path.js'
import { shapeGeometry, type ShapeParams } from '../geometry/shapes.js'
import { plainAppearance } from './paint.js'

/**
 * A Trace drawing as the construction engine's vector items, and what the
 * engine makes as objects of a drawing (26.17, 26.21). `editor/construction.ts`
 * is the panel's host, and has the why; here is what an agent on the server
 * needs of it too, so that both write the same copy and the same board.
 *
 * Shared with the server: relative imports, with `.js`, and none of
 * `types.ts`. Of a domain this knows only what it reads.
 */

export type AnyObject = CreativeObject<DomainPayload>
export type AnyTree = CreativeTree<DomainPayload>

export interface PathLike extends DomainPayload {
  type: 'trace.path'
  geometry: PathGeometry
  fillRule: FillRule
  appearance: { items: readonly object[] }
  shape?: unknown
}
interface GroupLike extends DomainPayload {
  clip?: unknown
  mask?: unknown
  boolean?: unknown
  appearance?: { items: readonly object[] } | null
}
export interface TextLike extends DomainPayload {
  content: TextSpan[]
}

/** What a compound shape paints: an editor works it out, and without one it is left as it is. */
export type Painted = (o: AnyObject) => { geometry: PathGeometry; fillRule: FillRule; appearance: { items: readonly object[] } } | null

export interface Reading {
  /** The box of what is not vectors. */
  measure?: (id: string) => Rect | null
  painted?: Painted
}

const isBoolean = (o: AnyObject): boolean => o.domain.type === 'trace.group' && !!(o.domain as GroupLike).boolean

/** An object and everything under it, a parent before its children. */
export function withinOf<D extends DomainPayload>(tree: CreativeTree<D>, id: string): CreativeObject<D>[] {
  const root = tree.objects[id]
  const out = root ? [root] : []
  for (let i = 0; i < out.length; i++) out.push(...childrenOf(tree, out[i].id))
  return out
}

/** A copy's appearance items are its own. */
function ownPaint(domain: DomainPayload): DomainPayload {
  const { appearance } = domain as GroupLike
  if ((domain.type !== 'trace.path' && domain.type !== 'trace.group') || !appearance) return domain
  return { ...domain, appearance: { ...appearance, items: appearance.items.map((i) => ({ ...i, id: nid('ap') })) } } as DomainPayload
}

export const plainLayer = (name: string, order: string, color: string, parentId: string | null = null, id?: string): AnyObject =>
  createObject({ id, name, order, parentId, domain: { type: 'trace.layer', color, template: false, printable: true } as DomainPayload })

export const plainPath = (o: { name: string; parentId: string; order: string; geometry: PathGeometry; appearance: PathLike['appearance']; fillRule?: FillRule; transform?: Matrix; shape?: ShapeParams }): AnyObject =>
  createObject({
    name: o.name,
    parentId: o.parentId,
    order: o.order,
    transform: o.transform ?? IDENTITY,
    domain: { type: 'trace.path', geometry: o.geometry, fillRule: o.fillRule ?? 'nonzero', appearance: o.appearance, ...(o.shape ? { shape: o.shape } : {}) } as DomainPayload,
  })

/** The metadata key a board, a geometrized copy and a locked source carry. */
export const CONSTRUCTION_KEY = 'lattice.construction'

export type ConstructionRole = 'board' | 'geometrized' | 'source'

export function constructionRole(o: AnyObject | undefined): ConstructionRole | null {
  const v = o?.metadata.custom?.[CONSTRUCTION_KEY]
  return v === 'board' || v === 'geometrized' || v === 'source' ? v : null
}

export function marked(o: AnyObject, role: ConstructionRole | null): CreativeObjectMetadata {
  const custom = { ...(o.metadata.custom ?? {}) }
  if (role) custom[CONSTRUCTION_KEY] = role
  else delete custom[CONSTRUCTION_KEY]
  return { ...o.metadata, custom }
}

/** The artwork a board or a copy was made of, by id: what it replaces when it is made again. */
const OF_KEY = 'lattice.construction.of'

export const madeOf = (o: AnyObject | undefined): string[] => (o?.metadata.custom?.[OF_KEY] ?? '').split(' ').filter(Boolean)

export function markedOf(o: AnyObject, role: ConstructionRole, of: readonly string[]): CreativeObjectMetadata {
  const m = marked(o, role)
  return { ...m, custom: { ...m.custom, [OF_KEY]: of.join(' ') } }
}

/** Inside a board — a construction line is never construction evidence. */
export function inBoard(tree: AnyTree, id: string): boolean {
  return constructionRole(tree.objects[id]) === 'board' || ancestorsOf(tree, id).some((a) => constructionRole(a) === 'board')
}

/* ------------------------------------------------------------------ */
/* Coordinates                                                         */
/* ------------------------------------------------------------------ */

export const up = (p: Point): Pt => [p.x, -p.y]
export const down = (p: Pt): Point => ({ x: p[0], y: -p[1] })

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
export function constructionSources({ tree }: { tree: AnyTree }, ids: readonly string[]): string[] {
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
function compoundShapeItem(tree: AnyTree, o: AnyObject, hidden: boolean, painted: Painted): VectorItem {
  const world = worldTransform(tree, o.id)
  const paths = (painted(o)?.geometry.subpaths ?? []).map((sp, i) => subpathItem(sp, world, `${o.id}#${i}`))
  if (paths.length === 1) return { ...paths[0], key: o.id, hidden }
  return { kind: 'compound', key: o.id, hidden, paths }
}

function itemOf(tree: AnyTree, o: AnyObject, hidden: boolean, { measure = () => null, painted }: Reading): VectorItem {
  const other = (what: 'text' | 'raster' | 'symbol' | 'other'): VectorItem => {
    const r = measure(o.id)
    return { kind: 'other', key: o.id, what, hidden, bounds: r && r.width >= 0 && r.height >= 0 ? boundsUp(r) : null, offset: [0, 0] }
  }
  if (isBoolean(o)) return painted ? compoundShapeItem(tree, o, hidden, painted) : other('other')
  switch (o.domain.type) {
    case 'trace.layer':
    case 'trace.group': {
      const kids = childrenOf(tree, o.id)
      const group = o.domain.type === 'trace.group' ? (o.domain as GroupLike) : null
      // a clipping group's, or a masked group's, topmost child paints nothing of its own
      const special = group && (group.clip || group.mask) ? kids[kids.length - 1] : undefined
      // topmost first, as Illustrator lists page items
      const children = [...kids].reverse().map((c) => {
        const item = itemOf(tree, c, c.flags.hidden, { measure, painted })
        return c === special ? asClip(item) : item
      })
      return { kind: 'group', key: o.id, hidden, children }
    }
    case 'trace.path': {
      const world = worldTransform(tree, o.id)
      const paths = (o.domain as PathLike).geometry.subpaths.map((sp, i) => subpathItem(sp, world, `${o.id}#${i}`))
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
export function vectorItems(tree: AnyTree, ids: readonly string[], reading: Reading = {}): VectorItem[] {
  return ids.filter((id) => tree.objects[id]).map((id) => itemOf(tree, tree.objects[id], effectiveFlags(tree, id).hidden, reading))
}

/* ------------------------------------------------------------------ */
/* Writing a geometrized copy back                                    */
/* ------------------------------------------------------------------ */

const close = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9

function samePath(a: VectorPath, b: VectorPath): boolean {
  return a.points.length === b.points.length && a.points.every((p, i) => close(p.anchor, b.points[i].anchor) && close(p.left, b.points[i].left) && close(p.right, b.points[i].right))
}

/**
 * A source anchor's kind after its handles moved: the author's intent where the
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
    // a rebuilt outline has anchors of its own, and says which are smooth
    return { ...a, kind: p.smooth === undefined ? keptKind((original.kinds[i] as AnchorKind) ?? 'c', a) : p.smooth ? 's' : 'c' }
  })
  return subpathFrom(anchors, path.closed)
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
 * What became of a compound shape's result (37.24): nothing, one rigid move,
 * or a change of shape.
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
function compoundBack(tree: AnyTree, o: AnyObject, copy: VectorItem, painted: Painted): PathLike | null {
  const result = painted(o)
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

/** The geometry a rebuilt path or compound writes back, or null when nothing moved. */
function geometryBack(tree: AnyTree, o: AnyObject, source: VectorItem, copy: VectorItem): PathGeometry | null {
  const inverse = invert(worldTransform(tree, o.id))
  if (!inverse) return null
  const sp = (o.domain as PathLike).geometry.subpaths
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
 * its world placement kept; every path rebuilt given its new geometry (a
 * live shape becomes a plain path, as any direct edit makes it), every part
 * moved whole moved by its transform. A compound shape (37.24) is copied live
 * when its result kept its shape — moved whole by its transform if it was
 * only moved — and as its expanded result when it was rebuilt, its operands
 * left behind: the rebuilt outline is the result's, and no edit of the
 * operands would draw it.
 */
export function geometrizedObjects<D extends DomainPayload>(
  tree: CreativeTree<D>,
  sources: readonly string[],
  items: readonly VectorItem[],
  copies: readonly VectorItem[],
  layerId: string,
  painted?: Painted,
): { objects: CreativeObject<D>[]; roots: string[]; from: Map<string, string> } {
  const keys = orderKeysAfter(null, sources.length)
  const objects: CreativeObject<D>[] = []
  const roots: string[] = []
  const from = new Map<string, string>()
  sources.forEach((rootId, r) => {
    const byKey = new Map<string, { source: VectorItem; copy: VectorItem }>()
    pairs(items[r], copies[r], byKey)
    const ids = new Map<string, string>()
    const all = withinOf(tree, rootId)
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
      let domain: DomainPayload = ownPaint(o.domain)
      const pair = byKey.get(o.id)
      let offset: Pt | null = pair && pair.copy.kind === 'other' ? pair.copy.offset : null
      if (pair && painted && isBoolean(o)) {
        const change = compoundChange(pair.source, pair.copy)
        if (change.kind === 'moved') offset = change.by
        else if (change.kind === 'reshaped') {
          const path = compoundBack(tree, o, pair.copy, painted)
          if (path) {
            domain = ownPaint(path)
            expanded.add(o.id)
          }
        }
      }
      if (pair && o.domain.type === 'trace.path') {
        const geometry = geometryBack(tree, o, pair.source, pair.copy)
        if (geometry) {
          const { shape: _shape, ...rest } = domain as PathLike
          void _shape
          domain = { ...rest, geometry } as PathLike
        }
      }
      if (offset && (offset[0] !== 0 || offset[1] !== 0)) {
        // moved whole: in document space by (dx, −dy), applied through the parent's frame
        const move = translation(offset[0], -offset[1])
        const parentWorld = isRoot ? IDENTITY : worldTransform(tree, o.parentId!)
        const inverse = invert(parentWorld) ?? IDENTITY
        transform = compose(inverse, compose(move, compose(parentWorld, transform)))
      }
      from.set(ids.get(o.id)!, o.id)
      objects.push({
        ...o,
        id: ids.get(o.id)!,
        parentId: isRoot ? layerId : ids.get(o.parentId!)!,
        order: isRoot ? keys[r] : o.order,
        transform,
        domain: domain as D,
        // what the panel locked is the source, not its copy: the copy starts unlocked and unmarked
        ...(constructionRole(o) === 'source' ? { flags: { ...o.flags, locked: false }, metadata: marked(o, null) } : {}),
      })
    }
    roots.push(ids.get(rootId)!)
  })
  return { objects, roots, from }
}

/* ------------------------------------------------------------------ */
/* Writing a board                                                     */
/* ------------------------------------------------------------------ */

function inkColor(style: ConstructionStyle, ink: Ink): CreativeColor {
  const hex = ink === 'primary' ? style.colorPrimary : ink === 'secondary' ? style.colorSecondary : style.colorAccent
  return fromHex(hex) ?? srgb(0, 0.63, 0.82)
}

function strokeAppearance(style: ConstructionStyle, look: StrokeLook) {
  const a = plainAppearance(null, inkColor(style, look.ink), { width: Math.max(0.01, look.width), dash: look.dash ? [...look.dash] : [] })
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
): { root: AnyObject; objects: AnyObject[]; layers: string[] } {
  const rootId = newObjectId()
  const base = plainLayer(options.name, options.order, style.colorPrimary.toLowerCase(), null, rootId)
  const root: AnyObject = { ...base, flags: { ...base.flags, locked: options.lock }, metadata: marked(base, 'board') }
  const keys = orderKeysAfter(null, drawing.layers.length)
  const layers = drawing.layers.map((layer, i) => boardLayer(layer, style, words, rootId, keys[i]))
  return { root, objects: [root, ...layers.flat()], layers: layers.map(([sub]) => sub.id) }
}

/** One sublayer of a board, itself first. */
export function boardLayer(layer: DrawLayer, style: ConstructionStyle, words: ConstructionWords, rootId: string, order: string): AnyObject[] {
  const objects: AnyObject[] = []

  const shapeObject = (parentId: string, order: string, name: string, params: ShapeParams, look: StrokeLook, transform: Matrix = IDENTITY) => {
    objects.push(plainPath({ parentId, order, name, geometry: shapeGeometry(params), appearance: strokeAppearance(style, look), transform, shape: params }))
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
            createObject({
              name: s.text,
              parentId,
              order,
              transform: translation(s.x, -s.y),
              domain: {
                type: 'trace.text',
                kind: 'point',
                content: richFromPlain(s.text, { size: s.size }, { p: { align: 'center' } }),
                appearance: plainAppearance(inkColor(style, s.ink), null),
              } as TextLike,
            }),
          )
          return
        case 'group': {
          const g = createObject({ name: s.name, parentId, order, domain: { type: 'trace.group', appearance: { items: [], opacity: Math.max(0, Math.min(1, s.opacity / 100)), blend: 'normal' } } as DomainPayload })
          objects.push(g)
          write(g.id, s.children)
          return
        }
      }
    })
  }

  const sub = plainLayer(layer.name, order, style.colorPrimary.toLowerCase(), rootId)
  objects.push(sub)
  write(sub.id, layer.shapes)
  return objects
}
