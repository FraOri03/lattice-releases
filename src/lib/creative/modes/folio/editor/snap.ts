import type { Rect } from '../../../object/bounds'
import { transformRect } from '../../../object/bounds'
import { snap, type SnapCandidate, type SnapContext } from '../../../services/snapping'
import { masterPageFor } from '../model/masters'
import { columnsOf, marginBox, pageGrid, type PlacedPage } from '../model/spreads'
import type { FolioEditor } from './editor'

/**
 * What frames and guides are drawn to (29.7): page edges and middles, margins,
 * columns, ruler guides, the document grid, and the other frames of the spread.
 * Whose turn it is, how close is close and which wins are the suite's snapping
 * engine's.
 */

/** A line to show: something is lined up on it. */
export interface SnapMark {
  axis: 'x' | 'y'
  at: number
  from: number
  to: number
}

export const SNAP_PX = 6

/** The margins and columns a page is ruled with, its master's when it has none of its own. */
export function gridOf(editor: FolioEditor, placed: PlacedPage) {
  const p = editor.shown!
  const master = placed.page.domain.masterId ? masterPageFor(p, placed.page.domain.masterId, placed.side) : null
  return { master, ...pageGrid(p, placed.page, master) }
}

/** A page's guides and its master's, on the pasteboard. */
export function guidesOf(editor: FolioEditor, placed: PlacedPage) {
  const { master } = gridOf(editor, placed)
  const own = placed.page.domain.guides.map((g) => ({ ...g, pageId: placed.page.id, master: false }))
  const theirs = master && !placed.page.domain.hideMaster ? master.domain.guides.map((g) => ({ ...g, pageId: master.id, master: true })) : []
  return [...theirs, ...own].map((g) => ({ ...g, position: (g.axis === 'x' ? placed.x : placed.y) + g.at }))
}

export function snapCandidates(editor: FolioEditor, spread: number, moving: ReadonlySet<string>): SnapCandidate[] {
  const p = editor.shown
  const s = editor.layout.pages.spreads[spread]
  if (!p || !s) return []
  const out: SnapCandidate[] = []
  const box = (r: Rect, kind: 'bounds' | 'domain', centre: boolean, sourceIds?: string[]) => {
    for (const at of [r.x, r.x + r.width]) out.push({ axis: 'x', at, kind, sourceIds })
    for (const at of [r.y, r.y + r.height]) out.push({ axis: 'y', at, kind, sourceIds })
    if (centre) out.push({ axis: 'x', at: r.x + r.width / 2, kind: 'centre', sourceIds }, { axis: 'y', at: r.y + r.height / 2, kind: 'centre', sourceIds })
  }
  for (const placed of s.pages) {
    const { margins, columns } = gridOf(editor, placed)
    box(placed, 'bounds', true)
    const inner = marginBox(placed, margins, placed.side)
    box({ ...inner, x: inner.x + placed.x, y: inner.y + placed.y }, 'bounds', false)
    for (const c of columnsOf(inner, columns)) for (const at of [c.x, c.x + c.width]) out.push({ axis: 'x', at: placed.x + at, kind: 'bounds' })
    if (p.setup.guides.snap && p.setup.guides.visible) for (const g of guidesOf(editor, placed)) out.push({ axis: g.axis, at: g.position, kind: 'guide', sourceIds: [g.id] })
    if (p.setup.grid.visible) {
      const step = p.setup.grid.spacing / Math.max(1, p.setup.grid.subdivisions)
      for (let i = 0; i * step <= placed.width; i++) out.push({ axis: 'x', at: placed.x + i * step, kind: 'grid' })
      for (let i = 0; i * step <= placed.height; i++) out.push({ axis: 'y', at: placed.y + i * step, kind: 'grid' })
    }
    for (const { frame } of editor.layout.items(placed)) {
      if (moving.has(frame.id) || frame.flags.hidden) continue
      const r = transformRect(frame.transform, { x: 0, y: 0, width: frame.domain.width, height: frame.domain.height })
      box({ ...r, x: r.x + placed.x, y: r.y + placed.y }, 'bounds', true, [frame.id])
    }
  }
  return out
}

export const snapContext = (editor: FolioEditor, moving: readonly string[] = []): SnapContext => ({ scale: editor.viewport.scale, tolerancePx: SNAP_PX, movingIds: moving })

/** The nearest of several edges' snaps on one axis: how far to move, and to where. */
export function snapEdges(edges: readonly number[], axis: 'x' | 'y', candidates: readonly SnapCandidate[], ctx: SnapContext): { delta: number; at: number } | null {
  let best: { delta: number; at: number } | null = null
  for (const e of edges) {
    const r = snap(e, axis, candidates, ctx)
    if (r.candidate && (!best || Math.abs(r.delta) < Math.abs(best.delta) - 1e-9)) best = { delta: r.value - e, at: r.value }
  }
  return best
}

/** Snap a box being moved, and say what it lined up on. */
export function snapBox(editor: FolioEditor, box: Rect, spread: number, candidates: readonly SnapCandidate[]): { dx: number; dy: number; marks: SnapMark[] } {
  const ctx = snapContext(editor)
  const x = snapEdges([box.x, box.x + box.width / 2, box.x + box.width], 'x', candidates, ctx)
  const y = snapEdges([box.y, box.y + box.height / 2, box.y + box.height], 'y', candidates, ctx)
  return { dx: x?.delta ?? 0, dy: y?.delta ?? 0, marks: marksOf(editor, spread, x?.at, y?.at) }
}

export function marksOf(editor: FolioEditor, spread: number, x?: number, y?: number): SnapMark[] {
  const r = editor.layout.pages.spreads[spread]?.rect
  if (!r) return []
  const out: SnapMark[] = []
  if (x !== undefined) out.push({ axis: 'x', at: x, from: r.y - 12, to: r.y + r.height + 12 })
  if (y !== undefined) out.push({ axis: 'y', at: y, from: r.x - 12, to: r.x + r.width + 12 })
  return out
}
