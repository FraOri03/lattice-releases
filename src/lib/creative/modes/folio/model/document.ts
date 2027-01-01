import { NO_LONG } from './long'
import { nid } from '@/lib/id'
import { createObject, firstOrder, orderBetween, orderKeysAfter } from '../../../object/node'
import { childrenOf, treeFromObjects } from '../../../object/tree'
import { translation } from '../../../object/transform'
import { BLACK } from '../../../services/color'
import { DEFAULT_DOCUMENT_COLOR } from '../../../services/colorManagement'
import { DEFAULT_PRINT } from './print'
import { NO_STRUCTURE } from './structure'
import type { RichText } from '../../../services/richText'
import { EMPTY_RICH, richFromPlain } from '../../../services/richText'
import { EMPTY_TYPE_STYLES } from '../../../services/typeStyles'
import {
  MM,
  VAR_PAGE_NUMBER,
  type FolioFrame,
  type FolioMaster,
  type FolioObject,
  type FolioPage,
  type FolioPayload,
  type FolioSetup,
  type FolioStory,
  type FolioTree,
  type FrameDomain,
  type FrameText,
  type PageDomain,
  type PageSides,
} from './types'

/** Making documents, pages, frames and stories: every default in one place. */

export const sides = (top: number, inside: number, bottom: number, outside: number): PageSides => ({ top, inside, bottom, outside })
export const evenSides = (v: number): PageSides => sides(v, v, v, v)
export const NO_SIDES: PageSides = evenSides(0)

/** The largest page the format allows, as the PDF it will be printed from does: 14,400 points. */
export const MAX_PAGE = 14400
export const MIN_PAGE = 12
/** More than any bound book, and few enough that a typed "50000" is refused rather than waited for. */
export const MAX_PAGES = 9999

export interface PagePreset {
  id: string
  width: number
  height: number
}

const mm = (width: number, height: number): Pick<PagePreset, 'width' | 'height'> => ({ width: width * MM, height: height * MM })

export const PAGE_PRESETS: readonly PagePreset[] = [
  { id: 'a3', ...mm(297, 420) },
  { id: 'a4', ...mm(210, 297) },
  { id: 'a5', ...mm(148, 210) },
  { id: 'a6', ...mm(105, 148) },
  { id: 'b5', ...mm(176, 250) },
  { id: 'magazine', ...mm(210, 280) },
  { id: 'square', ...mm(210, 210) },
  { id: 'letter', width: 612, height: 792 },
  { id: 'legal', width: 612, height: 1008 },
  { id: 'tabloid', width: 792, height: 1224 },
]

/** The setup the frames show: a 210 × 280 mm facing-page document on a 14 pt grid. */
/** What a picture needs for a magazine's paper; a newspaper does with less. */
export const DEFAULT_MIN_PPI = 200

export function defaultSetup(over: Partial<FolioSetup> = {}): FolioSetup {
  return {
    width: 210 * MM,
    height: 280 * MM,
    facing: true,
    binding: 'left',
    startNumber: 1,
    margins: sides(18 * MM, 18 * MM, 22 * MM, 16 * MM),
    columns: { count: 6, gutter: 4 * MM },
    bleed: evenSides(3 * MM),
    slug: NO_SIDES,
    baseline: { start: 18 * MM, step: 14, relativeTo: 'page', threshold: 0.75, visible: false },
    grid: { spacing: 10 * MM, subdivisions: 2, visible: false },
    guides: { visible: true, locked: false, snap: true, behind: false },
    minPpi: DEFAULT_MIN_PPI,
    smartQuotes: true,
    ...over,
  }
}

export function pageDomain(over: Partial<PageDomain> = {}): PageDomain {
  return { type: 'folio.page', width: null, height: null, margins: null, columns: null, masterId: null, hideMaster: false, join: false, section: null, guides: [], ...over }
}

export function newPage(order: string, over: Partial<PageDomain> = {}, parentId: string | null = null): FolioPage {
  return createObject({ domain: pageDomain(over), name: '', order, parentId }) as FolioPage
}

export function newMaster(order: string, prefix: string, name: string, basedOn: string | null = null): FolioMaster {
  return createObject({ domain: { type: 'folio.master', prefix, basedOn }, name, order }) as FolioMaster
}

export const NO_WRAP: FrameDomain['wrap'] = { mode: 'none', offsets: NO_SIDES, side: 'both' }

const NO_OVERPRINT = { fill: false, stroke: false }

export function frameDomain(over: Partial<FrameDomain> & Pick<FrameDomain, 'width' | 'height'>): FrameDomain {
  return {
    type: 'folio.frame',
    style: null,
    content: 'graphic',
    shape: 'rect',
    cornerRadius: 0,
    corner: 'round',
    corners: null,
    path: null,
    fill: null,
    gradient: null,
    stroke: null,
    strokeWidth: 1,
    opacity: 1,
    overprint: NO_OVERPRINT,
    nonprinting: false,
    blend: 'normal',
    shadow: null,
    text: null,
    image: null,
    wrap: NO_WRAP,
    override: null,
    anchor: null,
    ...over,
  }
}

export function frameText(storyId: string, over: Partial<FrameText> = {}): FrameText {
  return { storyId, thread: firstOrder(), columns: 1, gutter: 12, insets: NO_SIDES, align: 'top', firstBaseline: 'ascent', firstBaselineMin: 0, ignoreWrap: false, ...over }
}

export function newFrame(parentId: string, order: string, name: string, at: { x: number; y: number }, domain: FrameDomain): FolioFrame {
  return createObject({ domain, name, order, parentId, transform: translation(at.x, at.y) }) as FolioFrame
}

export function newStory(content: RichText = EMPTY_RICH, name = ''): FolioStory {
  return { id: nid('fsty'), name, content }
}

/** A key between two siblings. Two people can mint the same key; between equals there is no room, so the next free place is taken. */
export function keyBetween(after: FolioObject | null | undefined, before: FolioObject | null | undefined): string {
  const a = after?.order ?? null
  const b = before?.order ?? null
  return a !== null && b !== null && a >= b ? orderBetween(a, null) : orderBetween(a, b)
}

/** `count` keys between two siblings, in order. */
export function keysBetween(after: FolioObject | null, before: FolioObject | null, count: number): string[] {
  if (!before) return orderKeysAfter(after?.order ?? null, count)
  const start = after?.order ?? null
  if (start !== null && start >= before.order) return orderKeysAfter(start, count)
  // halved and halved again: keys made one after the other would grow by a character every few
  const out: string[] = new Array(count)
  const fill = (lo: number, hi: number, a: string | null, b: string) => {
    if (lo > hi) return
    const mid = (lo + hi) >> 1
    const key = (out[mid] = orderBetween(a, b))
    fill(lo, mid - 1, a, key)
    fill(mid + 1, hi, key, b)
  }
  fill(0, count - 1, start, before.order)
  return out
}

export function lastOrder(tree: FolioTree, parentId: string | null): string | null {
  const list = childrenOf(tree, parentId)
  return list.length ? list[list.length - 1].order : null
}

/** The next unused letter for a master: A, B … Z, AA. */
export function nextPrefix(masters: readonly FolioMaster[]): string {
  const used = new Set(masters.map((m) => m.domain.prefix))
  for (let i = 0; ; i++) {
    const letter = String.fromCharCode(65 + (i % 26)).repeat(Math.floor(i / 26) + 1)
    if (!used.has(letter)) return letter
  }
}

export interface NewDocumentOptions extends Partial<FolioSetup> {
  pages?: number
  /** Names are the interface's words, so they come from whoever makes the document. */
  masterName?: string
  folioName?: string
}

/**
 * A new document: its pages, and a master A with a left and a right page (one,
 * without facing pages) carrying a page number at the foot — what every one of
 * the reference applications opens with, and the shortest way to see what a
 * master is.
 */
export function createFolioDocument(options: NewDocumentOptions = {}): FolioPayload {
  const { pages: count = 12, masterName = 'Master', folioName = 'Page number', ...over } = options
  const setup = defaultSetup(over)
  const objects: FolioObject[] = []
  const stories: Record<string, FolioStory> = {}
  const pageCount = Math.max(1, Math.min(MAX_PAGES, Math.round(count)))
  const keys = orderKeysAfter(null, pageCount + 1)
  const master = newMaster(keys[0], 'A', masterName)
  objects.push(master)
  const masterKeys = orderKeysAfter(null, 2)
  for (let i = 0; i < (setup.facing ? 2 : 1); i++) {
    const page = newPage(masterKeys[i], {}, master.id)
    const left = setup.facing && (i === 0) === (setup.binding === 'left')
    const story = newStory(richFromPlain(VAR_PAGE_NUMBER, { size: 9 }, { p: { align: left ? 'start' : 'end' } }), folioName)
    const width = 20 * MM
    const x = left ? setup.margins.outside : setup.width - setup.margins.outside - width
    const frame = newFrame(page.id, firstOrder(), folioName, { x, y: setup.height - 14 * MM }, frameDomain({ width, height: 6 * MM, content: 'text', text: frameText(story.id) }))
    objects.push(page, frame)
    stories[story.id] = story
  }
  for (let i = 0; i < pageCount; i++) objects.push(newPage(keys[i + 1], { masterId: master.id }))
  return { setup, tree: treeFromObjects(objects), stories, styles: EMPTY_TYPE_STYLES, objectStyles: [], tableStyles: [], cellStyles: [], color: DEFAULT_DOCUMENT_COLOR, print: DEFAULT_PRINT, long: NO_LONG, structure: NO_STRUCTURE }
}

export const DEFAULT_STROKE = BLACK
