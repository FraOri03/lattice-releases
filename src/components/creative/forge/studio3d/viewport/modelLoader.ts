import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { getAssetUrl } from '@/lib/assets/AssetRegistry'
import { bundleUrls } from '@/lib/assets/AssetBundle'
import { useStore } from '@/store/useStore'

/**
 * Loading a project's 3D asset into the studio: GLB and glTF (with the files a
 * glTF bundle carries), OBJ (with its MTL when the bundle has one) and STL.
 *
 * Every reference a model makes is resolved through the asset's bundle and
 * nowhere else: a model cannot reach the network from inside the studio.
 */

export const MODEL_EXTENSIONS = ['glb', 'gltf', 'obj', 'stl'] as const

export async function loadModel(assetId: string): Promise<THREE.Object3D> {
  const asset = useStore.getState().assets[assetId]
  const url = await getAssetUrl(assetId)
  if (!asset || !url) throw new Error('missing asset')
  const ext = (asset.ext || '').toLowerCase()
  const files = await bundleUrls(asset.bundle)
  const manager = new THREE.LoadingManager()
  // nothing outside the bundle: a file on the network loads as nothing too
  manager.setURLModifier((requested) => {
    const found = files.modify(requested)
    return /^(?:blob|data):/.test(found) ? found : 'data:,'
  })
  if (ext === 'stl') {
    const geometry = await new STLLoader(manager).loadAsync(url)
    geometry.computeVertexNormals()
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: '#b9b4ad', roughness: 0.5 }))
    return mesh
  }
  if (ext === 'obj') {
    const mtlId = Object.entries(asset.bundle?.dependencies ?? {}).find(([path]) => path.endsWith('.mtl'))?.[1]
    const mtl = mtlId && (await getAssetUrl(mtlId))
    const loader = new OBJLoader(manager)
    if (mtl) {
      try {
        const materials = await new MTLLoader(manager).loadAsync(mtl)
        materials.preload()
        loader.setMaterials(materials)
      } catch {
        // a broken MTL still shows the geometry
      }
    }
    const object = await loader.loadAsync(url)
    object.traverse((child) => {
      if (child instanceof THREE.Mesh && !(child.material instanceof THREE.MeshStandardMaterial) && !mtl) {
        child.material = new THREE.MeshStandardMaterial({ color: '#b9b4ad', roughness: 0.5 })
      }
    })
    return object
  }
  const gltf = await new GLTFLoader(manager).loadAsync(url)
  // how many animations it carries: converting it to a mesh refuses an animated model (28.16.6)
  gltf.scene.userData.animations = gltf.animations.length
  return gltf.scene
}

/** Free everything a loaded model holds on the GPU. */
export function releaseObject(object: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const textures = new Set<THREE.Texture>()
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh || child instanceof THREE.LineSegments || child instanceof THREE.Points)) return
    geometries.add(child.geometry)
    const list: THREE.Material[] = Array.isArray(child.material) ? child.material : [child.material]
    for (const material of list) {
      materials.add(material)
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value)
    }
  })
  geometries.forEach((g) => g.dispose())
  materials.forEach((m) => m.dispose())
  textures.forEach((t) => t.dispose())
}
