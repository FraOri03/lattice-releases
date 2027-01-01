import { creativeClipboard, negotiatePaste, type ClipboardPayload, type PasteCapability } from '../../../services/clipboard'
import type { Rect } from '../../../object/bounds'
import { orderBetween, orderKeysAfter } from '../../../object/node'
import { compose, IDENTITY, invert, type Matrix } from '../../../object/transform'
import { ancestorsOf, childrenOf, worldTransform } from '../../../object/tree'
import { geometryBounds } from '../geometry/path'
import { basicAppearance, paints } from '../model/appearance'
import { mainSymbolOf } from '../model/components'
import { pathObject } from '../model/document'
import { batch, subtree } from '../model/patch'
import type { SceneIndex } from '../model/scene'
import { objectSelection, partOwners, type TraceSelection } from '../model/selection'
import { instanceOwner, symbolClosure } from '../model/symbols'
import { TRACE_MODE_ID, type Appearance, type TraceObject, type TracePattern, type TracePayload, type TraceSymbol } from '../model/types'
import { readVectorClip, type VectorClip, type VectorClipItem } from '../model/vectorClip'
import type { Edit } from './pathOps'
import { withSymbols } from './symbols'
import { copySubtree } from './transform'

/**
 * Cut, copy and paste of objects (the suite's clipboard, 25.5).
 *
 * ## What is copied
 *
 * The objects selected whole, the paths selected by their anchors — whole, as
 * the object they are — and a selected layer's contents in its place. Each is
 * taken with everything under it, and with where it *is*: its transform in the
 * document's space, so it can be put down under any parent and still lie where
 * it lay.
 *
 * What an object points at is copied beside it — the symbols its instances
 * draw, with every symbol those place, and the patterns its paints repeat — so
 * a paste into another drawing brings them along instead of leaving an instance
 * of nothing and a fill of nothing. An image is the project's (26.12): it is
 * pasted by reference inside its project, and left out of a paste into another
 * one, where its bytes are not.
 *
 * ## What is written
 *
 * Two forms, best first, as the clipboard asks (25.5): `native`, which is the
 * above and which only Trace reads; and `vector`, the paths alone in the shared
 * path model with the colours that can travel, which is what a raster
 * environment makes shape layers of. The second is marked lossy when it left
 * something out — a gradient, type, an effect — so the one who pastes it can
 * say so.
 *
 * ## Where a paste lands
 *
 * In the entered group, else the layer of the selection, else the topmost layer
 * that can be drawn into (`drawingParent`), above everything there and in the
 * order it was stacked. **Paste** centres it in the window, as the vector
 * editors do — a copy that lands exactly on its original is a copy nobody sees,
 * so where the middle of the window is where it was copied from, or where the
 * last paste of it went, it steps aside by 16 screen pixels (the editor's
 * `pasteClipboard`); **Paste in place** puts it where it was copied from, and
 * stays there.
 *
 * A main component pastes as an instance of it, as a duplicate does (37.10):
 * one component has one main.
 */

export const TRACE_PASTE: PasteCapability = { modeId: TRACE_MODE_ID, accepts: ['native', 'vector'] }

/** One copied object with everything under it: a parent before its children, the root first. */
export interface ClipRoot {
  id: string
  /** The root's own space to the document's, as it was when copied. */
  world: Matrix
  objects: TraceObject[]
}

/** Trace's `native` form. */
export interface TraceClip {
  /** Bottom first: the order they were stacked in, which a paste keeps. */
  roots: ClipRoot[]
  /** The symbols the copied instances draw, and every symbol those place. */
  symbols: TraceSymbol[]
  /** The patterns the copied paints repeat. */
  patterns: TracePattern[]
  /** What was copied, boxed, in the document's space — what Paste centres. Null when it could not be measured. */
  bounds: Rect | null
  /** Images are the project's: a paste into another project leaves them out. */
  projectId: string
}

/** A selected layer stands for what is in it, sublayers too; anything else is itself. */
function contents(payload: TracePayload, id: string): string[] {
  const o = payload.tree.objects[id]
  if (!o) return []
  if (o.domain.type !== 'trace.layer') return [id]
  return childrenOf(payload.tree, id).flatMap((c) => contents(payload, c.id))
}

/** Where an object is in the stack, as the order keys from the top of the tree down to it. */
function stackPath(payload: TracePayload, id: string): string[] {
  return [...ancestorsOf(payload.tree, id), payload.tree.objects[id]].map((o) => o.order)
}

function byStack(a: readonly string[], b: readonly string[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  return a.length - b.length
}

/** The pattern ids an appearance, or an instance's overrides, paint with. */
function patternIds(value: unknown, out: Set<string>): void {
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const v of value) patternIds(v, out)
    return
  }
  const record = value as Record<string, unknown>
  if (record.type === 'pattern' && typeof record.patternId === 'string') out.add(record.patternId)
  for (const key in record) patternIds(record[key], out)
}

/** Only where paint is kept: a path's geometry is numbers by the thousand and holds none. */
function paintOf(o: TraceObject): unknown[] {
  const d = o.domain
  if (d.type === 'trace.instance') return [d.overrides]
  if (d.type === 'trace.layer') return []
  return [d.appearance]
}

/** The roots a copy takes: what is selected, without what is inside something else selected. */
export function copyTargets(payload: TracePayload, selection: TraceSelection): string[] {
  const tree = payload.tree
  // what is drawn inside an instance is its symbol's: the instance is what is copied (26.9)
  const picked = [...selection.objects, ...partOwners(selection)].map(instanceOwner).flatMap((id) => contents(payload, id))
  const chosen = new Set(picked.filter((id) => !!tree.objects[id]))
  const roots = [...chosen].filter((id) => !ancestorsOf(tree, id).some((a) => chosen.has(a.id)))
  const paths = new Map(roots.map((id) => [id, stackPath(payload, id)]))
  return roots.sort((a, b) => byStack(paths.get(a)!, paths.get(b)!))
}

/** The selection as Trace's native clipboard form, or null when it holds nothing that can be copied. */
export function clipOf(payload: TracePayload, scene: SceneIndex | null, selection: TraceSelection, projectId: string): TraceClip | null {
  const tree = payload.tree
  const ids = copyTargets(payload, selection)
  if (!ids.length) return null
  const roots: ClipRoot[] = ids.map((id) => ({ id, world: worldTransform(tree, id), objects: subtree(tree, id) }))

  const symbolIds = new Set<string>()
  const patterns = new Set<string>()
  for (const root of roots) {
    for (const o of root.objects) {
      if (o.domain.type === 'trace.instance') symbolIds.add(o.domain.symbolId)
      const main = mainSymbolOf(o)
      if (main) symbolIds.add(main)
      patternIds(paintOf(o), patterns)
    }
  }
  const symbols = symbolClosure(tree, [...symbolIds])
  for (const s of symbols) for (const o of s.objects) patternIds(paintOf(o), patterns)

  // degenerate boxes count — a horizontal line has no height and is still somewhere
  let box: { x0: number; y0: number; x1: number; y1: number } | null = null
  for (const id of ids) {
    const g = scene?.get(id)?.geometric
    if (!g || ![g.x, g.y, g.width, g.height].every(Number.isFinite)) continue
    box = box
      ? { x0: Math.min(box.x0, g.x), y0: Math.min(box.y0, g.y), x1: Math.max(box.x1, g.x + g.width), y1: Math.max(box.y1, g.y + g.height) }
      : { x0: g.x, y0: g.y, x1: g.x + g.width, y1: g.y + g.height }
  }

  return {
    roots,
    symbols,
    patterns: (payload.patterns ?? []).filter((p) => patterns.has(p.id)),
    bounds: box ? { x: box.x0, y: box.y0, width: box.x1 - box.x0, height: box.y1 - box.y0 } : null,
    projectId,
  }
}

/* ------------------------------------------------------------------ */
/* The portable form                                                   */
/* ------------------------------------------------------------------ */

/** A stack that the portable form says whole: at most one fill and one stroke, both flat colours or none, and nothing else done to them. */
function portable(appearance: Appearance): boolean {
  if (appearance.opacity !== 1 || appearance.blend !== 'normal' || appearance.effects?.length) return false
  const drawn = appearance.items.filter(paints)
  if (drawn.filter((i) => i.kind === 'fill').length > 1 || drawn.filter((i) => i.kind === 'stroke').length > 1) return false
  return drawn.every((i) => i.paint.type === 'solid' && i.opacity === 1 && i.blend === 'normal' && !i.effects?.length && (i.kind === 'fill' || (i.stroke.align === 'center' && !i.stroke.profile?.length)))
}

/**
 * The copied paths as the clipboard's `vector` form, and whether saying them
 * that way left something out. Geometry and placement are exact; of the paint,
 * the topmost flat fill and the topmost flat stroke travel.
 */
export function vectorOf(clip: TraceClip): { clip: VectorClip; lossy: boolean } {
  const items: VectorClipItem[] = []
  let lossy = false
  for (const root of clip.roots) {
    const worlds = new Map<string, Matrix>()
    for (const o of root.objects) {
      const world = o.id === root.id ? root.world : compose(worlds.get(o.parentId ?? '') ?? IDENTITY, o.transform)
      worlds.set(o.id, world)
      const d = o.domain
      if (d.type === 'trace.group') {
        // a compound shape, a clipping group, a mask and a group's own paint are all more than their paths
        if (d.boolean || d.clip || d.mask || d.appearance) lossy = true
        continue
      }
      if (d.type !== 'trace.path') {
        lossy = true
        continue
      }
      if (o.flags.hidden) continue
      if (!portable(d.appearance)) lossy = true
      const drawn = d.appearance.items.filter(paints)
      const fill = [...drawn].reverse().find((i) => i.kind === 'fill' && i.paint.type === 'solid')
      const stroke = [...drawn].reverse().find((i) => i.kind === 'stroke' && i.paint.type === 'solid')
      items.push({
        geometry: d.geometry,
        rule: d.fillRule,
        fill: fill?.paint.type === 'solid' ? fill.paint.color : null,
        stroke:
          stroke?.kind === 'stroke' && stroke.paint.type === 'solid'
            ? { color: stroke.paint.color, width: stroke.stroke.width, join: stroke.stroke.join, cap: stroke.stroke.cap, miterLimit: stroke.stroke.miterLimit, dash: stroke.stroke.dash }
            : null,
        matrix: world,
        name: o.name,
      })
    }
  }
  return { clip: { items }, lossy }
}

/** What Trace puts on the clipboard: its own form first, then the paths for everybody else. */
export function clipboardPayload(clip: TraceClip, documentId: string, now: number): ClipboardPayload {
  const vector = vectorOf(clip)
  return {
    representations: [
      { kind: 'native', modeId: TRACE_MODE_ID, data: clip, lossy: false },
      ...(vector.clip.items.length ? [{ kind: 'vector' as const, data: vector.clip, lossy: vector.lossy, ...(vector.lossy ? { lossKey: 'trace.edit.vectorLoss' } : {}) }] : []),
    ],
    sourceModeId: TRACE_MODE_ID,
    sourceDocumentId: documentId,
    copiedAt: now,
  }
}

/** Paths from another environment, as a clip Trace can paste: each a path where its source placed it. */
function clipFromVector(vector: VectorClip, pathName: string): TraceClip {
  const roots: ClipRoot[] = vector.items.map((item) => {
    const o = pathObject({
      name: item.name ?? pathName,
      parentId: '',
      order: '',
      geometry: item.geometry,
      fillRule: item.rule ?? 'nonzero',
      appearance: basicAppearance(item.fill ?? null, item.stroke?.color ?? null, item.stroke ? { width: item.stroke.width, join: item.stroke.join ?? 'miter', cap: item.stroke.cap ?? 'butt', miterLimit: item.stroke.miterLimit ?? 4, dash: [...(item.stroke.dash ?? [])] } : {}),
    })
    return { id: o.id, world: item.matrix ?? IDENTITY, objects: [o] }
  })
  // where they lie, so a paste can bring them into view; degenerate boxes count, as they do for Trace's own
  let box: { x0: number; y0: number; x1: number; y1: number } | null = null
  vector.items.forEach((item, i) => {
    const g = geometryBounds(item.geometry, roots[i].world)
    if (![g.x, g.y, g.width, g.height].every(Number.isFinite)) return
    box = box
      ? { x0: Math.min(box.x0, g.x), y0: Math.min(box.y0, g.y), x1: Math.max(box.x1, g.x + g.width), y1: Math.max(box.y1, g.y + g.height) }
      : { x0: g.x, y0: g.y, x1: g.x + g.width, y1: g.y + g.height }
  })
  const b = box as { x0: number; y0: number; x1: number; y1: number } | null
  return { roots, symbols: [], patterns: [], bounds: b ? { x: b.x0, y: b.y0, width: b.x1 - b.x0, height: b.y1 - b.y0 } : null, projectId: '' }
}

/** Whether the clipboard holds something Trace can paste — what a menu enables Paste on. */
export function canPaste(payload: ClipboardPayload | null = creativeClipboard.read()): boolean {
  return !!payload && negotiatePaste(payload, TRACE_PASTE).ok
}

/** What the clipboard holds that Trace can paste, and what pasting it loses, if anything. */
export function readClipboard(pathName: string, payload: ClipboardPayload | null = creativeClipboard.read()): { clip: TraceClip; warnKey?: string } | null {
  if (!payload) return null
  const negotiated = negotiatePaste(payload, TRACE_PASTE)
  if (!negotiated.ok) return null
  const rep = negotiated.representation
  if (rep.kind === 'native') {
    const clip = rep.data as TraceClip
    return clip && Array.isArray(clip.roots) && clip.roots.length ? { clip } : null
  }
  const vector = readVectorClip(rep.data)
  return vector ? { clip: clipFromVector(vector, pathName), ...(negotiated.warnKey ? { warnKey: negotiated.warnKey } : {}) } : null
}

/* ------------------------------------------------------------------ */
/* Pasting                                                             */
/* ------------------------------------------------------------------ */

export interface PasteTarget {
  /** The container the copies go into, above everything there. */
  parentId: string
  /** Moves what was copied, in the document's space; the identity pastes in place. */
  shift: Matrix
  projectId: string
  /** The group the person has entered, kept as the selection's scope when the paste lands in it. */
  scope: string | null
  /**
   * Where in the stacking order (Illustrator's Paste in Front / in Back): right
   * above or right below `beside` — the selected object the paste is next to —
   * or, with none, on top of or under everything in the container. Absent: on top.
   */
  stack?: { at: 'front' | 'back'; beside: string | null }
}

/** `count` order keys strictly between `a` and `b`, ascending. */
function orderKeysBetween(a: string | null, b: string | null, count: number): string[] {
  const keys: string[] = []
  let low = a
  for (let i = 0; i < count; i++) {
    low = orderBetween(low, b)
    keys.push(low)
  }
  return keys
}

/**
 * The clip as copies under `parentId`: one insert, with the symbols and the
 * patterns this drawing does not have yet, and the copies selected.
 */
export function pasteClip(payload: TracePayload, clip: TraceClip, target: PasteTarget): Edit {
  const tree = payload.tree
  if (!tree.objects[target.parentId]) return { patch: null }
  const toParent = invert(worldTransform(tree, target.parentId)) ?? IDENTITY
  // a clip that names no project came from another environment and holds no image
  const foreign = !!clip.projectId && clip.projectId !== target.projectId
  const kept = clip.roots
    .map((root) => ({ ...root, objects: foreign ? root.objects.filter((o) => o.domain.type !== 'trace.image') : root.objects }))
    .filter((root) => root.objects.some((o) => o.id === root.id))
  if (!kept.length) return { patch: null }

  const siblings = childrenOf(tree, target.parentId)
  let orders = orderKeysAfter(siblings[siblings.length - 1]?.order ?? null, kept.length)
  if (target.stack) {
    const i = target.stack.beside ? siblings.findIndex((o) => o.id === target.stack!.beside) : -1
    if (target.stack.at === 'front' && i >= 0) orders = orderKeysBetween(siblings[i].order, siblings[i + 1]?.order ?? null, kept.length)
    else if (target.stack.at === 'back') {
      const above = i >= 0 ? siblings[i].order : (siblings[0]?.order ?? null)
      const below = i >= 0 ? (siblings[i - 1]?.order ?? null) : null
      orders = orderKeysBetween(below, above, kept.length)
    }
  }
  const objects: TraceObject[] = []
  const roots: string[] = []
  kept.forEach((root, i) => {
    const copy = copySubtree(root.objects, root.id, {
      parentId: target.parentId,
      order: orders[i],
      transform: compose(toParent, compose(target.shift, root.world)),
    })
    objects.push(...copy.objects)
    roots.push(copy.rootId)
  })

  const haveSymbols = new Set((payload.symbols ?? []).map((s) => s.id))
  const symbols = clip.symbols.filter((s) => !haveSymbols.has(s.id))
  const havePatterns = new Set((payload.patterns ?? []).map((p) => p.id))
  const patterns = clip.patterns.filter((p) => !havePatterns.has(p.id))
  return {
    patch: batch([
      symbols.length ? { op: 'setSymbols', symbols: withSymbols(payload, symbols) } : null,
      patterns.length ? { op: 'setPatterns', patterns: [...(payload.patterns ?? []), ...patterns] } : null,
      { op: 'insert', objects },
    ]),
    selection: objectSelection(roots, target.scope === target.parentId ? target.scope : null),
  }
}
