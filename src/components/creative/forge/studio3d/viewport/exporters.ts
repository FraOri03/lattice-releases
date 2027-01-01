import * as THREE from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js'
import { STLExporter } from 'three/addons/exporters/STLExporter.js'
import { getAssetUrl } from '@/lib/assets/AssetRegistry'
import type { MaterialData, SceneDoc } from '@/lib/studio3d/model'
import { effectivelyHidden, lensToFov } from '@/lib/studio3d/model'
import { evaluate } from '@/lib/studio3d/mesh/modifiers'
import { meshBuffers } from '@/lib/studio3d/mesh/buffers'
import { MAP_COLOR, readMaps, type MapKind, type TextureMap } from '@/lib/studio3d/material/maps'
import { applyMapTransform } from './mapTransform'
import { loadModel, releaseObject } from './modelLoader'

/**
 * The scene as a file: glTF binary (meshes with their modifiers applied,
 * materials, image textures, lights and cameras, and the models it links),
 * OBJ, or STL (geometry only, for printing).
 *
 * Built from the document, not from the viewport, so what is written does not
 * depend on how the viewport happens to be shaded — but it keeps what the
 * viewport shows: an object hidden itself or under a hidden parent stays out,
 * as the viewport hides the whole branch.
 *
 * An object that cannot be built — a model whose file does not load, a mesh
 * whose data is gone — is written as an empty node with its own transform, so
 * its children stay exactly where they are, and its name is reported as left
 * out.
 */

export type ExportFormat = 'glb' | 'obj' | 'stl'

/** Loads a project image as a texture; tests hand in their own. */
export type TextureSource = (assetId: string) => Promise<THREE.Texture | null>

const loadTexture: TextureSource = async (assetId) => {
  const url = await getAssetUrl(assetId)
  if (!url) return null
  try {
    return await new THREE.TextureLoader().loadAsync(url)
  } catch {
    return null
  }
}

/** Where each map kind goes on a physical material (glTF export writes them from there). */
const MAP_PROPERTY: Record<Exclude<MapKind, 'alpha'>, 'normalMap' | 'roughnessMap' | 'metalnessMap' | 'aoMap' | 'emissiveMap'> = {
  normal: 'normalMap',
  roughness: 'roughnessMap',
  metalness: 'metalnessMap',
  occlusion: 'aoMap',
  emission: 'emissiveMap',
}

export async function exportMaterial(data: MaterialData | undefined, load: TextureSource = loadTexture): Promise<THREE.Material> {
  if (!data) return new THREE.MeshStandardMaterial({ color: '#b9b4ad', roughness: 0.5 })
  const maps = readMaps(data.graph)
  const m = new THREE.MeshPhysicalMaterial({
    name: data.name,
    color: data.color,
    metalness: data.metalness,
    roughness: data.roughness,
    emissive: data.emissive,
    emissiveIntensity: data.emissiveStrength,
    transparent: data.opacity < 1,
    opacity: data.opacity,
    transmission: data.transmission,
    ior: data.ior,
    clearcoat: data.clearcoat,
    side: data.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  })
  if (data.textureAssetId) {
    // an image that cannot be read leaves the colour
    const texture = await load(data.textureAssetId)
    if (texture) {
      texture.colorSpace = THREE.SRGBColorSpace
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping
      texture.repeat.set(1 / Math.max(0.001, data.textureScale), 1 / Math.max(0.001, data.textureScale))
      m.map = texture
    }
  }
  // the texture maps (28.16.7), each with its transform: glTF writes them with KHR_texture_transform
  for (const kind of Object.keys(MAP_PROPERTY) as Exclude<MapKind, 'alpha'>[]) {
    const map = maps[kind]
    if (!map) continue
    const texture = await load(map.assetId)
    if (!texture) continue
    const own = texture.clone()
    own.colorSpace = MAP_COLOR[kind] ? THREE.SRGBColorSpace : THREE.NoColorSpace
    applyMapTransform(own, map)
    own.needsUpdate = true
    m[MAP_PROPERTY[kind]] = own
    if (kind === 'normal') m.normalScale.set(map.strength ?? 1, map.strength ?? 1)
    if (kind === 'emission') m.emissive.set('#ffffff')
  }
  // glTF has no alpha texture: an alpha map goes into the base colour image's alpha
  if (maps.alpha) {
    const alpha = await load(maps.alpha.assetId)
    const merged = alpha ? withAlpha(m.map, alpha, maps.alpha) : null
    if (merged) {
      m.map = merged
      m.transparent = true
    }
  }
  return m
}

/**
 * A base-colour texture (or plain white) with an alpha map's luminance as its
 * alpha, drawn through the alpha map's transform; null where there is no 2D
 * canvas to draw it on.
 */
function withAlpha(base: THREE.Texture | null, alpha: THREE.Texture, map: TextureMap): THREE.Texture | null {
  const image = alpha.image as (CanvasImageSource & { width?: number; height?: number }) | undefined
  const width = (base?.image as { width?: number } | undefined)?.width ?? image?.width ?? 0
  const height = (base?.image as { height?: number } | undefined)?.height ?? image?.height ?? 0
  if (!image || !width || !height || typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  if (base?.image) context.drawImage(base.image as CanvasImageSource, 0, 0, width, height)
  else {
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, width, height)
  }
  const colour = context.getImageData(0, 0, width, height)
  const mask = document.createElement('canvas')
  mask.width = width
  mask.height = height
  const maskContext = mask.getContext('2d', { willReadFrequently: true })
  if (!maskContext) return null
  // the alpha map's own repeat and offset, as its UVs would read it
  const pattern = maskContext.createPattern(image, 'repeat')
  if (!pattern) return null
  pattern.setTransform(new DOMMatrix().translateSelf(map.offset[0] * width, -map.offset[1] * height).rotateSelf(-map.rotation).scaleSelf(1 / map.scale[0], 1 / map.scale[1]))
  maskContext.fillStyle = pattern
  maskContext.fillRect(0, 0, width, height)
  const a = maskContext.getImageData(0, 0, width, height)
  for (let i = 0; i < colour.data.length; i += 4) {
    colour.data[i + 3] = Math.round(0.2126 * a.data[i] + 0.7152 * a.data[i + 1] + 0.0722 * a.data[i + 2])
  }
  context.putImageData(colour, 0, 0)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  if (base) {
    texture.repeat.copy(base.repeat)
    texture.offset.copy(base.offset)
  }
  return texture
}

/**
 * A three.js scene of the document, ready for an exporter, and the names of
 * the objects that could not be included. Call `dispose` on it after.
 */
export async function exportScene(doc: SceneDoc, options: { geometryOnly: boolean }): Promise<{ scene: THREE.Scene; missing: string[]; dispose(): void }> {
  const scene = new THREE.Scene()
  const nodes = new Map<string, THREE.Object3D>()
  const materials = new Map<string | null, Promise<THREE.Material>>()
  const owned: THREE.Object3D[] = []
  const missing: string[] = []
  const materialFor = (id: string | null) => {
    let pending = materials.get(id)
    if (!pending) {
      pending = exportMaterial(id ? doc.materials[id] : undefined)
      materials.set(id, pending)
    }
    return pending
  }
  const aspect = doc.output.width / Math.max(1, doc.output.height)
  for (const id of doc.order) {
    const object = doc.objects[id]
    if (!object || effectivelyHidden(doc, id)) continue
    let node: THREE.Object3D
    if (object.type === 'mesh') {
      const base = doc.meshes[object.meshId]
      if (base) {
        const evaluated = object.modifiers.some((m) => m.enabled) ? evaluate(base, object.modifiers) : base
        const buffers = meshBuffers(evaluated, object.smooth, false)
        const geometry = new THREE.BufferGeometry()
        geometry.setAttribute('position', new THREE.BufferAttribute(buffers.position, 3))
        geometry.setAttribute('normal', new THREE.BufferAttribute(buffers.normal, 3))
        geometry.setAttribute('uv', new THREE.BufferAttribute(buffers.uv, 2))
        // the mesh's own UVs, and a material per slot its faces use (28.16.5): glTF writes one primitive per material
        const slots = Math.max(1, ...buffers.groups.map((group) => group.slot + 1))
        if (slots === 1) node = new THREE.Mesh(geometry, await materialFor(object.slots[0] ?? null))
        else {
          for (const group of buffers.groups) geometry.addGroup(group.start, group.count, group.slot)
          node = new THREE.Mesh(geometry, await Promise.all(Array.from({ length: slots }, (_, slot) => materialFor(object.slots[slot] ?? null))))
        }
      } else {
        missing.push(object.name)
        node = new THREE.Group()
      }
    } else if (object.type === 'model') {
      try {
        const model = await loadModel(object.assetId)
        owned.push(model)
        if (object.materialId) {
          const override = await materialFor(object.materialId)
          model.traverse((child) => {
            if (child instanceof THREE.Mesh) child.material = override
          })
        }
        node = new THREE.Group()
        node.add(model)
      } catch {
        missing.push(object.name)
        node = new THREE.Group()
      }
    } else if (options.geometryOnly) {
      node = new THREE.Group()
    } else if (object.type === 'light') {
      const data = object.light
      const light = data.kind === 'spot'
        ? new THREE.SpotLight(data.color, data.intensity, data.range, THREE.MathUtils.degToRad(data.angle / 2), data.blend, 2)
        : data.kind === 'sun'
          ? new THREE.DirectionalLight(data.color, data.intensity)
          : new THREE.PointLight(data.color, data.intensity, data.range, 2)
      if (light instanceof THREE.SpotLight || light instanceof THREE.DirectionalLight) {
        light.target.position.set(0, 0, -1)
        light.add(light.target)
      }
      node = light
    } else if (object.type === 'camera') {
      const c = object.camera
      node = c.projection === 'orthographic'
        ? new THREE.OrthographicCamera(-c.orthoScale / 2, c.orthoScale / 2, c.orthoScale / 2 / aspect, -c.orthoScale / 2 / aspect, c.clipStart, c.clipEnd)
        : new THREE.PerspectiveCamera(lensToFov(c.lens, aspect), aspect, c.clipStart, c.clipEnd)
    } else {
      node = new THREE.Group()
    }
    node.name = object.name
    node.position.set(...object.position)
    node.rotation.set(THREE.MathUtils.degToRad(object.rotation[0]), THREE.MathUtils.degToRad(object.rotation[1]), THREE.MathUtils.degToRad(object.rotation[2]), 'XYZ')
    node.scale.set(...object.scale)
    nodes.set(id, node)
  }
  for (const id of doc.order) {
    const node = nodes.get(id)
    if (!node) continue
    const parentId = doc.objects[id].parentId
    // every visible object has a node now, so a parent without one is not in
    // the document at all — and then the child's own transform is its world one
    const parent = parentId ? nodes.get(parentId) : undefined
    ;(parent ?? scene).add(node)
  }
  scene.updateMatrixWorld(true)
  return {
    scene,
    missing,
    dispose() {
      scene.traverse((child) => {
        if (child instanceof THREE.Mesh && !owned.some((model) => isInside(child, model))) child.geometry.dispose()
      })
      for (const model of owned) releaseObject(model)
      for (const pending of materials.values()) void pending.then((m) => {
        ;(m as THREE.MeshStandardMaterial).map?.dispose()
        m.dispose()
      })
    },
  }
}

function isInside(object: THREE.Object3D, root: THREE.Object3D): boolean {
  let current: THREE.Object3D | null = object
  while (current) {
    if (current === root) return true
    current = current.parent
  }
  return false
}

/** The scene as a file, and the names of the objects that could not go in it. */
export async function exportFile(doc: SceneDoc, format: ExportFormat): Promise<{ blob: Blob; missing: string[] }> {
  const { scene, missing, dispose } = await exportScene(doc, { geometryOnly: format !== 'glb' })
  try {
    if (format === 'glb') {
      const result = await new GLTFExporter().parseAsync(scene, { binary: true, onlyVisible: true })
      return { blob: new Blob([result as ArrayBuffer], { type: 'model/gltf-binary' }), missing }
    }
    if (format === 'obj') return { blob: new Blob([new OBJExporter().parse(scene)], { type: 'text/plain' }), missing }
    const stl = new STLExporter().parse(scene, { binary: true }) as DataView
    return { blob: new Blob([stl.buffer as ArrayBuffer], { type: 'model/stl' }), missing }
  } finally {
    dispose()
  }
}
