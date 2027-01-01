/// <reference lib="webworker" />
import * as THREE from 'three/webgpu'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import type { MaterialGraph } from '@/lib/studio3d/material/types'
import { compileGraph, dropValues, programMaterial, setValues } from '../viewport/materialCompiler'
import { addTangents, applySettings } from '../viewport/sceneMaterials'

/**
 * Material thumbnails (28.16.14): a sphere wearing the material, drawn by a
 * renderer of the worker's own on a canvas of its own, so nothing of it —
 * not the shader's generation, not its compilation — runs in the viewport's
 * frame.
 */

export interface ThumbnailRequest {
  id: number
  graph: MaterialGraph
  doubleSided: boolean
  images: Record<string, ImageBitmap>
}
export interface ThumbnailResponse {
  id: number
  blob: Blob | null
}

const SIZE = 144
const scope = self as unknown as DedicatedWorkerGlobalScope

interface Stage {
  renderer: THREE.WebGPURenderer
  canvas: OffscreenCanvas
  scene: THREE.Scene
  camera: THREE.Camera
  sphere: THREE.Mesh
}

let stage: Promise<Stage> | null = null

async function build(): Promise<Stage> {
  const canvas = new OffscreenCanvas(SIZE, SIZE)
  const renderer = new THREE.WebGPURenderer({ canvas: canvas as unknown as HTMLCanvasElement, antialias: true })
  renderer.setSize(SIZE, SIZE, false)
  await renderer.init()
  renderer.toneMapping = THREE.AgXToneMapping
  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#34343b')
  const generator = new THREE.PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  scene.environment = generator.fromScene(room, 0.04).texture
  room.dispose()
  generator.dispose()
  const key = new THREE.DirectionalLight('#ffffff', 2)
  key.position.set(-2, 3, 4)
  scene.add(key)
  const geometry = new THREE.SphereGeometry(1, 64, 48).toNonIndexed()
  addTangents(geometry)
  geometry.computeBoundingBox()
  const sphere = new THREE.Mesh(geometry)
  sphere.rotation.y = -0.6
  scene.add(sphere)
  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 20)
  camera.position.set(0, 0.5, 4.6)
  camera.lookAt(0, 0, 0)
  return { renderer, canvas, scene, camera, sphere }
}

async function draw({ id, graph, doubleSided, images }: ThumbnailRequest): Promise<Blob | null> {
  const { renderer, canvas, scene, camera, sphere } = await (stage ??= build())
  const textures: THREE.Texture[] = []
  const program = compileGraph(graph, {
    texture: (assetId, options) => {
      const texture = new THREE.Texture(images[assetId] ?? undefined)
      // the bitmap comes turned over already: not every backend turns one as it takes it
      texture.flipY = false
      texture.colorSpace = options.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
      texture.wrapS = texture.wrapT = options.wrap === 'repeat' ? THREE.RepeatWrapping : options.wrap === 'mirror' ? THREE.MirroredRepeatWrapping : THREE.ClampToEdgeWrapping
      texture.needsUpdate = !!images[assetId]
      textures.push(texture)
      return texture
    },
  })
  const key = `thumbnail${id}`
  setValues(key, program, graph)
  const material = programMaterial(program, key)
  applySettings(material, { graph, doubleSided })
  sphere.material = material
  try {
    renderer.render(scene, camera)
    // at once, while the canvas still holds the frame
    return await canvas.convertToBlob({ type: 'image/png' })
  } finally {
    material.dispose()
    for (const texture of textures) texture.dispose()
    for (const image of Object.values(images)) image.close()
    dropValues(key)
  }
}

let queue: Promise<void> = Promise.resolve()
scope.onmessage = (event: MessageEvent<ThumbnailRequest>) => {
  const request = event.data
  queue = queue.then(async () => {
    const blob = await draw(request).catch(() => null)
    scope.postMessage({ id: request.id, blob } satisfies ThumbnailResponse)
  })
}
