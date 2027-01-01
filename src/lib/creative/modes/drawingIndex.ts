import { creativeDocuments, isCopyScope, type CreativeDocumentChange, type CreativeDocumentStore } from '../core/persistence'
import type { CreativeDocumentMeta, DocumentTrash } from '../core/document'
import { PRODUCT_DOCUMENT_KIND } from '@/lib/product3d/workspace'

/**
 * The drawings this browser holds, for the shell (37.23).
 *
 * A drawing is a creative document — kept by the Core, beside the store, not
 * in one of its maps — yet its tab sits in the project's strip with every
 * note and sheet, which reads titles synchronously and drops a tab whose
 * entity is gone. So the store keeps a mirror: the envelopes' titles, read
 * once and then followed change by change (an autosave rewrites one envelope;
 * reading them all again each time would be a read per drawing per save).
 *
 * This module is in the first load, with the tab strip; the Core's documents
 * and Trace are not — it reads envelopes, and nothing that opens one.
 */

/** The kind of creative document a drawing tab holds: Trace's (`TRACE_DOCUMENT_KIND`). */
export const DRAWING_DOCUMENT_KIND = 'trace.document'

/** The kind of creative document an image tab holds: Forge's (28.1, `FORGE_DOCUMENT_KIND`). */
export const IMAGE_DOCUMENT_KIND = 'forge.document'

/** The kind of creative document a scene tab holds: a 3D Studio scene (28.16.2, `SCENE_DOCUMENT_KIND`). */
export const SCENE_DOCUMENT_KIND = 'forge.scene'

/** The kind of creative document a layout tab holds: a Folio publication (29.1, `FOLIO_DOCUMENT_KIND`). */
export const LAYOUT_DOCUMENT_KIND = 'folio.document'

/** The kind of creative document a film tab holds: a Flux project (30.1, `FLUX_DOCUMENT_KIND`). */
export const FILM_DOCUMENT_KIND = 'flux.document'

/**
 * A creative document that has a tab: a Trace drawing, or (28.1) a Forge
 * image. The store keeps both in one mirror, `drawings`, because both are
 * read the same way — envelopes from the Core's store, followed change by
 * change — and only the tab kind differs.
 */
export interface DrawingSummary {
  title: string
  projectId: string
  modifiedAt: number
  /** The tab kind: absent is a drawing (every summary written before 28.1), `image` a Forge image, `scene` a 3D scene (28.16.2), `layout` a Folio publication (29.1), `film` a Flux project (30.1), `product` a product (28.18). */
  kind?: 'image' | 'scene' | 'layout' | 'film' | 'product'
  /** The last word on its deletion, if there was one: a restored document has one that says it is out. */
  trash?: DocumentTrash
}

export { summaryTabKind } from '@/lib/tabs/drawingKind'

function tabbed(kind: string): boolean {
  return kind === DRAWING_DOCUMENT_KIND || kind === IMAGE_DOCUMENT_KIND || kind === SCENE_DOCUMENT_KIND || kind === LAYOUT_DOCUMENT_KIND || kind === FILM_DOCUMENT_KIND || kind === PRODUCT_DOCUMENT_KIND
}

function summary(meta: CreativeDocumentMeta): DrawingSummary {
  const base = { title: meta.title, projectId: meta.projectId, modifiedAt: meta.modifiedAt, ...(meta.trash ? { trash: meta.trash } : {}) }
  if (meta.kind === IMAGE_DOCUMENT_KIND) return { ...base, kind: 'image' }
  if (meta.kind === SCENE_DOCUMENT_KIND) return { ...base, kind: 'scene' }
  if (meta.kind === LAYOUT_DOCUMENT_KIND) return { ...base, kind: 'layout' }
  if (meta.kind === FILM_DOCUMENT_KIND) return { ...base, kind: 'film' }
  if (meta.kind === PRODUCT_DOCUMENT_KIND) return { ...base, kind: 'product' }
  return base
}

/**
 * The mirror's two halves, as the store keeps them: what the project has, and
 * what is in the trash. Apart, because everything that names, lists or opens a
 * drawing reads the first, and a deleted one is not there for any of it.
 */
export function apart(drawings: Record<string, DrawingSummary>): [live: Record<string, DrawingSummary>, trashed: Record<string, DrawingSummary>] {
  const all = Object.entries(drawings)
  if (!all.some(([, d]) => d.trash?.in)) return [drawings, NONE]
  return [Object.fromEntries(all.filter(([, d]) => !d.trash?.in)), Object.fromEntries(all.filter(([, d]) => d.trash?.in))]
}
const NONE: Record<string, DrawingSummary> = {}

/** The drawings and images among a store's envelopes, by id. */
export function drawingsOf(metas: readonly CreativeDocumentMeta[]): Record<string, DrawingSummary> {
  const out: Record<string, DrawingSummary> = {}
  for (const m of metas) if (tabbed(m.kind) && !isCopyScope(m.projectId)) out[m.id] = summary(m)
  return out
}

/** The drawings after one change — the same object when the change is not about a drawing's summary. */
export function withChange(drawings: Record<string, DrawingSummary>, change: CreativeDocumentChange): Record<string, DrawingSummary> {
  if (change.kind === 'delete') {
    if (!drawings[change.id]) return drawings
    const next = { ...drawings }
    delete next[change.id]
    return next
  }
  const { meta } = change
  if (!tabbed(meta.kind) || isCopyScope(meta.projectId)) return drawings
  const was = drawings[meta.id]
  const now = summary(meta)
  if (was && was.title === now.title && was.projectId === now.projectId && was.modifiedAt === now.modifiedAt && was.kind === now.kind && was.trash?.at === now.trash?.at) return drawings
  return { ...drawings, [meta.id]: now }
}

/**
 * Follow the drawings: `onChange` with all of them — those in the trash apart — once they are read, then
 * after every write or deletion that changes one. A change that arrives while
 * they are first read is applied to what the read returns. The unsubscribe.
 */
export function watchDrawings(
  onChange: (drawings: Record<string, DrawingSummary>, trashed: Record<string, DrawingSummary>) => void,
  store: CreativeDocumentStore = creativeDocuments,
): () => void {
  let live = true
  let current: Record<string, DrawingSummary> | null = null
  const early: CreativeDocumentChange[] = []
  const off = store.subscribe((change) => {
    if (!live) return
    if (!current) {
      early.push(change)
      return
    }
    const next = withChange(current, change)
    if (next === current) return
    current = next
    onChange(...apart(current))
  })
  store.listAll().then(
    (metas) => {
      if (!live) return
      current = early.reduce(withChange, drawingsOf(metas))
      onChange(...apart(current))
    },
    () => {
      // nothing could be read: no drawings known, rather than none ever
    },
  )
  return () => {
    live = false
    off()
  }
}
