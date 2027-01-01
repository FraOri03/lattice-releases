import type * as Y from 'yjs'
import { stamp } from '../../stamp.js'
import { changedKeys, type Records } from './sharedRecords.js'

/**
 * What an agent did to a document kept as records, and undoing it (30.15) — for
 * any environment whose shared state is `SharedRecords`, as Pitch's own does it
 * for a deck (44.5).
 *
 * An agent's writes go in at once. While it works, the document keeps what each
 * record it touched was before, so one click takes back the agent's work and
 * leaves everybody else's: a record somebody has changed since is not the
 * agent's any more, and stays. Undoing swaps the two, so undoing again brings it
 * back. One session is kept, the last; a version is saved before each.
 *
 * Shared with the server: relative imports, with `.js`.
 */

const AGENT_MAP = 'agent'
const SESSION = 'session'
const WAS = 'was:'
const ASKED = 'asked:'
const ASKED_KEPT = 20

/** Writes this far apart are two sessions, each with an undo of its own. */
export const AGENT_GAP_MS = 30 * 60_000

export interface AgentWork {
  id: string
  /** which token wrote; its name is `by` */
  token: string
  by: string
  startedAt: number
  lastAt: number
  /** the objects it touched, in the order it did */
  objects: string[]
  /** the ones of its last write */
  last: string[]
  undone?: boolean
}

interface Was {
  /** the record before the agent; absent when there was none */
  was?: unknown
  /** the record as the agent left it, in short; null when it removed it */
  now: string | null
}

const mapOf = (doc: Y.Doc): Y.Map<unknown> => doc.getMap(AGENT_MAP)

export function readWork(doc: Y.Doc): AgentWork | null {
  const s = mapOf(doc).get(SESSION) as Partial<AgentWork> | undefined
  return s && typeof s.id === 'string' && typeof s.by === 'string' && Array.isArray(s.objects) && Array.isArray(s.last) ? (s as AgentWork) : null
}

/** The session this write belongs to, or null when it starts a new one. */
export function runningWork(doc: Y.Doc, token: string, at: number): AgentWork | null {
  const s = readWork(doc)
  return s && s.token === token && !s.undone && at - s.lastAt < AGENT_GAP_MS ? s : null
}

/** Told when an agent has written, or its work was undone, by anybody. */
export function onWork(doc: Y.Doc, fn: () => void): () => void {
  const map = mapOf(doc)
  const observer = (e: Y.YMapEvent<unknown>) => {
    if (e.keysChanged.has(SESSION)) fn()
  }
  map.observe(observer)
  return () => map.unobserve(observer)
}

/**
 * Write what an agent changed, and note what was there. In one transaction, so
 * that nobody ever sees one without the other. `objectOf`: the object a record is of.
 */
export function writeWork(doc: Y.Doc, name: string, who: { id: string; token: string; by: string; at: number }, before: Records, after: Records, objectOf: (key: string) => string): AgentWork {
  let work!: AgentWork
  doc.transact(() => {
    const map = mapOf(doc)
    const records = doc.getMap(name)
    const running = runningWork(doc, who.token, who.at)
    if (!running) for (const key of [...map.keys()]) if (key.startsWith(WAS)) map.delete(key)
    const last = new Set<string>()
    for (const key of changedKeys(before, after)) {
      const held = map.get(WAS + key) as Was | undefined
      const had = records.has(key)
      // changed by somebody after the agent: theirs is what undoing goes back to
      const keep = held && held.now === (had ? stamp(records.get(key)) : null)
      map.set(WAS + key, { ...(keep ? ('was' in held ? { was: held.was } : {}) : had ? { was: records.get(key) } : {}), now: after.has(key) ? stamp(after.get(key)) : null } satisfies Was)
      if (after.has(key)) records.set(key, structuredClone(after.get(key)))
      else records.delete(key)
      last.add(objectOf(key))
    }
    work = { id: running?.id ?? who.id, token: who.token, by: who.by, startedAt: running?.startedAt ?? who.at, lastAt: who.at, objects: [...new Set([...(running?.objects ?? []), ...last])], last: [...last] }
    map.set(SESSION, work)
  })
  return work
}

/** The records as they would be had the agent not worked: what somebody did since is in them. */
export function beforeWork(doc: Y.Doc, name: string): Map<string, unknown> {
  const map = mapOf(doc)
  const out = new Map(doc.getMap(name).entries())
  for (const k of map.keys()) {
    if (!k.startsWith(WAS)) continue
    const key = k.slice(WAS.length)
    const w = map.get(k) as Was
    if ((out.has(key) ? stamp(out.get(key)) : null) !== w.now) continue
    if ('was' in w) out.set(key, w.was)
    else out.delete(key)
  }
  return out
}

/**
 * Take back what the agent did in its last session, or, after that, bring it
 * back. Records somebody changed in the meantime stay as they are, and so does a
 * whole object the agent added once somebody has worked on it. Returns how many
 * records moved.
 */
export function swapWork(doc: Y.Doc, name: string, objectOf: (key: string) => string, origin?: unknown): number {
  const map = mapOf(doc)
  const records = doc.getMap(name)
  const work = readWork(doc)
  if (!work) return 0
  let moved = 0
  doc.transact(() => {
    const all = [...map.keys()].filter((k) => k.startsWith(WAS)).map((k) => [k.slice(WAS.length), map.get(k) as Was] as const)
    const held = new Map(all)
    const untouched = (key: string, w: Was) => (records.has(key) ? stamp(records.get(key)) : null) === w.now
    /** objects that would go, but that somebody has put work into */
    const kept = new Set<string>()
    const coming = new Set(all.filter(([, w]) => !('was' in w)).map(([key]) => objectOf(key)))
    const before = new Set(all.filter(([, w]) => 'was' in w).map(([key]) => objectOf(key)))
    for (const key of records.keys()) {
      const id = objectOf(key)
      if (!coming.has(id) || before.has(id)) continue
      const w = held.get(key)
      if (!w || !untouched(key, w)) kept.add(id)
    }
    for (const [key, w] of all) {
      if (kept.has(objectOf(key)) || !untouched(key, w)) continue
      const now = records.get(key)
      const had = records.has(key)
      if ('was' in w) records.set(key, w.was)
      else records.delete(key)
      map.set(WAS + key, { ...(had ? { was: now } : {}), now: 'was' in w ? stamp(w.was) : null } satisfies Was)
      moved++
    }
    map.set(SESSION, { ...work, undone: !work.undone })
  }, origin)
  return moved
}

/**
 * What a machine finished for the agent — the picture of a page it named — is
 * the agent's still: undoing takes it back too. `before`: the records as they
 * were before that; those that were not the agent's any more stay so.
 */
export function followWork(doc: Y.Doc, name: string, before: Records): void {
  const map = mapOf(doc)
  const records = doc.getMap(name)
  doc.transact(() => {
    for (const [key, value] of before) {
      const w = map.get(WAS + key) as Was | undefined
      if (!w || w.now !== stamp(value) || !records.has(key)) continue
      const now = stamp(records.get(key))
      if (now !== w.now) map.set(WAS + key, { ...w, now } satisfies Was)
    }
  })
}

/* ---------------- a request sent twice ---------------- */

/** What a request was answered with, when this document has had it before. */
export const askedBefore = (doc: Y.Doc, request: string): unknown => (mapOf(doc).get(ASKED + request) as { answer?: unknown } | undefined)?.answer ?? null

export function rememberAsked(doc: Y.Doc, request: string, answer: unknown, at: number): void {
  const map = mapOf(doc)
  const old = [...map.keys()].filter((k) => k.startsWith(ASKED)).sort((x, y) => (map.get(x) as { at: number }).at - (map.get(y) as { at: number }).at)
  for (const key of old.slice(0, Math.max(0, old.length - ASKED_KEPT + 1))) map.delete(key)
  map.set(ASKED + request, { at, answer })
}
