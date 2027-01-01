import { paginate, type PlacedPage } from '../model/spreads'
import { PAPERS, type Paper } from '../io/settings'
import { pagesNamed, scaled, sheetsOf, type Imposition, type Sheet, type SheetSource } from '../io/sheets'
import type { FolioEditor } from './editor'
import { pdfSource } from './pdf'

/**
 * Printing on the printer at hand (29.13). A browser prints a page of its own and
 * lets the system choose the printer: the sheets are given to it as pictures at
 * 300 ppi, each the size it is on paper.
 */

export const PRINT_PPI = 300

export interface PrintJob {
  pages: string
  layout: Imposition['layout']
  paper: Paper | 'own'
  /** As large as the paper takes; otherwise `scale` per cent. */
  fit: boolean
  scale: number
  /** Pages with nothing of their own: only what their master puts there, or not even that. */
  blank: boolean
  reverse: boolean
}
export const PRINT_JOB: PrintJob = { pages: '', layout: 'pages', paper: 'a4', fit: true, scale: 100, blank: true, reverse: false }

const NONE = [0, 0, 0, 0] as const
export const sourcesOf = (pages: readonly PlacedPage[]): SheetSource[] => pages.map((p, index) => ({ index, width: p.width, height: p.height, bleed: NONE, side: p.side, spread: p.spread, x: p.x }))

/** The pages a range names, or null when there are none such; no range names them all. */
export function pagesIn(e: FolioEditor, range: string): PlacedPage[] | null {
  const { pages } = paginate(e.payload!)
  if (!range.trim()) return pages
  return pagesNamed(range, pages.map((p) => p.label))?.map((i) => pages[i]) ?? null
}

export interface PrintSheet {
  /** The paper, in points. */
  width: number
  height: number
  /** Where the sheet is on it. */
  x: number
  y: number
  sheet: Sheet
}

/** What goes on each piece of paper. */
export function printSheets(e: FolioEditor, o: PrintJob): { pages: PlacedPage[]; sheets: PrintSheet[] } | null {
  let pages = pagesIn(e, o.pages)
  if (!pages) return null
  if (!o.blank && o.layout === 'pages') pages = pages.filter((p) => e.layout.items(p).some((i) => i.origin !== 'master' && !i.frame.flags.hidden && !i.frame.domain.nonprinting))
  const flat = sheetsOf(sourcesOf(pages), { layout: o.layout, booklet: 'saddle', signature: 16, creep: 0, gap: 0, rtl: e.payload!.setup.binding === 'right' })
  const sheets = flat.map((s): PrintSheet => {
    const own = o.paper === 'own'
    // the paper is turned the way the sheet lies
    const [short, long] = own ? [0, 0] : PAPERS[o.paper as Paper]
    const [w, h] = own ? [s.width, s.height] : s.width > s.height ? [long, short] : [short, long]
    const k = own ? 1 : o.fit ? Math.min(w / s.width, h / s.height) : o.scale / 100
    const [sheet] = k === 1 ? [s] : scaled([s], k)
    return { width: w, height: h, x: (w - sheet.width) / 2, y: (h - sheet.height) / 2, sheet }
  })
  return { pages, sheets: o.reverse ? sheets.reverse() : sheets }
}

/** A page of its own for the browser to print, and what to let go of afterwards. */
export async function printPage(e: FolioEditor, o: PrintJob, signal: AbortSignal, progress: (fraction: number) => void): Promise<{ html: string; free: () => void } | null> {
  const plan = printSheets(e, o)
  const source = pdfSource(e)
  if (!plan?.sheets.length || !source) return null
  const { exportPageImage, forgetPages, MOST_PIXELS } = await import('../io/pageImages')
  const urls: string[] = []
  const free = () => urls.forEach((u) => URL.revokeObjectURL(u))
  try {
    for (const [i, page] of plan.pages.entries()) {
      signal.throwIfAborted()
      const ppi = Math.min(PRINT_PPI, Math.floor(72 * Math.sqrt(MOST_PIXELS / (page.width * page.height)) * 0.999))
      const bytes = await exportPageImage({ document: source.documents[0], page: page.page.id, format: 'png', ppi, bleed: false, transparent: false, quality: 1, signal })
      urls.push(URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/png' })))
      progress((i + 1) / plan.pages.length)
    }
  } catch (error) {
    free()
    throw error
  } finally {
    forgetPages()
  }
  const [first] = plan.sheets
  const pt = (n: number) => `${Math.round(n * 1000) / 1000}pt`
  const body = plan.sheets.map((s) => {
    const placed = s.sheet.pages.map(({ index, matrix }) => {
      const page = plan.pages[index]
      return `<img src="${urls[index]}" style="left:${pt(s.x + matrix[4])};top:${pt(s.y + matrix[5])};width:${pt(page.width * matrix[0])};height:${pt(page.height * matrix[3])}">`
    })
    return `<section style="width:${pt(s.width)};height:${pt(s.height)}">${placed.join('')}</section>`
  })
  const style = `@page{size:${pt(first.width)} ${pt(first.height)};margin:0}html,body{margin:0}section{position:relative;overflow:hidden;break-after:page}section:last-child{break-after:auto}img{position:absolute;display:block}`
  return { html: `<!doctype html><meta charset="utf-8"><style>${style}</style>${body.join('')}`, free }
}
