import { EMPTY_RECT, type Rect } from '../../../object/bounds'
import { effectiveFlags, ancestorsOf } from '../../../object/tree'
import { translation } from '../../../object/transform'
import { batch, type TracePatch } from '../model/patch'
import { objectSelection, type TraceSelection } from '../model/selection'
import type { TracePayload } from '../model/types'
import type { Edit } from './pathOps'
import { transformPatch, transformTargets } from './transform'

/**
 * Align and distribute (26.10) — what the shared Align tool (25.3) does in
 * Trace, as one undoable step.
 *
 * ## Aligned to what
 *
 * - **the selection**: its bounding box, as every editor's default;
 * - **a key object**: one of the selected objects, which stays put while the
 *   others move to it;
 * - **the artboard**: the active artboard's rectangle.
 *
 * Boxes are the selection frame's — geometric or visual, whichever the
 * person chose (26.2) — so what lines up is what the frame shows.
 *
 * ## Distributing
 *
 * By edges or centres: the first and last objects along the axis stay, and
 * those between are spaced so the chosen line is evenly spread. By
 * **spacing**: the gaps between neighbours are made equal — or exactly the
 * number given, measured from the key object when there is one.
 */

export type AlignEdge = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom'

export const ALIGN_EDGES: readonly AlignEdge[] = ['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom']

export type DistributeKind = AlignEdge | 'hspace' | 'vspace'

export const DISTRIBUTE_KINDS: readonly DistributeKind[] = ['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom', 'hspace', 'vspace']

export type AlignTo = 'selection' | 'key' | 'artboard'

export interface AlignOptions {
  to: AlignTo
  /** The key object, when aligning to one. */
  keyId?: string | null
  /** The artboard's rectangle, when aligning to it. */
  artboard?: Rect | null
  /** The box an object is measured by — the frame's, geometric or visual. */
  boxOf: (id: string) => Rect
}

interface Item {
  id: string
  box: Rect
}

/** The selected objects that move: whole, unlocked, none inside another selected one. */
function items(payload: TracePayload, selection: TraceSelection, boxOf: (id: string) => Rect): Item[] {
  const tree = payload.tree
  const ids = transformTargets(payload, selection).filter((id) => tree.objects[id] && !effectiveFlags(tree, id).locked)
  const set = new Set(ids)
  return ids
    .filter((id) => !ancestorsOf(tree, id).some((a) => set.has(a.id)))
    .map((id) => ({ id, box: boxOf(id) }))
    .filter((i) => i.box !== EMPTY_RECT)
}

function union(boxes: readonly Rect[]): Rect {
  const x = Math.min(...boxes.map((b) => b.x))
  const y = Math.min(...boxes.map((b) => b.y))
  return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y }
}

/** Where an edge or centre line of a box is, along its axis. */
export function lineOf(box: Rect, edge: AlignEdge): number {
  switch (edge) {
    case 'left':
      return box.x
    case 'hcenter':
      return box.x + box.width / 2
    case 'right':
      return box.x + box.width
    case 'top':
      return box.y
    case 'vcenter':
      return box.y + box.height / 2
    case 'bottom':
      return box.y + box.height
  }
}

const horizontal = (edge: AlignEdge | DistributeKind) => edge === 'left' || edge === 'hcenter' || edge === 'right' || edge === 'hspace'

function moves(payload: TracePayload, offsets: { id: string; d: number }[], axis: 'x' | 'y'): TracePatch | null {
  const steps: (TracePatch | null)[] = []
  for (const { id, d } of offsets) {
    if (Math.abs(d) < 1e-9) continue
    steps.push(transformPatch(payload, objectSelection([id]), axis === 'x' ? translation(d, 0) : translation(0, d)))
  }
  return batch(steps)
}

/** The reference a selection aligns to, and which object — if any — stays still. */
function reference(all: Item[], options: AlignOptions): { box: Rect; still: string | null } | null {
  if (options.to === 'artboard') return options.artboard ? { box: options.artboard, still: null } : null
  if (options.to === 'key') {
    const key = all.find((i) => i.id === options.keyId)
    if (key) return { box: key.box, still: key.id }
  }
  return all.length ? { box: union(all.map((i) => i.box)), still: null } : null
}

/** Align the selection's objects on one edge or centre line. */
export function alignSelection(payload: TracePayload, selection: TraceSelection, edge: AlignEdge, options: AlignOptions): Edit {
  const all = items(payload, selection, options.boxOf)
  // aligning one object needs something other than itself to align to
  if (!all.length || (all.length < 2 && options.to === 'selection')) return { patch: null }
  const ref = reference(all, options)
  if (!ref) return { patch: null }
  const target = lineOf(ref.box, edge)
  const axis = horizontal(edge) ? 'x' : 'y'
  const offsets = all.filter((i) => i.id !== ref.still).map((i) => ({ id: i.id, d: target - lineOf(i.box, edge) }))
  return { patch: moves(payload, offsets, axis) }
}

/**
 * Centre the selection's objects on both axes at once (36.21): Illustrator's
 * panel has it beside the six edges, and doing it as two clicks is two undo
 * steps and a moment where the drawing is half-aligned.
 */
export function centerSelection(payload: TracePayload, selection: TraceSelection, options: AlignOptions): Edit {
  const all = items(payload, selection, options.boxOf)
  if (!all.length || (all.length < 2 && options.to === 'selection')) return { patch: null }
  const ref = reference(all, options)
  if (!ref) return { patch: null }
  const cx = lineOf(ref.box, 'hcenter')
  const cy = lineOf(ref.box, 'vcenter')
  const steps: (TracePatch | null)[] = []
  for (const it of all) {
    if (it.id === ref.still) continue
    const dx = cx - lineOf(it.box, 'hcenter')
    const dy = cy - lineOf(it.box, 'vcenter')
    if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) continue
    steps.push(transformPatch(payload, objectSelection([it.id]), translation(dx, dy)))
  }
  return { patch: batch(steps) }
}

/**
 * Distribute the selection's objects. `spacing` fixes the gap for the
 * spacing kinds; without it the gaps are made equal within the span the
 * objects already cover (or the artboard's, aligned to it).
 */
export function distributeSelection(payload: TracePayload, selection: TraceSelection, kind: DistributeKind, options: AlignOptions & { spacing?: number | null }): Edit {
  const all = items(payload, selection, options.boxOf)
  const axis = horizontal(kind) ? 'x' : 'y'
  const start = (b: Rect) => (axis === 'x' ? b.x : b.y)
  const size = (b: Rect) => (axis === 'x' ? b.width : b.height)
  if (kind === 'hspace' || kind === 'vspace') {
    if (all.length < 2 || (all.length < 3 && options.spacing == null && options.to !== 'artboard')) return { patch: null }
    const sorted = [...all].sort((a, b) => start(a.box) - start(b.box) || (a.id < b.id ? -1 : 1))
    const offsets: { id: string; d: number }[] = []
    if (options.spacing != null && Number.isFinite(options.spacing)) {
      // an exact gap, from the key object if there is one, else from the first
      const gap = options.spacing
      const anchorIndex = Math.max(0, options.to === 'key' ? sorted.findIndex((i) => i.id === options.keyId) : 0)
      const pos = new Map<string, number>()
      pos.set(sorted[anchorIndex].id, start(sorted[anchorIndex].box))
      for (let i = anchorIndex + 1; i < sorted.length; i++) {
        const prev = sorted[i - 1]
        pos.set(sorted[i].id, pos.get(prev.id)! + size(prev.box) + gap)
      }
      for (let i = anchorIndex - 1; i >= 0; i--) {
        const next = sorted[i + 1]
        pos.set(sorted[i].id, pos.get(next.id)! - gap - size(sorted[i].box))
      }
      for (const it of sorted) offsets.push({ id: it.id, d: pos.get(it.id)! - start(it.box) })
    } else {
      const span = options.to === 'artboard' && options.artboard ? options.artboard : union(sorted.map((i) => i.box))
      const total = sorted.reduce((n, i) => n + size(i.box), 0)
      const gap = (size(span) - total) / (sorted.length - 1)
      let at = start(span)
      for (const it of sorted) {
        offsets.push({ id: it.id, d: at - start(it.box) })
        at += size(it.box) + gap
      }
    }
    return { patch: moves(payload, offsets, axis) }
  }
  const edge = kind as AlignEdge
  if (all.length < 3 && options.to !== 'artboard') return { patch: null }
  const sorted = [...all].sort((a, b) => lineOf(a.box, edge) - lineOf(b.box, edge) || (a.id < b.id ? -1 : 1))
  let first: number
  let last: number
  if (options.to === 'artboard' && options.artboard) {
    // spread across the artboard: the outermost boxes sit on its edges
    const a = options.artboard
    first = lineOf({ ...sorted[0].box, x: axis === 'x' ? a.x : sorted[0].box.x, y: axis === 'y' ? a.y : sorted[0].box.y }, edge)
    const tail = sorted[sorted.length - 1].box
    last = lineOf({ ...tail, x: axis === 'x' ? a.x + a.width - tail.width : tail.x, y: axis === 'y' ? a.y + a.height - tail.height : tail.y }, edge)
  } else {
    first = lineOf(sorted[0].box, edge)
    last = lineOf(sorted[sorted.length - 1].box, edge)
  }
  const step = sorted.length > 1 ? (last - first) / (sorted.length - 1) : 0
  const offsets = sorted.map((it, i) => ({ id: it.id, d: first + step * i - lineOf(it.box, edge) }))
  return { patch: moves(payload, offsets, axis) }
}
