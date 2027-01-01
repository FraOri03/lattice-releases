import { insertMany, removeMany, updateObjects } from '../../../object/tree'
import { clipsOf, tracksOf } from '../model/document'
import { rebuilt } from '../model/patch'
import { isClip, type ClipDomain, type ClipObject, type FluxTree } from '../model/types'

/**
 * How an agent's work is shown coming in (30.15), as a composition being built:
 * a clip is placed, then it is made to move, then it is given its look.
 *
 * The work is in the project already, saved and shared: this only decides in what
 * order the screen lets it be seen. Worked out here from the film before and
 * after, so the agent spends nothing on it. Several cursors, one for each kind of
 * work: they are roles of one agent and are labelled so — nobody else is there.
 */

export const AGENT_ROLES = ['cut', 'titles', 'motion', 'look', 'sound'] as const
export type AgentRole = (typeof AGENT_ROLES)[number]

export interface Beat {
  clipId: string
  role: AgentRole
  /** When the cursor is there and the clip is seen as `now`, from the start, in ms. */
  at: number
  /** How long its cursor takes to get there: until then it stays where it was. */
  ms: number
  /** The clip from then on; null once it is gone. */
  now: ClipObject | null
  /** Where it is worked on, for a cursor that has nothing left to point at. */
  where: ClipObject
  /** A frame of the sequence the work is seen in; null when it is only heard. */
  frame: number | null
}

export interface Show {
  /** What is seen before the first. */
  start: FluxTree
  beats: readonly Beat[]
  /** From the beginning to the last, in ms. */
  lasts: number
}

/** From one clip to the next, when there is time. */
const PACE_MS = 520
/** However much was done, it is seen in this. */
const LONGEST_MS = 10_000

const MOVES = ['keys', 'placement', 'opacity', 'parent', 'motionBlur'] as const satisfies readonly (keyof ClipDomain)[]
const LOOKS = ['effects', 'enter', 'leave', 'mask', 'matte', 'blend'] as const satisfies readonly (keyof ClipDomain)[]

/** `d` with some of its fields as they are in another; what that one has not is not there. */
function withFields(d: ClipDomain, from: ClipDomain | null, fields: readonly (keyof ClipDomain)[]): ClipDomain {
  const out: Record<string, unknown> = { ...d }
  for (const f of fields) {
    if (from && from[f] !== undefined) out[f] = from[f]
    else if (from || f === 'keys' || f === 'effects' || f === 'enter' || f === 'leave' || f === 'mask' || f === 'matte') delete out[f]
  }
  return out as unknown as ClipDomain
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** The keys of what is not there yet are not either. */
function withoutLook(d: ClipDomain): ClipDomain {
  const keys = Object.entries(d.keys ?? {}).filter(([k]) => !k.startsWith('fx.') && !k.startsWith('mask.'))
  const { keys: _keys, ...still } = d
  return keys.length ? { ...still, keys: Object.fromEntries(keys) } : still
}

/** What is done to one clip, a kind of work at a time. */
function steps(was: ClipObject | null, now: ClipObject | null, sound: boolean): { role: AgentRole; now: ClipObject | null }[] {
  if (sound) return [{ role: 'sound', now }]
  const kind = (now ?? was!).domain.source
  const base: AgentRole = kind.kind === 'graphic' && kind.graphic.type === 'text' ? 'titles' : 'cut'
  if (!now) return [{ role: base, now: null }]
  const placed: ClipObject = { ...now, domain: withFields(withFields(now.domain, was?.domain ?? null, MOVES), was?.domain ?? null, LOOKS) }
  const moved: ClipObject = { ...now, domain: withoutLook(withFields(now.domain, was?.domain ?? null, LOOKS)) }
  const out: { role: AgentRole; now: ClipObject }[] = []
  if (!was || !same(was, placed)) out.push({ role: base, now: placed })
  if (!same(moved.domain.keys, placed.domain.keys) || MOVES.some((f) => f !== 'keys' && !same(moved.domain[f], placed.domain[f]))) out.push({ role: 'motion', now: moved })
  if (LOOKS.some((f) => !same(now.domain[f], moved.domain[f])) || !same(now.domain.keys, moved.domain.keys)) out.push({ role: 'look', now })
  return out.length ? [...out.slice(0, -1), { ...out[out.length - 1], now }] : [{ role: base, now }]
}

/** What changed in a sequence, clip by clip, in the order it is shown. Null when nothing did. */
export function planShow(before: FluxTree, after: FluxTree, sequenceId: string): Show | null {
  const tracks = tracksOf(after, sequenceId)
  const sound = new Set(tracks.filter((t) => t.domain.kind === 'audio').map((t) => t.id))
  const there = new Set(tracks.map((t) => t.id))
  const clips = new Map(tracks.flatMap((t) => clipsOf(after, t.id)).map((c) => [c.id, c]))
  const changed: { id: string; was: ClipObject | null; now: ClipObject | null }[] = []
  for (const o of Object.values(before.objects)) if (isClip(o) && there.has(o.parentId!) && !clips.has(o.id)) changed.push({ id: o.id, was: o, now: null })
  const added: typeof changed = []
  for (const c of clips.values()) {
    const old = before.objects[c.id]
    // moved here from a track that is no longer there: as good as new
    const was = isClip(old) && there.has(old.parentId!) ? old : null
    if (!was || (was !== c && !same([was.name, was.parentId, was.domain], [c.name, c.parentId, c.domain]))) added.push({ id: c.id, was, now: c })
  }
  if (!changed.length && !added.length) return null
  changed.push(...added.sort((a, b) => a.now!.domain.start - b.now!.domain.start))

  // each cursor goes from its last clip to its next, and none works on a clip before the one it waits for
  const free = new Map<AgentRole, number>()
  const beats: Beat[] = []
  for (const { was, now } of changed) {
    const where = (now ?? was)!
    let ready = 0
    for (const step of steps(was, now, sound.has(where.parentId!))) {
      const from = Math.max(free.get(step.role) ?? 0, ready)
      const at = from + PACE_MS
      const { start, duration } = where.domain
      beats.push({ clipId: where.id, role: step.role, at, ms: PACE_MS, now: step.now, where, frame: step.role === 'sound' ? null : start + Math.floor(duration / 2) })
      free.set(step.role, at)
      ready = at
    }
  }
  beats.sort((a, b) => a.at - b.at)
  const long = beats[beats.length - 1].at
  const k = Math.min(1, LONGEST_MS / long)
  const ids = new Set(changed.map((c) => c.id))
  const start = rebuilt([...Object.values(after.objects).filter((o) => !ids.has(o.id)), ...changed.flatMap((c) => c.was ?? [])])
  return { start, beats: beats.map((b) => ({ ...b, at: Math.round(b.at * k), ms: Math.round(b.ms * k) })), lasts: Math.round(long * k) }
}

/** The film once a beat has come. */
export function afterBeat(tree: FluxTree, { clipId, now }: Beat): FluxTree {
  const has = !!tree.objects[clipId]
  if (!now) return has ? removeMany(tree, [clipId]).tree : tree
  if (!has) return insertMany(tree, [now])
  return tree.objects[clipId].parentId === now.parentId ? updateObjects(tree, [now]) : insertMany(removeMany(tree, [clipId]).tree, [now])
}
