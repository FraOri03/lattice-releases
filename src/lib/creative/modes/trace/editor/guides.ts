import { nid } from '@/lib/id'
import { EMPTY_RECT } from '../../../object/bounds'
import { SceneIndex } from '../model/scene'
import type { TraceSelection } from '../model/selection'
import { GUIDE_COLORS, type Artboard, type TraceGuide, type TracePayload } from '../model/types'
import type { Edit } from './pathOps'

/**
 * Guides (26.10): placed from a ruler, by number, or from the selection;
 * moved, locked, coloured, deleted — each one step. A guide is in document
 * space; an artboard's guide spans that artboard only and moves with it.
 */

function guidesOf(payload: TracePayload): TraceGuide[] {
  return payload.guides ?? []
}

export function newGuide(axis: 'x' | 'y', at: number, artboardId: string | null = null, color: string = GUIDE_COLORS[0]): TraceGuide {
  return { id: nid('guide'), axis, at, artboardId, locked: false, color }
}

export function addGuides(payload: TracePayload, guides: readonly TraceGuide[]): Edit {
  if (!guides.length) return { patch: null }
  return { patch: { op: 'setGuides', guides: [...guidesOf(payload), ...guides] } }
}

/** Move a guide to `at`. A locked guide stays. */
export function moveGuide(payload: TracePayload, id: string, at: number): Edit {
  const g = guidesOf(payload).find((x) => x.id === id)
  if (!g || g.locked || g.at === at || !Number.isFinite(at)) return { patch: null }
  return { patch: { op: 'setGuides', guides: guidesOf(payload).map((x) => (x.id === id ? { ...x, at } : x)) } }
}

export function updateGuide(payload: TracePayload, id: string, change: Partial<Pick<TraceGuide, 'locked' | 'color' | 'artboardId' | 'at'>>): Edit {
  const g = guidesOf(payload).find((x) => x.id === id)
  if (!g) return { patch: null }
  const next = { ...g, ...change }
  if (JSON.stringify(next) === JSON.stringify(g)) return { patch: null }
  return { patch: { op: 'setGuides', guides: guidesOf(payload).map((x) => (x.id === id ? next : x)) } }
}

/** Delete guides — locked ones only when `evenLocked`. */
export function removeGuides(payload: TracePayload, ids: readonly string[] | 'all', evenLocked = false): Edit {
  const all = guidesOf(payload)
  const gone = (g: TraceGuide) => (ids === 'all' || ids.includes(g.id)) && (evenLocked || !g.locked)
  const left = all.filter((g) => !gone(g))
  return left.length === all.length ? { patch: null } : { patch: { op: 'setGuides', guides: left } }
}

/** Lock or unlock every guide. */
export function lockAllGuides(payload: TracePayload, locked: boolean): Edit {
  const all = guidesOf(payload)
  if (all.every((g) => g.locked === locked)) return { patch: null }
  return { patch: { op: 'setGuides', guides: all.map((g) => ({ ...g, locked })) } }
}

/**
 * Guides from the selection: at each selected object's edges and centre, on
 * one axis or both — skipping a position a guide already marks.
 */
export function guidesFromSelection(
  payload: TracePayload,
  selection: TraceSelection,
  options: { axes: readonly ('x' | 'y')[]; centres: boolean; artboardId: string | null },
): Edit {
  const scene = SceneIndex.forPayload(payload)
  const existing = new Set(guidesOf(payload).map((g) => `${g.axis}:${Math.round(g.at * 1000)}:${g.artboardId ?? ''}`))
  const out: TraceGuide[] = []
  const add = (axis: 'x' | 'y', at: number) => {
    const key = `${axis}:${Math.round(at * 1000)}:${options.artboardId ?? ''}`
    if (existing.has(key)) return
    existing.add(key)
    out.push(newGuide(axis, at, options.artboardId))
  }
  for (const id of selection.objects) {
    const r = scene.get(id)?.geometric
    if (!r || r === EMPTY_RECT) continue
    if (options.axes.includes('x')) {
      add('x', r.x)
      if (options.centres) add('x', r.x + r.width / 2)
      add('x', r.x + r.width)
    }
    if (options.axes.includes('y')) {
      add('y', r.y)
      if (options.centres) add('y', r.y + r.height / 2)
      add('y', r.y + r.height)
    }
  }
  return addGuides(payload, out)
}

/**
 * Where a guide is drawn, in document space: across its artboard, or across
 * the whole of `extent` for a document guide.
 */
export function guideSpan(guide: TraceGuide, artboards: readonly Artboard[], extent: { min: number; max: number }): { from: number; to: number } | null {
  if (!guide.artboardId) return { from: extent.min, to: extent.max }
  const a = artboards.find((x) => x.id === guide.artboardId)
  if (!a) return null
  return guide.axis === 'x' ? { from: a.y, to: a.y + a.height } : { from: a.x, to: a.x + a.width }
}
