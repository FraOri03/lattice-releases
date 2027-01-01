import { newObjectId } from '../../../object/node.js'
import { clipsOf, endOf, firstEnding, newLink, sequenceAt, tracksOf, withEdge } from './document.js'
import { loose } from './nest.js'
import { batch, type FluxPatch } from './patch.js'
import type { ClipDomain, ClipObject, FluxTree, SequenceObject, TrackObject } from './types.js'

/**
 * A sequence being edited: its clips, moved about until they are right, and then
 * one patch (30.5).
 *
 * The rules every operation keeps, said once here:
 *
 * - **Two clips never share a frame of a track.** `clear` makes room by trimming,
 *   splitting and dropping what is there.
 * - **A ripple moves time, on every track that is not locked.** What starts at or
 *   after the point moves; what runs across it — a bed of music — stays.
 * - **Time is only closed where it is empty.** A track with something in the time
 *   being closed keeps everything where it is, and is named in `held`. When that
 *   would part a clip from one it is linked to, nothing is done at all.
 * - **Cutting parts links in two**: what is before the cut stays together, and so
 *   does what is after it.
 * - **What was fixed to a clip that goes stays where it was**, fixed to nothing.
 */

export type Refusal = 'nothing' | 'locked' | 'no-track' | 'blocked' | 'source-end' | 'too-short' | 'breaks-link' | 'cycle' | 'offline'

export class Refused extends Error {
  constructor(readonly reason: Refusal) {
    super(reason)
  }
}

/** A title cut in two comes in once and goes out once as well. A wave is neither: it goes on. */
function lettersStill(d: ClipDomain, way: 'in' | 'out'): ClipDomain {
  if (d.source.kind !== 'graphic' || d.source.graphic.type !== 'text') return d
  const { graphic } = d.source
  if (graphic.move[way] === 'none' || graphic.move[way] === 'wave') return d
  return { ...d, source: { kind: 'graphic', graphic: { ...graphic, move: { ...graphic.move, [way]: 'none' } } } }
}

export class Draft {
  readonly sequence: SequenceObject
  readonly tracks: readonly TrackObject[]
  /** Tracks a ripple left where they were. */
  readonly held = new Set<string>()
  /** In order of time. A lane changed is another one: what somebody is going through stays as it is. */
  private readonly lanes = new Map<string, readonly ClipObject[]>()
  private readonly clips = new Map<string, ClipObject>()
  /** What was put or dropped, so that saying what was done does not look at a whole film. */
  private readonly touched = new Set<string>()

  constructor(
    readonly tree: FluxTree,
    sequenceId: string,
  ) {
    const sequence = sequenceAt(tree, sequenceId)
    if (!sequence) throw new Refused('nothing')
    this.sequence = sequence
    this.tracks = tracksOf(tree, sequenceId)
    for (const t of this.tracks) {
      const lane = clipsOf(tree, t.id)
      this.lanes.set(t.id, lane)
      for (const c of lane) this.clips.set(c.id, c)
    }
  }

  locked(trackId: string): boolean {
    return this.sequence.flags.locked || (this.tracks.find((t) => t.id === trackId)?.flags.locked ?? true)
  }

  /** The tracks an edit may touch. */
  get open(): TrackObject[] {
    return this.tracks.filter((t) => !this.locked(t.id))
  }

  /** In order of time. */
  on(trackId: string): readonly ClipObject[] {
    return this.lanes.get(trackId) ?? []
  }

  get(id: string): ClipObject | undefined {
    return this.clips.get(id)
  }

  all(): ClipObject[] {
    return [...this.lanes.values()].flat()
  }

  drop(...ids: string[]): void {
    const gone = new Set(ids.filter((id) => this.clips.has(id)))
    this.takeOut(gone)
    for (const id of gone) this.clips.delete(id), this.touched.add(id)
  }

  private takeOut(ids: ReadonlySet<string>): void {
    const from = new Set<string>()
    for (const id of ids) if (this.clips.has(id)) from.add(this.clips.get(id)!.parentId!)
    for (const track of from) this.lanes.set(track, this.on(track).filter((c) => !ids.has(c.id)))
  }

  /** Put a clip where it says it is, in place of the one with its id. */
  put(...clips: ClipObject[]): void {
    const coming = new Map<string, ClipObject[]>()
    for (const c of clips) {
      if (!this.lanes.has(c.parentId!)) throw new Refused('no-track')
      const list = coming.get(c.parentId!)
      if (list) list.push(c)
      else coming.set(c.parentId!, [c])
    }
    this.takeOut(new Set(clips.map((c) => c.id)))
    // a lane is in order but for what comes, and an engine's sort is quick on runs that already are
    for (const [track, list] of coming) this.lanes.set(track, [...this.on(track), ...list].sort((a, b) => a.domain.start - b.domain.start))
    for (const c of clips) this.clips.set(c.id, c), this.touched.add(c.id)
  }

  private placeOf(clip: ClipObject): number {
    const lane = this.on(clip.parentId!)
    const i = firstEnding(lane, clip.domain.start)
    return lane[i]?.id === clip.id ? i : lane.findIndex((c) => c.id === clip.id)
  }

  before(clip: ClipObject): ClipObject | null {
    return this.on(clip.parentId!)[this.placeOf(clip) - 1] ?? null
  }

  after(clip: ClipObject): ClipObject | null {
    const i = this.placeOf(clip)
    return i < 0 ? null : (this.on(clip.parentId!)[i + 1] ?? null)
  }

  /** The clips with a frame between two. */
  between(trackId: string, from: number, to: number): ClipObject[] {
    const lane = this.on(trackId)
    const out: ClipObject[] = []
    for (let i = firstEnding(lane, from); i < lane.length && lane[i].domain.start < to; i++) out.push(lane[i])
    return out
  }

  free(trackId: string, from: number, to: number): boolean {
    return !this.between(trackId, from, to).length
  }

  /** Cut clips at a frame; the ones the frame is not inside are left. Returns the parts after it. */
  cut(frame: number, ids: ReadonlySet<string> | null = null, tracks: readonly string[] = this.open.map((t) => t.id)): ClipObject[] {
    const parts: ClipObject[] = []
    const links = new Map<string, string>()
    const made = new Map<string, string>()
    for (const track of tracks) {
      for (const c of this.between(track, frame, frame + 1)) {
        if ((ids && !ids.has(c.id)) || c.domain.start >= frame) continue
        const right = withEdge(c, 'head', frame - c.domain.start)
        // the clip came in and went out once: the first part comes in, the second goes out
        const { enter: _enter, ...second } = right.domain
        const id = newObjectId()
        made.set(c.id, id)
        parts.push({ ...right, id, domain: lettersStill(second, 'in') })
        const left = withEdge(c, 'tail', frame - endOf(c))
        const { leave: _leave, ...first } = left.domain
        this.put({ ...left, domain: lettersStill(first, 'out') })
        if (c.domain.link) links.set(c.domain.link, links.get(c.domain.link) ?? newLink())
      }
    }
    // what was fixed to a clip cut with it goes on with the part beside it
    this.put(...parts.map((p) => (p.domain.parent && made.has(p.domain.parent) ? { ...p, domain: { ...p.domain, parent: made.get(p.domain.parent)! } } : p)))
    this.relink(frame, links)
    return parts.map((p) => this.get(p.id)!)
  }

  /** What is after a cut goes together, and no longer with what is before it. */
  private relink(frame: number, links: ReadonlyMap<string, string>): void {
    if (!links.size) return
    this.put(...this.all().flatMap((c) => (c.domain.link && links.has(c.domain.link) && c.domain.start >= frame ? [{ ...c, domain: { ...c.domain, link: links.get(c.domain.link)! } }] : [])))
  }

  /** Leave nothing on a track between two frames. */
  clear(tracks: readonly string[], from: number, to: number): void {
    if (to <= from) return
    const there = tracks.flatMap((t) => this.between(t, from, to))
    // only what goes on at both ends is made two; what loses one end is still the clip it was
    const across = there.filter((c) => c.domain.start < from && endOf(c) > to)
    if (across.length) this.cut(to, new Set(across.map((c) => c.id)), tracks)
    const kept = there.flatMap((c) => (c.domain.start < from ? [withEdge(c, 'tail', from - endOf(c))] : endOf(c) > to ? [withEdge(c, 'head', to - c.domain.start)] : []))
    const ids = new Set(kept.map((c) => c.id))
    this.drop(...there.flatMap((c) => (ids.has(c.id) ? [] : [c.id])))
    this.put(...kept)
  }

  /**
   * Move time: everything that starts at `at` or after, by `by`, on every open
   * track. `points` is where time moves from on a track whose own point is another.
   */
  ripple(at: number, by: number, points: ReadonlyMap<string, number> = new Map()): void {
    if (!by) return
    const moving: ClipObject[] = []
    const staying = new Set<string>()
    for (const t of this.open) {
      const from = points.get(t.id) ?? at
      const later = this.on(t.id).filter((c) => c.domain.start >= from)
      if (!later.length) continue
      if (by < 0 && !this.free(t.id, Math.max(0, from + by), from)) {
        this.held.add(t.id)
        for (const c of later) if (c.domain.link) staying.add(c.domain.link)
      } else moving.push(...later)
    }
    if (moving.some((c) => c.domain.link && staying.has(c.domain.link))) throw new Refused('breaks-link')
    this.put(...moving.map((c) => ({ ...c, domain: { ...c.domain, start: c.domain.start + by } })))
  }

  /** What was done, as one patch; null when nothing was. */
  patch(): FluxPatch | null {
    const lost = new Set([...this.touched].filter((id) => !this.clips.has(id)))
    if (lost.size) {
      // where it was when it began, before anything was moved
      const left = this.all().filter((c) => c.domain.parent && lost.has(c.domain.parent))
      this.put(...left.map((c) => ({ ...c, domain: loose(this.tree, c, (this.tree.objects[c.id] as ClipObject | undefined)?.domain.start) })))
    }
    for (const t of this.tracks) {
      const lane = this.on(t.id)
      if (lane === clipsOf(this.tree, t.id)) continue
      for (let i = 0; i < lane.length; i++) {
        const { start, duration } = lane[i].domain
        // a rule above was broken by the operation, not by the person: better no edit than a broken timeline
        if (start < 0 || duration < 1 || lane[i].domain.in < 0 || (i && endOf(lane[i - 1]) > start)) throw new Error(`flux: ${lane[i].id} cannot be at ${start} for ${duration}`)
      }
    }
    const [gone, come, before, after]: ClipObject[][] = [[], [], [], []]
    for (const id of this.touched) {
      const now = this.clips.get(id)
      const was = this.tree.objects[id] as ClipObject | undefined
      if (now && !was) come.push(now)
      else if (was && !now) gone.push(was)
      else if (was && now && was !== now) before.push(was), after.push(now)
    }
    return batch([
      gone.length ? { op: 'remove', objects: gone } : null,
      after.length ? { op: 'update', before, after } : null,
      come.length ? { op: 'insert', objects: come } : null,
    ])
  }
}
