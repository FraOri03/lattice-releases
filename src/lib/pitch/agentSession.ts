import type * as Y from 'yjs'
import { stamp } from '../stamp.js'
import { flatten, type Parts } from './parts.js'
import type { PitchBody } from './model.js'

/**
 * What an agent did to a deck, and undoing it (44.5).
 *
 * An agent's writes go in at once. While it works, the deck keeps what each part
 * it touched was before, so one click takes back the agent's work and leaves
 * everybody else's: a part somebody has changed since is not the agent's any
 * more, and stays. Undoing swaps the two, so undoing again brings it back.
 *
 * One session is kept, the last. A saved version is taken before each, for
 * anything older.
 *
 * It lives in the deck's own document, beside the deck. Shared with the server:
 * relative imports, with `.js`.
 */

const AGENT_MAP = 'agent'
const DECK_MAP = 'deck'
const SESSION = 'session'
const WAS = 'was:'

/** Writes this far apart are two sessions, each with an undo of its own. */
export const SESSION_GAP_MS = 30 * 60_000

export interface AgentSession {
  id: string
  /** which token wrote; its name is `by` */
  token: string
  by: string
  startedAt: number
  lastAt: number
  /** the slides it touched, in the order it did */
  slides: string[]
  undone?: boolean
}

interface Was {
  /** the part before the agent; absent when there was none */
  was?: unknown
  /** the part as the agent left it, in short; null when it removed it */
  now: string | null
}

const mapOf = (doc: Y.Doc): Y.Map<unknown> => doc.getMap(AGENT_MAP)
const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export { stamp }

export function readSession(doc: Y.Doc): AgentSession | null {
  const s = mapOf(doc).get(SESSION)
  if (!isRec(s) || typeof s.id !== 'string' || typeof s.by !== 'string' || !Array.isArray(s.slides)) return null
  return s as unknown as AgentSession
}

/** The session this write belongs to, or null when it starts a new one. */
export function runningSession(doc: Y.Doc, token: string, at: number): AgentSession | null {
  const s = readSession(doc)
  return s && s.token === token && !s.undone && at - s.lastAt < SESSION_GAP_MS ? s : null
}

const slideOf = (key: string): string | null => {
  const [part, a] = key.split(':')
  return part === 'scene' || part === 'steps' || part === 'component' || (part === 'order' && a !== 'scenes') ? a : null
}

/**
 * Note what an agent changed between `before` and `after`. In the same
 * transaction as the change, so that nobody ever sees one without the other.
 */
export function recordWrite(doc: Y.Doc, who: { id: string; token: string; by: string; at: number }, before: PitchBody, after: PitchBody): AgentSession {
  const map = mapOf(doc)
  const running = runningSession(doc, who.token, who.at)
  if (!running) for (const key of [...map.keys()]) if (key.startsWith(WAS)) map.delete(key)
  const a: Parts = flatten(before)
  const b: Parts = flatten(after)
  const slides = new Set(running?.slides)
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const old = a.get(key)
    const next = b.get(key)
    if (stamp(old) === stamp(next)) continue
    const held = map.get(WAS + key) as Was | undefined
    // changed by somebody after the agent: theirs is what undoing goes back to
    const keep = held && held.now === (a.has(key) ? stamp(old) : null)
    map.set(WAS + key, { ...(keep ? ('was' in held ? { was: held.was } : {}) : a.has(key) ? { was: old } : {}), now: b.has(key) ? stamp(next) : null } satisfies Was)
    const slide = slideOf(key)
    if (slide) slides.add(slide)
  }
  const session: AgentSession = { id: running?.id ?? who.id, token: who.token, by: who.by, startedAt: running?.startedAt ?? who.at, lastAt: who.at, slides: [...slides] }
  map.set(SESSION, session)
  return session
}

/** `order` with the ids of `was` it lacks, each after the one it used to follow. */
function putBack(order: string[], was: string[], ids: ReadonlySet<string>): string[] {
  const out = [...order]
  was.forEach((id, i) => {
    if (!ids.has(id) || out.includes(id)) return
    const before = was.slice(0, i).reverse().find((x) => out.includes(x))
    out.splice(before === undefined ? 0 : out.indexOf(before) + 1, 0, id)
  })
  return out
}

/**
 * Take back what the agent did in its last session, or, after that, bring it
 * back. Parts somebody changed in the meantime stay as they are, and so does a
 * whole slide the agent added once somebody has worked on it. Returns how many
 * parts moved.
 */
export function swapSession(doc: Y.Doc, origin: unknown): number {
  const map = mapOf(doc)
  const deck = doc.getMap(DECK_MAP)
  const session = readSession(doc)
  if (!session) return 0
  let moved = 0
  doc.transact(() => {
    const all = [...map.keys()].filter((k) => k.startsWith(WAS)).map((k) => [k.slice(WAS.length), map.get(k) as Was] as const)
    const held = new Map(all)
    const untouched = (key: string, w: Was) => (deck.has(key) ? stamp(deck.get(key)) : null) === w.now
    /** slides that would go, but that somebody has put work into */
    const kept = new Set<string>()
    for (const [key, w] of all) {
      const slide = key.startsWith('scene:') && !('was' in w) ? key.slice(6) : null
      if (!slide) continue
      const theirs = [...deck.keys()].some((k) => slideOf(k) === slide && !(held.has(k) && untouched(k, held.get(k)!)))
      if (theirs) kept.add(slide)
    }
    const orders: [string, Was][] = []
    for (const [key, w] of all) {
      if (kept.has(slideOf(key) ?? '')) continue
      if (!untouched(key, w)) {
        if (key.startsWith('order:')) orders.push([key, w])
        continue
      }
      const now = deck.get(key)
      const had = deck.has(key)
      if ('was' in w) deck.set(key, w.was)
      else deck.delete(key)
      map.set(WAS + key, { ...(had ? { was: now } : {}), now: 'was' in w ? stamp(w.was) : null } satisfies Was)
      moved++
    }
    // an order somebody has changed since is theirs; what came back still goes where it was
    for (const [key, w] of orders) {
      const now = deck.get(key)
      if (!Array.isArray(now) || !Array.isArray(w.was)) continue
      const prefix = key === 'order:scenes' ? 'scene:' : `component:${key.slice(6)}:`
      const there = new Set(w.was.filter((id) => deck.has(prefix + id)))
      const next = putBack(now as string[], w.was as string[], there)
      if (next.length !== now.length) deck.set(key, next)
    }
    // a slide kept against the order that went back has to be in it still
    const order = deck.get('order:scenes')
    if (kept.size && Array.isArray(order)) {
      const missing = [...kept].filter((id) => !order.includes(id))
      if (missing.length) deck.set('order:scenes', [...order, ...missing])
    }
    map.set(SESSION, { ...session, undone: !session.undone })
  }, origin)
  return moved
}

/* ---------------- a request sent twice ---------------- */

const ASKED = 'asked:'
const ASKED_KEPT = 20

/** What a request was answered with, when this deck has had it before. */
export const answerOf = (doc: Y.Doc, request: string): unknown => (mapOf(doc).get(ASKED + request) as { answer?: unknown } | undefined)?.answer ?? null

export function rememberAnswer(doc: Y.Doc, request: string, answer: unknown, at: number): void {
  const map = mapOf(doc)
  const old = [...map.keys()].filter((k) => k.startsWith(ASKED)).sort((x, y) => (map.get(x) as { at: number }).at - (map.get(y) as { at: number }).at)
  for (const key of old.slice(0, Math.max(0, old.length - ASKED_KEPT + 1))) map.delete(key)
  map.set(ASKED + request, { at, answer })
}
