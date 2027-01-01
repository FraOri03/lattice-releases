/**
 * The 3D Studio's document (scene format v3 since 28.16.5; v2 scenes are read and migrated).
 *
 * A scene is plain JSON — no three.js objects, no class instances — so it can
 * be snapshotted for undo by reference, saved as it is into the vault's
 * IndexedDB, diffed by the viewport with `===`, and one day carried by Yjs.
 *
 * Shape, in the terms the editor uses:
 *
 * - **objects** are the things in the outliner. Each has a transform relative
 *   to its parent (`parentId`), and a type: an editable mesh, a light, a
 *   camera, an empty (a group / pivot), or a model linked from the project's
 *   assets (GLB, glTF, OBJ, STL), which is transformed but not edited.
 * - **meshes** are data-blocks an object points at, so a linked duplicate
 *   (two objects, one mesh) is a reference, not a copy. A mesh is polygonal:
 *   vertex positions and faces as loops of vertex indices (n-gons allowed),
 *   plus edges that belong to no face (what extruding a vertex makes).
 * - **materials** are data-blocks too, shared by any number of objects.
 *
 * The axis convention is three.js's and glTF's: Y is up, a face's front is the
 * side its loop runs counter-clockwise around.
 */

import { FLAT_PBR_KEYS, flatOf, graphFromPbr, reduceToPbr, writePbr, type FlatPbr } from './material/pbr'
import type { MaterialGraph } from './material/types'

export type Vec3 = [number, number, number]

export interface MeshData {
  /** x, y, z per vertex, flat. */
  positions: number[]
  /** Each face is a loop of vertex indices, counter-clockwise seen from outside. */
  faces: number[][]
  /** Edges no face uses (wire edges): each a pair of vertex indices. */
  edges: [number, number][]
  /**
   * Mesh format v3 (28.16.5): UVs per face corner — `uvs[f]` is u, v for each
   * corner of `faces[f]` — so a seam is two UVs at one vertex. See
   * `mesh/attributes.ts` for these three and the rules operations keep them by.
   */
  uvs: number[][]
  /** The slot each face uses: an index into its object's `slots`. */
  faceMaterials: number[]
  /** Flags (1 sharp, 2 seam) of the edge from each corner of a face to the next. */
  edgeFlags: number[][]
}

/**
 * A material: a node graph (`graph`, 28.16.11), plus the settings that are
 * the material's rather than its surface's (name, double-sided).
 *
 * The flat fields below, colour to texture scale, are the graph's PBR
 * reduction (`reduceToPbr`), recomputed whenever the graph changes
 * (`patchMaterial`). They are what the viewport and the exporters read until
 * the viewport compiles graphs (28.16.12); nothing should write them except
 * through `patchMaterial`, or they and the graph disagree.
 */
export interface MaterialData {
  id: string
  name: string
  /** The material itself. */
  graph: MaterialGraph
  color: string
  metalness: number
  roughness: number
  emissive: string
  emissiveStrength: number
  /** 0…1; below 1 the surface blends with what is behind it. */
  opacity: number
  /** Glass-like transmission, 0…1. */
  transmission: number
  ior: number
  clearcoat: number
  /** An image asset of the project, laid on the surface by box projection. */
  textureAssetId: string | null
  textureScale: number
  doubleSided: boolean
}

export type ModifierType = 'subdivision' | 'mirror' | 'array' | 'solidify' | 'bevel'

export type Modifier =
  | { id: string; type: 'subdivision'; enabled: boolean; levels: number }
  | { id: string; type: 'mirror'; enabled: boolean; axes: [boolean, boolean, boolean]; merge: boolean }
  | { id: string; type: 'array'; enabled: boolean; count: number; relative: boolean; offset: Vec3 }
  | { id: string; type: 'solidify'; enabled: boolean; thickness: number }
  /** 28.16.8: every edge sharper than `angle` degrees, bevelled. */
  | { id: string; type: 'bevel'; enabled: boolean; width: number; segments: number; profile: number; angle: number }

export type LightKind = 'point' | 'spot' | 'sun' | 'area'

export interface LightData {
  kind: LightKind
  color: string
  /** Intensity in the renderer's physical units (candela for point/spot, lux for sun, nits for area). */
  intensity: number
  /** 0 = no limit. Point and spot. */
  range: number
  /** Full cone angle in degrees. Spot. */
  angle: number
  /** 0…1, how soft the cone's edge is. Spot. */
  blend: number
  /** Metres. Area. */
  width: number
  height: number
  castShadow: boolean
}

export interface CameraData {
  projection: 'perspective' | 'orthographic'
  /** Focal length in millimetres on a 36 mm sensor. */
  lens: number
  /** Width of the view in scene units, orthographic. */
  orthoScale: number
  clipStart: number
  clipEnd: number
}

export type EmptyDisplay = 'axes' | 'cube' | 'sphere'

interface ObjectBase {
  id: string
  name: string
  parentId: string | null
  position: Vec3
  /** Euler XYZ, degrees. */
  rotation: Vec3
  scale: Vec3
  /** Hidden in the viewport (and so in renders). */
  hidden: boolean
  /** Not selectable in the viewport. */
  locked: boolean
}

export type MeshObject = ObjectBase & {
  type: 'mesh'
  meshId: string
  /**
   * The object's material slots (28.16.5): each face uses one by index
   * (`MeshData.faceMaterials`); an empty slot draws the default material.
   * Always at least one. Slots are the object's, not the mesh's, so two
   * objects sharing a mesh can wear different materials.
   */
  slots: (string | null)[]
  modifiers: Modifier[]
  smooth: boolean
  castShadow: boolean
  receiveShadow: boolean
}
export type LightObject = ObjectBase & { type: 'light'; light: LightData }
export type CameraObject = ObjectBase & { type: 'camera'; camera: CameraData }
export type EmptyObject = ObjectBase & { type: 'empty'; display: EmptyDisplay; size: number }
export type ModelObject = ObjectBase & {
  type: 'model'
  assetId: string
  /** When set, replaces every material the model came with. */
  materialId: string | null
  castShadow: boolean
  receiveShadow: boolean
}

export type SceneObject = MeshObject | LightObject | CameraObject | EmptyObject | ModelObject
export type ObjectType = SceneObject['type']

export interface WorldSettings {
  /** The colour behind everything. */
  background: string
  /** Light the scene with a soft studio environment as well as its lights. */
  environment: boolean
  environmentStrength: number
}

/**
 * The image the scene is framed for: what a camera's frustum and the camera
 * view's frame show. How the image is then rendered is not the studio's to
 * decide — the render engine plugs in on top of the scene, and adds its own
 * settings beside these.
 */
export interface OutputSettings {
  width: number
  height: number
}

export interface SceneDoc {
  /** 3 since 28.16.5: meshes carry UVs, slots and edge flags; mesh objects have slots. */
  version: 3
  objects: Record<string, SceneObject>
  /**
   * Every object id, in outliner order. Siblings are listed in the order they
   * appear here; a child is shown under its parent.
   */
  order: string[]
  meshes: Record<string, MeshData>
  materials: Record<string, MaterialData>
  world: WorldSettings
  output: OutputSettings
  activeCameraId: string | null
  /** The 3D cursor: where new objects appear, and a pivot. */
  cursor: Vec3
}

export const DEFAULT_COLOR = '#b9b4ad'

export function newId(prefix: string): string {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().slice(0, 12)
    : Math.random().toString(36).slice(2, 14)
  return `${prefix}_${random}`
}

export function defaultMaterial(id: string, name: string, color = DEFAULT_COLOR): MaterialData {
  const flat: FlatPbr = {
    color,
    metalness: 0,
    roughness: 0.5,
    emissive: '#000000',
    emissiveStrength: 0,
    opacity: 1,
    transmission: 0,
    ior: 1.45,
    clearcoat: 0,
    textureAssetId: null,
    textureScale: 1,
  }
  return { id, name, graph: graphFromPbr(flat), ...flat, doubleSided: false }
}

/**
 * A material with a patch applied: a new graph, flat PBR fields (written
 * into the graph's main PBR node, `writePbr`), and/or the material's own
 * settings. The flat fields then come back as the graph's reduction, so the
 * two never disagree. Returns the material itself when nothing changed.
 */
export function patchMaterial(material: MaterialData, patch: Partial<MaterialData>): MaterialData {
  let graph = patch.graph ?? material.graph
  const flat: Partial<FlatPbr> = {}
  for (const key of FLAT_PBR_KEYS) {
    if (key in patch && patch[key] !== undefined) (flat as Record<string, unknown>)[key] = patch[key]
  }
  if (Object.keys(flat).length) graph = writePbr(graph, flat)
  const name = patch.name ?? material.name
  const doubleSided = patch.doubleSided ?? material.doubleSided
  if (graph === material.graph && name === material.name && doubleSided === material.doubleSided) return material
  return { ...material, name, doubleSided, graph, ...flatOf(reduceToPbr(graph)) }
}

export function defaultLight(kind: LightKind): LightData {
  return {
    kind,
    color: '#ffffff',
    intensity: kind === 'sun' ? 3 : kind === 'area' ? 8 : 60,
    range: 0,
    angle: 45,
    blend: 0.25,
    width: 1,
    height: 1,
    castShadow: true,
  }
}

export function defaultCamera(): CameraData {
  return { projection: 'perspective', lens: 50, orthoScale: 6, clipStart: 0.05, clipEnd: 500 }
}

export function defaultWorld(): WorldSettings {
  return { background: '#3a3a3e', environment: true, environmentStrength: 1 }
}

export function defaultOutput(): OutputSettings {
  return { width: 1920, height: 1080 }
}

export function emptyScene(): SceneDoc {
  return {
    version: 3,
    objects: {},
    order: [],
    meshes: {},
    materials: {},
    world: defaultWorld(),
    output: defaultOutput(),
    activeCameraId: null,
    cursor: [0, 0, 0],
  }
}

export function baseObject(id: string, name: string, position: Vec3 = [0, 0, 0]): ObjectBase {
  return { id, name, parentId: null, position, rotation: [0, 0, 0], scale: [1, 1, 1], hidden: false, locked: false }
}

export function meshObject(id: string, name: string, meshId: string, materialId: string | null, position?: Vec3): MeshObject {
  return {
    ...baseObject(id, name, position),
    type: 'mesh',
    meshId,
    slots: [materialId],
    modifiers: [],
    smooth: false,
    castShadow: true,
    receiveShadow: true,
  }
}

/** Focal length (mm, 36 mm sensor) to vertical field of view (degrees) at an aspect. */
export function lensToFov(lens: number, aspect: number): number {
  const sensorHeight = 36 / Math.max(aspect, 1e-6)
  return (2 * Math.atan(sensorHeight / (2 * lens)) * 180) / Math.PI
}

/** Vertical field of view (degrees) at an aspect to focal length (mm, 36 mm sensor). */
export function fovToLens(fov: number, aspect: number): number {
  const sensorHeight = 36 / Math.max(aspect, 1e-6)
  return sensorHeight / (2 * Math.tan((fov * Math.PI) / 360))
}

export function childrenOf(doc: SceneDoc, parentId: string | null): string[] {
  return doc.order.filter((id) => doc.objects[id] && doc.objects[id].parentId === parentId)
}

/** Every descendant of an object, depth-first. */
export function descendantsOf(doc: SceneDoc, id: string): string[] {
  const out: string[] = []
  const visit = (parent: string) => {
    for (const child of childrenOf(doc, parent)) {
      out.push(child)
      visit(child)
    }
  }
  visit(id)
  return out
}

export function isAncestor(doc: SceneDoc, ancestor: string, id: string): boolean {
  let current = doc.objects[id]?.parentId ?? null
  const seen = new Set<string>()
  while (current && !seen.has(current)) {
    if (current === ancestor) return true
    seen.add(current)
    current = doc.objects[current]?.parentId ?? null
  }
  return false
}

/** Hidden itself or under a hidden parent. */
export function effectivelyHidden(doc: SceneDoc, id: string): boolean {
  let current: string | null = id
  const seen = new Set<string>()
  while (current && !seen.has(current)) {
    const object: SceneObject | undefined = doc.objects[current]
    if (!object) return false
    if (object.hidden) return true
    seen.add(current)
    current = object.parentId
  }
  return false
}

/** How many objects use a mesh. */
export function meshUsers(doc: SceneDoc, meshId: string): number {
  let count = 0
  for (const object of Object.values(doc.objects)) if (object.type === 'mesh' && object.meshId === meshId) count++
  return count
}

export function materialUsers(doc: SceneDoc, materialId: string): number {
  let count = 0
  for (const object of Object.values(doc.objects)) if (materialsOf(object).includes(materialId)) count++
  return count
}

/**
 * The materials an object wears, by slot: a mesh's slots, a model's override.
 * Empty for objects that wear none.
 */
export function materialsOf(object: SceneObject): (string | null)[] {
  if (object.type === 'mesh') return object.slots
  if (object.type === 'model') return [object.materialId]
  return []
}

/** The material of an object's first slot — what one-material views (a swatch, a list) show. */
export function firstMaterial(object: SceneObject): string | null {
  return materialsOf(object).find((id): id is string => !!id) ?? null
}

/** A name not taken by another object: "Cube", "Cube.001", "Cube.002"… */
export function freeName(taken: Iterable<string>, base: string): string {
  const names = new Set(taken)
  if (!names.has(base)) return base
  const stem = base.replace(/\.\d{3}$/, '')
  for (let n = 1; ; n++) {
    const candidate = `${stem}.${String(n).padStart(3, '0')}`
    if (!names.has(candidate)) return candidate
  }
}

export function objectNames(doc: SceneDoc): string[] {
  return Object.values(doc.objects).map((object) => object.name)
}

/** Drop data-blocks no object uses any more. */
export function purgeOrphans(doc: SceneDoc): SceneDoc {
  const usedMeshes = new Set<string>()
  const usedMaterials = new Set<string>()
  for (const object of Object.values(doc.objects)) {
    if (object.type === 'mesh') usedMeshes.add(object.meshId)
    for (const id of materialsOf(object)) if (id) usedMaterials.add(id)
  }
  const meshes = Object.keys(doc.meshes).every((id) => usedMeshes.has(id))
    ? doc.meshes
    : Object.fromEntries(Object.entries(doc.meshes).filter(([id]) => usedMeshes.has(id)))
  // materials are kept while unused: a material is something a person made and may assign again
  return meshes === doc.meshes ? doc : { ...doc, meshes }
}
