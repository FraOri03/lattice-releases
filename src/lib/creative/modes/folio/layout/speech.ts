import { richParagraphs, type RichText } from '../../../services/richText'
import type { CreativeColor } from '../../../services/color'
import { fieldsIn } from '../model/long'
import type { CrossRef, FolioField, NoteNumbering, NoteSettings, TextVariable } from '../model/longTypes'
import { formatPageNumber, type PlacedPage } from '../model/spreads'
import type { FolioPayload } from '../model/types'
import type { FieldWords, PageWords } from './say'

/**
 * What the fields of a publication say (29.11): the numbers of its notes, the
 * words of its references, the headings its pages are about.
 *
 * Most of it depends on where the text has landed, and where it lands depends on
 * how long the words are. So the words are worked out from pages that are laid
 * out, the pages are laid out again when a word has changed, and that is done a
 * few times at most (`FolioLayout.settle`): a number that would push itself to
 * another page and back is left where it is, and the layout ends.
 */

/** What is not in the document and its pages say all the same. */
export interface SpeechFacts {
  title: string
  modifiedAt: number
  now: number
  locale: string
  /** What stands where a reference leads nowhere. */
  broken: string
}

export const NO_FACTS: SpeechFacts = { title: '', modifiedAt: 0, now: 0, locale: 'en', broken: '[?]' }

/** What the speech asks of the pages. */
export interface SpeechPlaces {
  /** The texts on the pages, in the order they are read in. */
  order(): readonly string[]
  /** The page a character is on: nothing, when it has no room on any; `unknown` while that is not worked out. */
  pageOf(storyId: string, offset: number): PlacedPage | 'unknown' | null
}

const SYMBOLS = ['*', '†', '‡', '§', '¶']
const WARN: CreativeColor = { space: 'srgb', components: [0.82, 0.1, 0.16], alpha: 1 }

export function noteNumber(n: number, numbering: NoteNumbering): string {
  return numbering === 'symbols' ? SYMBOLS[(n - 1) % 5].repeat(Math.floor((n - 1) / 5) + 1) : formatPageNumber(n, numbering)
}

export function sayDate(at: number, format: 'long' | 'short' | 'year', locale: string): string {
  const d = new Date(at)
  return format === 'year' ? String(d.getFullYear()) : new Intl.DateTimeFormat(locale, { dateStyle: format }).format(d)
}

export interface Heading {
  at: number
  end: number
  ps: string | undefined
  text: string
}

const HEADINGS = new WeakMap<RichText, readonly Heading[]>()

/** The paragraphs of a text, each by its style and its words: no notes' calls, no marks, no hidden characters. */
export function headingsIn(content: RichText): readonly Heading[] {
  let out = HEADINGS.get(content)
  // what is deleted and only waits to be accepted (29.14) is not said
  const gone = content.some((s) => s.attributes?.removed) ? content.map((s) => (s.attributes?.removed ? '\0'.repeat(s.insert.length) : s.insert)).join('') : null
  if (!out) HEADINGS.set(content, (out = richParagraphs(content).map((p) => ({ at: p.start, end: p.end, ps: p.ps, text: (gone ? gone.slice(p.start, p.end).replaceAll('\0', '') : p.text).replace(/[\p{Co}\p{Cc}\uFFFC\u00AD]+/gu, ' ').replace(/\s+/g, ' ').trim() }))))
  return out
}

export const headingAt = (content: RichText, offset: number): Heading | undefined => headingsIn(content).find((h) => offset <= h.end)

export type RefState = 'current' | 'stale' | 'broken'

const same = (a: ReadonlyMap<string, FieldWords>, b: ReadonlyMap<string, FieldWords>) => a.size === b.size && [...a].every(([k, w]) => b.get(k)?.text === w.text && b.get(k)?.attributes?.color === w.attributes?.color && b.get(k)?.attributes?.position === w.attributes?.position)

export class Speech {
  /** Changes when any of the words does. */
  version = 0
  facts: SpeechFacts = NO_FACTS
  /** How each reference stands. */
  refs: ReadonlyMap<string, RefState> = new Map()
  /** What each would say, brought up to date. */
  sayings: ReadonlyMap<string, string> = new Map()
  private words: ReadonlyMap<string, FieldWords> = new Map()
  private off: ReadonlySet<string> = new Set()
  private running: ReadonlyMap<string, readonly { page: number; text: string }[]> = new Map()
  private variables: ReadonlyMap<string, TextVariable> = new Map()

  hidden = (when: readonly string[]): boolean => this.off.size > 0 && when.every((id) => this.off.has(id))
  paged = (f: FolioField): boolean => f.kind === 'var' && this.variables.get(f.id)?.type === 'running'

  field = (f: FolioField, words: () => PageWords): FieldWords | null => {
    if (this.paged(f)) return { text: this.heading(this.variables.get(f.id) as TextVariable & { type: 'running' }, words().index) }
    return this.words.get(`${f.kind}:${f.id}`) ?? null
  }

  noteNumber(id: string): string {
    return (this.words.get(`footnote:${id}`) ?? this.words.get(`endnote:${id}`))?.text ?? ''
  }

  private heading(v: TextVariable & { type: 'running' }, page: number): string {
    if (page < 0) return `‹${v.name}›`
    const list = this.running.get(v.id) ?? []
    const here = list.filter((h) => h.page === page)
    // a page without one is still about what the pages before it were
    if (here.length) return here[v.pick === 'first' ? 0 : here.length - 1].text
    return list.filter((h) => h.page < page).pop()?.text ?? ''
  }

  /** Work the words out again. `final`: everything is laid out, and what has no page has no room. Returns whether any changed. */
  update(p: FolioPayload, places: SpeechPlaces, final: boolean): boolean {
    const { long } = p
    const words = new Map<string, FieldWords>()
    const off = new Set(long.conditions.filter((c) => !c.visible).map((c) => c.id))
    const was = this.off
    this.off = off
    const order = places.order()
    const homes = new Map<string, { storyId: string; at: number }>()
    const counts = { footnote: { n: long.footnotes.start - 1, of: '' }, endnote: { n: long.endnotes.start - 1, of: '' } }
    for (const storyId of order) {
      for (const { field, at } of fieldsIn(p.stories[storyId].content)) {
        if (field.kind === 'anchor' && !homes.has(field.id)) homes.set(field.id, { storyId, at })
        if (field.kind !== 'footnote' && field.kind !== 'endnote') continue
        const settings: NoteSettings = field.kind === 'footnote' ? long.footnotes : long.endnotes
        const count = counts[field.kind]
        if (settings.restart !== 'none') {
          const page = places.pageOf(storyId, at)
          const of = page && page !== 'unknown' ? (settings.restart === 'page' ? page.page.id : String(page.section?.name ?? '') + (page.section?.start ?? '') + page.section?.prefix) : count.of
          if (of !== count.of) Object.assign(count, { n: settings.start - 1, of })
        }
        words.set(`${field.kind}:${field.id}`, { text: noteNumber(++count.n, settings.numbering), attributes: settings.raised ? { position: 'superscript' } : {} })
      }
    }
    for (const v of long.variables) {
      if (v.type === 'text') words.set(`var:${v.id}`, { text: v.text })
      else if (v.type === 'file') words.set(`var:${v.id}`, { text: this.facts.title })
      else if (v.type === 'date') words.set(`var:${v.id}`, { text: sayDate(v.of === 'now' ? this.facts.now : this.facts.modifiedAt, v.format, this.facts.locale) })
    }
    const refs = new Map<string, RefState>()
    const sayings = new Map<string, string>()
    for (const [id, ref] of Object.entries(long.refs)) {
      const key = `ref:${id}`
      const made = this.refer(p, ref, homes, places)
      if (made === 'unknown' && !final) {
        words.set(key, this.words.get(key) ?? { text: ref.said })
        refs.set(id, this.refs.get(id) ?? 'current')
      } else if (made === 'unknown' || made === null) {
        words.set(key, { text: this.facts.broken, attributes: { color: WARN } })
        refs.set(id, 'broken')
      } else {
        sayings.set(id, made)
        words.set(key, { text: long.autoRefs || !ref.said ? made : ref.said })
        refs.set(id, !long.autoRefs && ref.said !== '' && ref.said !== made ? 'stale' : 'current')
      }
    }
    const variables = this.variables
    this.variables = new Map(long.variables.map((v) => [v.id, v]))
    let changed = !same(this.words, words) || [...off].join() !== [...was].join() || [...variables.values()].some((v) => this.variables.get(v.id) !== v) || variables.size !== this.variables.size
    if (final) {
      const running = new Map<string, { page: number; text: string }[]>()
      for (const v of long.variables) {
        if (v.type !== 'running' || !v.style) continue
        const list: { page: number; text: string }[] = []
        for (const storyId of order) {
          for (const h of headingsIn(p.stories[storyId].content)) {
            if (h.ps !== v.style || !h.text) continue
            const page = places.pageOf(storyId, h.at)
            if (page && page !== 'unknown') list.push({ page: page.index, text: h.text })
          }
        }
        running.set(v.id, list.sort((a, b) => a.page - b.page))
      }
      if (JSON.stringify([...running]) !== JSON.stringify([...this.running])) {
        this.running = running
        changed = true
      }
    }
    this.words = words
    this.refs = refs
    this.sayings = sayings
    if (changed) this.version++
    return changed
  }

  /** What a reference says; `null` when it leads nowhere. */
  private refer(p: FolioPayload, ref: CrossRef, homes: ReadonlyMap<string, { storyId: string; at: number }>, places: SpeechPlaces): string | 'unknown' | null {
    let text = ''
    let page: PlacedPage | 'unknown' | null
    if (ref.target.kind === 'page') {
      const id = ref.target.id
      const first = p.tree.objects[id]
      page = first ? (pagesIn(places, id) ?? null) : null
    } else {
      const home = homes.get(ref.target.id)
      if (!home) return null
      const { content } = p.stories[home.storyId]
      text = headingAt(content, home.at)?.text ?? ''
      page = places.pageOf(home.storyId, home.at)
    }
    if (page === 'unknown') return 'unknown'
    if (!page && /\{(page|section)\}/.test(ref.format)) return null
    return ref.format.replace(/\{(page|text|section)\}/g, (_, k: string) => (k === 'text' ? text : page ? (k === 'page' ? page.label : (page.section?.name ?? '')) : ''))
  }
}

/** A page is asked for by the same door as a character: a story of its id at a place before its start. */
const pagesIn = (places: SpeechPlaces, pageId: string) => places.pageOf(pageId, -1)
