import { snap, type SnapCandidate } from '../../../services/snapping'
import { snapSuspended } from '../../../tools/shortcuts'
import { frameAt, hitAt, rowAt, xOf, type Row } from '../render/layout'
import { allClips, clipsOf, endOf, linkedWith, tracksOfKind } from '../model/document'
import { cutAt, moveClips, type Edge, type Edited } from '../model/edits'
import { isClip, isTrack } from '../model/types'
import type { FluxEditor } from './editor'
import { chooseKeys, isKeyChosen, moveChosenKeys, type KeyRef } from './motion'
import { splitAtPlayhead, trimBy, type TrimKind } from './ops'
import type { FluxStep } from './words'

/**
 * What a press and a drag on the timeline do (30.5). Points are in pixels from the
 * corner of the lanes; the timeline scrolls under them.
 */

export interface Press {
  x: number
  y: number
  /** While something is dragged: put it between, instead of over. */
  shift?: boolean
  /** Ctrl, or ⌘. */
  mod?: boolean
  alt?: boolean
}

/** Snapping is off while the suite's key for it is held, Ctrl or ⌘, and while the frames' is, Alt. */
const free = (p: Press): boolean => !!p.alt || snapSuspended(p)

export interface Drag {
  move(p: Press): void
  end(): void
  cancel(): void
  /** The rectangle being drawn, in the lanes' pixels. */
  marquee?(): { x: number; y: number; width: number; height: number } | null
  cursor?: string
}

const NOTHING: readonly string[] = []
/** How near, in pixels, something is snapped to. */
const SNAP_PIXELS = 8
/** Moved less than this, a press is a click. */
const SLOP = 3

/** The frames something can snap to: cuts, the playhead, the markers, the points marked. */
export function snapFrames(e: FluxEditor, except: ReadonlySet<string> = new Set(), playhead = true): SnapCandidate[] {
  const p = e.payload
  const s = e.sequence
  if (!p || !s) return []
  const out: SnapCandidate[] = [{ axis: 'x', at: 0, kind: 'bounds' }]
  for (const c of allClips(p.tree, s.id)) {
    if (except.has(c.id)) continue
    out.push({ axis: 'x', at: c.domain.start, kind: 'bounds', sourceIds: [c.id] }, { axis: 'x', at: endOf(c), kind: 'bounds', sourceIds: [c.id] })
  }
  for (const m of s.domain.markers) out.push({ axis: 'x', at: m.at, kind: 'guide' })
  for (const at of [s.domain.range.in, s.domain.range.out]) if (at !== null) out.push({ axis: 'x', at, kind: 'guide' })
  if (playhead) out.push({ axis: 'x', at: e.frame, kind: 'guide' })
  return out
}

/** Bring a movement to where one of these frames lands on something. */
export function snapped(e: FluxEditor, frames: readonly number[], by: number, candidates: readonly SnapCandidate[], off = false): { by: number; at: number | null } {
  const whole = Math.round(by)
  if (off || !e.preferences.snapping) return { by: whole, at: null }
  let best: { by: number; at: number; far: number } | null = null
  for (const f of frames) {
    const r = snap(f + by, 'x', candidates, { scale: e.view.scale, tolerancePx: SNAP_PIXELS, movingIds: NOTHING })
    if (r.candidate && (!best || Math.abs(r.delta) < best.far)) best = { by: Math.round(r.value - f), at: r.value, far: Math.abs(r.delta) }
  }
  return best ?? { by: whole, at: null }
}

/** Drag the playhead. */
export function scrub(e: FluxEditor, p: Press): Drag {
  const candidates = snapFrames(e, undefined, false)
  const go = (q: Press) => e.goTo(snapped(e, [0], Math.max(0, Math.floor(frameAt(e, q.x))), candidates, free(q) || !q.shift).by, 'program', true)
  e.focus = 'program'
  go(p)
  return { move: go, end: () => e.touch(), cancel: () => undefined }
}

const STEP: Readonly<Record<TrimKind, FluxStep>> = { trim: 'trim', ripple: 'ripple', roll: 'roll', slip: 'slip', slide: 'slide' }

function trimming(e: FluxEditor, kind: TrimKind, clipId: string, edge: Edge, from: Press): Drag {
  const p = e.payload!
  const clip = p.tree.objects[clipId]
  if (!isClip(clip)) return click(() => undefined)
  const own = new Set([clipId, ...linkedWith(p.tree, clip).map((c) => c.id)])
  const candidates = snapFrames(e, own)
  const edges = kind === 'slide' ? [clip.domain.start, endOf(clip)] : [edge === 'head' ? clip.domain.start : endOf(clip)]
  const start = frameAt(e, from.x)
  let answer: Edited | null = null
  return {
    cursor: kind === 'slip' || kind === 'slide' ? 'ew-resize' : 'col-resize',
    move(q) {
      const wanted = frameAt(e, q.x) - start
      // the source is what a slip moves: dragged to the left, a later part of it comes in
      const { by, at } = kind === 'slip' ? { by: Math.round(-wanted), at: null } : snapped(e, edges, wanted, candidates, free(q))
      answer = by ? trimBy(e, kind, clipId, edge, by) : null
      e.snappedAt = at
      if (answer) e.tryOut(answer, STEP[kind], clipId, by)
      else e.setPreview(p, { step: STEP[kind], clipId, by: 0, asked: 0, held: [], refused: null })
    },
    end() {
      if (answer) e.edit(answer, STEP[kind])
      else e.setPreview(null)
    },
    cancel: () => e.setPreview(null),
  }
}

function moving(e: FluxEditor, rows: readonly Row[], clipId: string, from: Press): Drag {
  const p = e.payload!
  const lead = p.tree.objects[clipId]
  const row = rowAt(rows, from.y)
  const clips = e.selection()
  const own = new Set(clips.flatMap((c) => [c.id, ...(e.preferences.linked ? linkedWith(p.tree, c).map((m) => m.id) : [])]))
  const candidates = snapFrames(e, own)
  const edges = [Math.min(...clips.map((c) => c.domain.start)), Math.max(...clips.map(endOf))]
  const start = frameAt(e, from.x)
  let moved = false
  let answer: Edited | null = null
  let step: FluxStep = 'move'
  return {
    cursor: 'grabbing',
    move(q) {
      if (!moved && Math.hypot(q.x - from.x, q.y - from.y) < SLOP) return
      moved = true
      const { by, at } = snapped(e, edges, frameAt(e, q.x) - start, candidates, free(q))
      const over = rowAt(rows, q.y)
      let lanes = 0
      if (over && row && over.track.domain.kind === row.track.domain.kind) {
        const list = tracksOfKind(p.tree, e.sequenceId!, row.track.domain.kind).map((t) => t.id)
        lanes = list.indexOf(over.track.id) - list.indexOf(row.track.id)
      }
      step = 'move'
      answer = by || lanes ? moveClips(p.tree, e.sequenceId!, clips.map((c) => c.id), by, { lanes, lead: lead.id, mode: q.shift ? 'insert' : 'overwrite', linked: e.preferences.linked }) : null
      e.snappedAt = at
      if (answer) e.tryOut(answer, step, clipId, by)
      else e.setPreview(p, { step, clipId, by: 0, asked: 0, held: [], refused: null })
    },
    end() {
      if (answer) e.edit(answer, step)
      else {
        e.setPreview(null)
        // of several selected, a click with no drag leaves the one clicked
        if (!moved && !from.shift && !from.mod && e.selected.size > 1) e.select([clipId])
      }
    },
    cancel: () => e.setPreview(null),
  }
}

const click = (done: () => void): Drag => ({ move: () => undefined, end: done, cancel: () => undefined })

function marquee(e: FluxEditor, rows: readonly Row[], from: Press, trackId: string | null): Drag {
  const was = from.shift || from.mod ? new Set(e.selected) : new Set<string>()
  // it stays on the frames it began on while the timeline scrolls
  const anchor = frameAt(e, from.x)
  let to: Press | null = null
  const box = () => {
    if (!to) return null
    const x0 = (anchor - e.view.left) * e.view.scale
    return { x: Math.min(x0, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - x0), height: Math.abs(to.y - from.y) }
  }
  const inKeys = !!rowAt(rows, from.y)?.property
  return {
    marquee: box,
    move(q) {
      if (!to && Math.hypot(q.x - from.x, q.y - from.y) < SLOP) return
      to = q
      const p = e.payload
      const b = box()!
      if (!p) return
      const [a, z] = [frameAt(e, b.x), frameAt(e, b.x + b.width)]
      if (inKeys) {
        const refs: KeyRef[] = []
        for (const r of rows) {
          const c = r.property && p.tree.objects[r.property.clipId]
          if (!r.property || !isClip(c) || r.y + r.height <= b.y || r.y >= b.y + b.height) continue
          for (const k of c.domain.keys?.[r.property.name] ?? []) if (k.at + c.domain.start >= a && k.at + c.domain.start <= z) refs.push({ ...r.property, at: k.at })
        }
        return chooseKeys(e, refs)
      }
      const found = new Set(was)
      for (const r of rows) {
        if (r.property || r.y + r.height <= b.y || r.y >= b.y + b.height || e.isLocked(r.track.id)) continue
        for (const c of clipsOf(p.tree, r.track.id)) if (c.domain.start < z && endOf(c) > a) found.add(c.id)
      }
      e.select(found)
    },
    end() {
      if (to) return e.touch(true)
      // beside the keys of a clip, a click lets go of the keys and not of the clip
      if (inKeys) return chooseKeys(e, [])
      if (trackId && !from.shift && !from.mod) e.selectGap(trackId, Math.floor(anchor))
      else if (!from.shift && !from.mod) e.select([])
    },
    cancel: () => e.select(was),
  }
}

/** Drag the keys chosen in time. */
function keying(e: FluxEditor, ref: KeyRef, from: Press): Drag {
  const start = frameAt(e, from.x)
  const clip = e.payload?.tree.objects[ref.clipId]
  const at = isClip(clip) ? clip.domain.start + ref.at : 0
  const candidates = snapFrames(e)
  let by = 0
  return {
    cursor: 'ew-resize',
    move(q) {
      if (Math.abs(xOf(e, start) - q.x) < SLOP && !by) return
      const to = snapped(e, [at], frameAt(e, q.x) - start, candidates, free(q))
      by = to.by
      e.snappedAt = to.at
      e.keyDrag = by
      e.touch(true)
    },
    end() {
      e.keyDrag = 0
      e.snappedAt = null
      if (!moveChosenKeys(e, by)) e.touch()
      if (!by) e.goTo(at)
    },
    cancel() {
      e.keyDrag = 0
      e.snappedAt = null
      e.touch(true)
    },
  }
}

/** A press on the lanes, with the tool in hand. */
export function press(e: FluxEditor, rows: readonly Row[], p: Press, canEdit: boolean): Drag {
  const hit = hitAt(e, rows, p.x, p.y)
  const { tool } = e
  if (tool === 'hand') {
    const { left } = e.view
    return { cursor: 'grabbing', move: (q) => e.scrollTo(left - (q.x - p.x) / e.view.scale), end: () => undefined, cancel: () => e.scrollTo(left) }
  }
  if (tool === 'zoom') return click(() => e.zoomBy(p.alt ? 0.5 : 2, frameAt(e, p.x)))
  e.focus = 'program'
  if (hit?.kind === 'key') {
    if (p.shift || p.mod) return chooseKeys(e, [hit.ref], true), click(() => undefined)
    if (!isKeyChosen(e, hit.ref)) chooseKeys(e, [hit.ref])
    return canEdit && !e.isLocked(hit.row.track.id) ? keying(e, hit.ref, p) : click(() => undefined)
  }
  if (hit?.kind !== 'clip') return marquee(e, rows, p, hit?.row.track.id ?? null)
  const { clipId, edge, row } = hit
  const locked = !canEdit || e.isLocked(row.track.id)

  if (tool === 'blade') {
    if (locked) return click(() => e.say('refused.locked'))
    const at = snapped(e, [0], frameAt(e, p.x), snapFrames(e), free(p)).by
    return click(() => {
      const tree = e.payload!.tree
      if (p.shift) return void (e.goTo(at), splitAtPlayhead(e, true))
      e.edit(cutAt(tree, e.sequenceId!, at, [clipId], e.preferences.linked), 'split')
    })
  }
  if (tool === 'select' || !(tool === 'ripple' || tool === 'roll')) {
    if (p.shift || (p.mod && !e.selected.has(clipId))) {
      const next = new Set(e.selected)
      if (!next.delete(clipId)) next.add(clipId)
      return e.select(next), click(() => undefined)
    }
  }
  if (locked) return e.select([clipId]), click(() => canEdit && e.say('refused.locked'))
  if (tool === 'slip' || tool === 'slide') return e.setEditPoint(clipId, edge ?? 'tail'), trimming(e, tool, clipId, edge ?? 'tail', p)
  if (edge) {
    e.setEditPoint(clipId, edge)
    return trimming(e, tool === 'ripple' || tool === 'roll' ? tool : 'trim', clipId, edge, p)
  }
  if (!e.selected.has(clipId)) e.select([clipId])
  return tool === 'select' ? moving(e, rows, clipId, p) : click(() => undefined)
}

/** What a press there would do, said by the pointer. */
export function cursorAt(e: FluxEditor, rows: readonly Row[], x: number, y: number): string {
  if (e.tool === 'hand') return 'grab'
  if (e.tool === 'zoom') return 'zoom-in'
  const hit = hitAt(e, rows, x, y)
  if (hit?.kind === 'key') return 'ew-resize'
  if (hit?.kind !== 'clip') return 'default'
  if (!isTrack(hit.row.track) || hit.row.track.flags.locked) return 'not-allowed'
  if (e.tool === 'blade') return 'crosshair'
  if (e.tool === 'slip' || e.tool === 'slide') return 'ew-resize'
  return hit.edge ? 'col-resize' : e.tool === 'select' ? 'grab' : 'default'
}
