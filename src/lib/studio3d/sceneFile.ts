import type { MeshData, SceneDoc } from './model'
import { normalizeMesh } from './persist'
import { joinScene, meshRefsOf, sceneAssetIds, splitScene } from './sceneDocument'

/**
 * The native scene file (28.16.2, #728): what *Export scene* writes and
 * *Import scene* reads, and what 28.16.4's backup reuses.
 *
 * A zip, so the meshes stay the blobs they are in the vault and an asset can
 * ride along as the bytes it is:
 *
 * ```
 *   scene.json            { format, version, title, scene, assets }
 *   meshes/<content id>   one mesh each, as JSON — the scene names them by id
 *   assets/<asset id>     an asset's bytes, when the file bundles it (a backup)
 * ```
 *
 * `scene` is the scene as the vault stores it (every mesh replaced by its
 * content id), so the file and the vault cannot disagree about what a scene
 * is. `assets` lists every project asset the scene uses — models and texture
 * images — by id and name, bundled or not: a scene imported into another
 * project knows what it is missing and can say so.
 *
 * The version is the file's own. A file from a later build is refused rather
 * than read in part: what this build would drop, the next save would lose.
 */

export const SCENE_FILE_FORMAT = 'lattice.scene'
/** 2 since 28.16.5 (scene v3); a file at 1 is read and comes up as v3. */
export const SCENE_FILE_VERSION = 2
export const SCENE_FILE_EXTENSION = '.lattice3d'
export const SCENE_FILE_MIME = 'application/vnd.lattice.scene+zip'

export interface SceneFileAsset {
  id: string
  name: string
  mime: string
  /** The asset's bytes, when the file carries them (a backup does). */
  blob?: Blob
  /** The project's record of the asset, when the file carries its bytes: what a restore recreates it from. */
  record?: Record<string, unknown>
}

export interface SceneFileContents {
  title: string
  doc: SceneDoc
  assets: SceneFileAsset[]
  /** Mesh blobs the file names but does not hold: the objects using them were left out. */
  missing: string[]
}

export type SceneFileProblem = 'not-a-scene' | 'newer' | 'damaged'

export class SceneFileError extends Error {
  constructor(readonly problem: SceneFileProblem) {
    super(`not a readable Lattice scene: ${problem}`)
    this.name = 'SceneFileError'
  }
}

interface Manifest {
  format: typeof SCENE_FILE_FORMAT
  version: number
  title: string
  scene: unknown
  assets: { id: string; name: string; mime: string; bundled: boolean; record?: Record<string, unknown> }[]
}

/**
 * The file for a scene. `assets` describes the assets the scene uses (the
 * caller looks them up in the project); those given a `blob` are bundled.
 * An asset the scene uses that the caller could not describe is still listed,
 * by id, so the file never forgets a reference.
 */
export async function writeSceneFile(input: { title: string; doc: SceneDoc; assets?: readonly SceneFileAsset[] }): Promise<Blob> {
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const { scene, blobs } = splitScene(input.doc)
  const described = new Map((input.assets ?? []).map((a) => [a.id, a]))
  const assets: Manifest['assets'] = []
  for (const id of sceneAssetIds(input.doc)) {
    const asset = described.get(id)
    assets.push({ id, name: asset?.name ?? id, mime: asset?.mime ?? '', bundled: !!asset?.blob, ...(asset?.blob && asset.record ? { record: asset.record } : {}) })
    // as bytes: a Blob is not readable by the zip outside a browser
    if (asset?.blob) zip.file(`assets/${safe(id)}`, await asset.blob.arrayBuffer())
  }
  const manifest: Manifest = { format: SCENE_FILE_FORMAT, version: SCENE_FILE_VERSION, title: input.title, scene, assets }
  zip.file('scene.json', JSON.stringify(manifest))
  for (const [id, mesh] of blobs) zip.file(`meshes/${safe(id)}.json`, JSON.stringify(mesh))
  return zip.generateAsync({ type: 'blob', mimeType: SCENE_FILE_MIME, compression: 'DEFLATE', compressionOptions: { level: 6 } })
}

/** A scene file, read and repaired as a stored scene is. Throws {@link SceneFileError}. */
export async function readSceneFile(file: Blob): Promise<SceneFileContents> {
  const { default: JSZip } = await import('jszip')
  let zip: InstanceType<typeof JSZip>
  try {
    zip = await JSZip.loadAsync(await file.arrayBuffer())
  } catch {
    throw new SceneFileError('not-a-scene')
  }
  const entry = zip.file('scene.json')
  if (!entry) throw new SceneFileError('not-a-scene')
  let manifest: Partial<Manifest>
  try {
    manifest = JSON.parse(await entry.async('string')) as Partial<Manifest>
  } catch {
    throw new SceneFileError('damaged')
  }
  if (manifest.format !== SCENE_FILE_FORMAT) throw new SceneFileError('not-a-scene')
  if (typeof manifest.version !== 'number' || manifest.version > SCENE_FILE_VERSION) throw new SceneFileError('newer')
  const meshes = new Map<string, MeshData>()
  for (const ref of meshRefsOf(manifest.scene)) {
    const raw = zip.file(`meshes/${safe(ref)}.json`)
    if (!raw) continue
    try {
      const mesh = normalizeMesh(JSON.parse(await raw.async('string')))
      if (mesh) meshes.set(ref, mesh)
    } catch {
      // a damaged mesh is a missing one: the scene's repair leaves its objects out
    }
  }
  const joined = joinScene(manifest.scene, (ref) => meshes.get(ref))
  if (!joined) throw new SceneFileError('damaged')
  const assets: SceneFileAsset[] = []
  for (const listed of Array.isArray(manifest.assets) ? manifest.assets : []) {
    if (!listed || typeof listed.id !== 'string') continue
    const name = typeof listed.name === 'string' ? listed.name : listed.id
    const mime = typeof listed.mime === 'string' ? listed.mime : ''
    const bytes = listed.bundled ? zip.file(`assets/${safe(listed.id)}`) : null
    const blob = bytes ? new Blob([await bytes.async('arraybuffer')], mime ? { type: mime } : undefined) : undefined
    const record = blob && listed.record && typeof listed.record === 'object' ? listed.record : undefined
    assets.push(blob ? { id: listed.id, name, mime, blob, ...(record ? { record } : {}) } : { id: listed.id, name, mime })
  }
  const title = typeof manifest.title === 'string' && manifest.title.trim() ? manifest.title.trim() : 'Scene'
  return { title, doc: joined.doc, assets, missing: joined.missing }
}

/** A name for the file: the scene's title, without what a file system refuses. */
export function sceneFileName(title: string): string {
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() || 'scene'
  return `${base}${SCENE_FILE_EXTENSION}`
}

/** Whether a picked file looks like a scene file (the import then checks its contents). */
export function isSceneFileName(name: string): boolean {
  return name.toLowerCase().endsWith(SCENE_FILE_EXTENSION)
}

/** Ids are ours (`m…`, `asset_…`), but a file from elsewhere is not trusted to keep them path-safe. */
function safe(id: string): string {
  return id.replace(/[^A-Za-z0-9_.-]/g, '_')
}
