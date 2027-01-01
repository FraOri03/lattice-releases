import type { CapturedVersion, VersionPolicy } from '@/lib/creative/services/versions'
import type { SceneDoc } from './model'
import { loadStoredScene, SCENE_PAYLOAD_SCHEMA, storeScene, type SceneStores } from './sceneDocument'

/**
 * Revisions of a 3D scene (28.16.4, #730), on the version history every other
 * document uses (`VersionHistoryService`, through the Core's creative version
 * channel): a list per scene, a version taken by hand or when the policy says
 * one is due, and a restore that is one undoable step in the studio, after the
 * service has kept the current state as a version of its own.
 *
 * **A revision references its meshes**, it does not copy them: it holds the
 * scene as stored — each mesh by its content id — and the blobs are immutable
 * and never deleted. A revision of a large scene is then a few kilobytes, the
 * size the version service mirrors to other devices (its 200 KB limit), and
 * the blobs travel with the scene's own sync (28.16.3).
 */

/** What a revision's body is: the payload's own shape, so a closed scene's capture (the Core's) is the same. */
export interface SceneRevisionData {
  schema: number
  raw: unknown
}

/**
 * The 3D policy: a revision is due after 30 steps and 3 minutes since the
 * last — the scene is cheap to keep (references), a revision on every step is
 * noise in the list.
 */
export const SCENE_VERSION_POLICY: VersionPolicy = {
  due: ({ edits, sinceMs }) => edits >= 30 && sinceMs >= 180_000,
}

/** A revision of the scene as it is now: its blobs written, the scene by reference. */
export async function captureScene(doc: SceneDoc, title: string, stores?: SceneStores): Promise<CapturedVersion> {
  const raw = await storeScene(doc, stores)
  const objects = doc.order.length
  return { data: { schema: SCENE_PAYLOAD_SCHEMA, raw } satisfies SceneRevisionData, title, summary: `${objects} ${objects === 1 ? 'object' : 'objects'}` }
}

/** A revision's scene, with its meshes back; null when the body is not a scene revision. */
export async function revisionScene(data: unknown, stores?: SceneStores): Promise<{ doc: SceneDoc; missing: string[] } | null> {
  if (!data || typeof data !== 'object') return null
  const { schema, raw } = data as Partial<SceneRevisionData>
  if (typeof schema !== 'number' || schema > SCENE_PAYLOAD_SCHEMA) return null
  return loadStoredScene(raw, stores)
}
