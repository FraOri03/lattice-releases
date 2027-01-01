import type { PhotoCameraElement, PhotoElement, PhotoLightElement, PhotoPersonElement, PhotoPropElement, PhotoRoom, PhotoShot } from '@/types/photo'
import {
  baseObject,
  defaultCamera,
  defaultLight,
  defaultMaterial,
  descendantsOf,
  emptyScene,
  meshObject,
  newId,
  purgeOrphans,
  type LightData,
  type LightKind,
  type MaterialData,
  type MeshData,
  type SceneDoc,
  type SceneObject,
  type Vec3,
} from '@/lib/studio3d/model'
import { cube, cylinder, uvSphere } from '@/lib/studio3d/mesh/primitives'
import { geometry } from '@/lib/studio3d/mesh/attributes'
import { lookAtRotation } from '@/lib/studio3d/transform'
import { commit } from '@/lib/studio3d/editor'
import { liveScene } from '@/lib/studio3d/liveScenes'
import { createSceneDocument, migrateProjectScene, readSceneDocument, writeSceneDocument } from '@/lib/studio3d/sceneDocument'

/**
 * Photo Studio → 3D Studio (owner, 2026-11-21: "in photostudio si può ora
 * implementare la modalità invia al 3d studio").
 *
 * The plan is a top-down blueprint in centimetres, the room centred on the
 * origin, 0° pointing up the page; the 3D scene is in metres, Y up. The page's
 * x is the scene's X and the page's y its Z, so the 3D Studio's top view shows
 * the set the way the plan does. Every element becomes what it stands for —
 * the floor of the room, a box the footprint and height of each prop, a
 * figure the height of each person, a light of the kind each fixture is
 * (spot, area, sun, point) aimed where it is aimed, a camera with its lens —
 * under one empty named after the shot, so the set is one thing in the
 * outliner. Sending the same shot again replaces that group: the plan is where
 * the set is drawn, and the 3D Studio where it is looked at and built on.
 *
 * Heights the plan does not hold (a table's, a wall's) come from what the prop
 * is, from a table of usual sizes; anything unknown is a box as tall as it is
 * wide, up to a metre.
 */

export interface SetWords {
  set: (shot: string) => string
  floor: string
  body: string
  head: string
}

const CM = 0.01

/** Usual heights, cm, by what a prop's type or name says it is. */
const HEIGHTS: readonly [RegExp, number | 'room'][] = [
  [/wall|muro|parete/i, 'room'],
  [/cyc|backdrop|fondale|seamless|paper|carta/i, 'room'],
  [/green|blue|chroma|screen|telo/i, 250],
  [/door|porta/i, 210],
  [/window|finestra/i, 140],
  [/flag|bandier|v-?flat|reflector|pannello|scrim|diffus/i, 200],
  [/c-?stand|stand|stativo|boom/i, 200],
  [/apple|cassett/i, 20],
  [/rug|carpet|tappeto|mat\b/i, 1],
  [/table|tavol|desk|scrivan/i, 75],
  [/stool|sgabell/i, 70],
  [/chair|sedia|poltron|armchair/i, 90],
  [/sofa|divan|couch/i, 85],
  [/bed|letto/i, 55],
  [/shelf|scaffal|librer|cabinet|armadi/i, 180],
  [/tree|albero/i, 450],
  [/bush|cespugl|plant|pianta/i, 120],
  [/car|auto/i, 150],
  [/van|truck|furgon|camion/i, 250],
  [/bike|moto|bici/i, 110],
]

function propHeight(el: PhotoPropElement, footprint: { w: number; d: number }, room: PhotoRoom): number {
  const name = `${el.propType} ${el.name} ${el.category ?? ''}`
  for (const [test, h] of HEIGHTS) if (test.test(name)) return h === 'room' ? room.height : h
  return Math.max(10, Math.min(100, Math.max(footprint.w, footprint.d)))
}

/** A box `w × h × d` metres, standing on the origin. */
function box(w: number, h: number, d: number): MeshData {
  const unit = cube(1)
  const positions = unit.positions.slice()
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] *= w
    positions[i + 1] = (positions[i + 1] + 0.5) * h
    positions[i + 2] *= d
  }
  return { ...unit, positions }
}

/** The floor: one quad `w × d` metres facing up. */
function floor(w: number, d: number): MeshData {
  const x = w / 2
  const z = d / 2
  return geometry([-x, 0, -z, -x, 0, z, x, 0, z, x, 0, -z], [[0, 1, 2, 3]])
}

/** A mesh moved so it stands on the origin (`lift` metres up). */
function lifted(mesh: MeshData, lift: number): MeshData {
  const positions = mesh.positions.slice()
  for (let i = 1; i < positions.length; i += 3) positions[i] += lift
  return { ...mesh, positions }
}

/** Colour temperature (K) to an sRGB hex, Tanner Helland's fit. */
export function kelvinToHex(kelvin: number): string {
  const t = Math.min(40000, Math.max(1000, kelvin)) / 100
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592)
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492)
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307
  const hex = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

/** The plan's facing (degrees, 0 = up the page) as a 3D direction, with a tilt above the floor. */
function facing(rotation: number, tilt = 0): Vec3 {
  const r = (rotation * Math.PI) / 180
  const t = (tilt * Math.PI) / 180
  return [Math.sin(r) * Math.cos(t), Math.sin(t), -Math.cos(r) * Math.cos(t)]
}

const at = (el: { x: number; y: number }, height: number): Vec3 => [el.x * CM, height * CM, el.y * CM]

const SENSOR_CROP: Record<PhotoCameraElement['sensor'], number> = { 'Full Frame': 1, 'APS-C': 1.5, 'Super 35': 1.43, 'Medium Format': 0.79 }

function lightKind(type: PhotoLightElement['lightType']): LightKind {
  switch (type) {
    case 'softbox':
    case 'stripbox':
    case 'led_panel':
    case 'tube_light':
    case 'bounce':
      return 'area'
    case 'sun':
    case 'moon':
      return 'sun'
    case 'practical':
      return 'point'
    default:
      return 'spot'
  }
}

/** Where a subject's face is, to aim at: a person's eyes, anything else a metre up. */
function aimHeight(el: PhotoElement | undefined): number {
  if (!el) return 100
  if (el.type === 'person') return (el as PhotoPersonElement).personHeight * 0.92
  return 100
}

function lightData(el: PhotoLightElement): LightData {
  const kind = lightKind(el.lightType)
  const power = Math.max(0, Math.min(100, el.intensity)) / 100
  const width = Math.max(0.2, (el.width ?? 60) * Math.abs(el.scaleX || 1) * CM)
  const height = el.lightType === 'stripbox' ? Math.max(1.2, width * 3) : el.lightType === 'tube_light' ? 1.2 : width
  return {
    ...defaultLight(kind),
    color: kelvinToHex(el.colorTemperature || 5600),
    intensity: kind === 'spot' ? 40 + power * 360 : kind === 'point' ? 20 + power * 180 : kind === 'area' ? 2 + power * 18 : 0.5 + power * 4,
    angle: Math.max(5, Math.min(170, el.beamAngle || 45)),
    width,
    height,
  }
}

export interface SentSet {
  doc: SceneDoc
  rootId: string
  cameraId: string | null
  count: number
}

/** The shot's set as objects of `base`, under one empty; a group of the same name sent before is replaced. */
export function photoSetToScene(base: SceneDoc, shot: PhotoShot, room: PhotoRoom, words: SetWords): SentSet {
  const name = words.set(shot.name || String(shot.number))
  // the set sent before, and everything under it, goes: the plan is the set's source
  const previous = Object.values(base.objects).filter((o) => o.parentId === null && o.type === 'empty' && o.name === name).map((o) => o.id)
  const gone = new Set(previous.flatMap((id) => [id, ...descendantsOf(base, id)]))
  const objects: Record<string, SceneObject> = Object.fromEntries(Object.entries(base.objects).filter(([id]) => !gone.has(id)))
  const order = base.order.filter((id) => !gone.has(id))
  const meshes: Record<string, MeshData> = { ...base.meshes }
  const materials: Record<string, MaterialData> = { ...base.materials }

  const rootId = newId('obj')
  objects[rootId] = { ...baseObject(rootId, name), type: 'empty', display: 'axes', size: 0.5 }
  order.push(rootId)
  const add = (object: SceneObject) => {
    objects[object.id] = { ...object, parentId: object.parentId ?? rootId }
    order.push(object.id)
  }
  const solid = (label: string, mesh: MeshData, color: string, position: Vec3, rotationY: number, parentId: string | null = null, hidden = false, locked = false) => {
    const id = newId('obj')
    const meshId = newId('mesh')
    const materialId = newId('mat')
    meshes[meshId] = mesh
    materials[materialId] = defaultMaterial(materialId, label, /^#[0-9a-f]{6}$/i.test(color) ? color : '#b9b4ad')
    add({ ...meshObject(id, label, meshId, materialId, position), rotation: [0, rotationY, 0], hidden, locked, parentId: parentId ?? rootId })
    return id
  }

  // the room's floor, so the set stands on something and its lights land somewhere
  solid(words.floor, floor(room.width * CM, room.depth * CM), '#8c8c90', [0, 0, 0], 0, null, false, true)

  const byId = new Map(shot.elements.map((e) => [e.id, e]))
  let cameraId: string | null = null
  let count = 0
  const sorted = [...shot.elements].sort((a, b) => a.zIndex - b.zIndex)
  for (const el of sorted) {
    count++
    const turn = -el.rotation
    const footprint = { w: Math.max(5, (el.width ?? 60) * Math.abs(el.scaleX || 1)), d: Math.max(5, (el.height ?? 60) * Math.abs(el.scaleY || 1)) }
    const lift = el.elevation ?? 0
    if (el.type === 'camera') {
      const cam = el as PhotoCameraElement
      const position = at(cam, cam.cameraHeight || 150)
      const dir = facing(cam.rotation + (cam.pan || 0), cam.tilt || 0)
      const reach = Math.max(1, (cam.targetDistance || 300) * CM)
      const target: Vec3 = [position[0] + dir[0] * reach, position[1] + dir[1] * reach, position[2] + dir[2] * reach]
      const rotation = lookAtRotation(position, target)
      const id = newId('obj')
      const lens = Math.max(8, Math.min(800, (cam.focalLength || 50) * (SENSOR_CROP[cam.sensor] ?? 1)))
      add({ ...baseObject(id, cam.name, position), rotation: [rotation[0], rotation[1], rotation[2] + (cam.roll || 0)], hidden: cam.hidden, locked: cam.locked, type: 'camera', camera: { ...defaultCamera(), lens }, parentId: rootId })
      cameraId ??= id
      continue
    }
    if (el.type === 'light') {
      const light = el as PhotoLightElement
      const position = at(light, light.lightHeight || 200)
      const aimed = light.targetId ? byId.get(light.targetId) : undefined
      let target: Vec3
      if (aimed) target = at(aimed, aimHeight(aimed))
      else if (typeof light.targetX === 'number' && typeof light.targetY === 'number') target = at({ x: light.targetX, y: light.targetY }, 100)
      else {
        const dir = facing(light.rotation, -(light.tilt ?? 20))
        target = [position[0] + dir[0] * 3, position[1] + dir[1] * 3, position[2] + dir[2] * 3]
      }
      const id = newId('obj')
      add({ ...baseObject(id, light.name, position), rotation: lookAtRotation(position, target), hidden: light.hidden, locked: light.locked, type: 'light', light: lightData(light), parentId: rootId })
      continue
    }
    if (el.type === 'person') {
      const person = el as PhotoPersonElement
      const tall = (person.personHeight || 175) * (person.pose === 'sitting' ? 0.55 : person.pose === 'kneeling' ? 0.7 : 1)
      const groupId = newId('obj')
      add({ ...baseObject(groupId, person.name, at(person, lift)), rotation: [0, -(person.lookAngle ?? person.rotation), 0], hidden: person.hidden, locked: person.locked, type: 'empty', display: 'cube', size: 0.15, parentId: rootId })
      const radius = Math.min(0.3, Math.max(0.15, (footprint.w * CM) / 2.4))
      const head = Math.max(0.09, tall * CM * 0.065)
      const bodyHeight = Math.max(0.3, tall * CM - head * 2)
      solid(words.body, lifted(cylinder(24, radius, bodyHeight), bodyHeight / 2), person.color, [0, 0, 0], 0, groupId, person.hidden, person.locked)
      solid(words.head, lifted(uvSphere(20, 12, head), bodyHeight + head), person.color, [0, 0, 0], 0, groupId, person.hidden, person.locked)
      continue
    }
    const prop = el as PhotoPropElement
    const height = propHeight(prop, footprint, room)
    solid(prop.name, box(footprint.w * CM, Math.max(1, height) * CM, footprint.d * CM), prop.color, at(prop, lift), turn, null, prop.hidden, prop.locked)
  }

  const doc: SceneDoc = purgeOrphans({
    ...base,
    objects,
    order,
    meshes,
    materials,
    activeCameraId: cameraId ?? (base.activeCameraId && objects[base.activeCameraId] ? base.activeCameraId : null),
  })
  return { doc, rootId, cameraId, count }
}

/**
 * Send a shot to one of the project's scenes (28.16.2: a project has several,
 * each a document) — `sceneId`, or, when none is named, the scene the first
 * studio kept for the project, or a new empty one titled `newTitle`. A scene
 * open in the studio takes the set through its store, as one undo step; any
 * other is read, changed and written. Returns the set and the scene it went to.
 */
export async function sendShotTo3d(
  projectId: string,
  sceneId: string | null,
  shot: PhotoShot,
  room: PhotoRoom,
  words: SetWords,
  newTitle: string,
): Promise<(SentSet & { sceneId: string }) | null> {
  const open = sceneId ? liveScene(sceneId) : undefined
  if (sceneId && open) {
    let sent: SentSet | null = null
    commit(open.store, 'send from photo studio', (state) => {
      sent = photoSetToScene(state.doc, shot, room, words)
      return { doc: sent.doc }
    })
    return sent ? { ...(sent as SentSet), sceneId } : null
  }
  if (sceneId) {
    const read = await readSceneDocument(sceneId)
    if (!read.ok) return null
    const sent = photoSetToScene(read.doc, shot, room, words)
    await writeSceneDocument(sceneId, sent.doc)
    return { ...sent, sceneId }
  }
  const migrated = await migrateProjectScene(projectId, newTitle)
  if (migrated) return sendShotTo3d(projectId, migrated, shot, room, words, newTitle)
  const sent = photoSetToScene(emptyScene(), shot, room, words)
  const meta = await createSceneDocument(projectId, newTitle, sent.doc)
  return { ...sent, sceneId: meta.id }
}
