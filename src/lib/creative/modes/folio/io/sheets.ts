import type { Rect } from '../../../object/bounds'
import type { Matrix } from '../../../object/transform'
import type { Bleed } from '../../../services/bleed'

/**
 * Which pages are on which sheet, and where (29.13). A sheet is what the file
 * calls a page: one page of the publication, a spread of them, the two that are
 * next to each other when a booklet is folded, or a piece of a page too large
 * for the paper. Only the order they go out in changes; the publication keeps
 * the order it is read in.
 */

export interface SheetSource {
  /** Its place among the pages exported. */
  index: number
  width: number
  height: number
  bleed: Bleed
  side: 'left' | 'right' | 'single'
  spread: number
  /** Where it is along its spread. */
  x: number
}

export interface SheetPage {
  index: number
  /** From the page's own points to the sheet's, both from the top left, y down. */
  matrix: Matrix
  /** What of the page is drawn, in its own points: all of its bleed, or as much as does not lie on the page beside it. */
  clip: Rect
}

export interface Sheet {
  /** The paper as it is cut, without bleed. */
  width: number
  height: number
  /** How far what is drawn goes past it: top, right, bottom, left. */
  bleed: Bleed
  pages: readonly SheetPage[]
  /** Which side of which sheet of paper it is, of a booklet. */
  leaf?: { sheet: number; side: 'front' | 'back'; signature: number }
  /** Where in the page this piece of it is, of a page cut into tiles. */
  tile?: { row: number; column: number; of: readonly [number, number] }
}

export type BookletKind = 'saddle' | 'perfect'

export interface Imposition {
  layout: 'pages' | 'spreads' | 'booklet'
  booklet: BookletKind
  /** Pages of a signature, for a book bound in several: a multiple of four. */
  signature: number
  /** How far the innermost sheet's pages are moved towards the spine, for the thickness of the paper round them. */
  creep: number
  /** Between the two pages of a sheet. */
  gap: number
  /** Read from right to left. */
  rtl: boolean
}

const NO_BLEED: Bleed = [0, 0, 0, 0]
const whole = (p: SheetSource): Rect => ({ x: -p.bleed[3], y: -p.bleed[0], width: p.width + p.bleed[1] + p.bleed[3], height: p.height + p.bleed[0] + p.bleed[2] })

/** Two pages side by side, or one of them alone in its half; neither draws over the other. */
function pair(left: SheetSource | null, right: SheetSource | null, gap: number, shift = 0): Sheet {
  const one = (left ?? right)!
  const w = { left: (left ?? one).width, right: (right ?? one).width }
  const width = w.left + gap + w.right
  const height = Math.max(left?.height ?? 0, right?.height ?? 0)
  const pages: SheetPage[] = []
  if (left) {
    const c = whole(left)
    pages.push({ index: left.index, matrix: [1, 0, 0, 1, shift, 0], clip: { ...c, width: Math.min(c.width, left.bleed[3] + left.width + gap / 2 - shift) } })
  }
  if (right) {
    const c = whole(right)
    const from = Math.max(c.x, -gap / 2 + shift)
    pages.push({ index: right.index, matrix: [1, 0, 0, 1, w.left + gap - shift, 0], clip: { ...c, x: from, width: c.x + c.width - from } })
  }
  return { width, height, bleed: [Math.max(left?.bleed[0] ?? 0, right?.bleed[0] ?? 0), right?.bleed[1] ?? 0, Math.max(left?.bleed[2] ?? 0, right?.bleed[2] ?? 0), left?.bleed[3] ?? 0], pages }
}

/** The pages of a folded booklet, as they lie on its sheets: pairs of places, `null` for a blank one. */
export function bookletOrder(count: number, kind: BookletKind, signature: number): { pair: readonly [number | null, number | null]; leaf: NonNullable<Sheet['leaf']>; depth: number }[] {
  const size = kind === 'saddle' ? Math.ceil(count / 4) * 4 : Math.max(4, Math.ceil(signature / 4) * 4)
  const out: { pair: readonly [number | null, number | null]; leaf: NonNullable<Sheet['leaf']>; depth: number }[] = []
  let sheet = 0
  for (let from = 0, s = 1; from < count; from += size, s++) {
    // the last signature is as thick as it has to be
    const n = Math.min(size, Math.ceil((count - from) / 4) * 4)
    const page = (i: number) => (from + i < count ? from + i : null)
    for (let k = 0; k < n / 4; k++) {
      sheet++
      const depth = n > 4 ? k / (n / 4 - 1) : 0
      out.push({ pair: [page(n - 1 - k * 2), page(k * 2)], leaf: { sheet, side: 'front', signature: s }, depth }, { pair: [page(k * 2 + 1), page(n - 2 - k * 2)], leaf: { sheet, side: 'back', signature: s }, depth })
    }
  }
  return out
}

export function sheetsOf(pages: readonly SheetSource[], o: Imposition): Sheet[] {
  if (o.layout === 'pages') return pages.map((p) => ({ width: p.width, height: p.height, bleed: p.bleed, pages: [{ index: p.index, matrix: [1, 0, 0, 1, 0, 0], clip: whole(p) }] }))
  if (o.layout === 'booklet') {
    return bookletOrder(pages.length, o.booklet, o.signature).flatMap(({ pair: [a, b], leaf, depth }) => {
      const [l, r] = o.rtl ? [b, a] : [a, b]
      if (l === null && r === null) return []
      return [{ ...pair(l === null ? null : pages[l], r === null ? null : pages[r], o.gap, o.creep * depth), leaf }]
    })
  }
  const out: Sheet[] = []
  for (let i = 0; i < pages.length; ) {
    let end = i + 1
    while (end < pages.length && pages[end].spread === pages[i].spread) end++
    const row = pages.slice(i, end).sort((a, b) => a.x - b.x)
    i = end
    let x = 0
    const placed = row.map((p, k): SheetPage => {
      const c = whole(p)
      // the bleed is outside the spread: between two pages there is none
      const left = k ? 0 : c.x
      const at: SheetPage = { index: p.index, matrix: [1, 0, 0, 1, x, 0], clip: { ...c, x: left, width: (k < row.length - 1 ? p.width : p.width + p.bleed[1]) - left } }
      x += p.width
      return at
    })
    const [first, last] = [row[0], row[row.length - 1]]
    out.push({ width: x, height: Math.max(...row.map((p) => p.height)), bleed: [Math.max(...row.map((p) => p.bleed[0])), last.bleed[1], Math.max(...row.map((p) => p.bleed[2])), first.bleed[3]], pages: placed })
  }
  return out
}

/** The same sheets at another size. The bleed grows and shrinks with what it is the bleed of. */
export function scaled(sheets: readonly Sheet[], k: number): Sheet[] {
  if (k === 1) return [...sheets]
  return sheets.map((s) => ({ ...s, width: s.width * k, height: s.height * k, bleed: s.bleed.map((b) => b * k) as unknown as Bleed, pages: s.pages.map((p) => ({ ...p, matrix: p.matrix.map((v) => v * k) as unknown as Matrix })) }))
}

/** Sheets cut into pieces the paper can hold, each going over the next by `overlap`; one that fits is left whole. */
export function tiled(sheets: readonly Sheet[], paper: { width: number; height: number }, overlap: number): Sheet[] {
  return sheets.flatMap((s) => {
    const turn = s.width > s.height !== paper.width > paper.height
    const [w, h] = turn ? [paper.height, paper.width] : [paper.width, paper.height]
    if (s.width <= w + 0.01 && s.height <= h + 0.01) return [s]
    const lap = Math.min(overlap, w / 2, h / 2)
    const along = (size: number, piece: number) => (size <= piece + 0.01 ? 1 : Math.ceil((size - lap) / (piece - lap) - 1e-6))
    const [columns, rows] = [along(s.width, w), along(s.height, h)]
    return Array.from({ length: rows * columns }, (_, i): Sheet => {
      const [row, column] = [Math.floor(i / columns), i % columns]
      const [dx, dy] = [column * (w - lap), row * (h - lap)]
      return { ...s, width: w, height: h, bleed: NO_BLEED, tile: { row, column, of: [rows, columns] }, pages: s.pages.map((p) => ({ ...p, matrix: [p.matrix[0], p.matrix[1], p.matrix[2], p.matrix[3], p.matrix[4] - dx, p.matrix[5] - dy] })) }
    })
  })
}

/** "1–4, 7": the places of the pages named, by their labels or their place, or null when it names one there is not. */
export function pagesNamed(range: string, labels: readonly string[]): number[] | null {
  const out: number[] = []
  const place = (s: string): number => {
    const at = labels.indexOf(s)
    if (at >= 0) return at
    const lower = labels.findIndex((l) => l.toLowerCase() === s.toLowerCase())
    if (lower >= 0) return lower
    // `+3`: the third page, whatever its number is
    return /^\+\d+$/.test(s) && Number(s) >= 1 && Number(s) <= labels.length ? Number(s) - 1 : -1
  }
  for (const part of range.split(/[,;]/).map((x) => x.trim()).filter(Boolean)) {
    if (place(part) >= 0) {
      out.push(place(part))
      continue
    }
    // a label may hold a dash of its own: the one that parts two pages is the one both sides of which are pages
    let found: [number, number] | null = null
    for (let i = 0; i < part.length && !found; i++) {
      if (!/[-–—]/.test(part[i])) continue
      const [a, b] = [part.slice(0, i).trim(), part.slice(i + 1).trim()]
      const [from, to] = [a ? place(a) : 0, b ? place(b) : labels.length - 1]
      if (from >= 0 && to >= 0) found = [from, to]
    }
    if (!found) return null
    const [from, to] = found
    for (let i = from; from <= to ? i <= to : i >= to; i += from <= to ? 1 : -1) out.push(i)
  }
  return out.length ? out : null
}
