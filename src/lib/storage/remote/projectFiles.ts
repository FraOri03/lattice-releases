import type { AssetDoc, AssetRemote } from '@/types/model'
import type { StorageUsage } from '@/lib/infra/storageQuotas'

/**
 * A project's files as Remote storage lists them (39.2): what the vault knows,
 * where each one's bytes are, and what the bucket's ledger counts.
 *
 * Pure, so the screens stay thin and the rules are tested without a browser.
 */

/**
 * Where a file's bytes can be had from (frame 01's *Disponibilità*).
 *
 * `remote-and-local` and `remote-only` need a copy the asset records in the
 * bucket; `local-only` is every file nobody chose to store remotely — the
 * default, because an upload is an explicit choice. `elsewhere` is a file
 * whose bytes are on neither — another device, or a Drive mirror this one has
 * not pulled yet. `to-collect` is a result the deployment kept that this
 * browser has not brought in yet (27.3.5), and `unknown` a file whose bytes
 * have not been looked for yet.
 */
export type Availability =
  | 'remote-and-local'
  | 'remote-only'
  | 'local-only'
  | 'elsewhere'
  | 'to-collect'
  | 'unknown'

/** What the *Tipo* column says. An AI result is its own type, as in the frame. */
export type FileType = 'image' | 'video' | 'audio' | 'document' | 'model3d' | 'ai-output' | 'other'

export interface FileRow {
  /** The asset's id, or `job:<id>` for a result still to collect. */
  readonly id: string
  readonly name: string
  readonly type: FileType
  /** Bytes, or null when nothing has told this browser yet (a result to collect). */
  readonly size: number | null
  readonly availability: Availability
  /** When the file came into the project. */
  readonly at: number
  readonly sha256?: string
  readonly remote?: AssetRemote
  readonly assetId?: string
  readonly jobId?: string
}

/** A result the deployment keeps for the project, waiting for this browser to collect it. */
export interface PendingResult {
  readonly jobId: string
  readonly label: string
  readonly at: number
}

export function fileTypeOf(asset: Pick<AssetDoc, 'kind' | 'ai'>): FileType {
  if (asset.ai !== undefined) return 'ai-output'
  switch (asset.kind) {
    case 'image':
      return 'image'
    case 'video':
      return 'video'
    case 'audio':
      return 'audio'
    case 'model3d':
      return 'model3d'
    case 'pdf':
    case 'document':
    case 'spreadsheet':
    case 'presentation':
      return 'document'
    default:
      return 'other'
  }
}

/**
 * Whether the asset holds its own copy in this project's part of the bucket —
 * the same test `releaseOutbox.isOwnCopy` makes, restated here so this module
 * imports nothing that touches the network.
 */
export function holdsCopy(asset: Pick<AssetDoc, 'projectId' | 'remote'>): boolean {
  return !!asset.remote && !!asset.projectId && asset.remote.objectKey.startsWith(`p/${asset.projectId}/assets/`)
}

/** `local`: whether this device's vault holds the bytes, or undefined before anybody looked. */
export function availabilityOf(asset: Pick<AssetDoc, 'projectId' | 'remote'>, local: boolean | undefined): Availability {
  if (local === undefined) return 'unknown'
  if (holdsCopy(asset)) return local ? 'remote-and-local' : 'remote-only'
  return local ? 'local-only' : 'elsewhere'
}

/**
 * The project's live files, newest first, with the results still to collect
 * on top: those are the rows that ask for something.
 */
export function projectFileRows(
  assets: Readonly<Record<string, AssetDoc>>,
  projectId: string,
  local: ReadonlyMap<string, boolean>,
  pending: readonly PendingResult[] = [],
): FileRow[] {
  const files: FileRow[] = Object.values(assets)
    .filter((a) => a.projectId === projectId && !a.deletedAt)
    .map((a) => ({
      id: a.id,
      name: a.name,
      type: fileTypeOf(a),
      size: a.size,
      availability: availabilityOf(a, local.get(a.id)),
      at: a.importedAt,
      sha256: a.sha256,
      remote: holdsCopy(a) ? a.remote : undefined,
      assetId: a.id,
    }))
    .sort((x, y) => y.at - x.at)
  const toCollect: FileRow[] = pending.map((p) => ({
    id: `job:${p.jobId}`,
    name: p.label,
    type: 'ai-output',
    size: null,
    availability: 'to-collect',
    at: p.at,
    jobId: p.jobId,
  }))
  return [...toCollect, ...files]
}

/** Filters of frame 01's two buttons: the type, and where the bytes are. */
export type TypeFilter = 'all' | FileType
export type PlaceFilter = 'all' | 'remote' | 'local-only' | 'to-collect'

export function filterRows(rows: readonly FileRow[], query: string, type: TypeFilter, place: PlaceFilter): FileRow[] {
  const q = query.trim().toLocaleLowerCase()
  return rows.filter((r) => {
    if (q && !r.name.toLocaleLowerCase().includes(q)) return false
    if (type !== 'all' && r.type !== type) return false
    if (place === 'remote') return r.availability === 'remote-and-local' || r.availability === 'remote-only'
    if (place === 'local-only') return r.availability === 'local-only'
    if (place === 'to-collect') return r.availability === 'to-collect'
    return true
  })
}

/**
 * How the project's remote bytes split (the sidebar's bar, frame 03's meters).
 *
 * The ledger counts a project's quota as its assets' copies and its jobs'
 * inputs — results are the deployment's, and models live outside every
 * project (27.4.4). So the split is the assets' copies, counted once per
 * object as the bucket stores them (two assets with the same bytes share one),
 * and the rest of what the ledger counts, which is inputs. Bounded by the
 * ledger: a copy this browser still records but the server already let go of
 * cannot make the assets larger than the whole.
 */
export interface RemoteSplit {
  readonly total: number
  readonly assets: number
  readonly inputs: number
}

export function remoteSplit(
  usage: Pick<StorageUsage, 'projectBytes'>,
  assets: Readonly<Record<string, AssetDoc>>,
  projectId: string,
): RemoteSplit {
  const seen = new Map<string, number>()
  for (const a of Object.values(assets)) {
    // An asset in the trash still holds its copy — the trash keeps bytes so a
    // restore is free, and the copy goes only when the asset is purged. Left
    // out, its bytes fell into "the rest" and were reported as AI inputs (#794).
    if (a.projectId !== projectId || !holdsCopy(a) || !a.remote) continue
    seen.set(a.remote.objectKey, a.remote.size)
  }
  let copies = 0
  for (const size of seen.values()) copies += size
  const total = usage.projectBytes
  const assetBytes = Math.min(copies, total)
  return { total, assets: assetBytes, inputs: total - assetBytes }
}

/** The assets whose bytes are on this device AND safely in the bucket: the only ones it may let go of. */
export function recoverableLocalCopies(rows: readonly FileRow[]): FileRow[] {
  return rows.filter((r) => r.availability === 'remote-and-local')
}
