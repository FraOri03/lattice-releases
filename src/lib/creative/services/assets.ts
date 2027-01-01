import type { StorageProvider } from '@/lib/storage/StorageProvider'
import type { PictureOrigin } from '../interop/pictureOrigin'
import { ProjectRecords } from './projectPalette'

/**
 * The creative asset library (25.5).
 *
 * One library, one identity per asset, across every environment. That is the
 * suite promise; this is the part of it that is code.
 *
 * ## Why this extends `AssetRegistry` rather than being bolted onto it
 *
 * `src/lib/assets/AssetRegistry.ts` is a 74-line object-URL cache. It solves a
 * real problem — do not create four blob URLs for one image, and revoke them —
 * and it is exactly the wrong shape for creative work, which needs versions,
 * links, staleness and payloads measured in tens of megabytes.
 *
 * So this is a layer *over* it: the URL cache keeps doing what it does, and
 * the record below adds what a creative document needs to point at an asset
 * without embedding it. Bolting versions onto a URL cache would have produced
 * a cache that is also a database and is good at neither.
 *
 * ## Placement is a link
 *
 * An object refers to an asset by id and never contains its bytes. Flattening
 * — turning a placement into embedded content — is allowed, but it is an
 * explicit action that records what it flattened, and 25.6 owns that contract.
 */

export interface CreativeAssetVersion {
  /** Monotonic, per asset. A placement remembers which one it last rendered. */
  version: number
  /** Content hash, so two identical uploads are one asset. */
  hash: string
  bytes: number
  createdAt: number
}

export interface CreativeAssetRecord {
  id: string
  projectId: string
  /** User-authored name. Not an i18n key. */
  name: string
  mimeType: string
  /** Newest last. */
  versions: CreativeAssetVersion[]
  /** Pixel or document dimensions where the kind has them. */
  intrinsic?: { width: number; height: number }
  /** Colour profile name, where one is known. Never guessed. */
  colorProfile?: string
  /** The resolution the file was made at, in pixels per inch, where its author recorded one: carried on the record, not inferred from the file (25.6). */
  ppi?: number
  /** The document the file was made from and published by (28.14), so a placement of it can offer to edit its original. */
  origin?: { documentId: string; kind: string }
  /** What of that document it shows (30.13): a frame of a film, with its moment. */
  from?: PictureOrigin
}

export interface AssetUsage {
  assetId: string
  documentId: string
  objectId: string
}

const isAssetList = (v: unknown): v is CreativeAssetRecord[] =>
  Array.isArray(v) && v.every((a) => !!a && typeof a === 'object' && typeof (a as CreativeAssetRecord).id === 'string' && Array.isArray((a as CreativeAssetRecord).versions))

/**
 * The library, kept (26.13): one record per project, in storage and — through
 * the project's room — on every machine in it at once, so a new version of a
 * linked file reaches every placement's status everywhere. The usages are an
 * index rebuilt from what documents record, not stored.
 */
class CreativeAssetLibrary {
  private records: ProjectRecords<CreativeAssetRecord[]>
  /** Which project each loaded asset belongs to — `get` is asked by id alone. */
  private readonly byId = new Map<string, CreativeAssetRecord>()
  private readonly usages: AssetUsage[] = []
  private readonly listeners = new Set<() => void>()
  private readonly watched = new Map<string, () => void>()

  constructor(private readonly storage?: StorageProvider) {
    this.records = this.fresh()
  }

  private fresh(): ProjectRecords<CreativeAssetRecord[]> {
    return new ProjectRecords<CreativeAssetRecord[]>('creative:assets:', [], isAssetList, this.storage, this.storage ? null : 'lattice.creative.assets')
  }

  /** Forget everything held — a test's fresh start. Storage is left alone. */
  reset(): void {
    for (const off of this.watched.values()) off()
    this.watched.clear()
    this.records = this.fresh()
    this.byId.clear()
    this.usages.length = 0
  }

  private index(list: readonly CreativeAssetRecord[]): void {
    for (const a of list) this.byId.set(a.id, a)
    for (const fn of [...this.listeners]) fn()
  }

  /** Load a project's library and follow it — what an environment does when it opens a document there. */
  activate(projectId: string): Promise<CreativeAssetRecord[]> {
    if (!this.watched.has(projectId)) this.watched.set(projectId, this.records.subscribe(projectId, (list) => this.index(list)))
    return this.records.load(projectId)
  }

  /** Be told whenever any loaded library changes, here or on another machine. */
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  register(record: CreativeAssetRecord): void {
    const list = this.records.update(record.projectId, (assets) => [...assets.filter((a) => a.id !== record.id), record])
    this.index(list)
  }

  get(id: string): CreativeAssetRecord | undefined {
    return this.byId.get(id)
  }

  /**
   * The id of a file in a project's library: the one that already holds these
   * bytes, or a new one. The same file linked in two projects is two records,
   * since a newer version of it in one is no business of the other's.
   */
  idFor(projectId: string, hash: string): string {
    const list = this.records.get(projectId)
    const have = list.find((a) => a.id === `asset-${hash}`) ?? list.find((a) => a.versions.some((v) => v.hash === hash))
    if (have) return have.id
    const other = this.byId.get(`asset-${hash}`)
    return other && other.projectId !== projectId ? `asset-${hash}-${projectId}` : `asset-${hash}`
  }

  listProject(projectId: string): CreativeAssetRecord[] {
    return [...this.records.get(projectId)]
  }

  /** The newest version, which is what a fresh placement resolves to. */
  latestVersion(id: string): CreativeAssetVersion | undefined {
    const versions = this.byId.get(id)?.versions
    return versions?.[versions.length - 1]
  }

  /** A version by number. */
  version(id: string, version: number): CreativeAssetVersion | undefined {
    return this.byId.get(id)?.versions.find((v) => v.version === version)
  }

  /** Add a version. Returns it, so a caller can record what it placed. */
  addVersion(id: string, version: Omit<CreativeAssetVersion, 'version'>): CreativeAssetVersion | null {
    const asset = this.byId.get(id)
    if (!asset) return null
    const next: CreativeAssetVersion = { ...version, version: asset.versions.length + 1 }
    this.register({ ...asset, versions: [...asset.versions, next] })
    return next
  }

  /** Record that a document object uses an asset — the Find Usages index. */
  recordUsage(usage: AssetUsage): void {
    const exists = this.usages.some(
      (u) =>
        u.assetId === usage.assetId &&
        u.documentId === usage.documentId &&
        u.objectId === usage.objectId,
    )
    if (!exists) this.usages.push(usage)
  }

  forgetDocument(documentId: string): void {
    for (let i = this.usages.length - 1; i >= 0; i--) {
      if (this.usages[i].documentId === documentId) this.usages.splice(i, 1)
    }
  }

  usagesOf(assetId: string): AssetUsage[] {
    return this.usages.filter((u) => u.assetId === assetId)
  }

  /**
   * Assets nothing points at. Reported, never deleted automatically: an asset
   * with no current usage is very often an asset somebody is about to place
   * again, and a library that tidies itself is a library that loses work.
   */
  unused(projectId: string): CreativeAssetRecord[] {
    return this.listProject(projectId).filter((a) => this.usagesOf(a.id).length === 0)
  }
}

export const creativeAssets = new CreativeAssetLibrary()
