import { childrenOf } from '../../../object/tree'
import type { RichText } from '../../../services/richText'
import { sameValue } from '../../../services/sharedFields'
import { countWords, diffWords, type Piece } from '../../../services/wordDiff'
import { DOC_FIELDS, type DocField } from './shared'
import { mastersOf, paginate, type PlacedPage } from './spreads'
import { threadOf } from './threads'
import { isFrame, isPage, type FolioPayload } from './types'

/**
 * What is different between two states of a publication, as it is told to
 * somebody (29.14): which pages came, went, moved or changed, and which words.
 */

export interface PageChange {
  id: string
  /** Its number: in the second publication, or in the first when it is not in the second. */
  label: string
  kind: 'added' | 'removed' | 'moved' | 'changed'
  /** Frames of it that are new, gone or different. */
  frames: number
}

export interface StoryChange {
  storyId: string
  /** The page it begins on, if it is on one. */
  page: string | null
  title: string
  added: number
  removed: number
  pieces: Piece[]
}

export interface Comparison {
  pages: PageChange[]
  stories: StoryChange[]
  masters: number
  fields: DocField[]
}

/** The text as the pages show it. */
const shownText = (content: RichText) => content.map((s) => (s.attributes?.removed ? '' : s.insert.replace(/[\uE000-\uF8FF\uFFFC]/g, ''))).join('')

/** The most of a list that is in the same order in both. */
function inOrder(list: readonly number[]): Set<number> {
  const tails: number[] = []
  const before: number[] = []
  list.forEach((v, i) => {
    let [lo, hi] = [0, tails.length]
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (list[tails[mid]] < v) lo = mid + 1
      else hi = mid
    }
    before[i] = lo ? tails[lo - 1] : -1
    tails[lo] = i
  })
  const out = new Set<number>()
  for (let i = tails[tails.length - 1] ?? -1; i >= 0; i = before[i]) out.add(i)
  return out
}

function framesChanged(a: FolioPayload, b: FolioPayload, pageId: string): number {
  if (a.tree === b.tree) return 0
  const [x, y] = [a, b].map((p) => new Map(childrenOf(p.tree, pageId).map((o) => [o.id, o])))
  let n = 0
  for (const [id, o] of y) if (!x.has(id) || (x.get(id) !== o && !sameValue(x.get(id), o))) n++
  for (const id of x.keys()) if (!y.has(id)) n++
  return n
}

export function comparePublications(a: FolioPayload, b: FolioPayload): Comparison {
  const [was, is] = [paginate(a), paginate(b)]
  const pages: PageChange[] = []
  const both = is.pages.filter((p) => was.byId.has(p.page.id))
  const stays = inOrder(both.map((p) => was.byId.get(p.page.id)!.index))
  const moved = new Set(both.filter((_, i) => !stays.has(i)).map((p) => p.page.id))
  for (const p of is.pages) {
    const { id } = p.page
    const old = a.tree.objects[id]
    if (!was.byId.has(id)) pages.push({ id, label: p.label, kind: 'added', frames: childrenOf(b.tree, id).length })
    else {
      const frames = framesChanged(a, b, id)
      if (moved.has(id)) pages.push({ id, label: p.label, kind: 'moved', frames })
      else if (frames || !sameValue(isPage(old) ? old.domain : null, p.page.domain)) pages.push({ id, label: p.label, kind: 'changed', frames })
    }
  }
  for (const p of was.pages) if (!is.byId.has(p.page.id)) pages.push({ id: p.page.id, label: p.label, kind: 'removed', frames: childrenOf(a.tree, p.page.id).length })

  const place = (p: FolioPayload, pages: ReadonlyMap<string, PlacedPage>, storyId: string) => {
    const at = threadOf(p.tree, storyId)
      .map((f) => f.parentId && pages.get(f.parentId))
      .filter((x): x is PlacedPage => !!x)
    return at[0]?.label ?? null
  }
  const stories: StoryChange[] = []
  if (a.stories !== b.stories) {
    for (const id of new Set([...Object.keys(b.stories), ...Object.keys(a.stories)])) {
      const [x, y] = [a.stories[id], b.stories[id]]
      if (x?.content === y?.content || x?.table || y?.table) continue
      const [before, after] = [x, y].map((s) => (s ? shownText(s.content).replace(/\n$/, '') : ''))
      if (before === after) continue
      const pieces = diffWords(before, after)
      const count = (kind: Piece['kind']) => pieces.reduce((n, p) => n + (p.kind === kind ? countWords(p.text) : 0), 0)
      const title = (after.trim() || before.trim()).split('\n')[0].slice(0, 60)
      stories.push({ storyId: id, page: place(y ? b : a, y ? is.byId : was.byId, id), title: y?.name || x?.name || title, added: count('added'), removed: count('removed'), pieces })
    }
  }
  const masters = mastersOf(b.tree).filter((m) => !sameValue(a.tree.objects[m.id], m) || childrenOf(b.tree, m.id).some((p) => framesChanged(a, b, p.id))).length + mastersOf(a.tree).filter((m) => !b.tree.objects[m.id]).length
  return { pages, stories, masters, fields: DOC_FIELDS.filter((k) => a[k] !== b[k] && !sameValue(a[k], b[k])) }
}

export const isSame = (c: Comparison): boolean => !c.pages.length && !c.stories.length && !c.masters && !c.fields.length

/** Lines that say what is in a publication, for the app's own comparison of two versions. */
export function inventory(p: FolioPayload): string {
  const { pages } = paginate(p)
  return pages
    .flatMap((pl) => [`${pl.label}`, ...childrenOf(p.tree, pl.page.id).filter(isFrame).flatMap((f) => [`  ${f.name || f.domain.content}`, ...(f.domain.text && p.stories[f.domain.text.storyId] ? shownText(p.stories[f.domain.text.storyId].content).split('\n').filter(Boolean).map((l) => `    ${l}`) : [])])])
    .join('\n')
}
