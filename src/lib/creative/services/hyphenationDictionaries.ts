import { installDictionary, onDictionaryWanted, readPatterns, type DictionaryId } from './hyphenation'

/**
 * The dictionaries words are divided by (29.4), each fetched when a word of its
 * language is first divided and not before: German's alone is larger than most
 * documents. They are the patterns of TeX's `hyph-utf8`, each with its authors
 * and its licence at its head (`docs/hyphenation-licensing.md`).
 *
 * Nothing is fetched until an environment asks for it with
 * {@link followDictionaries}. One that cannot be fetched, with no connection, is
 * asked for again the next time one does.
 */

const FILES: Readonly<Record<DictionaryId, () => Promise<{ default: string }>>> = {
  'en-us': () => import('./hyphenation-patterns/hyph-en-us.tex?raw'),
  'en-gb': () => import('./hyphenation-patterns/hyph-en-gb.tex?raw'),
  fr: () => import('./hyphenation-patterns/hyph-fr.tex?raw'),
  'de-1996': () => import('./hyphenation-patterns/hyph-de-1996.tex?raw'),
  nl: () => import('./hyphenation-patterns/hyph-nl.tex?raw'),
}

const asked = new Map<DictionaryId, Promise<void>>()
const waiting = new Set<Promise<void>>()
const followers = new Set<() => void>()

export async function loadDictionary(id: DictionaryId): Promise<void> {
  installDictionary(id, readPatterns((await FILES[id]()).default))
}

function want(id: DictionaryId): void {
  if (asked.has(id)) return
  const done = loadDictionary(id)
    .then(() => followers.forEach((f) => f()))
    .catch(() => {})
    .finally(() => waiting.delete(done))
  asked.set(id, done)
  waiting.add(done)
}

/** Have the dictionaries that are needed fetched, and be told as each arrives: what was divided is then to be divided again. */
export function followDictionaries(arrived: () => void): () => void {
  if (!followers.size) asked.clear()
  followers.add(arrived)
  onDictionaryWanted(want)
  return () => {
    followers.delete(arrived)
    if (!followers.size) onDictionaryWanted(null)
  }
}

/** Wait for those on their way. True when there were any: a text set before they came is to be set again. */
export async function dictionariesReady(): Promise<boolean> {
  if (!waiting.size) return false
  await Promise.all(waiting)
  return true
}
