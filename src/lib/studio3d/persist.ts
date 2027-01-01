import { storage } from '@/lib/storage/StorageProvider'
import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'
import {
  baseObject,
  defaultCamera,
  defaultLight,
  defaultMaterial,
  defaultOutput,
  defaultWorld,
  emptyScene,
  meshObject,
  newId,
  patchMaterial,
  type CameraData,
  type LightData,
  type MaterialData,
  type MeshData,
  type Modifier,
  type SceneDoc,
  type SceneObject,
  type Vec3,
} from './model'
import { cube, cylinder, uvSphere } from './mesh/primitives'
import { withAttributes } from './mesh/attributes'
import { flatOf, graphFromPbr, reduceToPbr } from './material/pbr'
import { outputNode } from './material/graph'
import { normalizeGraph } from './material/repair'
import { lookAtRotation } from './transform'

/**
 * Where a project's 3D scene lives: the vault's IndexedDB document store,
 * beside the rich-text bodies — scoped to the signed-in account like the rest
 * of the vault, and big enough for meshes (localStorage, where the first
 * studio kept its list of primitives, is not).
 *
 * Reading is forgiving on purpose. The scene is the person's work; a field a
 * later version added, a number that came back as a string, an object that
 * points at a mesh that is gone — each is repaired or dropped, one at a time,
 * rather than refusing the whole scene.
 */

export const sceneKey = (projectId: string) => `studio3d:${projectId}`
export const legacyKey = (projectId: string) => vaultKey(`lattice-forge-studio3d-v1:${projectId}`)

export interface StarterNames {
  cube: string
  light: string
  camera: string
  material: string
}

export type LoadedScene = { doc: SceneDoc; source: 'saved' | 'migrated' | 'new' }

export async function loadScene(projectId: string, names: StarterNames): Promise<LoadedScene> {
  try {
    const stored = await storage.getDocument(sceneKey(projectId))
    const doc = stored === undefined ? null : normalizeScene(stored)
    if (doc) return { doc, source: 'saved' }
  } catch {
    // no IndexedDB here (a private window, a blocked origin): fall through to what can be read
  }
  const legacy = readLegacy(projectId)
  if (legacy) return { doc: legacy, source: 'migrated' }
  return { doc: starterScene(names), source: 'new' }
}

export async function saveScene(projectId: string, doc: SceneDoc): Promise<boolean> {
  try {
    await storage.putDocument(sceneKey(projectId), doc)
    return true
  } catch {
    return false
  }
}

/** A cube on the floor, a light above it, a camera looking at it. */
export function starterScene(names: StarterNames): SceneDoc {
  const doc = emptyScene()
  const cubeId = newId('obj')
  const meshId = newId('mesh')
  const materialId = newId('mat')
  const lightId = newId('obj')
  const cameraId = newId('obj')
  const cubeObject = meshObject(cubeId, names.cube, meshId, materialId, [0, 1, 0])
  const light: SceneObject = {
    ...baseObject(lightId, names.light, [4, 6, 3]),
    rotation: lookAtRotation([4, 6, 3], [0, 0.5, 0]),
    type: 'light',
    light: { ...defaultLight('spot'), intensity: 220, angle: 55, blend: 0.4 },
  }
  const camera: SceneObject = {
    ...baseObject(cameraId, names.camera, [7.4, 5.2, 7.4]),
    rotation: lookAtRotation([7.4, 5.2, 7.4], [0, 0.8, 0]),
    type: 'camera',
    camera: defaultCamera(),
  }
  return {
    ...doc,
    objects: { [cubeId]: cubeObject, [lightId]: light, [cameraId]: camera },
    order: [cubeId, lightId, cameraId],
    meshes: { [meshId]: cube(2) },
    materials: { [materialId]: defaultMaterial(materialId, names.material) },
    activeCameraId: cameraId,
  }
}

/* ---------------- the first studio's scenes ---------------- */

interface LegacyObject {
  id?: unknown
  name?: unknown
  kind?: unknown
  assetId?: unknown
  position?: unknown
  rotation?: unknown
  scale?: unknown
  color?: unknown
  roughness?: unknown
  metalness?: unknown
}

/** The 28.x studio stored a list of boxes, spheres, cylinders and GLB models per project. */
export function readLegacy(projectId: string): SceneDoc | null {
  let raw: unknown
  try {
    raw = JSON.parse(vaultLocal.getItem(legacyKey(projectId)) ?? 'null')
  } catch {
    return null
  }
  if (!Array.isArray(raw) || !raw.length) return null
  return migrateLegacy(raw as LegacyObject[])
}

export function migrateLegacy(items: LegacyObject[]): SceneDoc {
  const doc = emptyScene()
  for (const item of items) {
    const id = typeof item.id === 'string' && item.id ? `obj_${item.id.slice(0, 12)}` : newId('obj')
    const name = typeof item.name === 'string' && item.name ? item.name : 'Object'
    const transform = {
      position: vec(item.position, [0, 0, 0]),
      rotation: vec(item.rotation, [0, 0, 0]),
      scale: vec(item.scale, [1, 1, 1]),
    }
    if (item.kind === 'model' && typeof item.assetId === 'string') {
      doc.objects[id] = { ...baseObject(id, name), ...transform, type: 'model', assetId: item.assetId, materialId: null, castShadow: true, receiveShadow: true }
      doc.order.push(id)
      continue
    }
    // the old shapes were one unit across
    const mesh = item.kind === 'sphere' ? uvSphere(32, 16, 0.5) : item.kind === 'cylinder' ? cylinder(32, 0.5, 1) : cube(1)
    const meshId = newId('mesh')
    const materialId = newId('mat')
    doc.meshes[meshId] = mesh
    doc.materials[materialId] = patchMaterial(defaultMaterial(materialId, name), {
      color: color(item.color, '#b77a48'),
      roughness: num(item.roughness, 0.55, 0, 1),
      metalness: num(item.metalness, 0, 0, 1),
    })
    doc.objects[id] = { ...meshObject(id, name, meshId, materialId), ...transform, smooth: item.kind !== 'box' }
    doc.order.push(id)
  }
  return doc
}

/* ---------------- normalisation ---------------- */

function num(value: unknown, fallback: number, min = -Infinity, max = Infinity): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function str(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback
}

function color(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback
}

function vec(value: unknown, fallback: Vec3): Vec3 {
  if (!Array.isArray(value) || value.length !== 3) return fallback
  return [num(value[0], fallback[0]), num(value[1], fallback[1]), num(value[2], fallback[2])]
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

export function normalizeMesh(value: unknown): MeshData | null {
  const raw = record(value)
  if (!Array.isArray(raw.positions) || raw.positions.length % 3 !== 0) return null
  const positions = raw.positions.map((p) => num(p, 0))
  const count = positions.length / 3
  const valid = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < count
  const faces = (Array.isArray(raw.faces) ? raw.faces : [])
    .filter((face): face is unknown[] => Array.isArray(face) && face.length >= 3 && face.every(valid))
    .map((face) => face as number[])
  const edges = (Array.isArray(raw.edges) ? raw.edges : [])
    .filter((edge): edge is [number, number] => Array.isArray(edge) && edge.length === 2 && valid(edge[0]) && valid(edge[1]) && edge[0] !== edge[1])
    .map(([a, b]) => [a, b] as [number, number])
  // v3's attributes travel with the faces they belong to: a face dropped above takes its own along
  const kept = (Array.isArray(raw.faces) ? raw.faces : []).map((face, f) => (Array.isArray(face) && face.length >= 3 && face.every(valid) ? f : -1)).filter((f) => f >= 0)
  const column = <T,>(value: unknown): T[] | undefined => (Array.isArray(value) ? kept.map((f) => value[f] as T) : undefined)
  const uvs = column<unknown>(raw.uvs)
  const faceMaterials = column<unknown>(raw.faceMaterials)
  const edgeFlags = column<unknown>(raw.edgeFlags)
  // a v2 mesh has none: its box-projected UVs are baked once, every face in slot 0, no flags — it looks as it did
  return withAttributes({
    positions,
    faces,
    edges,
    uvs: uvs?.map((uv) => (Array.isArray(uv) ? uv.map((n) => num(n, NaN)) : [])),
    faceMaterials: faceMaterials?.map((slot) => Math.round(num(slot, 0, 0, 255))),
    edgeFlags: edgeFlags?.map((flags) => (Array.isArray(flags) ? flags.map((n) => Math.round(num(n, 0, 0, 3))) : [])),
  })
}

/**
 * A stored material, repaired. Its graph is the material: a stored one is
 * repaired (`normalizeGraph`: a bad node or link is dropped, never the whole
 * material) and its flat fields recomputed from it. A material saved before
 * graphs (28.16.11), or whose graph lost its output in the repair, becomes
 * the equivalent graph of its flat fields (`graphFromPbr`).
 */
export function normalizeMaterial(id: string, value: unknown): MaterialData {
  const raw = record(value)
  const flat = normalizeFlatMaterial(id, raw)
  const graph = normalizeGraph(raw.graph)
  if (!graph || !outputNode(graph)) return { ...flat, graph: graphFromPbr(flat) }
  return { ...flat, graph, ...flatOf(reduceToPbr(graph)) }
}

function normalizeFlatMaterial(id: string, raw: Record<string, unknown>): Omit<MaterialData, 'graph'> {
  const { graph: _graph, ...base } = defaultMaterial(id, str(raw.name, 'Material'))
  return {
    ...base,
    color: color(raw.color, base.color),
    metalness: num(raw.metalness, base.metalness, 0, 1),
    roughness: num(raw.roughness, base.roughness, 0, 1),
    emissive: color(raw.emissive, base.emissive),
    emissiveStrength: num(raw.emissiveStrength, base.emissiveStrength, 0, 1000),
    opacity: num(raw.opacity, base.opacity, 0, 1),
    transmission: num(raw.transmission, base.transmission, 0, 1),
    ior: num(raw.ior, base.ior, 1, 3),
    clearcoat: num(raw.clearcoat, base.clearcoat, 0, 1),
    textureAssetId: typeof raw.textureAssetId === 'string' && raw.textureAssetId ? raw.textureAssetId : null,
    textureScale: num(raw.textureScale, base.textureScale, 0.001, 1000),
    doubleSided: bool(raw.doubleSided, base.doubleSided),
  }
}

function normalizeModifier(value: unknown): Modifier | null {
  const raw = record(value)
  const id = str(raw.id, newId('mod'))
  const enabled = bool(raw.enabled, true)
  switch (raw.type) {
    case 'subdivision':
      return { id, type: 'subdivision', enabled, levels: Math.round(num(raw.levels, 1, 0, 5)) }
    case 'mirror': {
      const axes = Array.isArray(raw.axes) ? raw.axes : []
      return { id, type: 'mirror', enabled, axes: [bool(axes[0], true), bool(axes[1], false), bool(axes[2], false)], merge: bool(raw.merge, true) }
    }
    case 'array':
      return { id, type: 'array', enabled, count: Math.round(num(raw.count, 2, 1, 1000)), relative: bool(raw.relative, true), offset: vec(raw.offset, [1, 0, 0]) }
    case 'solidify':
      return { id, type: 'solidify', enabled, thickness: num(raw.thickness, 0.05, -100, 100) }
    case 'bevel':
      return { id, type: 'bevel', enabled, width: num(raw.width, 0.05, 0, 1000), segments: Math.round(num(raw.segments, 2, 1, 64)), profile: num(raw.profile, 0.5, 0, 1), angle: num(raw.angle, 30, 0, 180) }
    default:
      return null
  }
}

function normalizeLight(value: unknown): LightData {
  const raw = record(value)
  const kind = raw.kind === 'spot' || raw.kind === 'sun' || raw.kind === 'area' ? raw.kind : 'point'
  const base = defaultLight(kind)
  return {
    kind,
    color: color(raw.color, base.color),
    intensity: num(raw.intensity, base.intensity, 0, 1e6),
    range: num(raw.range, base.range, 0, 1e5),
    angle: num(raw.angle, base.angle, 1, 179),
    blend: num(raw.blend, base.blend, 0, 1),
    width: num(raw.width, base.width, 0.001, 1000),
    height: num(raw.height, base.height, 0.001, 1000),
    castShadow: bool(raw.castShadow, base.castShadow),
  }
}

function normalizeCamera(value: unknown): CameraData {
  const raw = record(value)
  const base = defaultCamera()
  return {
    projection: raw.projection === 'orthographic' ? 'orthographic' : 'perspective',
    lens: num(raw.lens, base.lens, 1, 5000),
    orthoScale: num(raw.orthoScale, base.orthoScale, 0.001, 1e5),
    clipStart: num(raw.clipStart, base.clipStart, 1e-4, 1e5),
    clipEnd: num(raw.clipEnd, base.clipEnd, 1e-3, 1e7),
  }
}

/** A stored scene, repaired; null when it is not a scene at all. A v2 scene comes up as v3 (28.16.5). */
export function normalizeScene(value: unknown): SceneDoc | null {
  const raw = record(value)
  if (raw.version !== 2 && raw.version !== 3) return null
  const doc = emptyScene()
  for (const [id, mesh] of Object.entries(record(raw.meshes))) {
    const clean = normalizeMesh(mesh)
    if (clean) doc.meshes[id] = clean
  }
  for (const [id, material] of Object.entries(record(raw.materials))) doc.materials[id] = normalizeMaterial(id, material)
  const objects = record(raw.objects)
  for (const [id, value] of Object.entries(objects)) {
    const o = record(value)
    const base = {
      id,
      name: str(o.name, 'Object'),
      parentId: typeof o.parentId === 'string' && o.parentId !== id ? o.parentId : null,
      position: vec(o.position, [0, 0, 0]),
      rotation: vec(o.rotation, [0, 0, 0]),
      scale: vec(o.scale, [1, 1, 1]),
      hidden: bool(o.hidden, false),
      locked: bool(o.locked, false),
    }
    const known = (id: unknown): string | null => (typeof id === 'string' && doc.materials[id] ? id : null)
    const materialId = known(o.materialId)
    let object: SceneObject | null = null
    if (o.type === 'mesh' && typeof o.meshId === 'string' && doc.meshes[o.meshId]) {
      // v3: a slot list; a v2 object's one material is its first slot
      const slots = Array.isArray(o.slots) && o.slots.length ? o.slots.slice(0, 256).map(known) : [materialId]
      object = {
        ...base,
        type: 'mesh',
        meshId: o.meshId,
        slots,
        modifiers: (Array.isArray(o.modifiers) ? o.modifiers : []).map(normalizeModifier).filter((m): m is Modifier => !!m),
        smooth: bool(o.smooth, false),
        castShadow: bool(o.castShadow, true),
        receiveShadow: bool(o.receiveShadow, true),
      }
    } else if (o.type === 'light') {
      object = { ...base, type: 'light', light: normalizeLight(o.light) }
    } else if (o.type === 'camera') {
      object = { ...base, type: 'camera', camera: normalizeCamera(o.camera) }
    } else if (o.type === 'empty') {
      const display = o.display === 'cube' || o.display === 'sphere' ? o.display : 'axes'
      object = { ...base, type: 'empty', display, size: num(o.size, 1, 0.001, 1e4) }
    } else if (o.type === 'model' && typeof o.assetId === 'string') {
      object = { ...base, type: 'model', assetId: o.assetId, materialId, castShadow: bool(o.castShadow, true), receiveShadow: bool(o.receiveShadow, true) }
    }
    if (object) doc.objects[id] = object
  }
  // parents that are gone, and cycles, are cut
  for (const object of Object.values(doc.objects)) {
    if (object.parentId && !doc.objects[object.parentId]) object.parentId = null
  }
  for (const object of Object.values(doc.objects)) {
    const seen = new Set<string>([object.id])
    let parent = object.parentId
    while (parent) {
      if (seen.has(parent)) {
        object.parentId = null
        break
      }
      seen.add(parent)
      parent = doc.objects[parent]?.parentId ?? null
    }
  }
  const order = (Array.isArray(raw.order) ? raw.order : []).filter((id): id is string => typeof id === 'string' && !!doc.objects[id])
  const listed = new Set(order)
  for (const id of Object.keys(doc.objects)) if (!listed.has(id)) order.push(id)
  doc.order = [...new Set(order)]
  const world = record(raw.world)
  const w = defaultWorld()
  doc.world = {
    background: color(world.background, w.background),
    environment: bool(world.environment, w.environment),
    environmentStrength: num(world.environmentStrength, w.environmentStrength, 0, 10),
  }
  const output = record(raw.output)
  const o = defaultOutput()
  doc.output = {
    width: Math.round(num(output.width, o.width, 16, 16384)),
    height: Math.round(num(output.height, o.height, 16, 16384)),
  }
  doc.activeCameraId = typeof raw.activeCameraId === 'string' && doc.objects[raw.activeCameraId]?.type === 'camera' ? raw.activeCameraId : null
  doc.cursor = vec(raw.cursor, [0, 0, 0])
  return doc
}
