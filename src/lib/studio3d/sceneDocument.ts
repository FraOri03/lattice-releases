import { creativeFiles } from '@/lib/creative/services/sharedFiles'
import { storage, type StorageProvider } from '@/lib/storage/StorageProvider'
import { creativeDocuments, type CreativeDocumentStore } from '@/lib/creative/core/persistence'
import { createDocumentMeta, type CreativeDocumentMeta } from '@/lib/creative/core/document'
import { hashBytes } from '@/lib/creative/modes/forge/raster/hash'
import type { MeshData, SceneDoc } from './model'
import { normalizeMesh, normalizeScene, readLegacy, sceneKey, legacyKey } from './persist'
import { imageAssetIds } from './material/graph'
import { vaultLocal } from '@/lib/storage/vaultLocal'

/**
 * A 3D scene as a Forge document (28.16.2, #728).
 *
 * A project holds any number of scenes; each is a creative document of the
 * Core (`forge.scene`) — its own id, its own tab, its title and its asset
 * references in the envelope — rather than the one record per project the
 * first studio kept (`studio3d:<projectId>`).
 *
 * **Mesh data leaves the scene.** Each mesh is stored once, as a blob named by
 * its content (`studio3d:mesh:<id>`), the way Forge's tiles are (#159: bulk
 * data never passes through the payload); the scene holds the ids. Moving an
 * object then writes a small record, not megabytes of vertices, and a mesh two
 * scenes share — a scene imported twice, a duplicate — is stored once.
 *
 * The payload is the scene with `meshes` mapping each mesh id to its content
 * id. Reading puts the meshes back; a blob that is not there (a torn write, a
 * device the blob never reached) is reported, and the objects that use it are
 * dropped by the scene's own repair rather than shown as a broken mesh.
 */

/** The creative document kind of a scene. The shell's mirror names it too (`drawingIndex.ts`). */
export const SCENE_DOCUMENT_KIND = 'forge.scene'
/**
 * The payload's own format; the scene inside it keeps its `version`. 2 since
 * 28.16.5 (scene v3): a build that reads only v2 scenes refuses it as newer,
 * rather than as damaged. A payload at 1 is read and comes up as v3.
 */
export const SCENE_PAYLOAD_SCHEMA = 2
export const FORGE_MODE = 'forge'

/** The scene as stored: every mesh replaced by its content id. */
export type StoredScene = Omit<SceneDoc, 'meshes'> & { meshes: Record<string, string> }

const MESH_PREFIX = 'studio3d:mesh:'
export const meshBlobKey = (contentId: string) => MESH_PREFIX + contentId

/**
 * A mesh's content id: 128 bits over its JSON. Equal meshes share an id, so a
 * blob is written once and an unchanged mesh is never written again.
 */
export function meshContentId(mesh: MeshData): string {
  const json = JSON.stringify({ p: mesh.positions, f: mesh.faces, e: mesh.edges, ...extraOf(mesh) })
  return `m${hashBytes(new TextEncoder().encode(json))}`
}

/**
 * Whatever a later mesh format adds (UVs, slots, edge flags — 28.16.5) is part
 * of its content: the id must change when those do.
 */
function extraOf(mesh: MeshData): Record<string, unknown> {
  const { positions: _p, faces: _f, edges: _e, ...rest } = mesh as MeshData & Record<string, unknown>
  return Object.keys(rest).length ? { x: rest } : {}
}

/** The scene's meshes out, as content-named blobs; the scene keeps their ids. */
export function splitScene(doc: SceneDoc): { scene: StoredScene; blobs: Map<string, MeshData> } {
  const blobs = new Map<string, MeshData>()
  const meshes: Record<string, string> = {}
  for (const [meshId, mesh] of Object.entries(doc.meshes)) {
    const id = meshContentIdOf(mesh)
    meshes[meshId] = id
    blobs.set(id, mesh)
  }
  return { scene: { ...doc, meshes }, blobs }
}

/** A mesh's id is computed once per mesh object: the scene is immutable, so an unchanged mesh is the same object. */
const ids = new WeakMap<MeshData, string>()
export function meshContentIdOf(mesh: MeshData): string {
  let id = ids.get(mesh)
  if (!id) {
    id = meshContentId(mesh)
    ids.set(mesh, id)
  }
  return id
}

/**
 * The scene with its meshes back in, repaired as any stored scene is. The
 * content ids no blob answered are returned, so the caller can say so.
 */
export function joinScene(stored: unknown, blob: (contentId: string) => MeshData | undefined): { doc: SceneDoc; missing: string[] } | null {
  if (!stored || typeof stored !== 'object') return null
  const raw = stored as Record<string, unknown>
  const refs = raw.meshes && typeof raw.meshes === 'object' ? (raw.meshes as Record<string, unknown>) : {}
  const meshes: Record<string, unknown> = {}
  const missing: string[] = []
  for (const [meshId, ref] of Object.entries(refs)) {
    // a mesh written inline (a scene from before 28.16.2) is read as it is
    if (ref && typeof ref === 'object') {
      meshes[meshId] = ref
      continue
    }
    if (typeof ref !== 'string') continue
    const mesh = blob(ref)
    if (mesh) meshes[meshId] = mesh
    else missing.push(ref)
  }
  const doc = normalizeScene({ ...raw, meshes })
  return doc ? { doc, missing: [...new Set(missing)] } : null
}

/** The content ids a stored scene names. */
export function meshRefsOf(stored: unknown): string[] {
  const raw = stored && typeof stored === 'object' ? (stored as Record<string, unknown>).meshes : null
  if (!raw || typeof raw !== 'object') return []
  return [...new Set(Object.values(raw as Record<string, unknown>).filter((v): v is string => typeof v === 'string'))]
}

/** Project assets a scene uses: models, and the images its materials read. Kept in the envelope for Find Usages. */
export function sceneAssetIds(doc: SceneDoc): string[] {
  const out = new Set<string>()
  for (const object of Object.values(doc.objects)) if (object.type === 'model') out.add(object.assetId)
  for (const material of Object.values(doc.materials)) {
    if (material.textureAssetId) out.add(material.textureAssetId)
    for (const id of imageAssetIds(material.graph)) out.add(id)
  }
  return [...out]
}

/* ---------------- the blobs ---------------- */

/**
 * Mesh blobs in the vault's document store. A blob is immutable — its name is
 * its content — so one written (or read) is remembered and never written again.
 */
export class MeshBlobStore {
  private readonly present = new Set<string>()
  private readonly cache = new Map<string, MeshData>()

  constructor(private readonly provider: StorageProvider = storage) {}

  async put(id: string, mesh: MeshData): Promise<void> {
    if (this.present.has(id)) return
    await this.provider.putDocument(meshBlobKey(id), mesh)
    this.present.add(id)
    this.remember(id, mesh)
  }

  async get(id: string): Promise<MeshData | undefined> {
    const cached = this.cache.get(id)
    if (cached) return cached
    const raw = await this.provider.getDocument(meshBlobKey(id))
    const mesh = raw === undefined ? null : normalizeMesh(raw)
    if (!mesh) return undefined
    this.present.add(id)
    this.remember(id, mesh)
    return mesh
  }

  async has(id: string): Promise<boolean> {
    if (this.present.has(id)) return true
    return (await this.get(id)) !== undefined
  }

  /** A few recent meshes stay decoded: reopening a tab should not read them again. */
  private remember(id: string, mesh: MeshData): void {
    this.cache.delete(id)
    this.cache.set(id, mesh)
    while (this.cache.size > 256) this.cache.delete(this.cache.keys().next().value as string)
  }
}

export const meshBlobs = new MeshBlobStore()

/* ---------------- scene documents ---------------- */

export interface SceneStores {
  documents: CreativeDocumentStore
  blobs: MeshBlobStore
}

const defaults = (): SceneStores => ({ documents: creativeDocuments, blobs: meshBlobs })

/** The meshes first, then the scene that names them: a scene never names a blob that was not written. */
async function writeBlobs(blobs: Map<string, MeshData>, stores: SceneStores): Promise<void> {
  for (const [id, mesh] of blobs) await stores.blobs.put(id, mesh)
}

/**
 * The scene as stored, its mesh blobs written: what a revision keeps (28.16.4).
 * A revision references the blobs, it does not copy them — they are immutable,
 * named by their content, and never deleted.
 */
export async function storeScene(doc: SceneDoc, stores: SceneStores = defaults()): Promise<StoredScene> {
  const { scene, blobs } = splitScene(doc)
  await writeBlobs(blobs, stores)
  return scene
}

/** A stored scene with its meshes read back from their blobs. */
export async function loadStoredScene(stored: unknown, stores: SceneStores = defaults()): Promise<{ doc: SceneDoc; missing: string[] } | null> {
  const found = new Map<string, MeshData>()
  for (const ref of meshRefsOf(stored)) {
    const mesh = await stores.blobs.get(ref)
    if (mesh) found.set(ref, mesh)
  }
  return joinScene(stored, (ref) => found.get(ref))
}

/** A new scene document in a project, with this scene in it. */
export async function createSceneDocument(projectId: string, title: string, doc: SceneDoc, stores: SceneStores = defaults(), now = Date.now()): Promise<CreativeDocumentMeta> {
  const meta = createDocumentMeta({ kind: SCENE_DOCUMENT_KIND, modeId: FORGE_MODE, projectId, title, payloadSchema: SCENE_PAYLOAD_SCHEMA }, now)
  const { scene, blobs } = splitScene(doc)
  await writeBlobs(blobs, stores)
  const written = { ...meta, assets: sceneAssetIds(doc) }
  await stores.documents.put({ meta: written, payload: scene })
  return written
}

/** Write a scene over its document; the envelope's time moves, its title stays unless given. */
export async function writeSceneDocument(id: string, doc: SceneDoc, options: { title?: string; now?: number } = {}, stores: SceneStores = defaults()): Promise<CreativeDocumentMeta> {
  const meta = await stores.documents.meta(id)
  if (!meta || meta.kind !== SCENE_DOCUMENT_KIND) throw new Error(`no scene ${id}`)
  const { scene, blobs } = splitScene(doc)
  await writeBlobs(blobs, stores)
  const next: CreativeDocumentMeta = { ...meta, title: options.title ?? meta.title, modifiedAt: Math.max(options.now ?? Date.now(), meta.modifiedAt + 1), assets: sceneAssetIds(doc) }
  await stores.documents.put({ meta: next, payload: scene })
  return next
}

/** Rename a scene: its envelope and the same payload. */
export async function renameSceneDocument(id: string, title: string, stores: SceneStores = defaults()): Promise<CreativeDocumentMeta | null> {
  const meta = await stores.documents.meta(id)
  const payload = await stores.documents.payload(id)
  if (!meta || !payload || meta.kind !== SCENE_DOCUMENT_KIND) return null
  const next = { ...meta, title, modifiedAt: Math.max(Date.now(), meta.modifiedAt + 1) }
  await stores.documents.put({ meta: next, payload: payload.raw })
  return next
}

export type SceneRead =
  | { ok: true; meta: CreativeDocumentMeta; doc: SceneDoc; missing: string[] }
  | { ok: false; reason: 'not-found' | 'newer' | 'damaged' }

/** How long an opening waits for meshes on their way; the scene opens without the rest, which its sharing brings in. */
const FETCH_WAIT_MS = 6_000

async function fetchMeshes(projectId: string, refs: readonly string[], into: Map<string, MeshData>): Promise<void> {
  try {
    const files = await creativeFiles(projectId)
    for (const ref of files ? refs : []) {
      const blob = await files!.get(ref)
      const mesh = blob && normalizeMesh(JSON.parse(await blob.text()))
      if (!mesh) continue
      await meshBlobs.put(ref, mesh)
      into.set(ref, mesh)
    }
  } catch (error) {
    console.warn('[creative] meshes not fetched:', error)
  }
}

/** A scene document, read: the envelope, the scene with its meshes back, and the blobs that were not there. */
export async function readSceneDocument(id: string, stores: SceneStores = defaults()): Promise<SceneRead> {
  const meta = await stores.documents.meta(id)
  if (!meta || meta.kind !== SCENE_DOCUMENT_KIND) return { ok: false, reason: 'not-found' }
  let payload
  try {
    payload = await stores.documents.payload(id)
  } catch {
    return { ok: false, reason: 'damaged' }
  }
  if (!payload) return { ok: false, reason: 'damaged' }
  if (payload.schema > SCENE_PAYLOAD_SCHEMA) return { ok: false, reason: 'newer' }
  const refs = meshRefsOf(payload.raw)
  const found = new Map<string, MeshData>()
  for (const ref of refs) {
    const mesh = await stores.blobs.get(ref)
    if (mesh) found.set(ref, mesh)
  }
  // a scene somebody else made comes before its meshes do (45.1)
  if (stores.blobs === meshBlobs && refs.some((ref) => !found.has(ref))) {
    await Promise.race([
      fetchMeshes(meta.projectId, refs.filter((ref) => !found.has(ref)), found),
      new Promise((resolve) => setTimeout(resolve, FETCH_WAIT_MS)),
    ])
  }
  const joined = joinScene(payload.raw, (ref) => found.get(ref))
  if (!joined) return { ok: false, reason: 'damaged' }
  return { ok: true, meta, doc: joined.doc, missing: joined.missing }
}

/** The project's scenes, newest change first. */
export async function listScenes(projectId: string, stores: SceneStores = defaults()): Promise<CreativeDocumentMeta[]> {
  return (await stores.documents.listProject(projectId)).filter((m) => m.kind === SCENE_DOCUMENT_KIND)
}

/**
 * A free title among the project's scenes: "Scene", "Scene 2", "Scene 3"…
 * `base` is the language's word.
 */
export function freeSceneTitle(taken: Iterable<string>, base: string): string {
  const names = new Set(taken)
  if (!names.has(base)) return base
  for (let n = 2; ; n++) if (!names.has(`${base} ${n}`)) return `${base} ${n}`
}

/* ---------------- from the first studio's record ---------------- */

const migrating = new Map<string, Promise<string | null>>()

/**
 * The project's scene from before 28.16.2 — the one record per project
 * (`studio3d:<projectId>`), or the first studio's localStorage list — moved
 * into a scene document. The old record is removed only once the new document
 * has been read back whole; until then it stays, and the next open tries
 * again. Returns the new document's id, or null when there was nothing to move
 * (or the move could not be confirmed).
 */
export function migrateProjectScene(projectId: string, title: string, stores: SceneStores = defaults(), provider: StorageProvider = storage): Promise<string | null> {
  const key = projectId
  const running = migrating.get(key)
  if (running) return running
  const work = (async () => {
    let doc: SceneDoc | null = null
    let fromVault = false
    try {
      const stored = await provider.getDocument(sceneKey(projectId))
      doc = stored === undefined ? null : normalizeScene(stored)
      fromVault = !!doc
    } catch {
      doc = null
    }
    if (!doc) doc = readLegacy(projectId)
    if (!doc) return null
    const meta = await createSceneDocument(projectId, title, doc, stores)
    const back = await readSceneDocument(meta.id, stores)
    const whole = back.ok && back.missing.length === 0 && back.doc.order.length === doc.order.length && Object.keys(back.doc.meshes).length === Object.keys(doc.meshes).length
    if (!whole) return null
    try {
      if (fromVault) await provider.deleteDocument(sceneKey(projectId))
      vaultLocal.removeItem(legacyKey(projectId))
    } catch {
      // the copy is confirmed; an old record left behind is moved again harmlessly only if read again,
      // and it is not: a project with scenes is not migrated twice (the caller asks only when it has none)
    }
    return meta.id
  })().finally(() => migrating.delete(key))
  migrating.set(key, work)
  return work
}
