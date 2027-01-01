import type * as Y from 'yjs'
import { mergeDecks } from './merge.js'
import { DECK_FIELDS, flatten, same, unflatten, type Parts } from './parts.js'
import type { PitchBody } from './model.js'

/**
 * A deck in a Yjs document (44.2).
 *
 * One map, one entry per part (`parts.ts`), each a plain JSON value where the
 * last writer wins. Two people, or a person and an agent, on different
 * elements write different entries, so neither can overwrite the other. Two on
 * the same element settle on one of the two values, never on a mixture.
 *
 * The two orders are values like the rest, so two people who each add a scene
 * at once leave one of the scenes out of the order that wins. The scene itself
 * is there, and reading puts it back at the end: an order can lose a place,
 * never the work.
 *
 * Pure: a document in, a deck out. The browser binds it to the project's room
 * (`lib/crdt/pitchDocs.ts`); the server writes the same document through the
 * Liveblocks API.
 */

const DECK_MAP = 'deck'
/** The deck's own fields: its format, its revision, who wrote it last. */
const OWN = 'own'
/** A project file the deck uses, so a device that has never seen it can fetch it. */
const FILE = 'file:'

/** What makes a project file fetchable elsewhere, by id. The deck does not look inside. */
export type DeckFiles = Record<string, object>

const mapOf = (doc: Y.Doc): Y.Map<unknown> => doc.getMap(DECK_MAP)

/** Whether the document holds a deck at all: one nobody has written yet, or not received yet, does not. */
export const hasDeck = (doc: Y.Doc): boolean => mapOf(doc).has(OWN)

function ownOf(body: PitchBody): Record<string, unknown> {
  const own = { ...body } as Record<string, unknown>
  for (const f of [...DECK_FIELDS, 'scenes', 'assets']) delete own[f]
  return own
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** An order without the ids that are gone, and with the ones it missed at the end. */
function settle(order: unknown, ids: readonly string[]): string[] {
  const left = new Set(ids)
  const out = list(order).filter((id) => left.delete(id))
  return [...out, ...left]
}

/**
 * The deck as the document has it, or null when it holds none. Values come
 * back as they were written: whoever shows them repairs them first
 * (`normalizePitchBody`), since other builds and other clients write here too.
 */
export function readDeck(doc: Y.Doc): PitchBody | null {
  const map = mapOf(doc)
  const own = map.get(OWN)
  if (!own || typeof own !== 'object') return null
  const parts: Parts = new Map()
  const scenes: string[] = []
  const components = new Map<string, string[]>()
  map.forEach((value, key) => {
    if (key === OWN || key.startsWith(FILE)) return
    parts.set(key, value)
    const [part, a, b] = key.split(':')
    if (part === 'scene') scenes.push(a)
    else if (part === 'component') components.set(a, [...(components.get(a) ?? []), b])
  })
  parts.set('order:scenes', settle(parts.get('order:scenes'), scenes.sort()))
  for (const sid of scenes) parts.set(`order:${sid}`, settle(parts.get(`order:${sid}`), (components.get(sid) ?? []).sort()))
  return unflatten(own as unknown as PitchBody, parts)
}

/** The project files the deck brought with it, by asset id. */
export function readFiles(doc: Y.Doc): DeckFiles {
  const files: DeckFiles = {}
  mapOf(doc).forEach((value, key) => {
    if (key.startsWith(FILE) && value && typeof value === 'object') files[key.slice(FILE.length)] = value
  })
  return files
}

/** Record the project files the deck uses. One already there is replaced only when it changed. */
export function writeFiles(doc: Y.Doc, files: DeckFiles, origin: unknown): void {
  const map = mapOf(doc)
  const news = Object.entries(files).filter(([id, f]) => !same(map.get(FILE + id), f))
  if (news.length) doc.transact(() => news.forEach(([id, f]) => map.set(FILE + id, f)), origin)
}

/**
 * Write what changed between `from` and `to`, and nothing else: what others
 * wrote meanwhile stays. With `from` null the document becomes `to` whole.
 * Returns the deck as it then is.
 */
export function writeDeck(doc: Y.Doc, from: PitchBody | null, to: PitchBody, origin: unknown): PitchBody {
  const now = readDeck(doc)
  const next = from && now ? { ...mergeDecks(from, to, now, 'local').body, ...ownOf(to) } : to
  const before: Parts = now ? flatten(now) : new Map()
  const after = flatten(next)
  const map = mapOf(doc)
  doc.transact(() => {
    for (const [key, value] of after) if (!before.has(key) || !same(before.get(key), value) || !map.has(key)) map.set(key, value)
    for (const key of before.keys()) if (!after.has(key)) map.delete(key)
    // what is left of a scene removed while somebody else was adding to it; an entry this build does not know stays
    for (const key of [...map.keys()]) if (/^(steps|order|component):/.test(key) && !after.has(key)) map.delete(key)
    const own = ownOf(next)
    if (!same(map.get(OWN), own)) map.set(OWN, own)
  }, origin)
  return next
}

/** Empty the document: the deck was deleted for good. */
export function clearDeck(doc: Y.Doc, origin: unknown): void {
  doc.transact(() => mapOf(doc).clear(), origin)
}
