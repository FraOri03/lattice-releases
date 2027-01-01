import * as THREE from 'three'
import { useStore } from '@/store/useStore'
import { commit, type StudioStore } from '@/lib/studio3d/editor'
import { defaultMaterial, newId, patchMaterial, type MaterialData, type MeshObject, type SceneDoc } from '@/lib/studio3d/model'
import { convertPrimitives, type ImportedPrimitive } from '@/lib/studio3d/mesh/convert'
import { loadModel, releaseObject } from './viewport/modelLoader'

/**
 * *Object › Convert to mesh* (28.16.6, #732): a model linked from the
 * project's assets becomes an editable mesh, in one undo step, keeping what
 * it looked like — its UVs, a slot per material, sharp edges where its
 * normals broke and seams where its UVs did (`lib/studio3d/mesh/convert.ts`
 * does the geometry), and each material's colour, metal, roughness,
 * emission, opacity and base-colour image. An image a GLB carries inside it
 * is saved to the project as an image asset, so the material can name it.
 *
 * Animation, skinning and morph targets are out of scope: a model that has
 * any is refused, and the person is told why.
 */

export type ConvertOutcome =
  | { ok: true; triangles: number; slots: number; ms: number }
  | { ok: false; reason: 'notModel' | 'animated' | 'empty' | 'failed' | 'readOnly' }

export async function convertModelObject(store: StudioStore, objectId: string, projectId: string): Promise<ConvertOutcome> {
  const started = performance.now()
  const state = store.getState()
  if (state.readOnly) return { ok: false, reason: 'readOnly' }
  const object = state.doc.objects[objectId]
  if (object?.type !== 'model') return { ok: false, reason: 'notModel' }
  const asset = useStore.getState().assets[object.assetId]
  let root: THREE.Object3D
  try {
    root = await loadModel(object.assetId)
  } catch {
    return { ok: false, reason: 'failed' }
  }
  try {
    if (isAnimated(root)) return { ok: false, reason: 'animated' }
    const read = readModel(root, gltfConvention((asset?.ext ?? '').toLowerCase()))
    if (!read.primitives.length) return { ok: false, reason: 'empty' }
    const { mesh } = convertPrimitives(read.primitives)
    if (!mesh.faces.length) return { ok: false, reason: 'empty' }
    // the materials, each a material of the scene; images inside the file become project images
    const materials: MaterialData[] = []
    for (const [k, source] of read.materials.entries()) materials.push(await toMaterial(source, `${object.name} ${k + 1}`, projectId))
    const meshId = newId('mesh')
    const done = commit(store, 'convert to mesh', (s) => {
      const current = s.doc.objects[objectId]
      if (current?.type !== 'model') return null
      const replacement: MeshObject = {
        id: current.id,
        name: current.name,
        parentId: current.parentId,
        position: current.position,
        rotation: current.rotation,
        scale: current.scale,
        hidden: current.hidden,
        locked: current.locked,
        type: 'mesh',
        meshId,
        // a model's override, when it had one, wears every slot as it did
        slots: materials.length ? materials.map((m) => current.materialId ?? m.id) : [current.materialId],
        modifiers: [],
        // smooth, broken at the sharp edges the model's normals had: how it was shaded
        smooth: true,
        castShadow: current.castShadow,
        receiveShadow: current.receiveShadow,
      }
      const doc: SceneDoc = {
        ...s.doc,
        meshes: { ...s.doc.meshes, [meshId]: mesh },
        materials: { ...s.doc.materials, ...Object.fromEntries(materials.map((m) => [m.id, m])) },
        objects: { ...s.doc.objects, [objectId]: replacement },
      }
      return { doc, selection: { ids: [objectId], active: objectId } }
    })
    if (!done) return { ok: false, reason: 'failed' }
    return { ok: true, triangles: mesh.faces.length, slots: Math.max(1, materials.length), ms: performance.now() - started }
  } finally {
    releaseObject(root)
  }
}

/** glTF's UVs run down the image (its textures are not flipped on upload); the studio's run up, as OBJ's do. */
function gltfConvention(ext: string): boolean {
  return ext === 'glb' || ext === 'gltf'
}

export function isAnimated(root: THREE.Object3D): boolean {
  if ((root.userData.animations as number | undefined) ?? 0) return true
  let moving = false
  root.traverse((child) => {
    if (child instanceof THREE.SkinnedMesh) moving = true
    if (child instanceof THREE.Mesh && Object.keys(child.geometry.morphAttributes ?? {}).length) moving = true
  })
  return moving
}

/**
 * Every mesh under the model root as primitives in the root's space, one per
 * material group; and the materials, in the order first met (the slots).
 */
export function readModel(root: THREE.Object3D, flipV: boolean): { primitives: ImportedPrimitive[]; materials: THREE.Material[] } {
  root.updateMatrixWorld(true)
  const toRoot = root.matrixWorld.clone().invert()
  const materials: THREE.Material[] = []
  const slotOf = (material: THREE.Material) => {
    let at = materials.indexOf(material)
    if (at < 0) {
      materials.push(material)
      at = materials.length - 1
    }
    return at
  }
  const primitives: ImportedPrimitive[] = []
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || child instanceof THREE.SkinnedMesh) return
    const geometry = child.geometry as THREE.BufferGeometry
    const position = geometry.getAttribute('position')
    if (!position) return
    const matrix = toRoot.clone().multiply(child.matrixWorld)
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix)
    const flips = matrix.determinant() < 0
    const count = position.count
    const positions = new Float32Array(count * 3)
    const v = new THREE.Vector3()
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(matrix)
      positions[i * 3] = v.x
      positions[i * 3 + 1] = v.y
      positions[i * 3 + 2] = v.z
    }
    const normalAttribute = geometry.getAttribute('normal')
    let normals: Float32Array | undefined
    if (normalAttribute) {
      normals = new Float32Array(count * 3)
      for (let i = 0; i < count; i++) {
        v.fromBufferAttribute(normalAttribute, i).applyMatrix3(normalMatrix).normalize()
        normals[i * 3] = v.x
        normals[i * 3 + 1] = v.y
        normals[i * 3 + 2] = v.z
      }
    }
    const uvAttribute = geometry.getAttribute('uv')
    let uvs: Float32Array | undefined
    if (uvAttribute) {
      uvs = new Float32Array(count * 2)
      for (let i = 0; i < count; i++) {
        uvs[i * 2] = uvAttribute.getX(i)
        uvs[i * 2 + 1] = flipV ? 1 - uvAttribute.getY(i) : uvAttribute.getY(i)
      }
    }
    const index = geometry.getIndex()
    const all = index ? Array.from(index.array) : Array.from({ length: count }, (_, i) => i)
    // a mirrored node's triangles turn over, so they face out
    if (flips) for (let t = 0; t + 2 < all.length; t += 3) [all[t + 1], all[t + 2]] = [all[t + 2], all[t + 1]]
    const list = Array.isArray(child.material) ? child.material : [child.material]
    const groups = geometry.groups.length && Array.isArray(child.material) ? geometry.groups : [{ start: 0, count: all.length, materialIndex: 0 }]
    for (const group of groups) {
      const material = list[group.materialIndex ?? 0] ?? list[0]
      primitives.push({ positions, normals, uvs, indices: all.slice(group.start, group.start + group.count), slot: slotOf(material) })
    }
  })
  return { primitives, materials }
}

/** A three material as one of the scene's, its base-colour image saved to the project. */
async function toMaterial(source: THREE.Material, fallbackName: string, projectId: string): Promise<MaterialData> {
  const id = newId('mat')
  const m = source as Partial<THREE.MeshPhysicalMaterial>
  const hex = (c: THREE.Color | undefined, fallback: string) => (c instanceof THREE.Color ? `#${c.getHexString()}` : fallback)
  const base = defaultMaterial(id, source.name || fallbackName)
  const textureAssetId = m.map ? await saveImage(m.map, `${source.name || fallbackName}.png`, projectId) : null
  return patchMaterial(base, {
    color: hex(m.color, base.color),
    metalness: typeof m.metalness === 'number' ? m.metalness : base.metalness,
    roughness: typeof m.roughness === 'number' ? m.roughness : base.roughness,
    emissive: hex(m.emissive, base.emissive),
    emissiveStrength: m.emissive && (m.emissive.r || m.emissive.g || m.emissive.b) ? m.emissiveIntensity ?? 1 : 0,
    opacity: source.transparent ? source.opacity : 1,
    transmission: typeof m.transmission === 'number' ? m.transmission : 0,
    ior: typeof m.ior === 'number' ? m.ior : base.ior,
    clearcoat: typeof m.clearcoat === 'number' ? m.clearcoat : 0,
    doubleSided: source.side === THREE.DoubleSide,
    textureAssetId,
    textureScale: 1,
  })
}

/** An image a model carries, as a PNG asset of the project; null when it cannot be read. */
async function saveImage(texture: THREE.Texture, name: string, projectId: string): Promise<string | null> {
  const image = texture.image as CanvasImageSource & { width?: number; height?: number } | undefined
  if (!image || !image.width || !image.height) return null
  try {
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')
    if (!context) return null
    context.drawImage(image, 0, 0)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) return null
    const { importFile } = await import('@/lib/import/ImportService')
    const outcome = await importFile(new File([blob], name.replace(/[\\/:*?"<>|]+/g, '-'), { type: 'image/png' }))
    if (outcome.kind !== 'asset') return null
    if (outcome.asset.projectId !== projectId) useStore.getState().patchAsset(outcome.asset.id, { projectId })
    return outcome.asset.id
  } catch {
    return null
  }
}
