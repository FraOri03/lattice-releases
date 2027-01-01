import { transformRect, unionAll, type Rect } from '../../../object/bounds'
import { creativeDocuments, type CreativeDocumentStore } from '../../../core/persistence'
import type { RenderProvider, SourceDescriber, SourceDescription, SourceElement, SourceView } from '../../../interop/renderContract'
import { projectFonts } from '../../../services/projectFonts'
import { projectHyphenation } from '../../../services/projectHyphenation'
import { projectProfiles } from '../../../services/projectProfiles'
import { pagePixels } from '../io/pageImages'
import type { PdfPublication } from '../io/pdfExport'
import { FolioLayout } from '../layout/layout'
import { NO_FACTS } from '../layout/speech'
import { finishingOf } from '../model/finishing'
import { titleOf } from '../model/frameTitle'
import type { PageItem } from '../model/masters'
import { loadFolio } from '../model/serialize'
import type { FolioPayload } from '../model/types'

/**
 * Folio's side of the render contract (28.18, 25.6): how a page of a
 * publication, or one thing on it, is shown by another environment without
 * importing this one. It draws what was *saved*, as an export of the page does.
 *
 * Each page and each thing on it says when it has changed (`stamp`), by what it
 * is made of. A cover on a product is then out of date when the cover was
 * changed, and not when a comma was moved on page forty.
 */

/** The most pixels along a side. */
const MOST = 8192

interface Read {
  publication: PdfPublication
  projectId: string
  modifiedAt: number
}

/** The last one read, by when it was saved: a product takes several pages of one publication in a row, laid out once. */
let last: { id: string; at: number; store: CreativeDocumentStore; read: Read } | null = null

async function open(id: string, store: CreativeDocumentStore): Promise<Read | null> {
  const meta = await store.meta(id)
  if (!meta || meta.trash?.in) return null
  if (last?.id === id && last.at === meta.modifiedAt && last.store === store) return last.read
  const stored = await store.payload(id)
  if (!stored) return null
  const locale = typeof document === 'undefined' ? 'en' : document.documentElement.lang || 'en'
  const facts = { ...NO_FACTS, title: meta.title, modifiedAt: meta.modifiedAt, now: Date.now(), locale }
  const read: Read = { publication: { payload: loadFolio(stored.raw, stored.schema), title: meta.title, facts }, projectId: meta.projectId, modifiedAt: meta.modifiedAt }
  last = { id, at: meta.modifiedAt, store, read }
  return read
}

/** 64 bits of what something is written as: enough to tell a page from what it was. */
function digest(value: unknown): string {
  const text = JSON.stringify(value) ?? ''
  let [a, b] = [0x811c9dc5, 0x41c6ce57]
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    b = Math.imul(b ^ c, 0x5f356495)
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36)
}

/** What a page is made of: its things, the texts that run through them, and what every page is drawn by. */
export function describePublication(payload: FolioPayload, title: string, modifiedAt: number): SourceDescription {
  const layout = new FolioLayout()
  layout.update(payload)
  const { pages } = layout.pages
  // what a style or a colour is, any page may use
  const common = digest([payload.styles, payload.color, payload.tableStyles, payload.cellStyles, payload.setup.baseline ?? null])
  const texts = new Map<string, string>()
  const textOf = (id: string) => {
    let made = texts.get(id)
    if (made === undefined) texts.set(id, (made = digest(payload.stories[id] ?? null)))
    return made
  }
  const made = ({ frame }: PageItem) => [frame.transform, frame.domain, frame.flags.hidden, frame.domain.text ? textOf(frame.domain.text.storyId) : null]
  const views: SourceView[] = []
  const elements: SourceElement[] = []
  for (const placed of pages) {
    const items = layout
      .items(placed)
      .filter((i) => !i.frame.flags.hidden)
      .map((item) => ({ ...item, finishing: finishingOf(payload, item.frame) }))
      // where a finish goes is said by what is often not for the press
      .filter((i) => i.finishing || !i.frame.domain.nonprinting)
    views.push({ id: placed.page.id, name: placed.label, kind: 'page', bounds: { x: 0, y: 0, width: placed.width, height: placed.height }, stamp: digest([common, placed.width, placed.height, placed.label, items.map((i) => [made(i), i.finishing])]) })
    for (const item of items) {
      const { frame } = item
      const { width, height } = frame.domain
      if ((item.origin === 'master' && !item.finishing) || !(width > 0 && height > 0)) continue
      elements.push({ id: frame.id, name: titleOf(payload, frame), on: placed.page.id, bounds: transformRect(frame.transform, { x: 0, y: 0, width, height }), stamp: digest([common, made(item)]), ...(item.finishing ? { finishing: item.finishing } : {}) })
    }
  }
  const first: Rect = views[0]?.bounds ?? unionAll([]) ?? { x: 0, y: 0, width: 0, height: 0 }
  // the whole of it, when nobody says which page, is its first: the pages of a book are not one picture
  return { title, modifiedAt, bounds: first, points: 1, vector: true, views, elements, layers: [], spots: [] }
}

export function folioDescriber(store: CreativeDocumentStore = creativeDocuments): SourceDescriber {
  return async (id) => {
    const read = await open(id, store)
    return read && describePublication(read.publication.payload, read.publication.title, read.modifiedAt)
  }
}

export function folioRenderProvider(store: CreativeDocumentStore = creativeDocuments): RenderProvider {
  return async (request) => {
    const read = await open(request.documentId, store)
    if (!read) throw new Error(`no publication ${request.documentId}`)
    const { publication, projectId, modifiedAt } = read
    // the project's own faces, colours and divisions: without them the page is set as another one
    await Promise.all([projectFonts.activate(projectId), projectProfiles.activate(projectId), projectHyphenation.activate(projectId)].map((p) => p.catch(() => undefined)))
    const d = describePublication(publication.payload, publication.title, modifiedAt)
    const element = d.elements?.find((e) => e.id === request.view)
    const page = element?.on ?? (request.view ? d.views.find((v) => v.id === request.view)?.id : d.views[0]?.id)
    const whole = element?.bounds ?? d.views.find((v) => v.id === page)?.bounds
    if (!page || !whole) throw new Error(`no page ${request.view ?? ''}`)
    const box = request.region ?? whole
    const resolution = Math.min(request.resolution, MOST / Math.max(box.width, box.height))
    const { data, width, height } = await pagePixels({ document: publication, page, ppi: resolution * 72, bleed: false, transparent: !!element || !!request.only || !!request.clear, only: request.only ?? (element ? [element.id] : null), without: request.without, box, signal: request.signal })
    return { output: { kind: 'raster', bitmap: new Blob([data as BlobPart], { type: 'application/octet-stream' }), width, height }, renderedFrom: modifiedAt, color: { space: 'srgb', conversions: [], spots: [] } }
  }
}
