import { creativeDocuments } from '@/lib/creative/core/persistence'
import type { CreativeDocumentMeta, DocumentTrash } from '@/lib/creative/core/document'
import type { MeshData } from '@/lib/studio3d/model'
import { normalizeMesh } from '@/lib/studio3d/persist'
import { createSceneDocument, joinScene, meshBlobs, meshRefsOf, readSceneDocument, SCENE_DOCUMENT_KIND, type SceneStores } from '@/lib/studio3d/sceneDocument'
import { liveScene } from '@/lib/studio3d/liveScenes'

/**
 * 3D scenes on Drive (28.16.3, #729).
 *
 * A scene rides the `SyncEngine` as a body kind of its own, beside documents,
 * sheets and code: its record — envelope and payload, a few kilobytes — is
 * `scenes/<id>.json` in the project's folder, and each mesh blob it names is
 * `scenes/meshes/<content id>.json`, uploaded **once**: its name is its
 * content, so a blob on Drive never changes. Moving an object uploads the
 * record and no mesh.
 *
 * The project's snapshot (`project.json`) lists the scenes with their
 * modification time, which is what the pull compares. **Concurrent edits are
 * whole-scene last-writer-wins**, with the losing side kept as a recoverable
 * copy — a scene of its own in the project, titled as a conflict copy — and a
 * conflict entry, which is how the person is told. Both directions:
 *
 * - the remote copy is newer and this device holds edits Drive never saw: the
 *   local version becomes the copy, the remote one is taken;
 * - this device's copy is newer and Drive holds a version this device never
 *   saw (another device pushed since): the remote version becomes the copy,
 *   and the next push uploads this device's.
 *
 * No merge: merging is collaboration's work. A mesh blob that has not arrived
 * leaves the scene openable, with its objects left out and the gap reported
 * (`readSceneDocument`), and a referenced asset that has not arrived shows as
 * missing in the viewport — neither blocks the scene.
 *
 * Loaded by the engine only when a project has scenes, so the first load does
 * not carry the 3D kernel.
 */

/** A transfer's progress, as the Drive provider reports it. */
export type Progress = (loaded: number, total: number | null) => void

/** What the project's snapshot says of each scene. */
export interface SceneSummary {
  id: string
  title: string
  updatedAt: number
  /** The last word on its deletion, and when: the later one of the two sides is right. */
  trash?: DocumentTrash
}

/** The scene record as it sits on Drive. */
export interface SceneRecordFile {
  app: 'lattice-scene-record'
  version: 1
  meta: CreativeDocumentMeta
  schema: number
  payload: unknown
}

/** The few calls of the Drive provider the scenes use; a fake in tests. */
export interface SceneDrive {
  putFile(path: string[], name: string, content: string, contentType: string, appProperties?: Record<string, string>, onProgress?: Progress): Promise<unknown>
  findFile(path: string[], name: string): Promise<{ id: string } | null | undefined>
  downloadJson<T>(fileId: string, onProgress?: Progress): Promise<T>
}

/** What the engine has already sent: per scene the time pushed, and which mesh blobs Drive holds. */
export interface SceneLedger {
  bodyPush: Record<string, number>
  uploadedMeshes: string[]
}

export type Track = <T>(job: { key: string; kind: 'scene' | 'mesh' | 'backup'; direction: 'upload' | 'download'; label: string; file: string }, work: (onProgress: Progress) => Promise<T>) => Promise<T>

export interface SceneSyncHooks {
  track: Track
  skip(key: string, reason: string): void
  /** The ledger changed: write it down. */
  saved(): void
  /** "Kitchen (conflict copy)" in the person's language. */
  copyTitle(title: string): string
}

export interface SceneConflict {
  id: string
  title: string
  localUpdatedAt: number
  remoteUpdatedAt: number
  /** Which side was kept as the scene; the other is the copy. */
  resolution: 'local' | 'remote'
  copyId: string
}

const scenesFolder = (projectId: string) => ['projects', projectId, 'scenes']
const meshesFolder = (projectId: string) => ['projects', projectId, 'scenes', 'meshes']
const recordName = (id: string) => `${id}.json`
const meshName = (contentId: string) => `${contentId}.json`

const defaults = (): SceneStores => ({ documents: creativeDocuments, blobs: meshBlobs })

/** The project's scenes as the snapshot lists them, from the envelopes this browser holds. */
export async function sceneSummaries(projectId: string, stores: SceneStores = defaults()): Promise<Record<string, SceneSummary>> {
  const out: Record<string, SceneSummary> = {}
  for (const meta of await stores.documents.listProject(projectId, { trashed: true })) {
    if (meta.kind === SCENE_DOCUMENT_KIND) out[meta.id] = { id: meta.id, title: meta.title, updatedAt: meta.modifiedAt, ...(meta.trash ? { trash: meta.trash } : {}) }
  }
  return out
}

/**
 * Upload one scene: the mesh blobs Drive does not hold yet, then the record
 * that names them (so Drive never holds a record naming a blob it lacks).
 * Returns false when the scene is not in this browser.
 */
export async function pushScene(drive: SceneDrive, projectId: string, sceneId: string, ledger: SceneLedger, hooks: SceneSyncHooks, stores: SceneStores = defaults()): Promise<boolean> {
  const meta = await stores.documents.meta(sceneId)
  const stored = meta ? await stores.documents.payload(sceneId).catch(() => undefined) : undefined
  const key = `upload:scene:${sceneId}`
  if (!meta || !stored) {
    hooks.skip(key, 'no-local-copy')
    return false
  }
  const uploaded = new Set(ledger.uploadedMeshes)
  for (const contentId of meshRefsOf(stored.raw)) {
    if (uploaded.has(contentId)) continue
    const mesh = await stores.blobs.get(contentId)
    if (!mesh) continue
    await hooks.track({ key: `upload:mesh:${contentId}`, kind: 'mesh', direction: 'upload', label: meta.title, file: meshName(contentId) }, (onProgress) =>
      drive.putFile(meshesFolder(projectId), meshName(contentId), JSON.stringify(mesh), 'application/json', { latticeMesh: contentId }, onProgress),
    )
    ledger.uploadedMeshes.push(contentId)
    uploaded.add(contentId)
    hooks.saved()
  }
  const record: SceneRecordFile = { app: 'lattice-scene-record', version: 1, meta, schema: stored.schema, payload: stored.raw }
  await hooks.track({ key, kind: 'scene', direction: 'upload', label: meta.title, file: recordName(sceneId) }, (onProgress) =>
    drive.putFile(scenesFolder(projectId), recordName(sceneId), JSON.stringify(record), 'application/json', { latticeUpdatedAt: String(meta.modifiedAt) }, onProgress),
  )
  ledger.bodyPush[sceneId] = meta.modifiedAt
  hooks.saved()
  return true
}

async function downloadRecord(drive: SceneDrive, projectId: string, summary: SceneSummary, hooks: SceneSyncHooks): Promise<SceneRecordFile | null> {
  const key = `download:scene:${summary.id}`
  const file = await drive.findFile(scenesFolder(projectId), recordName(summary.id))
  if (!file) {
    hooks.skip(key, 'missing-on-drive')
    return null
  }
  const record = await hooks.track({ key, kind: 'scene', direction: 'download', label: summary.title, file: recordName(summary.id) }, (onProgress) =>
    drive.downloadJson<SceneRecordFile>(file.id, onProgress),
  )
  return record?.app === 'lattice-scene-record' && record.meta?.kind === SCENE_DOCUMENT_KIND ? record : null
}

/** The mesh blobs a record names that this browser lacks, fetched; one that is not on Drive is left for the scene to report. */
async function downloadMeshes(drive: SceneDrive, projectId: string, record: SceneRecordFile, ledger: SceneLedger, hooks: SceneSyncHooks, stores: SceneStores): Promise<void> {
  for (const contentId of meshRefsOf(record.payload)) {
    if (await stores.blobs.has(contentId)) continue
    const key = `download:mesh:${contentId}`
    const file = await drive.findFile(meshesFolder(projectId), meshName(contentId))
    if (!file) {
      hooks.skip(key, 'missing-on-drive')
      continue
    }
    const raw = await hooks.track({ key, kind: 'mesh', direction: 'download', label: record.meta.title, file: meshName(contentId) }, (onProgress) =>
      drive.downloadJson<unknown>(file.id, onProgress),
    )
    const mesh = normalizeMesh(raw)
    if (!mesh) continue
    await stores.blobs.put(contentId, mesh)
    if (!ledger.uploadedMeshes.includes(contentId)) ledger.uploadedMeshes.push(contentId)
  }
}

/** A version of a scene kept as a scene of its own: the losing side of a conflict. */
async function keepAsCopy(projectId: string, title: string, payload: unknown, stores: SceneStores, hooks: SceneSyncHooks): Promise<string | null> {
  const meshes = new Map<string, MeshData>()
  for (const ref of meshRefsOf(payload)) {
    const mesh = await stores.blobs.get(ref)
    if (mesh) meshes.set(ref, mesh)
  }
  const joined = joinScene(payload, (ref) => meshes.get(ref))
  if (!joined) return null
  const meta = await createSceneDocument(projectId, hooks.copyTitle(title), joined.doc, stores)
  return meta.id
}

/**
 * Bring a project's scenes in step with what the snapshot on Drive lists.
 * Returns the conflicts it resolved, each with the copy it kept.
 */
export async function pullScenes(drive: SceneDrive, projectId: string, remote: Record<string, SceneSummary>, ledger: SceneLedger, hooks: SceneSyncHooks, stores: SceneStores = defaults()): Promise<SceneConflict[]> {
  const conflicts: SceneConflict[] = []
  for (const summary of Object.values(remote)) {
    if (!summary || typeof summary.id !== 'string' || typeof summary.updatedAt !== 'number') continue
    const local = await stores.documents.meta(summary.id)
    // deleted elsewhere and not here, or deleted here for good: nothing to bring
    if (!local && summary.trash?.in) continue
    if (local && summary.trash) await stores.documents.setTrash(summary.id, summary.trash)
    const localAt = local?.modifiedAt ?? 0
    const pushedAt = ledger.bodyPush[summary.id] ?? 0
    if (local && summary.updatedAt === localAt) {
      // the same version on both sides
      if (pushedAt < localAt) {
        ledger.bodyPush[summary.id] = localAt
        hooks.saved()
      }
      continue
    }
    if (summary.updatedAt > localAt) {
      // Drive's copy is newer: take it, keeping what this device never sent
      const record = await downloadRecord(drive, projectId, summary, hooks)
      if (!record) continue
      await downloadMeshes(drive, projectId, record, ledger, hooks, stores)
      let copyId: string | null = null
      if (local && localAt > pushedAt) {
        const stored = await stores.documents.payload(summary.id).catch(() => undefined)
        if (stored) copyId = await keepAsCopy(projectId, local.title, stored.raw, stores, hooks)
      }
      await stores.documents.put({ meta: { ...record.meta, projectId, trash: summary.trash }, payload: record.payload })
      ledger.bodyPush[summary.id] = record.meta.modifiedAt
      hooks.saved()
      await refreshOpen(summary.id, stores)
      if (copyId && local) conflicts.push({ id: summary.id, title: local.title, localUpdatedAt: localAt, remoteUpdatedAt: summary.updatedAt, resolution: 'remote', copyId })
      continue
    }
    // this device's copy is newer: it will be pushed. A version Drive holds that this device never saw is kept first
    if (local && summary.updatedAt > pushedAt) {
      const record = await downloadRecord(drive, projectId, summary, hooks)
      if (!record) continue
      await downloadMeshes(drive, projectId, record, ledger, hooks, stores)
      const copyId = await keepAsCopy(projectId, record.meta.title, record.payload, stores, hooks)
      if (copyId) conflicts.push({ id: summary.id, title: local.title, localUpdatedAt: localAt, remoteUpdatedAt: summary.updatedAt, resolution: 'local', copyId })
    }
  }
  return conflicts
}

/**
 * A scene open in the studio was replaced from Drive: its store takes the new
 * scene, and its history starts again — undoing into the version that lost
 * would only bring it back over the one that won. A store mid-drag is left
 * alone; its scene is the one that saves next, and its own copy was kept.
 */
async function refreshOpen(sceneId: string, stores: SceneStores): Promise<void> {
  const open = liveScene(sceneId)
  if (!open || open.store.getState().previewBase) return
  const read = await readSceneDocument(sceneId, stores)
  if (!read.ok) return
  open.saved = read.doc
  open.store.setState((state) => ({ doc: read.doc, past: [], future: [], lastOp: null, edit: null, mode: 'object', selection: { ids: [], active: null }, revision: state.revision + 1 }))
}
