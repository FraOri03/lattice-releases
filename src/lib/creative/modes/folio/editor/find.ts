import { commonAttributes, plainText, type RichText } from '../../../services/richText'
import { typeInStory } from '../../../services/storyText'
import { batch, textPatch } from '../model/patch'
import type { FolioEditor } from './editor'
import { goToText, pageLabel, readingOrder } from './long'

/** Find words in every text of the publication, and put others in their place. */

export interface FindOptions {
  text: string
  matchCase?: boolean
  wholeWord?: boolean
  /** Look also in what has no room on the pages. */
  overset?: boolean
}

export interface Found {
  storyId: string
  from: number
  to: number
  page: string | null
  before: string
  match: string
  after: string
}

/** The most that are listed: past it, the words looked for are too few. */
export const MOST_FOUND = 500

const WORD = /[\p{L}\p{N}\p{M}_]/u
const clean = (s: string) => s.replace(/[\p{Co}\p{Cc}\uFFFC\s]+/gu, ' ')

export function find(editor: FolioEditor, options: FindOptions, most = MOST_FOUND): Found[] {
  const p = editor.payload
  const { text, matchCase, wholeWord, overset = true } = options
  if (!p || !text) return []
  const fold = (s: string) => (matchCase ? s : s.toLowerCase())
  const what = fold(text)
  const out: Found[] = []
  for (const storyId of readingOrder(editor)) {
    const plain = plainText(p.stories[storyId].content)
    const said = fold(plain)
    // a letter whose small form is two would move every place after it
    if (said.length !== plain.length) continue
    for (let at = said.indexOf(what); at >= 0; at = said.indexOf(what, at + what.length)) {
      const to = at + what.length
      if (wholeWord && (WORD.test(plain[at - 1] ?? '') || WORD.test(plain[to] ?? ''))) continue
      const page = pageLabel(editor, storyId, at)
      if (page === null && !overset) continue
      out.push({ storyId, from: at, to, page, before: clean(plain.slice(Math.max(0, at - 30), at)), match: plain.slice(at, to), after: clean(plain.slice(to, to + 40)) })
      if (out.length >= most) return out
    }
  }
  return out
}

const put = (content: RichText, f: Found, by: string) => typeInStory(content, { anchor: f.from, focus: f.to }, by, commonAttributes(content, f.from, f.to).attributes).content

export function replaceOne(editor: FolioEditor, f: Found, by: string): boolean {
  const content = editor.payload?.stories[f.storyId]?.content
  if (!content || plainText(content).slice(f.from, f.to) !== f.match) return false
  return editor.apply(textPatch(f.storyId, content, put(content, f, by)), editor.text.replace) && goToText(editor, f.storyId, f.from, f.from + by.length)
}

/** Replace all of them, as one step. How many were. */
export function replaceAll(editor: FolioEditor, options: FindOptions, by: string): number {
  const p = editor.payload
  if (!p) return 0
  const list = find(editor, options, Infinity)
  const byStory = new Map<string, Found[]>()
  for (const f of list) byStory.set(f.storyId, [...(byStory.get(f.storyId) ?? []), f])
  // from the last back: a place is where it was until something before it changes
  const patches = [...byStory].map(([id, own]) => textPatch(id, p.stories[id].content, own.reduceRight<RichText>((c, f) => put(c, f, by), p.stories[id].content)))
  return editor.apply(batch(patches), editor.text.replace) ? list.length : 0
}
