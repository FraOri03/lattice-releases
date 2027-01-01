import type { Rect } from '../../../object/bounds'
import { unionAll } from '../../../object/bounds'
import { childrenOf } from '../../../object/tree'
import type { ColumnGrid, FolioMaster, FolioPage, FolioPayload, FolioSetup, FolioTree, PageNumbering, PageSection, PageSides } from './types'

/**
 * Where pages are, and what they are called (29.1, 29.2) — derived, never
 * stored.
 *
 * Pages follow one another in their order; this module groups them into
 * spreads, puts the spreads one under the other on the pasteboard, and gives
 * every page its number by one walk over the sections. Nothing here moves an
 * object: a page's contents are in the page's own coordinates, so a page
 * inserted at the front changes a list of positions and not the document.
 */

export type PageSide = 'left' | 'right' | 'single'

export interface PlacedPage {
  page: FolioPage
  /** Position in the document, from 0. */
  index: number
  spread: number
  side: PageSide
  /** On the pasteboard, in points. The spine of a facing spread is at x = 0. */
  x: number
  y: number
  width: number
  height: number
  number: number
  /** The number as the section writes it, with its prefix: "iv", "A-12". */
  label: string
  section: PageSection | null
}

export interface Spread {
  index: number
  pages: PlacedPage[]
  /** The pages' own box, without bleed. */
  rect: Rect
}

export interface Pagination {
  spreads: Spread[]
  pages: PlacedPage[]
  byId: ReadonlyMap<string, PlacedPage>
  /** Everything a view has to be able to reach: pages with their bleed and slug. */
  bounds: Rect
}

/** Between one spread and the next: room for a slug, a caption and an object being carried. */
export const SPREAD_GAP = 96

export function pagesOf(tree: FolioTree): FolioPage[] {
  return childrenOf(tree, null).filter((o) => o.domain.type === 'folio.page') as FolioPage[]
}

export function mastersOf(tree: FolioTree): FolioMaster[] {
  return childrenOf(tree, null).filter((o) => o.domain.type === 'folio.master') as FolioMaster[]
}

export function masterPages(tree: FolioTree, masterId: string): FolioPage[] {
  return childrenOf(tree, masterId).filter((o) => o.domain.type === 'folio.page') as FolioPage[]
}

export function pageSize(setup: FolioSetup, page: FolioPage): { width: number; height: number } {
  return { width: page.domain.width ?? setup.width, height: page.domain.height ?? setup.height }
}

const ROMAN: readonly (readonly [number, string])[] = [
  [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
]

function roman(n: number): string {
  let left = n
  let out = ''
  for (const [value, digits] of ROMAN) {
    while (left >= value) {
      out += digits
      left -= value
    }
  }
  return out
}

/** A, B … Z, AA, BB … — the letter repeated, as page numbering by letters goes. */
function alpha(n: number): string {
  const letter = String.fromCharCode(65 + ((n - 1) % 26))
  return letter.repeat(Math.floor((n - 1) / 26) + 1)
}

export function formatPageNumber(n: number, style: PageNumbering): string {
  const v = Math.max(1, Math.round(n))
  switch (style) {
    case 'decimal':
      return String(v)
    case 'decimal2':
      return String(v).padStart(2, '0')
    case 'decimal3':
      return String(v).padStart(3, '0')
    case 'upperRoman':
      return roman(v)
    case 'lowerRoman':
      return roman(v).toLowerCase()
    case 'upperAlpha':
      return alpha(v)
    case 'lowerAlpha':
      return alpha(v).toLowerCase()
  }
}

interface Numbered {
  number: number
  label: string
  section: PageSection | null
}

/** Every page's number, by one walk: a section speaks until the next one. */
export function numberPages(pages: readonly FolioPage[], startNumber: number): Numbered[] {
  let section: PageSection | null = null
  let n = startNumber - 1
  return pages.map((page) => {
    n += 1
    if (page.domain.section) {
      section = page.domain.section
      if (section.start !== null) n = section.start
    }
    return { number: n, label: (section?.prefix ?? '') + formatPageNumber(n, section?.numbering ?? 'decimal'), section }
  })
}

/**
 * Group pages into spreads. With facing pages, the side a page falls on comes
 * from its place in the document — the first is a right-hand page when the
 * document starts on an odd number — and not from a section's own numbering: a
 * section that restarts at 1 does not tear a printed sheet in half. A page that
 * joins stays with the spread before it, whatever its side would have been, and
 * the pages after it pair up as if it had not been there.
 */
export function groupSpreads(pages: readonly FolioPage[], setup: FolioSetup): { page: FolioPage; index: number }[][] {
  const out: { page: FolioPage; index: number }[][] = []
  // facing: true when the open spread has only its first half and awaits the other
  let awaiting = setup.facing && setup.startNumber % 2 === 0
  let opened = false
  pages.forEach((page, index) => {
    const entry = { page, index }
    if (page.domain.join && out.length) {
      out[out.length - 1].push(entry)
      return
    }
    if (!setup.facing) {
      out.push([entry])
      return
    }
    if (!opened) {
      out.push([entry])
      opened = true
      return
    }
    if (awaiting) {
      out[out.length - 1].push(entry)
      awaiting = false
    } else {
      out.push([entry])
      awaiting = true
    }
  })
  return out
}

function place(list: { page: FolioPage; index: number }[], spread: number, top: number, setup: FolioSetup, numbers: readonly Numbered[]): PlacedPage[] {
  const rtl = setup.binding === 'right'
  const put = (entry: { page: FolioPage; index: number }, side: PageSide, x: number): PlacedPage => {
    const size = pageSize(setup, entry.page)
    return { page: entry.page, index: entry.index, spread, side, x, y: top, ...size, ...numbers[entry.index] }
  }
  if (!setup.facing) {
    // a spread of joined single pages runs on from the left, in reading order
    const ordered = rtl ? [...list].reverse() : list
    let x = 0
    return ordered.map((entry) => {
      const p = put(entry, 'single', x)
      x += p.width
      return p
    })
  }
  // is the first page of this spread the one before the spine?
  const firstIsRecto = list[0].index === 0 && setup.startNumber % 2 !== 0
  // reading order runs away from the spine on both sides: [before the spine][after the spine]
  const natural = list.filter((e) => !e.page.domain.join || e.index === 0)
  const before = firstIsRecto ? [] : [natural[0]]
  const after = list.filter((e) => !before.includes(e))
  const leading = rtl ? after : before
  const trailing = rtl ? before : after
  const out: PlacedPage[] = []
  let x = 0
  // the side at the left of the spine is laid from the spine outwards
  for (const entry of rtl ? leading : [...leading].reverse()) {
    const width = pageSize(setup, entry.page).width
    x -= width
    out.unshift(put(entry, 'left', x))
  }
  x = 0
  for (const entry of trailing) {
    const p = put(entry, 'right', x)
    x += p.width
    out.push(p)
  }
  return out
}

const PAGINATIONS = new WeakMap<FolioTree, { setup: FolioSetup; value: Pagination }>()

/** The document's spreads. Kept with the tree they were worked out from. */
export function paginate(payload: Pick<FolioPayload, 'tree' | 'setup'>): Pagination {
  const kept = PAGINATIONS.get(payload.tree)
  if (kept && kept.setup === payload.setup) return kept.value
  const value = paginatePages(pagesOf(payload.tree), payload.setup)
  PAGINATIONS.set(payload.tree, { setup: payload.setup, value })
  return value
}

export function paginatePages(pages: readonly FolioPage[], setup: FolioSetup): Pagination {
  const numbers = numberPages(pages, setup.startNumber)
  const spreads: Spread[] = []
  const placed: PlacedPage[] = []
  const outer = Math.max(setup.bleed.top, setup.slug.top) + Math.max(setup.bleed.bottom, setup.slug.bottom)
  let y = 0
  groupSpreads(pages, setup).forEach((list, index) => {
    const inSpread = place(list, index, y, setup, numbers)
    const rect = unionAll(inSpread.map((p) => ({ x: p.x, y: p.y, width: p.width, height: p.height })))
    spreads.push({ index, pages: inSpread, rect })
    y += rect.height + outer + SPREAD_GAP
  })
  for (const s of spreads) placed.push(...s.pages)
  placed.sort((a, b) => a.index - b.index)
  const around = Math.max(setup.bleed.outside, setup.slug.outside, setup.bleed.inside, setup.slug.inside)
  const box = unionAll(spreads.map((s) => s.rect))
  const top = Math.max(setup.bleed.top, setup.slug.top)
  const bottom = Math.max(setup.bleed.bottom, setup.slug.bottom)
  return {
    spreads,
    pages: placed,
    byId: new Map(placed.map((p) => [p.page.id, p])),
    bounds: { x: box.x - around, y: box.y - top, width: box.width + around * 2, height: box.height + top + bottom },
  }
}

/** A master's pages, laid out as the spread they stand for. */
export function paginateMaster(payload: FolioPayload, masterId: string): Pagination {
  const { setup, tree } = payload
  const pages = masterPages(tree, masterId)
  const master = tree.objects[masterId]
  const prefix = master?.domain.type === 'folio.master' ? master.domain.prefix : ''
  // two pages stand for a left and a right; one stands for whichever page it is applied to
  const facing = setup.facing && pages.length > 1
  const base = paginatePages(pages.map((p) => ({ ...p, domain: { ...p.domain, section: null } })), { ...setup, facing, startNumber: 2 })
  const relabel = (p: PlacedPage): PlacedPage => ({ ...p, page: tree.objects[p.page.id] as FolioPage, label: prefix || '#' })
  const spreads = base.spreads.map((s) => ({ ...s, pages: s.pages.map(relabel) }))
  const placed = base.pages.map(relabel)
  return { ...base, spreads, pages: placed, byId: new Map(placed.map((p) => [p.page.id, p])) }
}

/* ------------------------------------------------------------------ */
/* What a page is ruled with                                           */
/* ------------------------------------------------------------------ */

/** Margins and columns in force on a page: its own, else its master's, else the document's. */
export function pageGrid(payload: FolioPayload, page: FolioPage, masterPage: FolioPage | null): { margins: PageSides; columns: ColumnGrid } {
  return {
    margins: page.domain.margins ?? masterPage?.domain.margins ?? payload.setup.margins,
    columns: page.domain.columns ?? masterPage?.domain.columns ?? payload.setup.columns,
  }
}

/** The four sides as left and right, for a page on `side` of the spine. */
export function sidesFor(sides: PageSides, side: PageSide): { top: number; right: number; bottom: number; left: number } {
  return side === 'left'
    ? { top: sides.top, right: sides.inside, bottom: sides.bottom, left: sides.outside }
    : { top: sides.top, right: sides.outside, bottom: sides.bottom, left: sides.inside }
}

/** The type area: the page without its margins, in page coordinates. */
export function marginBox(size: { width: number; height: number }, margins: PageSides, side: PageSide): Rect {
  const m = sidesFor(margins, side)
  return { x: m.left, y: m.top, width: Math.max(0, size.width - m.left - m.right), height: Math.max(0, size.height - m.top - m.bottom) }
}

/** The columns of a box, as x and width. */
export function columnsOf(box: { x: number; width: number }, columns: ColumnGrid): { x: number; width: number }[] {
  const n = Math.max(1, Math.round(columns.count))
  const width = Math.max(0, (box.width - columns.gutter * (n - 1)) / n)
  return Array.from({ length: n }, (_, i) => ({ x: box.x + i * (width + columns.gutter), width }))
}

/**
 * The bleed (or slug) box of a page, on the pasteboard. Inside a spread there is
 * none against the neighbouring page: the paper goes on there.
 */
export function outerBox(placed: PlacedPage, spread: Spread, sides: PageSides): Rect {
  const s = sidesFor(sides, placed.side)
  const row = [...spread.pages].sort((a, b) => a.x - b.x)
  const at = row.findIndex((p) => p.page.id === placed.page.id)
  const left = at > 0 ? 0 : s.left
  const right = at < row.length - 1 ? 0 : s.right
  return { x: placed.x - left, y: placed.y - s.top, width: placed.width + left + right, height: placed.height + s.top + s.bottom }
}

/** The page nearest a point of the pasteboard: whose an object dropped there is. */
export function pageAt(pagination: Pagination, x: number, y: number): PlacedPage | null {
  let best: PlacedPage | null = null
  let distance = Infinity
  // spreads are stacked, so the nearest page is in one of the two whose band is nearest
  for (const spread of nearSpreads(pagination.spreads, y)) {
    for (const p of spread.pages) {
      const dx = x < p.x ? p.x - x : x > p.x + p.width ? x - p.x - p.width : 0
      const dy = y < p.y ? p.y - y : y > p.y + p.height ? y - p.y - p.height : 0
      const d = dx * dx + dy * dy
      if (d < distance) {
        distance = d
        best = p
      }
    }
  }
  return best
}

function nearSpreads(spreads: readonly Spread[], y: number): Spread[] {
  if (!spreads.length) return []
  const i = Math.min(spreads.length - 1, firstSpreadBelow(spreads, y))
  return spreads.slice(Math.max(0, i - 1), i + 2)
}

/** The first spread whose bottom is at or below `y`, by bisection. */
export function firstSpreadBelow(spreads: readonly Spread[], y: number): number {
  let lo = 0
  let hi = spreads.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (spreads[mid].rect.y + spreads[mid].rect.height < y) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** The spreads a view shows — found by bisection, so a book's length does not enter into it. */
export function visibleSpreads(pagination: Pagination, view: Rect, margin = 0): Spread[] {
  const out: Spread[] = []
  for (let i = firstSpreadBelow(pagination.spreads, view.y - margin); i < pagination.spreads.length; i++) {
    const s = pagination.spreads[i]
    if (s.rect.y > view.y + view.height + margin) break
    out.push(s)
  }
  return out
}
