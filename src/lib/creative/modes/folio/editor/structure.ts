import { headingLevel, type FolioStructure, type FrameRole } from '../model/structure'
import type { PlacedPage } from '../model/spreads'
import { isFrame } from '../model/types'
import { readingFrames } from '../io/tags'
import type { PageItem } from '../model/masters'
import type { FolioEditor } from './editor'
import { setFrames } from './frames'
import { outlineOf } from './generate'

/** What a publication is to who does not see it, edited (29.13): roles, words for pictures, the order a page is read in. */

export function setStructure(e: FolioEditor, change: Partial<FolioStructure>, label: string): boolean {
  const p = e.payload
  if (!p) return false
  const next = { ...p.structure, ...change }
  return JSON.stringify(next) !== JSON.stringify(p.structure) && e.apply({ op: 'doc', before: { structure: p.structure }, after: { structure: next } }, label)
}

export function setRole(e: FolioEditor, ids: Iterable<string>, role: FrameRole, label: string): boolean {
  const roles = { ...e.payload!.structure.roles }
  for (const id of ids) {
    if (role === 'auto') delete roles[id]
    else roles[id] = role
  }
  return setStructure(e, { roles }, label)
}

export const setAlt = (e: FolioEditor, id: string, alt: string, label: string): boolean => isPicture(e, id) && setFrames(e, (d) => (d.image ? { image: { ...d.image, alt: alt.trim() } } : {}), label, undefined, [id])

export const readingOrder = (e: FolioEditor, placed: PlacedPage): PageItem[] => (e.payload ? readingFrames(e.payload, e.layout, placed) : [])

/** Read a frame earlier or later than it is on its page. */
export function moveReading(e: FolioEditor, placed: PlacedPage, id: string, by: number, label: string): boolean {
  const ids = readingOrder(e, placed).map((i) => i.frame.id)
  const from = ids.indexOf(id)
  const to = from + by
  if (from < 0 || to < 0 || to >= ids.length) return false
  ids.splice(to, 0, ...ids.splice(from, 1))
  return setStructure(e, { order: { ...e.payload!.structure.order, [placed.page.id]: ids } }, label)
}

export interface StructureProblem {
  kind: 'alt' | 'skipped' | 'noHeadings'
  detail: string
  page: string
  pageId?: string
  frameId?: string
  at?: { storyId: string; offset: number }
}

/** What a reader who does not see the pages would miss: pictures without words, headings that skip a level or are not there. */
export function structureProblems(e: FolioEditor): StructureProblem[] {
  const p = e.payload
  if (!p) return []
  // which page a heading is on is known once the texts are laid out to their end
  e.layout.finish()
  const out: StructureProblem[] = []
  for (const placed of e.layout.pages.pages) {
    for (const { frame } of readingOrder(e, placed)) {
      const role = p.structure.roles[frame.id]
      const { image } = frame.domain
      if (role !== 'artifact' && (image || role === 'figure') && !image?.alt.trim()) out.push({ kind: 'alt', detail: image?.name || frame.name || '', page: placed.label, pageId: placed.page.id, frameId: frame.id })
    }
  }
  const outline = outlineOf({ payload: p, layout: e.layout }, (style) => headingLevel(p, style) || undefined)
  let level = 0
  for (const { h, l, page, storyId } of outline) {
    if (l > level + 1) out.push({ kind: 'skipped', detail: h.text.slice(0, 80), page: page.label, pageId: page.page.id, at: { storyId, offset: h.at } })
    level = l
  }
  if (!outline.length && e.layout.pages.pages.length > 1) out.push({ kind: 'noHeadings', detail: '', page: '' })
  return out
}

export const isPicture = (e: FolioEditor, id: string): boolean => {
  const o = e.payload?.tree.objects[id]
  return isFrame(o) && !!o.domain.image
}
