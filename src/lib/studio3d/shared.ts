import type * as Y from 'yjs'
import { SharedRecords, type Records } from '@/lib/creative/services/sharedRecords'
import type { DocumentShare } from '@/lib/creative/services/sharedFiles'
import type { MeshData, SceneDoc, SceneObject } from './model'
import { joinScene, meshBlobs, meshContentIdOf, meshRefsOf, SCENE_PAYLOAD_SCHEMA } from './sceneDocument'

/**
 * A 3D scene as records (45.1): one for every field of an object, a material,
 * the world and the output, so one person moves what another recolours. A mesh
 * is its content's id — a mesh two people reshape at once is one's, whole — and
 * the vertices are the room's files.
 *
 * The outliner's order is one record: two additions at once leave one of them
 * out of it, and what is not in it is listed after it, by id. The 3D cursor is
 * each person's own.
 */
export const SCENE_RECORDS = 'forge.scene'

type Json = Record<string, unknown>

const fieldsOf = new WeakMap<object, readonly [string, unknown][]>()
function fields(kind: string, id: string, value: object): readonly [string, unknown][] {
  let out = fieldsOf.get(value)
  if (!out) fieldsOf.set(value, (out = Object.entries(value).filter(([k, v]) => k !== 'id' && v !== undefined).map(([k, v]) => [`${kind}|${id}|${k}`, v] as [string, unknown])))
  return out
}

export function flattenScene(doc: SceneDoc): Records {
  const out = new Map<string, unknown>([['s|version', doc.version], ['s|order', doc.order], ['s|activeCameraId', doc.activeCameraId]])
  for (const [id, o] of Object.entries(doc.objects)) for (const [k, v] of fields('o', id, o)) out.set(k, v)
  for (const [id, m] of Object.entries(doc.materials)) for (const [k, v] of fields('m', id, m)) out.set(k, v)
  for (const [id, mesh] of Object.entries(doc.meshes)) out.set(`mesh|${id}`, meshContentIdOf(mesh))
  for (const [k, v] of Object.entries(doc.world)) out.set(`w|${k}`, v)
  for (const [k, v] of Object.entries(doc.output)) out.set(`u|${k}`, v)
  return out
}

/** The records as a stored scene. In order of id, so a repair that depends on order is the same everywhere. */
function storedOf(records: Records): Json {
  const out: Json = { objects: {}, materials: {}, meshes: {}, world: {}, output: {} }
  const groups: Record<string, string> = { o: 'objects', m: 'materials' }
  for (const key of [...records.keys()].sort()) {
    const value = records.get(key)
    const [kind, id, field] = key.split('|')
    if (kind === 's') out[id] = value
    else if (kind === 'mesh') (out.meshes as Json)[id] = value
    else if (kind === 'w') (out.world as Json)[id] = value
    else if (kind === 'u') (out.output as Json)[id] = value
    else if (groups[kind]) ((((out[groups[kind]] as Json)[id] ??= { id }) as Json))[field] = value
  }
  // a field written while somebody else deleted what it was of
  for (const [id, o] of Object.entries(out.objects as Record<string, Json>)) if (typeof o.type !== 'string') delete (out.objects as Json)[id]
  for (const [id, m] of Object.entries(out.materials as Record<string, Json>)) if (typeof m.name !== 'string') delete (out.materials as Json)[id]
  return out
}

/** The scene the records are; what nothing changed in is the same object, so the viewport rebuilds only what did. */
export function buildScene(records: Records, before: SceneDoc, mesh: (contentId: string) => MeshData | undefined, changed?: ReadonlySet<string>): SceneDoc | null {
  const joined = joinScene(storedOf(records), mesh)
  if (!joined) return null
  const { doc } = joined
  const touched = new Set([...(changed ?? records.keys())].map((k) => k.split('|').slice(0, 2).join('|')))
  const kept = <T extends object>(kind: string, now: Record<string, T>, was: Record<string, T>, same: (a: T, b: T) => boolean = () => true) =>
    Object.fromEntries(Object.entries(now).map(([id, v]) => [id, was[id] && !touched.has(`${kind}|${id}`) && same(was[id], v) ? was[id] : v]))
  return {
    ...doc,
    objects: kept<SceneObject>('o', doc.objects, before.objects, (a, b) => a.parentId === b.parentId),
    materials: kept('m', doc.materials, before.materials),
    meshes: kept('mesh', doc.meshes, before.meshes),
    world: touched.has('w') || [...touched].some((k) => k.startsWith('w|')) ? doc.world : before.world,
    output: [...touched].some((k) => k.startsWith('u|')) ? doc.output : before.output,
    cursor: before.cursor,
  }
}

const MESH_ID = /^m[0-9a-f]{32}$/
/** A record names a mesh by its content id alone. */
export const meshesIn = (value: unknown): string[] => (typeof value === 'string' && MESH_ID.test(value) ? [value] : [])

export async function meshFile(id: string): Promise<Blob | null> {
  const mesh = await meshBlobs.get(id)
  return mesh ? new Blob([JSON.stringify(mesh)], { type: 'application/json' }) : null
}

export const sceneShare: DocumentShare = {
  isEmpty: (doc: Y.Doc) => doc.getMap(SCENE_RECORDS).size === 0,
  seed(doc, raw) {
    const s = raw as SceneDoc & { meshes: Record<string, unknown> }
    // the stored scene has its meshes as ids already
    const out = new Map(flattenScene({ ...s, meshes: {} } as SceneDoc))
    for (const [id, ref] of Object.entries(s.meshes)) if (typeof ref === 'string') out.set(`mesh|${id}`, ref)
    new SharedRecords(doc, SCENE_RECORDS, {}).write(null, out)
  },
  read(doc) {
    const records = new Map(doc.getMap(SCENE_RECORDS).entries())
    return records.size ? { raw: { ...storedOf(records), cursor: [0, 0, 0] }, schema: SCENE_PAYLOAD_SCHEMA } : null
  },
  files: meshRefsOf,
  local: (_documentId, id) => meshFile(id),
}
