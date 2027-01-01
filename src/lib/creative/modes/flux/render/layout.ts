import type { FluxEditor } from '../editor/editor'
import { clipsOf, endOf, tracksOf } from '../model/document'
import { isClip, type FluxTree, type TrackObject } from '../model/types'

/**
 * Where things are on the timeline, in pixels: one answer for what is drawn, what
 * is pressed and what a screen reader is told.
 */
export const RULER = 28
/** How near an edge a press is on it. */
const EDGE = 7

export interface Row {
  track: TrackObject
  /** `V2`, `A1`: what the track is called when it has no name. */
  label: string
  y: number
  height: number
  /** Under its clip's track: the keys of one of its properties. */
  property?: { clipId: string; name: string }
}

/** How tall a property's row is. */
export const KEY_ROW = 24

/** The tracks from the top: the last picture over the others, and the sounds under them. `open`: the clips whose keys are shown; `own`: the tracks with a height of their own. */
export function rowsOf(tree: FluxTree, sequenceId: string | null, usual: number, open: Iterable<string> = [], own: Readonly<Record<string, number>> = {}): Row[] {
  if (!sequenceId) return []
  const tracks = tracksOf(tree, sequenceId)
  const of = (kind: 'video' | 'audio') => tracks.filter((t) => t.domain.kind === kind).map((track, i) => ({ track, label: `${kind === 'video' ? 'V' : 'A'}${i + 1}` }))
  const video = of('video').reverse()
  const clips = [...open].map((id) => tree.objects[id]).filter(isClip)
  let y = 0
  return [...video, ...of('audio')].flatMap((r) => {
    const height = own[r.track.id] ?? usual
    const rows: Row[] = [{ ...r, y, height }]
    y += height
    for (const c of clips) {
      if (c.parentId !== r.track.id) continue
      for (const name of Object.keys(c.domain.keys ?? {}).sort()) {
        rows.push({ ...r, y, height: KEY_ROW, property: { clipId: c.id, name } })
        y += KEY_ROW
      }
    }
    return rows
  })
}

export const rowsHeight = (rows: readonly Row[]): number => (rows.length ? rows[rows.length - 1].y + rows[rows.length - 1].height : 0)

export const rowAt = (rows: readonly Row[], y: number): Row | null => rows.find((r) => y >= r.y && y < r.y + r.height) ?? null

export const xOf = (e: FluxEditor, frame: number): number => (frame - e.view.left) * e.view.scale
export const frameAt = (e: FluxEditor, x: number): number => e.view.left + x / e.view.scale

export type Hit = { kind: 'clip'; clipId: string; edge: 'head' | 'tail' | null; row: Row } | { kind: 'key'; row: Row; ref: { clipId: string; name: string; at: number } } | { kind: 'lane'; row: Row } | null

/** What is at a point of the lanes; `y` from the top of the first. */
export function hitAt(e: FluxEditor, rows: readonly Row[], x: number, y: number): Hit {
  const row = rowAt(rows, y)
  const p = e.shown
  if (!row || !p) return null
  if (row.property) {
    const { clipId, name } = row.property
    const c = p.tree.objects[clipId]
    if (!isClip(c)) return { kind: 'lane', row }
    let best: { at: number; far: number } | null = null
    for (const k of c.domain.keys?.[name] ?? []) {
      const far = Math.abs(xOf(e, c.domain.start + k.at) - x)
      if (far <= EDGE && (!best || far < best.far)) best = { at: k.at, far }
    }
    return best ? { kind: 'key', row, ref: { clipId, name, at: best.at } } : { kind: 'lane', row }
  }
  const frame = frameAt(e, x)
  const slack = EDGE / e.view.scale
  let near: Extract<Hit, { kind: 'clip' }> | null = null
  for (const c of clipsOf(p.tree, row.track.id)) {
    const { start } = c.domain
    const end = endOf(c)
    if (start > frame + slack) break
    if (end < frame - slack) continue
    // of a clip too short for three places to press, all of it is the clip
    const grip = Math.min(slack, (end - start) / 4)
    if (frame >= start && frame < end) return { kind: 'clip', clipId: c.id, row, edge: frame < start + grip ? 'head' : frame >= end - grip ? 'tail' : null }
    near ??= { kind: 'clip', clipId: c.id, row, edge: frame < start ? 'head' : 'tail' }
  }
  // just outside an edge is still on it, when nothing else is there
  return near && Math.min(Math.abs(xOf(e, (p.tree.objects[near.clipId].domain as { start: number }).start) - x), Math.abs(xOf(e, endOf(p.tree.objects[near.clipId] as never)) - x)) <= 3 ? near : { kind: 'lane', row }
}
