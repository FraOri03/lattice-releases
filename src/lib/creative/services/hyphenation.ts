/**
 * Where words may be divided (29.4), by language.
 *
 * ## What each language stands on
 *
 * Italian, Spanish, Portuguese and Turkish divide by rule: a syllable takes as
 * many of the consonants before its vowel as may begin one, and what may begin
 * one is a short list. That is written here and is the whole of it. English,
 * French, German and Dutch do not — "record" is divided one way as a noun and
 * another as a verb — and need a dictionary of patterns. Those come with the app
 * (`hyphenationDictionaries`; their licences are in `docs/hyphenation-licensing.md`)
 * and are fetched the first time a word of theirs is divided. Until one is here
 * the division is a guess by syllables, `hyphenationQuality` says `approximate`,
 * and the panel says it too. A project can add patterns of its own
 * (`projectHyphenation`); they come before those of the app, in every document
 * of the project.
 *
 * Words a document divides in its own way are in its type styles
 * (`TypeStyles.hyphenation`), and come before everything else.
 */

const VOWEL = /[aeiouyàáâäãåæèéêëìíîïıòóôöõøùúûüýÿœ]/i
const LETTER = /\p{L}/u

export interface HyphenationLimits {
  /** Words shorter than this are not divided. */
  minWord: number
  /** The least letters left before the hyphen, and carried after it. */
  minBefore: number
  minAfter: number
}

export type HyphenationQuality = 'patterns' | 'dictionary' | 'rules' | 'approximate' | 'none'

/** `it-CH` → `it`: a region's text is divided as its language's is. */
const base = (language: string) => language.toLowerCase().split(/[-_]/)[0]

/* ------------------------------ by rule ------------------------------ */

/** What may begin a syllable, of a cluster of consonants already in lower case. */
const ONSETS: Readonly<Record<string, (cluster: string) => boolean>> = {
  // a consonant with l or r after it, s with whatever may follow it, and the digraphs
  it: (c) => /^s?(?:[bcdfgptv][lr]|ch[lr]?|gh[lr]?|gn|gl|qu|[a-z])$/.test(c) || /^s[bcdfgpqtvmnlr]$/.test(c),
  es: (c) => /^(?:[bcdfgpt][lr]|ch|ll|rr|qu|[a-zñ])$/.test(c),
  pt: (c) => /^(?:[bcdfgptv][lr]|ch|lh|nh|qu|[a-zç])$/.test(c),
  tr: (c) => c.length === 1,
}

function byRule(word: string, begins: (cluster: string) => boolean): number[] {
  const w = word.toLowerCase()
  // the u of "qu" is part of the consonant
  const vowel = (i: number) => VOWEL.test(w[i]) && !(w[i] === 'u' && w[i - 1] === 'q' && VOWEL.test(w[i + 1] ?? ''))
  const points: number[] = []
  for (let i = 0; i < w.length; i++) {
    if (!vowel(i)) continue
    let next = i + 1
    while (next < w.length && !vowel(next)) next++
    // the last consonants end the word, and two vowels together are left so
    if (next >= w.length || next === i + 1) continue
    let from = next - 1
    while (from - 1 > i && begins(w.slice(from - 1, next))) from--
    points.push(from)
    i = next - 1
  }
  return points
}

/* ------------------------------ by guess ------------------------------ */

/**
 * By syllables, for a language there is no dictionary of: before a consonant
 * that starts a syllable (V-CV), and between two consonants (VC-CV), keeping a
 * consonant with l or r after it, and s with a consonant, together.
 */
export function hyphenationPoints(word: string): number[] {
  const n = word.length
  if (n < 6 || ![...word].every((c) => LETTER.test(c))) return []
  const v = [...word].map((c) => VOWEL.test(c))
  const points: number[] = []
  for (let i = 2; i <= n - 3; i++) {
    const prev = word[i - 1]
    const cur = word[i]
    const next = word[i + 1]
    if (v[i - 1] && !v[i] && v[i + 1]) points.push(i)
    else if (!v[i - 1] && !v[i] && v[i - 2] && (v[i + 1] || /[lr]/i.test(next))) {
      const cluster = /[lr]/i.test(cur) && !/[lr]/i.test(prev)
      const sCluster = /s/i.test(prev) && !v[i]
      if (!cluster && !sCluster) points.push(i)
      else if (cluster && i - 1 >= 2) points.push(i - 1)
    }
  }
  return [...new Set(points)].filter((p) => p >= 2 && p <= n - 3).sort((a, b) => a - b)
}

/* ------------------------------ by patterns ------------------------------ */

/** Liang's patterns: letters, and between them how much a division there is wanted (odd) or refused (even). */
export interface HyphenationPatterns {
  patterns: ReadonlyMap<string, readonly number[]>
  exceptions: ReadonlyMap<string, readonly number[]>
  longest: number
}

function pattern(raw: string): [string, number[]] {
  let letters = ''
  const values = [0]
  for (const ch of raw) {
    if (/\d/.test(ch)) values[values.length - 1] = Number(ch)
    else {
      letters += ch
      values.push(0)
    }
  }
  return [letters, values]
}

/** `ta-ble` → `table`, divided at 2. */
export function readException(word: string): [string, number[]] {
  const points: number[] = []
  let letters = ''
  for (const ch of word.trim().toLowerCase()) {
    if (ch === '-' || ch === '\u00ad') points.push(letters.length)
    else letters += ch
  }
  return [letters, points.filter((p) => p > 0 && p < letters.length)]
}

/** Read a file of patterns: TeX's `hyph-*.tex`, or a `.dic` with one to a line. Nothing, when there are none in it. */
export function readPatterns(text: string): HyphenationPatterns | null {
  const plain = text.replace(/%[^\n]*/g, '')
  const group = (name: string) => new RegExp(`\\\\${name}\\s*\\{([^}]*)\\}`).exec(plain)?.[1]
  const inTex = group('patterns')
  // a .dic begins with its encoding and may set options; a pattern has a digit between letters
  const words = (inTex ?? plain).split(/\s+/).filter((w) => /\d/.test(w) && /^[\p{L}\p{M}\d.'’-]+$/u.test(w) && /\p{L}/u.test(w) && !/^(utf-?8|iso-?8859.*|(left|right|compound)\w*min\w*)$/i.test(w))
  if (!words.length) return null
  const patterns = new Map(words.map((w) => pattern(w.toLowerCase())))
  const exceptions = new Map((group('hyphenation') ?? '').split(/\s+/).filter(Boolean).map(readException))
  return { patterns, exceptions, longest: Math.max(...[...patterns.keys()].map((k) => k.length)) }
}

function byPatterns(word: string, p: HyphenationPatterns): number[] {
  const w = word.toLowerCase()
  const own = p.exceptions.get(w)
  if (own) return [...own]
  const dotted = `.${w}.`
  const values = new Uint8Array(dotted.length + 1)
  for (let i = 0; i < dotted.length; i++) {
    for (let n = 1; n <= p.longest && i + n <= dotted.length; n++) {
      const found = p.patterns.get(dotted.slice(i, i + n))
      if (found) for (let k = 0; k < found.length; k++) values[i + k] = Math.max(values[i + k], found[k])
    }
  }
  const points: number[] = []
  for (let i = 1; i < w.length; i++) if (values[i + 1] % 2) points.push(i)
  return points
}

/* ------------------------------ the languages ------------------------------ */

const LOADED = new Map<string, HyphenationPatterns>()
let epoch = 0

/** Moves whenever words may be divided differently than before. */
export const hyphenationEpoch = (): number => epoch

export function installPatterns(language: string, patterns: HyphenationPatterns | null): void {
  const lang = base(language)
  if (LOADED.get(lang) === (patterns ?? undefined)) return
  if (patterns) LOADED.set(lang, patterns)
  else LOADED.delete(lang)
  epoch++
}

/** The dictionaries that come with the app, by the name of their file. */
export type DictionaryId = 'en-us' | 'en-gb' | 'fr' | 'de-1996' | 'nl'

const DICTIONARIES: Readonly<Record<string, DictionaryId>> = { en: 'en-us', fr: 'fr', de: 'de-1996', nl: 'nl' }
/** Where English is spelt, and so divided, as in Britain. */
const BRITISH = /^en[-_](gb|ie|au|nz|za|in)\b/i

/** Which of them a language is divided by. */
export const dictionaryOf = (language: string): DictionaryId | null => (BRITISH.test(language) ? 'en-gb' : (DICTIONARIES[base(language)] ?? null))

const SHIPPED = new Map<DictionaryId, HyphenationPatterns>()
let onWanted: ((id: DictionaryId) => void) | null = null

/** Put one in use, or with `null` out of it. */
export function installDictionary(id: DictionaryId, patterns: HyphenationPatterns | null): void {
  if (SHIPPED.get(id) === (patterns ?? undefined)) return
  if (patterns) SHIPPED.set(id, patterns)
  else SHIPPED.delete(id)
  epoch++
}

/** Be told when a word needs one that is not here. */
export function onDictionaryWanted(tell: ((id: DictionaryId) => void) | null): void {
  onWanted = tell
}

export function hyphenationQuality(language: string): HyphenationQuality {
  const lang = base(language)
  const id = dictionaryOf(language)
  return LOADED.has(lang) ? 'patterns' : ONSETS[lang] ? 'rules' : !id ? 'none' : SHIPPED.has(id) ? 'dictionary' : 'approximate'
}

/** Where a word of a language may be divided, within limits. `own` is how the document divides words of its own. */
export function divide(word: string, language: string, limits: HyphenationLimits, own?: ReadonlyMap<string, readonly number[]>): number[] {
  const mine = own?.get(word.toLowerCase())
  if (mine) return [...mine]
  if (word.length < limits.minWord || !/^\p{L}+$/u.test(word)) return []
  const lang = base(language)
  const id = dictionaryOf(language)
  const loaded = LOADED.get(lang) ?? (id ? SHIPPED.get(id) : undefined)
  if (id && !loaded) onWanted?.(id)
  const points = loaded ? byPatterns(word, loaded) : ONSETS[lang] ? byRule(word, ONSETS[lang]) : id ? hyphenationPoints(word) : []
  return points.filter((p) => p >= limits.minBefore && p <= word.length - limits.minAfter)
}
