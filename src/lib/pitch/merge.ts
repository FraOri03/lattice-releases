import { flatten, same, unflatten, type Parts } from './parts.js'
import type { PitchBody } from './model.js'

/**
 * Changes between two versions of a deck, and a three-way merge (43.14).
 *
 * A deck is compared as a flat map of parts: the deck's theme, settings, stage
 * and sections; each asset; each scene's own fields, its steps and its
 * components, one by one; and the two orders (scenes in the deck, components
 * in a scene). A change is a part that differs. Two people overlap when both
 * changed the same part differently — the same component, the same scene's
 * steps — and only then: one moving a title while the other recolours a chart
 * merges without asking.
 */

export type ChangeKind = 'add' | 'remove' | 'edit'

export interface DeckChange {
  key: string
  kind: ChangeKind
  /** what it is: the deck, a scene, a component, an asset */
  part: 'deck' | 'scene' | 'steps' | 'component' | 'asset' | 'order'
  sceneId?: string
  componentId?: string
  assetId?: string
}

function describe(key: string, kind: ChangeKind): DeckChange {
  const [part, a, b] = key.split(':')
  if (part === 'component') return { key, kind, part, sceneId: a, componentId: b }
  if (part === 'asset') return { key, kind, part, assetId: a }
  if (part === 'scene' || part === 'steps') return { key, kind, part, sceneId: a }
  if (part === 'order') return { key, kind, part, ...(a === 'scenes' ? {} : { sceneId: a }) }
  return { key, kind, part: 'deck' }
}

function changed(from: Parts, to: Parts): Map<string, ChangeKind> {
  const out = new Map<string, ChangeKind>()
  for (const [k, v] of to) {
    if (!from.has(k)) out.set(k, 'add')
    else if (!same(from.get(k), v)) out.set(k, 'edit')
  }
  for (const k of from.keys()) if (!to.has(k)) out.set(k, 'remove')
  return out
}

/** What changed from `from` to `to`, part by part. An order that only follows an add or a removal is not a change of its own. */
export function diffDecks(from: PitchBody, to: PitchBody): DeckChange[] {
  const a = flatten(from)
  const b = flatten(to)
  const all = changed(a, b)
  const out: DeckChange[] = []
  for (const [key, kind] of all) {
    if (key.startsWith('order:') && kind === 'edit' && !reordered(a.get(key) as string[], b.get(key) as string[])) continue
    // a scene added or removed carries its steps, components and order with it
    const [part, sid] = key.split(':')
    if (part !== 'scene' && sid && all.get(`scene:${sid}`) !== undefined && all.get(`scene:${sid}`) !== 'edit') continue
    if (key === 'order:scenes' && !reordered(a.get(key) as string[], b.get(key) as string[])) continue
    out.push(describe(key, kind))
  }
  return out
}

/** Whether the ids both lists share are in a different order. */
function reordered(a: string[] = [], b: string[] = []): boolean {
  const inB = new Set(b)
  const inA = new Set(a)
  const x = a.filter((id) => inB.has(id))
  const y = b.filter((id) => inA.has(id))
  return x.some((id, i) => id !== y[i])
}

export interface MergeResult {
  body: PitchBody
  /** parts both sides changed differently; `prefer` decided them */
  overlaps: DeckChange[]
  /** local changes that went in */
  applied: number
}

/**
 * Put `local`'s changes (since `base`) on top of `remote`. A part only one
 * side changed takes that side's value; a part both changed alike is no
 * conflict; a part both changed differently is an overlap, settled by
 * `prefer`. Orders merge by keeping the side that reordered and fitting the
 * other side's additions in.
 */
export function mergeDecks(base: PitchBody, local: PitchBody, remote: PitchBody, prefer: 'local' | 'remote' = 'local'): MergeResult {
  const b = flatten(base)
  const l = flatten(local)
  const r = flatten(remote)
  const mine = changed(b, l)
  const theirs = changed(b, r)
  const result: Parts = new Map(r)
  const overlaps: DeckChange[] = []
  let applied = 0

  // a scene one side removed while the other changed something inside it
  const touched = (changes: Map<string, ChangeKind>, sid: string) =>
    [...changes.keys()].some((k) => k !== `scene:${sid}` && k.split(':')[1] === sid)
  for (const sid of new Set([...mine.keys(), ...theirs.keys()].filter((k) => k.startsWith('scene:')).map((k) => k.split(':')[1]))) {
    const removedHere = mine.get(`scene:${sid}`) === 'remove' && touched(theirs, sid)
    const removedThere = theirs.get(`scene:${sid}`) === 'remove' && touched(mine, sid)
    if (removedHere || removedThere) overlaps.push(describe(`scene:${sid}`, 'remove'))
  }
  const sceneOverlap = new Set(overlaps.map((o) => o.sceneId))

  for (const [key, kind] of mine) {
    if (key.startsWith('order:')) continue
    const sid = key.split(':')[1]
    let take = true
    if (sceneOverlap.has(sid)) {
      // the whole scene goes one way: prefer local keeps what local has
      take = prefer === 'local'
    } else if (theirs.has(key) && !same(l.get(key), r.get(key))) {
      overlaps.push(describe(key, kind))
      take = prefer === 'local'
    }
    if (!take) continue
    if (l.has(key)) result.set(key, l.get(key))
    else result.delete(key)
    applied++
  }
  // a scene kept by "prefer local" after the other side removed it comes back whole
  if (prefer === 'local') {
    for (const sid of sceneOverlap) {
      if (!sid || !l.has(`scene:${sid}`)) continue
      for (const [k, v] of l) if (k.split(':')[1] === sid) result.set(k, v)
    }
  } else {
    for (const sid of sceneOverlap) {
      if (!sid || r.has(`scene:${sid}`)) continue
      for (const k of [...result.keys()]) if (k.split(':')[1] === sid) result.delete(k)
    }
  }

  // orders: the side that reordered wins; ids only the other side has are fitted in
  const order = (key: string, exists: (id: string) => boolean) => {
    const lo = (l.get(key) as string[] | undefined) ?? []
    const ro = (r.get(key) as string[] | undefined) ?? []
    const bo = (b.get(key) as string[] | undefined) ?? []
    const lead = reordered(bo, lo) && (prefer === 'local' || !reordered(bo, ro)) ? lo : ro
    const other = lead === lo ? ro : lo
    const out = lead.filter(exists)
    for (const id of other) {
      if (out.includes(id) || !exists(id)) continue
      const before = other.indexOf(id)
      const anchor = other.slice(0, before).reverse().find((x) => out.includes(x))
      out.splice(anchor ? out.indexOf(anchor) + 1 : 0, 0, id)
    }
    return out
  }
  const scenes = order('order:scenes', (sid) => result.has(`scene:${sid}`))
  result.set('order:scenes', scenes)
  for (const sid of scenes) result.set(`order:${sid}`, order(`order:${sid}`, (cid) => result.has(`component:${sid}:${cid}`)))

  return { body: unflatten(remote, result), overlaps, applied }
}
