import { storage } from '@/lib/storage/StorageProvider'
import type { LocalStorageProvider, StorageProvider } from '@/lib/storage/StorageProvider'
import {
  checkEnvelope,
  compareSchema,
  type CreativeDocumentMeta,
  type CreativeDocumentRecord,
  type CreativeOpenRefusal,
  type DocumentTrash,
} from './document'

/**
 * Where a creative document lives (25.1).
 *
 * Metadata and payload are stored **separately**, under two keys, on purpose.
 * The dashboard, the recents shelf, search, the tab strip and the graph all
 * want a creative document title, kind and modification time; none of them
 * wants eleven megabytes of raster tiles. One record holding both means every
 * one of those surfaces pays the payload cost to read the envelope, which is
 * how a list of documents becomes a list that takes a second to draw.
 *
 * ```
 *   creative:meta:<id>     small JSON envelope — listed, indexed, searched
 *   creative:payload:<id>  the mode payload — read only when the document opens
 * ```
 *
 * Both go through {@link StorageProvider}, so the local half is IndexedDB
 * today and the Drive mirror is the same code with a different provider — the
 * arrangement the rest of the vault already uses.
 *
 * ## What is CRDT-synced and what is not
 *
 * Settled here because #137 requires it settled somewhere: **the envelope and
 * the mode small structural data are CRDT-synced; bulk content is not.** A
 * creative document is not a naive `Y.Doc` of its whole payload — a 4K
 * composite in a CRDT is a session that never converges and a memory profile
 * that never recovers. Structure, metadata, object hierarchy, transforms,
 * vector geometry and text are Yjs; pixels, decoded media, proxies and render
 * caches are content-addressed blobs referenced by id. `payloadIsBulk` on the
 * stored record is what records which side of that line a given payload sat on
 * when it was written.
 */

const META_PREFIX = 'creative:meta:'
const PAYLOAD_PREFIX = 'creative:payload:'
const INDEX_KEY = 'creative:index'

/** The stored payload, with the schema it was written at. */
interface StoredPayload {
  schema: number
  raw: unknown
}

/**
 * The payload record as written (26.14): the payload as JSON text. A large
 * payload is a deep graph of small objects, and the structured clone IndexedDB
 * makes of one is several times what JSON costs it — for a 50,000-path drawing
 * (62 MB as JSON), in Chromium, 2.8 s to clone the objects against 0.38 s to
 * stringify, 0.05 s to clone the string and 0.63 s to parse it, measured. That
 * clone is paid on the main thread at every save and every open. A record from
 * before, holding the payload itself in `raw`, still reads.
 */
interface StoredRecord {
  schema: number
  json?: string
  raw?: unknown
}

/**
 * A stored payload that cannot be read back (26.14): its text does not parse.
 * The document is refused as damaged — never opened as empty, which the next
 * save would write over what may still be recovered — and its bytes are left
 * as they are.
 */
export class DamagedPayloadError extends Error {
  constructor(readonly documentId: string) {
    super(`the stored payload of ${documentId} does not parse`)
    this.name = 'DamagedPayloadError'
  }
}

/**
 * What changed in the store: an envelope written (with its payload), or a
 * document deleted. A listing that mirrors the envelopes — the tab strip's
 * drawings (37.23) — follows the change instead of reading every envelope
 * again on each autosave.
 */
export type CreativeDocumentChange = { kind: 'put'; meta: CreativeDocumentMeta } | { kind: 'delete'; id: string }

/**
 * Where the copies a document keeps of others are filed (30.11): under the
 * document that keeps them, and not in the project, so that no list of what is in
 * the project — tabs, search, sharing — has them in it.
 */
export const copyScope = (projectId: string, ownerId: string): string => `${projectId}~${ownerId}`
export const isCopyScope = (projectId: string): boolean => projectId.includes('~')

/** The listing the store keeps so documents can be enumerated per project. */
interface StoredIndex {
  ids: string[]
}

function isMeta(value: unknown): value is CreativeDocumentMeta {
  if (!value || typeof value !== 'object') return false
  const m = value as Partial<CreativeDocumentMeta>
  return (
    typeof m.id === 'string' &&
    typeof m.kind === 'string' &&
    typeof m.schema === 'number' &&
    typeof m.payloadSchema === 'number' &&
    typeof m.projectId === 'string'
  )
}

/**
 * Persistence for creative documents. Constructed over a provider so the
 * round-trip tests run against the same code path the app does, with an
 * in-memory provider instead of a browser.
 */
export class CreativeDocumentStore {
  private readonly listeners = new Set<(change: CreativeDocumentChange) => void>()

  constructor(private readonly provider: StorageProvider = storage) {}

  /**
   * Be told when a document is written or deleted through this store — what a
   * listing that reads envelopes (the project graph, 26.9) re-reads on.
   */
  subscribe(listener: (change: CreativeDocumentChange) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Changes of the envelopes and their list, one after the other: each reads what the one before it wrote. */
  private turn: Promise<unknown> = Promise.resolve()

  private inTurn<T>(job: () => Promise<T>): Promise<T> {
    const run = this.turn.then(job, job)
    this.turn = run.catch(() => undefined)
    return run
  }

  private changed(change: CreativeDocumentChange): void {
    for (const fn of [...this.listeners]) fn(change)
  }

  private async index(): Promise<StoredIndex> {
    const raw = await this.provider.getDocument(INDEX_KEY)
    const ids = (raw as StoredIndex | undefined)?.ids
    return { ids: Array.isArray(ids) ? ids.filter((i) => typeof i === 'string') : [] }
  }

  private async writeIndex(ids: string[]): Promise<void> {
    await this.provider.putDocument(INDEX_KEY, { ids } satisfies StoredIndex)
  }

  /**
   * Write envelope and payload. The envelope's `modifiedAt` is the caller's.
   *
   * Whether the document is in the trash is not: an editor saving what it had
   * open when the document was deleted would take it out again. What is stored
   * stays, and the caller's counts only for a document that was not here.
   */
  async put(record: CreativeDocumentRecord): Promise<void> {
    const { id } = record.meta
    const json = JSON.stringify(record.payload)
    const meta = await this.inTurn(async () => {
      const was = await this.meta(id)
      const { trash, ...rest } = record.meta
      const kept = was ? was.trash : trash
      const next: CreativeDocumentMeta = kept ? { ...rest, trash: kept } : rest
      await this.provider.putDocument(META_PREFIX + id, next)
      await this.provider.putDocument(PAYLOAD_PREFIX + id, { schema: next.payloadSchema, json } satisfies StoredRecord)
      const { ids } = await this.index()
      if (!ids.includes(id)) await this.writeIndex([...ids, id])
      return next
    })
    this.changed({ kind: 'put', meta })
  }

  /** Put a document in the trash, or take it out. Its content is not touched. False when an equal or later word was already said, or it is not here. */
  async setTrash(id: string, trash: DocumentTrash): Promise<boolean> {
    const meta = await this.inTurn(async () => {
      const was = await this.meta(id)
      if (!was || (was.trash?.at ?? 0) >= trash.at) return null
      const next: CreativeDocumentMeta = { ...was, trash }
      await this.provider.putDocument(META_PREFIX + id, next)
      return next
    })
    if (meta) this.changed({ kind: 'put', meta })
    return !!meta
  }

  /** The envelope alone — what every listing surface reads. */
  async meta(id: string): Promise<CreativeDocumentMeta | undefined> {
    const raw = await this.provider.getDocument(META_PREFIX + id)
    return isMeta(raw) ? raw : undefined
  }

  /** Every envelope in a project, newest modification first — without what is in the trash, unless asked for. */
  async listProject(projectId: string, options: { trashed?: boolean } = {}): Promise<CreativeDocumentMeta[]> {
    const { ids } = await this.index()
    const metas: CreativeDocumentMeta[] = []
    for (const id of ids) {
      const m = await this.meta(id)
      if (m && m.projectId === projectId && (options.trashed || !m.trash?.in)) metas.push(m)
    }
    return metas.sort((a, b) => b.modifiedAt - a.modifiedAt)
  }

  /** Every envelope this store holds, in every project and in the trash, newest modification first. */
  async listAll(): Promise<CreativeDocumentMeta[]> {
    const { ids } = await this.index()
    const metas = (await Promise.all(ids.map((id) => this.meta(id)))).filter((m): m is CreativeDocumentMeta => !!m)
    return metas.sort((a, b) => b.modifiedAt - a.modifiedAt)
  }

  /**
   * The payload, and the schema it was stored at, so the mode can migrate it
   * forward. Returns `undefined` when the envelope exists but the payload does
   * not — a torn write, which the caller reports rather than papers over with
   * an empty document.
   */
  async payload(id: string): Promise<StoredPayload | undefined> {
    const raw = await this.provider.getDocument(PAYLOAD_PREFIX + id)
    if (!raw || typeof raw !== 'object') return undefined
    const stored = raw as Partial<StoredRecord>
    if (typeof stored.schema !== 'number') return undefined
    if (typeof stored.json !== 'string') return { schema: stored.schema, raw: stored.raw }
    try {
      return { schema: stored.schema, raw: JSON.parse(stored.json) }
    } catch {
      // not "nothing there", which opens as an empty document a save then writes
      // over: the document is damaged, and is refused as such
      throw new DamagedPayloadError(id)
    }
  }

  async delete(id: string): Promise<void> {
    await this.inTurn(async () => {
      await this.provider.deleteDocument(META_PREFIX + id)
      await this.provider.deleteDocument(PAYLOAD_PREFIX + id)
      const { ids } = await this.index()
      await this.writeIndex(ids.filter((i) => i !== id))
    })
    this.changed({ kind: 'delete', id })
  }
}

/** The store the app uses. Tests build their own over a fake provider. */
export const creativeDocuments = new CreativeDocumentStore()

/**
 * The version gate, as a pure function over what the store returned and what
 * this build supports.
 *
 * Both halves refuse forward: an envelope or a payload written by a later
 * build is not opened, because opening it means the next save writes back a
 * document with the later build's fields removed. "Never a silent downgrade"
 * is the UX requirement #137 states; this is where it is enforced, once, for
 * all four environments.
 */
export function gateSchemas(
  meta: Pick<CreativeDocumentMeta, 'schema' | 'payloadSchema'>,
  supportedPayloadSchema: number,
): CreativeOpenRefusal | null {
  const envelope = checkEnvelope(meta)
  if (envelope) return envelope
  if (compareSchema(meta.payloadSchema, supportedPayloadSchema) === 'newer') {
    return {
      reason: 'newer-payload',
      stored: meta.payloadSchema,
      supported: supportedPayloadSchema,
    }
  }
  return null
}

/**
 * An in-memory {@link StorageProvider}, exported because three separate test
 * files needed one and the fourth would have written a fourth.
 */
export function memoryStorageProvider(): LocalStorageProvider {
  const blobs = new Map<string, Blob>()
  const docs = new Map<string, unknown>()
  return {
    async putBlob(id, blob) {
      blobs.set(id, blob)
    },
    async getBlob(id) {
      return blobs.get(id)
    },
    async deleteBlob(id) {
      blobs.delete(id)
    },
    async putDocument(id, body) {
      // structuredClone so a caller mutating what it stored does not mutate
      // the store — the real provider serialises, and a fake that shares a
      // reference hides exactly the aliasing bugs a round trip exists to find
      docs.set(id, structuredClone(body))
    },
    async getDocument(id) {
      const v = docs.get(id)
      return v === undefined ? undefined : structuredClone(v)
    },
    async deleteDocument(id) {
      docs.delete(id)
    },
    async keys(of) {
      return [...(of === 'blobs' ? blobs : docs).keys()]
    },
    async clear() {
      blobs.clear()
      docs.clear()
    },
    close() {},
  }
}
