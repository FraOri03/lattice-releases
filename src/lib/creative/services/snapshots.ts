import { storage as defaultStorage, type StorageProvider } from '@/lib/storage/StorageProvider'
import { ProjectRecords } from './projectPalette'

/**
 * A creative document's parts as pictures (36.27) — Trace's artboards, and
 * later Folio's pages — written by the environment when it saves, so the Board
 * can show one without loading the environment that draws it.
 *
 * Each part is a vector picture (SVG), crisp at any zoom, and a record of it:
 * its name, its size, the document it belongs to, when it was drawn. The
 * records are a {@link ProjectRecords}, so they reach the project's other
 * machines through its room; the picture itself is kept in this machine's
 * storage, and travels **inside** the record too when it is small enough not
 * to weigh on the room (`SNAPSHOT_INLINE_MAX`). A large drawing's picture is
 * on the machines that saved it until they share storage.
 */

export interface PartSnapshot {
  documentId: string
  /** The part: an artboard's id. */
  partId: string
  /** User-authored, so not an i18n key. */
  name: string
  documentTitle: string
  /** The environment that draws it — what opens it. */
  modeId: string
  /** In document units: 72 an inch. */
  width: number
  height: number
  updatedAt: number
  /** Where this machine keeps the picture. */
  blobId: string
  /** The picture itself, when it is small enough to travel in the record. */
  svg?: string
}

/** Larger than this, a picture stays in storage and does not ride the shared record. */
export const SNAPSHOT_INLINE_MAX = 150_000

const isSnapshotList = (v: unknown): v is PartSnapshot[] =>
  Array.isArray(v) && v.every((s) => !!s && typeof s === 'object' && typeof (s as PartSnapshot).documentId === 'string' && typeof (s as PartSnapshot).partId === 'string')

export class SnapshotLibrary {
  readonly records: ProjectRecords<PartSnapshot[]>

  constructor(private readonly storage: StorageProvider = defaultStorage) {
    this.records = new ProjectRecords<PartSnapshot[]>('creative:snapshots:', [], isSnapshotList, storage, 'lattice.creative.snapshots')
  }

  /** The project's parts, as last loaded. */
  list(projectId: string): PartSnapshot[] {
    return this.records.get(projectId)
  }

  find(projectId: string, documentId: string, partId: string): PartSnapshot | null {
    return this.list(projectId).find((s) => s.documentId === documentId && s.partId === partId) ?? null
  }

  /**
   * A document's parts as they are now: every one written, and the ones it
   * no longer has forgotten. The other documents' parts are left alone.
   */
  async writeDocument(
    projectId: string,
    documentId: string,
    parts: readonly { partId: string; name: string; width: number; height: number; svg: string }[],
    meta: { documentTitle: string; modeId: string; now: number },
  ): Promise<void> {
    await this.records.load(projectId)
    const written: PartSnapshot[] = []
    for (const p of parts) {
      const blobId = `snapshot-${documentId}-${p.partId}`
      await this.storage.putBlob(blobId, new Blob([p.svg], { type: 'image/svg+xml' }))
      written.push({
        documentId,
        partId: p.partId,
        name: p.name,
        documentTitle: meta.documentTitle,
        modeId: meta.modeId,
        width: p.width,
        height: p.height,
        updatedAt: meta.now,
        blobId,
        ...(p.svg.length <= SNAPSHOT_INLINE_MAX ? { svg: p.svg } : {}),
      })
    }
    await this.records.update(projectId, (list) => [...list.filter((s) => s.documentId !== documentId), ...written])
  }

  /** A part's picture: from its record when it travelled there, else from this machine's storage. */
  async svgText(snapshot: PartSnapshot): Promise<string | null> {
    if (snapshot.svg) return snapshot.svg
    const blob = await this.storage.getBlob(snapshot.blobId).catch(() => undefined)
    if (!blob) return null
    if (typeof blob.text === 'function') return blob.text()
    return new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
      reader.onerror = () => resolve(null)
      reader.readAsText(blob)
    })
  }
}

export const creativeSnapshots = new SnapshotLibrary()
