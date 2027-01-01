import { normalizeRich, plainText, richFromPlain, type RichText, type SpanAttributes, type TextSpan } from '../../../services/richText'
import { FolioLayout } from '../layout/layout'
import { headingsIn, type Heading } from '../layout/speech'
import { conditional, fieldsIn, isNote } from '../model/long'
import type { Generated } from '../model/longTypes'
import { batch, textPatch, type FolioPatch } from '../model/patch'
import type { PlacedPage } from '../model/spreads'
import { threadOf } from '../model/threads'
import type { FolioPayload, FolioStory } from '../model/types'
import type { FolioEditor } from './editor'
import { insertFrame } from './frames'
import { updateRefs } from './long'

/**
 * Texts made from the publication (29.11): its table of contents, its index,
 * its endnotes.
 *
 * Each is an ordinary text once made — it can be set and corrected like any
 * other — and keeps a digest of what it was made of. When the pages have come to
 * rest that is compared with what they would make now, and one that differs is
 * said to be out of date; it is made again only when that is asked for, all of
 * them at once, as one step.
 */

/** A publication read for these: its own, or another of its book. */
export interface Source {
  payload: FolioPayload
  layout: FolioLayout
}

/** The words these texts say themselves. */
export interface GeneratedWords {
  see: string
  symbols: string
}

const hash = (s: string) => {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0
  return `${h.toString(36)}.${s.length}`
}

const line = (text: string, attributes: SpanAttributes, p: NonNullable<SpanAttributes['p']>, ps: string | null, link?: string): TextSpan[] => [{ insert: text, attributes: { ...attributes, ...(link ? { link } : {}) } }, { insert: '\n', attributes: { ...attributes, p, ...(ps ? { ps } : {}) } }]

const pageAt = (s: Source, storyId: string, at: number) => {
  const page = s.layout.pageOf(storyId, at)
  return page && page !== 'unknown' ? page : null
}

function title(text: string): TextSpan[] {
  return text ? line(text, { size: 16, weight: 700 }, { spaceAfter: 10 }, null) : []
}

/** The headings of a publication, by the page each is on, whichever text it is in. `level` says which styles are headings, and of what level. */
export function outlineOf(s: Source, level: (style: string) => number | undefined): { h: Heading; l: number; page: PlacedPage; storyId: string }[] {
  return s.layout
    .order()
    .flatMap((storyId, order) => (s.payload.stories[storyId].generated ? [] : headingsIn(s.payload.stories[storyId].content).flatMap((h) => {
      const l = h.ps === undefined ? undefined : level(h.ps)
      const page = l === undefined || !h.text || hiddenAt(s, storyId, h.at) ? null : pageAt(s, storyId, h.at)
      return page ? [{ h, l: l!, page, order, storyId }] : []
    })))
    .sort((a, b) => a.page.index - b.page.index || a.order - b.order || a.h.at - b.h.at)
}

function contents(g: Generated & { kind: 'toc' }, sources: readonly Source[]): TextSpan[] {
  const level = new Map(g.levels.map((l, i) => [l.from, i]))
  const out = title(g.title)
  for (const s of sources) {
    for (const { h, l, page } of outlineOf(s, (style) => level.get(style))) {
      const { into } = g.levels[l]
      out.push(...line(g.pages ? `${h.text}\t${page.label}` : h.text, into ? {} : { size: 10, ...(l ? {} : { weight: 600 }) }, { endTab: '.', ...(into ? {} : { startIndent: l * 12, spaceBefore: l ? 0 : 4, hyphenate: false }) }, into, `page:${page.page.id}`))
    }
  }
  return out
}

/** Whether a paragraph is under a condition that is off. */
function hiddenAt(s: Source, storyId: string, at: number): boolean {
  const { content } = s.payload.stories[storyId]
  if (!conditional(content)) return false
  let from = 0
  for (const x of content) {
    if (at < from + x.insert.length) return !!x.attributes?.removed || (!!x.attributes?.when?.length && s.layout.speech.hidden(x.attributes.when))
    from += x.insert.length
  }
  return false
}

/** `3, 5–8, 12`: three pages or more, one after the other, are a run. */
function ranges(pages: { index: number; label: string; doc: number }[]): string {
  const list = pages.filter((p, i) => i === pages.findIndex((q) => q.index === p.index && q.doc === p.doc)).sort((a, b) => a.doc - b.doc || a.index - b.index)
  const out: string[] = []
  for (let i = 0; i < list.length; ) {
    let j = i
    while (list[j + 1] && list[j + 1].doc === list[i].doc && list[j + 1].index === list[j].index + 1) j++
    if (j - i >= 2) out.push(`${list[i].label}–${list[j].label}`)
    else for (let k = i; k <= j; k++) out.push(list[k].label)
    i = j + 1
  }
  return out.join(', ')
}

interface Entry {
  name: string
  pages: { index: number; label: string; doc: number }[]
  see: Set<string>
  subs: Map<string, Entry>
}

function index(g: Generated & { kind: 'index' }, sources: readonly Source[], words: GeneratedWords, locale: string): TextSpan[] {
  const entries = new Map<string, Entry>()
  const entry = (map: Map<string, Entry>, name: string) => {
    const key = name.toLocaleLowerCase(locale)
    let e = map.get(key)
    if (!e) map.set(key, (e = { name, pages: [], see: new Set(), subs: new Map() }))
    return e
  }
  sources.forEach((s, doc) => {
    for (const storyId of s.layout.order()) {
      for (const { field, at } of fieldsIn(s.payload.stories[storyId].content)) {
        const mark = field.kind === 'mark' ? s.payload.long.marks[field.id] : undefined
        if (!mark) continue
        const e = entry(entries, mark.term)
        const own = mark.sub ? entry(e.subs, mark.sub) : e
        const page = pageAt(s, storyId, at)
        if (mark.see) own.see.add(mark.see)
        else if (page) own.pages.push({ index: page.index, label: page.label, doc })
      }
    }
  })
  const compare = new Intl.Collator(locale, { sensitivity: 'base', numeric: true }).compare
  const sorted = (map: Map<string, Entry>) => [...map.values()].sort((a, b) => compare(a.name, b.name))
  const says = (e: Entry) => [e.name, ranges(e.pages)].filter(Boolean).join('  ') + (e.see.size ? `. ${words.see} ${[...e.see].sort(compare).join('; ')}` : '')
  const out = title(g.title)
  let letter = ''
  for (const e of sorted(entries)) {
    const first = e.name.normalize('NFD').charAt(0).toLocaleUpperCase(locale)
    const under = /\p{L}/u.test(first) ? first : words.symbols
    if (g.letters && under !== letter) out.push(...line(under, { size: 11, weight: 700 }, { spaceBefore: letter ? 8 : 0, keepWithNext: true }, null))
    letter = under
    out.push(...line(says(e), { size: 9 }, { startIndent: 12, firstIndent: -12, hyphenate: false }, null))
    for (const sub of sorted(e.subs)) out.push(...line(says(sub), { size: 9 }, { startIndent: 24, firstIndent: -12, hyphenate: false }, null))
  }
  return out
}

function endnotes(g: Generated & { kind: 'endnotes' }, s: Source): TextSpan[] {
  const out = title(g.title)
  const { style } = s.payload.long.endnotes
  for (const storyId of s.layout.order()) {
    for (const { field } of fieldsIn(s.payload.stories[storyId].content)) {
      const note = field.kind === 'endnote' ? s.payload.stories[field.id] : undefined
      if (!note) continue
      const number: TextSpan = { insert: `${s.layout.speech.noteNumber(field.id)}. `, attributes: { size: 9 } }
      // a note's own notes and marks stay in it
      const said = note.content.flatMap((x) => (x.attributes?.field && isNote(x.attributes.field.kind) ? [] : [style && x.insert === '\n' && !x.attributes?.ps ? { ...x, attributes: { ...x.attributes, ps: style } } : x]))
      out.push(number, ...said)
    }
  }
  return out
}

/** The text one of these would be now. */
export function make(g: Generated, sources: readonly Source[], words: GeneratedWords, locale: string): RichText {
  const spans = g.kind === 'toc' ? contents(g, sources) : g.kind === 'index' ? index(g, sources, words, locale) : endnotes(g, sources[0])
  return spans.length ? normalizeRich(spans) : richFromPlain('')
}

/** What it is made of, in few letters. */
export const digest = (content: RichText) => hash(content.map((s) => `${s.insert}\u0001${s.attributes?.ps ?? ''}${s.attributes?.p?.startIndent ?? ''}`).join('\u0002'))

const own = (editor: FolioEditor): Source => ({ payload: editor.payload!, layout: editor.layout })

/** The rest of the book, given by whoever knows it: laid out when it is asked for. */
export type BookSources = (g: Generated) => Promise<readonly Source[] | null>

export const generatedStories = (p: FolioPayload): FolioStory[] => Object.values(p.stories).filter((s) => s.generated && threadOf(p.tree, s.id).length > 0)

/** See which of them are out of date, once the pages have come to rest. Those of a whole book are compared when the book is read. */
export function checkGenerated(editor: FolioEditor, words: GeneratedWords): void {
  const p = editor.payload
  if (!p || editor.scope.kind === 'master') return
  const out = new Set<string>()
  for (const s of generatedStories(p)) {
    const g = s.generated!
    if ('book' in g && g.book) {
      if (editor.outdated.has(s.id)) out.add(s.id)
    } else if (digest(make(g, [own(editor)], words, editor.layout.speech.facts.locale)) !== g.made) out.add(s.id)
  }
  if (out.size === editor.outdated.size && [...out].every((id) => editor.outdated.has(id))) return
  editor.outdated = out
  editor.sourcesChanged()
}

/** Make some of them again, and let references say what they lead to: one step. */
export async function updateGenerated(editor: FolioEditor, words: GeneratedWords, book: BookSources, ids?: readonly string[]): Promise<number> {
  editor.layout.finish()
  const start = editor.payload
  if (!start) return 0
  const list = generatedStories(start).filter((s) => !ids || ids.includes(s.id))
  const others = new Map<string, readonly Source[]>()
  for (const s of list) if ('book' in s.generated! && s.generated.book) others.set(s.id, (await book(s.generated)) ?? [own(editor)])
  if (editor.isDisposed || !editor.payload) return 0
  const p = editor.payload
  const patches: (FolioPatch | null)[] = [ids ? null : updateRefs(editor)]
  let n = patches[0] ? 1 : 0
  for (const { id } of list) {
    const s = p.stories[id]
    if (!s?.generated) continue
    const content = make(s.generated, others.get(id) ?? [own(editor)], words, editor.layout.speech.facts.locale)
    const made = digest(content)
    if (made === s.generated.made) continue
    n++
    patches.push(textPatch(id, s.content, content), { op: 'stories', before: { [id]: { ...s, content } }, after: { [id]: { ...s, content, generated: { ...s.generated, made } } } })
  }
  editor.outdated = new Set([...editor.outdated].filter((id) => !list.some((s) => s.id === id)))
  if (!editor.apply(batch(patches), editor.text.generate)) editor.sourcesChanged()
  return n
}

/** Ask one of them to be made otherwise: it is out of date until it is. */
export function setGenerated(editor: FolioEditor, id: string, g: Generated): boolean {
  const story = editor.payload?.stories[id]
  return !!story && editor.apply({ op: 'stories', before: { [id]: story }, after: { [id]: { ...story, generated: g } } }, editor.text.generate, `made:${id}`)
}

/** Put one in: in the empty text frame selected, or a frame of its own on the page. The one there is, when its kind is there already, is made again as asked. */
export async function generate(editor: FolioEditor, g: Generated, words: GeneratedWords, book: BookSources): Promise<string | null> {
  const p = editor.payload
  if (!p || editor.scope.kind === 'master') return null
  const have = generatedStories(p).find((s) => s.generated!.kind === g.kind)
  let id = have?.id
  if (!id) {
    const only = editor.selection()
    const text = only.length === 1 ? only[0].frame.domain.text : null
    const empty = text && !p.stories[text.storyId]?.table && plainText(p.stories[text.storyId]?.content ?? []).trim() === ''
    if (!empty && !insertFrame(editor, 'text')) return null
    id = empty ? text.storyId : editor.selection()[0]?.frame.domain.text?.storyId
  }
  const story = id ? editor.payload!.stories[id] : undefined
  if (!story) return null
  editor.setTextEdit(null)
  editor.apply({ op: 'stories', before: { [story.id]: story }, after: { [story.id]: { ...story, generated: { ...g, made: '' } } } }, editor.text.generate)
  await updateGenerated(editor, words, book, [story.id])
  return story.id
}
