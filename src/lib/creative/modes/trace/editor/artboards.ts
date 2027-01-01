import { nid } from '@/lib/id'
import { orderBetween } from '../../../object/node'
import { childrenOf, effectiveFlags } from '../../../object/tree'
import { translation, type Matrix } from '../../../object/transform'
import { EMPTY_RECT, type Rect } from '../../../object/bounds'
import { artboard, layersOf, sortedArtboards } from '../model/document'
import { batch, type TracePatch } from '../model/patch'
import { SceneIndex } from '../model/scene'
import type { TraceSelection } from '../model/selection'
import type { Artboard, TraceGuide, TracePayload } from '../model/types'
import type { Edit } from './pathOps'

/**
 * Artboards (26.10): creating, duplicating, deleting, reordering, renaming,
 * resizing and moving them — with their artwork or without — and fitting one
 * to its artwork. Each an undoable step, as every edit is.
 *
 * ## An artboard is not a page
 *
 * It frames part of the canvas and is a unit of export (26.12): the drawing
 * lives on the canvas, not in the artboard, so an object can sit across two
 * artboards or on none. That is why "with its artwork" is a choice when an
 * artboard moves, and what moves is what lies *wholly* inside it — the rule
 * every vector editor settled on. Folio's pages (29.2) are containers; this
 * model stays close enough to them (a rectangle, a name, an order, bleed and
 * slug) that the two never disagree about what those words mean.
 */

/** Sizes a new artboard can start from, in document units (points). */
export interface ArtboardPreset {
  id: string
  width: number
  height: number
}

const MM = 72 / 25.4

export const ARTBOARD_PRESETS: readonly ArtboardPreset[] = [
  { id: 'screen1080', width: 1920, height: 1080 },
  { id: 'screen720', width: 1280, height: 720 },
  { id: 'phone', width: 390, height: 844 },
  { id: 'tablet', width: 820, height: 1180 },
  { id: 'square', width: 1080, height: 1080 },
  { id: 'portrait', width: 1080, height: 1350 },
  { id: 'story', width: 1080, height: 1920 },
  { id: 'a3', width: 297 * MM, height: 420 * MM },
  { id: 'a4', width: 210 * MM, height: 297 * MM },
  { id: 'a5', width: 148 * MM, height: 210 * MM },
  { id: 'letter', width: 612, height: 792 },
  { id: 'legal', width: 612, height: 1008 },
  { id: 'card', width: 85 * MM, height: 55 * MM },
  { id: 'icon', width: 24, height: 24 },
]

/** The artboards, in order, as a list to edit. */
function listOf(payload: TracePayload): Artboard[] {
  return sortedArtboards(payload.artboards)
}

/** An order key after every artboard. */
function lastOrder(payload: TracePayload): string {
  const list = listOf(payload)
  return orderBetween(list[list.length - 1]?.order ?? null, null)
}

/** The artboard under a document point: the topmost of those containing it. */
export function artboardAt(payload: TracePayload, p: { x: number; y: number }): Artboard | null {
  const list = listOf(payload)
  for (let i = list.length - 1; i >= 0; i--) {
    const a = list[i]
    if (p.x >= a.x && p.x <= a.x + a.width && p.y >= a.y && p.y <= a.y + a.height) return a
  }
  return null
}

function contains(outer: Rect, inner: Rect): boolean {
  return inner !== EMPTY_RECT && inner.x >= outer.x - 1e-9 && inner.y >= outer.y - 1e-9 && inner.x + inner.width <= outer.x + outer.width + 1e-9 && inner.y + inner.height <= outer.y + outer.height + 1e-9
}

/**
 * What an artboard carries when it moves: every unlocked object directly in a
 * layer whose box lies wholly inside it. A group inside counts once, whole.
 */
export function artboardContents(payload: TracePayload, id: string): string[] {
  const board = payload.artboards.find((a) => a.id === id)
  if (!board) return []
  const scene = SceneIndex.forPayload(payload)
  const out: string[] = []
  const visit = (parent: string) => {
    for (const o of childrenOf(payload.tree, parent)) {
      if (o.domain.type === 'trace.layer') {
        visit(o.id)
        continue
      }
      if (effectiveFlags(payload.tree, o.id).locked) continue
      const e = scene.get(o.id)
      if (e && contains(board, e.geometric)) out.push(o.id)
    }
  }
  for (const layer of layersOf(payload.tree)) visit(layer.id)
  return out
}

/** A new artboard, after the others. */
export function addArtboard(payload: TracePayload, rect: Rect, name: string): Edit & { id: string } {
  // the document's bleed (pagina al vivo) is every artboard's: a new one starts with the others'
  const bleed = documentBleed(payload)
  const a = { ...artboard({ name, x: rect.x, y: rect.y, width: Math.max(1, rect.width), height: Math.max(1, rect.height), bleed: [bleed[0], bleed[1], bleed[2], bleed[3]] }), order: lastOrder(payload) }
  return { patch: { op: 'setArtboards', artboards: [...payload.artboards, a] }, id: a.id }
}

/**
 * A copy of an artboard, to the right of every artboard with a gap — with
 * copies of its artwork when `withArtwork`.
 */
export function duplicateArtboard(payload: TracePayload, id: string, name: string, withArtwork: boolean, copyObjects?: (ids: string[], m: Matrix) => TracePatch | null): Edit & { id: string | null } {
  const source = payload.artboards.find((a) => a.id === id)
  if (!source) return { patch: null, id: null }
  const right = Math.max(...payload.artboards.map((a) => a.x + a.width))
  const gap = Math.max(20, Math.round(source.width * 0.05))
  const copy: Artboard = { ...source, id: nid('ab'), name, x: right + gap, order: lastOrder(payload) }
  const steps: (TracePatch | null)[] = [{ op: 'setArtboards', artboards: [...payload.artboards, copy] }]
  if (withArtwork && copyObjects) steps.push(copyObjects(artboardContents(payload, id), translation(copy.x - source.x, 0)))
  const guides = (payload.guides ?? []).filter((g) => g.artboardId === id)
  if (guides.length) {
    const moved = guides.map((g) => ({ ...g, id: nid('guide'), artboardId: copy.id, at: g.axis === 'x' ? g.at + copy.x - source.x : g.at }))
    steps.push({ op: 'setGuides', guides: [...(payload.guides ?? []), ...moved] })
  }
  return { patch: batch(steps), id: copy.id }
}

/**
 * Delete artboards. The artwork on them stays on the canvas, as it does in
 * every editor; their guides go with them. A document keeps at least one.
 */
export function deleteArtboards(payload: TracePayload, ids: readonly string[]): Edit {
  const gone = new Set(ids)
  const left = payload.artboards.filter((a) => !gone.has(a.id))
  if (left.length === payload.artboards.length || !left.length) return { patch: null }
  const guides = payload.guides ?? []
  const keptGuides = guides.filter((g) => !g.artboardId || !gone.has(g.artboardId))
  return {
    patch: batch([{ op: 'setArtboards', artboards: left }, keptGuides.length !== guides.length ? { op: 'setGuides', guides: keptGuides } : null]),
  }
}

export function renameArtboard(payload: TracePayload, id: string, name: string): Edit {
  const trimmed = name.trim()
  const a = payload.artboards.find((x) => x.id === id)
  if (!a || !trimmed || trimmed === a.name) return { patch: null }
  return { patch: { op: 'setArtboards', artboards: payload.artboards.map((x) => (x.id === id ? { ...x, name: trimmed } : x)) } }
}

/**
 * The document's bleed, as Illustrator's Document Setup shows it: the first
 * artboard's, which every artboard shares unless one was given its own.
 */
export function documentBleed(payload: TracePayload): readonly [number, number, number, number] {
  const first = [...payload.artboards].sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0))[0]
  return first?.bleed ?? [0, 0, 0, 0]
}

/** One bleed for every artboard of the document, in one step (Document Setup's). */
export function setBleedEverywhere(payload: TracePayload, bleed: readonly [number, number, number, number]): Edit {
  const next = payload.artboards.map((a) => ({ ...a, bleed: [bleed[0], bleed[1], bleed[2], bleed[3]] as [number, number, number, number] }))
  if (JSON.stringify(next) === JSON.stringify(payload.artboards)) return { patch: null }
  return { patch: { op: 'setArtboards', artboards: next } }
}

/** Change an artboard's own fields — its rectangle, bleed, slug — its artwork staying where it is. */
export function updateArtboard(payload: TracePayload, id: string, change: Partial<Pick<Artboard, 'x' | 'y' | 'width' | 'height' | 'bleed' | 'slug'>>): Edit {
  const a = payload.artboards.find((x) => x.id === id)
  if (!a) return { patch: null }
  const next: Artboard = { ...a, ...change }
  if (!(next.width >= 1) || !(next.height >= 1) || ![next.x, next.y, next.width, next.height].every(Number.isFinite)) return { patch: null }
  if (change.slug && change.slug.every((v) => v === 0)) delete next.slug
  if (JSON.stringify(next) === JSON.stringify(a)) return { patch: null }
  return { patch: { op: 'setArtboards', artboards: payload.artboards.map((x) => (x.id === id ? next : x)) } }
}

/**
 * Move an artboard by (dx, dy), and its guides with it — and, `withArtwork`,
 * everything lying wholly on it (`moveObjects` turns those ids and the
 * offset into the objects' transform step).
 */
export function moveArtboard(
  payload: TracePayload,
  id: string,
  dx: number,
  dy: number,
  withArtwork: boolean,
  moveObjects: (ids: string[], m: Matrix) => TracePatch | null,
): Edit {
  const a = payload.artboards.find((x) => x.id === id)
  if (!a || (!dx && !dy)) return { patch: null }
  const steps: (TracePatch | null)[] = [
    { op: 'setArtboards', artboards: payload.artboards.map((x) => (x.id === id ? { ...x, x: x.x + dx, y: x.y + dy } : x)) },
  ]
  const guides = payload.guides ?? []
  if (guides.some((g) => g.artboardId === id)) {
    steps.push({ op: 'setGuides', guides: guides.map((g) => (g.artboardId === id ? { ...g, at: g.at + (g.axis === 'x' ? dx : dy) } : g)) })
  }
  if (withArtwork) steps.push(moveObjects(artboardContents(payload, id), translation(dx, dy)))
  return { patch: batch(steps) }
}

/** Move an artboard one place earlier (`-1`) or later (`1`) in the order — the order export numbers them in. */
export function reorderArtboard(payload: TracePayload, id: string, delta: -1 | 1): Edit {
  const list = listOf(payload)
  const i = list.findIndex((a) => a.id === id)
  const j = i + delta
  if (i < 0 || j < 0 || j >= list.length) return { patch: null }
  const before = delta < 0 ? (list[j - 1]?.order ?? null) : list[j].order
  const after = delta < 0 ? list[j].order : (list[j + 1]?.order ?? null)
  const order = orderBetween(before, after)
  return { patch: { op: 'setArtboards', artboards: payload.artboards.map((a) => (a.id === id ? { ...a, order } : a)) } }
}

/**
 * Fit an artboard to artwork: the selection's box, or — with nothing given —
 * the box of everything that overlaps it.
 */
export function fitArtboard(payload: TracePayload, id: string, selection: TraceSelection | null): Edit {
  const a = payload.artboards.find((x) => x.id === id)
  if (!a) return { patch: null }
  const scene = SceneIndex.forPayload(payload)
  let box: Rect | null = null
  const add = (r: Rect | undefined) => {
    if (!r || r === EMPTY_RECT) return
    if (!box) box = r
    else {
      const x = Math.min(box.x, r.x)
      const y = Math.min(box.y, r.y)
      box = { x, y, width: Math.max(box.x + box.width, r.x + r.width) - x, height: Math.max(box.y + box.height, r.y + r.height) - y }
    }
  }
  if (selection?.objects.length) for (const o of selection.objects) add(scene.get(o)?.geometric)
  else {
    for (const layer of layersOf(payload.tree)) {
      for (const o of childrenOf(payload.tree, layer.id)) {
        const e = scene.get(o.id)
        if (!e || e.hidden) continue
        const r = e.geometric
        if (r.x < a.x + a.width && r.x + r.width > a.x && r.y < a.y + a.height && r.y + r.height > a.y) add(r)
      }
    }
  }
  const b = box as Rect | null
  if (!b) return { patch: null }
  return updateArtboard(payload, id, { x: b.x, y: b.y, width: Math.max(1, b.width), height: Math.max(1, b.height) })
}

/**
 * The artboard the person is working on: the one given if it still exists,
 * else the one under the selection's first object, else the first.
 */
export function activeArtboard(payload: TracePayload, preferred: string | null, selection: TraceSelection): Artboard | null {
  const list = listOf(payload)
  const chosen = preferred ? list.find((a) => a.id === preferred) : undefined
  if (chosen) return chosen
  const first = selection.objects[0]
  if (first) {
    const e = SceneIndex.forPayload(payload).get(first)
    if (e && e.geometric !== EMPTY_RECT) {
      const c = { x: e.geometric.x + e.geometric.width / 2, y: e.geometric.y + e.geometric.height / 2 }
      const under = artboardAt(payload, c)
      if (under) return under
    }
  }
  return list[0] ?? null
}

/** Guides that belong to an artboard, for code that moves or copies them with it. */
export function guidesOf(payload: TracePayload, artboardId: string): TraceGuide[] {
  return (payload.guides ?? []).filter((g) => g.artboardId === artboardId)
}
