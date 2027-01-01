import { name, ref, text, type PdfValue, type PdfWriter } from '../../../services/pdf/pdfWriter'
import { anchorHome } from '../model/anchors'
import { notesOf } from '../model/long'
import { headingLevel } from '../model/structure'
import type { PageItem } from '../model/masters'
import type { PlacedPage } from '../model/spreads'
import { threadOf } from '../model/threads'
import type { FolioPayload, FrameDomain } from '../model/types'
import type { FolioLayout, RunText } from '../layout/layout'
import { paragraphStarts } from './pdfText'

/**
 * What a file is to a screen reader (29.13): its pages' text as headings,
 * paragraphs, notes and tables, its pictures with their words, in the order they
 * are read — which is the stories' own, whatever pages each goes over.
 *
 * Every stretch of a page is marked with a number as it is drawn, and the tree
 * is made afterwards of what was marked: what is not on a page exported is in no
 * part of it. What a master puts on every page, plain shapes, and what is said
 * to be decoration are marked as artefacts, and passed over.
 */

export type Mark = { tag: string; key: string } | null

interface Element {
  tag: string
  extra?: Record<string, PdfValue>
  kids: (Element | { page: number; mcid: number } | { page: number; annotation: number; parent: number })[]
}

type Take = (key: string, extra?: Record<string, PdfValue>) => Element[]

/** One of the publications of a file, as its tree is made. */
export interface TaggedDocument {
  payload: FolioPayload
  layout: FolioLayout
  /** Its pages that were exported, in order. */
  pages: readonly PlacedPage[]
}

const paragraphKey = (doc: number, of: RunText, index: number) => `${doc}|p|${of.id}|${index}`
export const frameKey = (doc: number, id: string) => `${doc}|f|${id}`

/** What a frame is read as: nothing, when it is decoration. */
export function frameTag(p: FolioPayload, item: PageItem): 'Figure' | null {
  const role = p.structure.roles[item.frame.id]
  if (item.origin === 'master' || role === 'artifact') return null
  const d: FrameDomain = item.frame.domain
  return role === 'figure' || (d.content === 'image' && d.image) ? 'Figure' : null
}

/** What a paragraph of a frame is read as. */
export function paragraphMark(doc: number, p: FolioPayload, item: PageItem, of: RunText, index: number): Mark {
  const role = p.structure.roles[item.frame.id]
  // a header or a footer shown again on the next page is not read again
  if (item.origin === 'master' || role === 'artifact' || of.cell?.again) return null
  if (role === 'figure') return { tag: 'Figure', key: frameKey(doc, item.frame.id) }
  const level = of.kind === 'story' ? headingLevel(p, of.paragraphs[index]?.ps) : 0
  return { tag: level ? `H${level}` : role === 'caption' ? 'Caption' : 'P', key: paragraphKey(doc, of, index) }
}

/** The frames of a page in the order they are read: as it was set, and what was not, after it, as they lie. */
export function readingFrames(p: FolioPayload, layout: FolioLayout, placed: PlacedPage): PageItem[] {
  const set = p.structure.order[placed.page.id] ?? []
  const at = (i: PageItem) => {
    const k = set.indexOf(i.frame.id)
    return k < 0 ? set.length : k
  }
  return layout
    .items(placed)
    .filter((i) => i.origin !== 'master' && !i.frame.flags.hidden && !i.frame.domain.nonprinting && !i.frame.domain.anchor)
    .sort((a, b) => at(a) - at(b) || a.frame.transform[5] - b.frame.transform[5] || a.frame.transform[4] - b.frame.transform[4] || (a.frame.id < b.frame.id ? -1 : 1))
}

export class Tags {
  private readonly marked = new Map<string, { tag: string; at: { page: number; mcid: number }[]; links: { page: number; annotation: number; parent: number }[] }>()
  /** Pages, with how many marks each has, and links, by the number each is found by. */
  private readonly parents: { page: number; marks: number }[] = []

  /** The number the marks of a page, or a link when it is none, are found by. */
  page(page: number): number {
    return this.parents.push({ page, marks: 0 }) - 1
  }

  /** Mark the next stretch of a page: the number it has there. */
  mark(parent: number, m: NonNullable<Mark>): number {
    const { page } = this.parents[parent]
    const mcid = this.parents[parent].marks++
    const have = this.marked.get(m.key)
    if (have) have.at.push({ page, mcid })
    else this.marked.set(m.key, { tag: m.tag, at: [{ page, mcid }], links: [] })
    return mcid
  }

  /** A link that is in a paragraph: the number it is found by. */
  link(page: number, annotation: number, key: string): number | null {
    const have = this.marked.get(key)
    if (!have) return null
    const parent = this.page(0)
    have.links.push({ page, annotation, parent })
    return parent
  }

  /** Write the tree, and say in the catalogue that there is one. */
  finish(w: PdfWriter, documents: readonly TaggedDocument[], catalog: Record<string, PdfValue>, language: string): void {
    const taken = new Set<string>()
    const take: Take = (key, extra) => {
      const m = this.marked.get(key)
      if (!m || taken.has(key)) return []
      taken.add(key)
      return [{ tag: m.tag, extra, kids: [...m.at, ...m.links.map((l): Element => ({ tag: 'Link', kids: [l] }))] }]
    }
    const root: Element = { tag: 'Document', kids: documents.map((d, doc) => ({ tag: 'Part', kids: this.document(d, doc, take) })) }
    if (root.kids.length === 1) root.kids = (root.kids[0] as Element).kids
    // nothing marked is left out: what no text or page led to is read at the end
    for (const key of this.marked.keys()) root.kids.push(...take(key))
    const top = w.reserve()
    const made = new Map<string, number>()
    const linked = new Map<number, number>()
    const write = (e: Element, parent: number): number => {
      const id = w.reserve()
      const kids: PdfValue[] = e.kids.map((k) => {
        if ('tag' in k) return ref(write(k, id))
        if ('annotation' in k) {
          linked.set(k.parent, id)
          return { Type: name('OBJR'), Obj: ref(k.annotation), Pg: ref(k.page) }
        }
        made.set(`${k.page}:${k.mcid}`, id)
        return { Type: name('MCR'), Pg: ref(k.page), MCID: k.mcid }
      })
      w.add({ Type: name('StructElem'), S: name(e.tag), P: ref(parent), ...(kids.length ? { K: kids } : {}), ...e.extra }, id)
      return id
    }
    const first = write(root, top)
    // the way back: a page's marks by their numbers, and each link
    const nums = this.parents.flatMap((p, i): PdfValue[] => [i, p.page ? Array.from({ length: p.marks }, (_, mcid) => ref(made.get(`${p.page}:${mcid}`) ?? first)) : ref(linked.get(i) ?? first)])
    w.add({ Type: name('StructTreeRoot'), K: ref(first), ParentTree: ref(w.add({ Nums: nums })), ParentTreeNextKey: this.parents.length }, top)
    catalog.StructTreeRoot = ref(top)
    catalog.MarkInfo = { Marked: true }
    catalog.Lang = text(language)
    catalog.ViewerPreferences = { DisplayDocTitle: true }
  }

  private document(d: TaggedDocument, doc: number, take: Take): Element[] {
    const { payload: p, layout } = d
    const notes = new Map<string, { offset: number; id: string }[]>()
    for (const [id, n] of notesOf(p.stories)) notes.set(n.storyId, [...(notes.get(n.storyId) ?? []), { offset: n.offset, id }])
    const standing = new Map<string, { offset: number; id: string }[]>()
    for (const o of Object.values(p.tree.objects)) {
      if (o.domain.type !== 'folio.frame' || !o.domain.anchor) continue
      const home = anchorHome(p, o.id)
      if (home) standing.set(home.storyId, [...(standing.get(home.storyId) ?? []), { offset: home.offset, id: o.id }])
    }
    const figure = (id: string): Element[] => {
      const f = p.tree.objects[id]
      const alt = f?.domain.type === 'folio.frame' ? f.domain.image?.alt || (p.structure.roles[id] === 'figure' ? f.name : '') : ''
      return take(frameKey(doc, id), alt ? { Alt: text(alt) } : {})
    }
    const read = new Set<string>()
    const story = (id: string, depth: number): Element[] => {
      if (depth > 4 || read.has(id)) return []
      read.add(id)
      const s = p.stories[id]
      if (!s) return []
      if (s.table) {
        const { table } = s
        const rows = table.rows.map((_, r): Element => ({
          tag: 'TR',
          kids: layoutCells(d, id, r).map((c): Element => ({ tag: r < table.headerRows ? 'TH' : 'TD', extra: { A: { O: name('Table'), ...(r < table.headerRows ? { Scope: name('Column') } : {}), ...(c.colSpan > 1 ? { ColSpan: c.colSpan } : {}), ...(c.rowSpan > 1 ? { RowSpan: c.rowSpan } : {}) } }, kids: story(c.storyId, depth + 1) })),
        }))
        const any = (e: Element): boolean => e.kids.some((k) => !('tag' in k) || any(k))
        const kept = rows.filter(any)
        return kept.length ? [{ tag: 'Table', kids: kept }] : []
      }
      const out: Element[] = []
      // the text is counted in what is shown: a paragraph's place among them is the same in both, unless one is hidden
      const shown = shownParagraphs(d, id)
      shown.forEach(({ start, end }, i) => {
        out.push(...take(`${doc}|p|${id}|${i}`))
        const within = (x: { offset: number }) => x.offset >= start && x.offset <= end
        for (const n of (notes.get(id) ?? []).filter(within)) {
          const kids: Element[] = []
          for (let k = 0; k < 64; k++) kids.push(...take(`${doc}|p|${n.id}|${k}`))
          if (kids.length) out.push({ tag: 'Note', extra: { ID: text(`${doc}-${n.id}`) }, kids })
        }
        for (const a of (standing.get(id) ?? []).filter(within)) out.push(...frame(a.id, depth + 1))
      })
      return out
    }
    const frame = (id: string, depth: number): Element[] => {
      const f = p.tree.objects[id]
      if (f?.domain.type !== 'folio.frame') return []
      const own = figure(id)
      const { text: t } = f.domain
      if (!t || p.structure.roles[id] === 'figure') return own
      // a story is read whole where it begins, or where the first of its pages that are here is
      const kids = story(t.storyId, depth)
      return [...own, ...(p.structure.roles[id] === 'quote' && kids.length ? [{ tag: 'BlockQuote', kids } as Element] : kids)]
    }
    return d.pages.flatMap((placed) => readingFrames(p, layout, placed).flatMap((i) => frame(i.frame.id, 0)))
  }
}

/** The paragraphs of a story as they are shown, each with where it is in the story. */
function shownParagraphs(d: TaggedDocument, storyId: string): { start: number; end: number }[] {
  const f = threadOf(d.payload.tree, storyId)[0]
  const at = f?.parentId ? d.layout.pages.byId.get(f.parentId) : undefined
  const item = at && d.layout.items(at).find((i) => i.frame.id === f.id)
  const flow = item ? d.layout.textOf(at, item)?.flow : (d.layout.cellPlace(storyId)?.cell.flow ?? null)
  if (!flow) return []
  const starts = paragraphStarts(flow.paragraphs)
  return flow.paragraphs.map((p, i) => ({ start: d.layout.storyOffset(storyId, starts[i]), end: d.layout.storyOffset(storyId, starts[i] + p.text.length) }))
}

function layoutCells(d: TaggedDocument, storyId: string, row: number): { storyId: string; colSpan: number; rowSpan: number }[] {
  const { table } = d.payload.stories[storyId]
  return table!.columns.flatMap((c) => {
    const cell = table!.rows[row].cells[c.id]
    return cell ? [{ storyId: cell.storyId, colSpan: cell.columnSpan, rowSpan: cell.rowSpan }] : []
  })
}
