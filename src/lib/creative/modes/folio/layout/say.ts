import type { RichText, TextSpan } from '../../../services/richText'
import type { CharacterAttributes } from '../../../services/typeStyles'
import { fieldsIn } from '../model/long'
import type { FolioField } from '../model/longTypes'
import { VAR_PAGE_COUNT, VAR_PAGE_NUMBER, VAR_SECTION_MARKER } from '../model/types'

/**
 * A story as its pages say it (29.2, 29.11).
 *
 * In a story, a page number, a note's call or a reference is one character that
 * says what it is. On the page it is words, as many as they are, so that they
 * take the room they need; and text under a condition that is off is not there.
 * `said` is that text, and the way between the two: which character of the
 * story each of its characters is, so a caret, a selection and a place in the
 * story are found in what is drawn, and the other way round.
 */

const VARIABLE = new RegExp(`[${VAR_PAGE_NUMBER}${VAR_SECTION_MARKER}${VAR_PAGE_COUNT}]`)
const EACH = new RegExp(VARIABLE.source, 'g')

export interface PageWords {
  number: string
  marker: string
  count: string
  /** Which page of the publication it is, from 0; -1 for none. */
  index: number
}

const HAS = new WeakMap<TextSpan, boolean>()
function spanHas(span: TextSpan): boolean {
  let has = HAS.get(span)
  if (has === undefined) HAS.set(span, (has = VARIABLE.test(span.insert)))
  return has
}

const PAGED = new WeakMap<RichText, boolean>()
/** It says a page number, or a section's name or the number of pages. */
export function hasVariables(content: RichText): boolean {
  let has = PAGED.get(content)
  if (has === undefined) PAGED.set(content, (has = content.some(spanHas)))
  return has
}

/** What a field shows, and how: attributes over those of the text it is in. */
export interface FieldWords {
  text: string
  attributes?: Partial<CharacterAttributes>
}

export interface Speaker {
  /** The words of the page a variable is on, by its place among them. */
  page(index: number): PageWords
  /** What a field says there, or nothing. `index` as for a page's: only what differs from page to page has one. */
  field(f: FolioField, words: () => PageWords): FieldWords | null
  /** Whether it says other words on another page. */
  paged(f: FolioField): boolean
  hidden(when: readonly string[]): boolean
}

/** A stretch of the story and what is shown for it. */
interface Stretch {
  from: number
  length: number
  at: number
  shown: number
}

export class Said {
  constructor(
    readonly content: RichText,
    /** Where each thing that depends on its page is in what is shown. */
    readonly at: readonly number[],
    private readonly stretches: readonly Stretch[],
  ) {}

  /** The same text with words before it: a note's number. */
  static after(before: readonly TextSpan[], said: Said): Said {
    const length = before.reduce((n, s) => n + s.insert.length, 0)
    return new Said([...before, ...said.content], said.at.map((n) => n + length), [{ from: 0, length: 0, at: 0, shown: length }, ...said.stretches.map((s) => ({ ...s, at: s.at + length }))])
  }

  /** The same, its spans put in others of the same length. */
  with(content: RichText): Said {
    return new Said(content, this.at, this.stretches)
  }

  private last(value: number, key: 'from' | 'at'): Stretch | undefined {
    let [lo, hi] = [0, this.stretches.length - 1]
    let found: Stretch | undefined
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (this.stretches[mid][key] <= value) {
        found = this.stretches[mid]
        lo = mid + 1
      } else hi = mid - 1
    }
    return found
  }

  /** Where an offset of the story is in what is shown. */
  shown(offset: number): number {
    const s = this.last(offset, 'from')
    if (!s) return offset
    return offset >= s.from + s.length ? s.at + s.shown + offset - s.from - s.length : s.at
  }

  /** The offset of the story a place in what is shown is at: before a word that stands for one character, or after it. */
  story(offset: number): number {
    const s = this.last(offset, 'at')
    if (!s) return Math.max(0, offset)
    if (offset >= s.at + s.shown) return s.from + s.length + offset - s.at - s.shown
    return offset - s.at < s.shown / 2 ? s.from : s.from + s.length
  }
}

const PLAIN = new WeakMap<RichText, Said>()
/** A text that is shown as it is. */
export function asItIs(content: RichText): Said {
  let out = PLAIN.get(content)
  if (!out) PLAIN.set(content, (out = new Said(content, [], [])))
  return out
}

/** The same words for the same span are the same object: it is how a paragraph is known not to have changed. */
const SPOKEN = new WeakMap<TextSpan, Map<string, TextSpan>>()
export function spoken(span: TextSpan, insert: string, more?: Partial<CharacterAttributes>, key = ''): TextSpan {
  let kept = SPOKEN.get(span)
  if (!kept) SPOKEN.set(span, (kept = new Map()))
  const at = `${key}|${insert}`
  let made = kept.get(at)
  if (!made) {
    if (kept.size > 400) kept.clear()
    const attributes = more ? { ...span.attributes, ...more } : span.attributes
    kept.set(at, (made = attributes ? { insert, attributes } : { insert }))
  }
  return made
}

export function say(content: RichText, by: Speaker, fields = fieldsIn(content).length > 0): Said {
  const out: TextSpan[] = []
  const at: number[] = []
  const stretches: Stretch[] = []
  let from = 0
  let to = 0
  let index = 0
  content.forEach((s, i) => {
    const length = s.insert.length
    const { field, when, removed } = s.attributes ?? {}
    // the end of the text is never hidden: there is no text without one
    if ((removed || (when?.length && by.hidden(when))) && i < content.length - 1) {
      stretches.push({ from, length, at: to, shown: 0 })
    } else if (fields && field) {
      const paged = by.paged(field as FolioField)
      const words = by.field(field as FolioField, () => by.page(index))
      if (paged) {
        at.push(to)
        index++
      }
      const insert = words?.text ?? ''
      if (insert) out.push(spoken(s, insert, words?.attributes, words?.attributes ? JSON.stringify(words.attributes) : ''))
      stretches.push({ from, length, at: to, shown: insert.length })
      to += insert.length
    } else if (spanHas(s)) {
      let insert = ''
      let k = 0
      for (const m of s.insert.matchAll(EACH)) {
        insert += s.insert.slice(k, m.index)
        const words = by.page(index++)
        const word = m[0] === VAR_PAGE_NUMBER ? words.number : m[0] === VAR_SECTION_MARKER ? words.marker : words.count
        at.push(to + insert.length)
        stretches.push({ from: from + m.index, length: 1, at: to + insert.length, shown: word.length })
        insert += word
        k = m.index + 1
      }
      insert += s.insert.slice(k)
      if (insert) out.push(spoken(s, insert))
      to += insert.length
    } else {
      out.push(s)
      to += length
    }
    from += length
  })
  return new Said(out, at, stretches)
}
