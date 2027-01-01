import * as THREE from 'three/webgpu'
import type { MaterialData, SceneDoc } from '@/lib/studio3d/model'
import { outputNode } from '@/lib/studio3d/material/graph'
import { reduceToPbr } from '@/lib/studio3d/material/pbr'
import { graphStructure } from '@/lib/studio3d/material/structure'
import { setMaterialIssues } from '@/lib/studio3d/materialIssues'
import { compileGraph, dropValues, issuesOf, programMaterial, setValues, type MaterialProgram, type TextureOptions } from './materialCompiler'

/**
 * The scene's materials as the viewport draws them (28.16.12).
 *
 * Each of the document's materials is drawn by the program of its graph's
 * structure, shared with every other material of that structure. A change of
 * values is written where the program's uniforms read it. A change of
 * structure compiles in the background, one at a time, and the surface keeps
 * the shader it had until the new one is ready — or for good, if it will not
 * compile, and the graph's output node says so.
 */

export interface MaterialHost {
  renderer(): THREE.WebGPURenderer
  /** The scene drawn: its lights and environment are part of what is compiled. */
  scene: THREE.Scene
  camera(): THREE.Camera
  /** The renderer has started, and the environment is in or will not come. */
  ready(): Promise<unknown>
  gone(): boolean
  image(assetId: string): Promise<THREE.Texture | null>
  /** A lit surface's finish (the viewport's own tone mapping). */
  finish(material: THREE.MeshPhysicalNodeMaterial): void
  /** A surface has a new shader: give it out again and draw. */
  changed(): void
}

interface Program {
  program: MaterialProgram
  state: 'new' | 'ready' | 'failed'
}

interface Entry {
  data: MaterialData
  key: string
  /** The structure last asked for, and the material that will draw it or does. */
  wanted: { material: THREE.MeshPhysicalNodeMaterial; program: Program; values: string }
  shown: Entry['wanted'] | null
}

/** How long a shader may take before it is drawn with anyway (a driver that never answers). */
const PATIENCE = 8000

/** Where a shader is compiled: the lights are on it, what is drawn is not. */
export const PROBE_LAYER = 29

/** The settings of a material that are no shader nodes: its specular, its sides. */
export function applySettings(material: THREE.MeshPhysicalNodeMaterial, data: Pick<MaterialData, 'graph' | 'doubleSided'>): void {
  const flat = reduceToPbr(data.graph)
  material.specularIntensity = flat.specularIntensity
  material.specularColor.set(flat.specularColor)
  material.side = data.doubleSided ? THREE.DoubleSide : THREE.FrontSide
}

let serial = 0

export class SceneMaterials {
  private readonly entries = new Map<string, Entry>()
  private readonly programs = new Map<string, Program>()
  private readonly textures = new Map<string, THREE.Texture>()
  private queue: Promise<void> = Promise.resolve()
  private probe: THREE.BufferGeometry | null = null
  /** How many shaders have been compiled: a value that moves must not move this (measured in the app). */
  compiled = 0

  constructor(private readonly host: MaterialHost) {}

  /** The material to draw with now, or null while a new one's first shader compiles. */
  get(doc: SceneDoc, id: string): THREE.MeshPhysicalNodeMaterial | null {
    const data = doc.materials[id]
    if (!data) return null
    let entry = this.entries.get(id)
    if (entry?.data === data) return entry.shown?.material ?? null
    const key = graphStructure(data.graph).key
    if (entry && entry.key === key) {
      const sided = entry.data.doubleSided !== data.doubleSided
      entry.data = data
      this.dress(entry.wanted, data, sided)
      return entry.shown?.material ?? null
    }
    const program = this.program(key, data)
    const values = `m${++serial}`
    const material = programMaterial(program.program, values)
    this.host.finish(material)
    const wanted = { material, program, values }
    this.dress(wanted, data, false)
    if (entry) {
      if (entry.wanted !== entry.shown) this.release(entry.wanted)
      entry.data = data
      entry.key = key
      entry.wanted = wanted
    } else {
      entry = { data, key, wanted, shown: null }
      this.entries.set(id, entry)
    }
    this.report(id, entry)
    if (program.state === 'ready') this.show(entry)
    else if (program.state === 'new') this.enqueue(id, entry, wanted)
    return entry.shown?.material ?? null
  }

  /** Let go of materials the document no longer has. */
  prune(doc: SceneDoc): void {
    for (const [id, entry] of this.entries) {
      if (doc.materials[id]) continue
      if (entry.shown && entry.shown !== entry.wanted) this.release(entry.shown)
      this.release(entry.wanted)
      this.entries.delete(id)
      setMaterialIssues(id, [])
    }
  }

  dispose(): void {
    for (const entry of this.entries.values()) {
      if (entry.shown && entry.shown !== entry.wanted) this.release(entry.shown)
      this.release(entry.wanted)
    }
    this.entries.clear()
    this.programs.clear()
    this.probe?.dispose()
    for (const texture of this.textures.values()) texture.dispose()
    this.textures.clear()
  }

  /* ---------------- parts ---------------- */

  private program(key: string, data: MaterialData): Program {
    let program = this.programs.get(key)
    if (!program) {
      program = { program: compileGraph(data.graph, { texture: (assetId, options) => this.texture(assetId, options) }), state: 'new' }
      this.programs.set(key, program)
    }
    return program
  }

  /** The values and the fixed settings of a material, on the three.js material that draws it. */
  private dress(made: Entry['wanted'], data: MaterialData, sided: boolean): void {
    setValues(made.values, made.program.program, data.graph)
    applySettings(made.material, data)
    if (sided) made.material.needsUpdate = true
  }

  private release(made: Entry['wanted']): void {
    made.material.dispose()
    dropValues(made.values)
  }

  private show(entry: Entry): void {
    if (entry.shown === entry.wanted) return
    const before = entry.shown
    entry.shown = entry.wanted
    if (before) this.release(before)
  }

  private report(id: string, entry: Entry): void {
    const issues = issuesOf(entry.wanted.program.program, entry.data.graph)
    const output = outputNode(entry.data.graph)
    if (entry.wanted.program.state === 'failed' && output) issues.push({ node: output.id, code: 'failed' })
    setMaterialIssues(id, issues)
  }

  private enqueue(id: string, entry: Entry, wanted: Entry['wanted']): void {
    this.queue = this.queue.then(async () => {
      const { program } = wanted
      const stale = () => this.host.gone() || this.entries.get(id) !== entry || entry.wanted !== wanted
      if (stale()) return
      await this.host.ready()
      if (stale()) return
      if (program.state === 'new') {
        const whole = await this.compile(wanted.material).catch(() => false)
        program.state = whole ? 'ready' : 'failed'
        if (this.host.gone()) return
      }
      if (stale()) return
      if (program.state === 'ready') this.show(entry)
      this.report(id, entry)
      this.host.changed()
    })
  }

  /**
   * Compile a material's shader off the frame, as the viewport's own frame
   * will ask for it: the same lights, environment and frame buffer. False
   * when the GPU refuses it.
   */
  private async compile(material: THREE.MeshPhysicalNodeMaterial): Promise<boolean> {
    this.compiled++
    const renderer = this.host.renderer() as THREE.WebGPURenderer & { _renderTarget: unknown; _getFrameBufferTarget?(): unknown }
    const device = (renderer.backend as { device?: GPUDevice }).device
    // glass reads the frame behind it, which a shader compiled outside a frame does not have: compiled as it is first drawn
    if ((material as { transmissionNode?: unknown }).transmissionNode) return true
    this.probe ??= probeGeometry()
    const geometry = (material as { anisotropyNode?: unknown }).anisotropyNode ? this.probe.clone() : this.probe
    if (geometry !== this.probe) addTangents(geometry)
    const { scene } = this.host
    const camera = this.host.camera()
    const mesh = new THREE.Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.layers.set(PROBE_LAYER)
    device?.pushErrorScope('validation')
    const target = renderer._renderTarget
    const seen = camera.layers.mask
    let done: Promise<unknown>
    try {
      // the frame is drawn into three's own linear buffer, not straight to the canvas
      if (target === null && renderer._getFrameBufferTarget) renderer._renderTarget = renderer._getFrameBufferTarget()
      // in the scene itself, its lights and nothing else in view: the frame then finds this very shader
      scene.add(mesh)
      camera.layers.set(PROBE_LAYER)
      done = renderer.compileAsync(scene, camera)
    } finally {
      camera.layers.mask = seen
      scene.remove(mesh)
      renderer._renderTarget = target
    }
    const refused = device?.popErrorScope() ?? Promise.resolve(null)
    const patience = new Promise<'late'>((resolve) => setTimeout(() => resolve('late'), PATIENCE))
    const error = await refused
    if (error) return false
    await Promise.race([done, patience])
    return true
  }

  /** Compile a graph and say what is wrong with it, or null: the development check of the catalogue. */
  async tryCompile(graph: MaterialData['graph']): Promise<string | null> {
    await this.host.ready()
    const program = compileGraph(graph, { texture: (assetId, options) => this.texture(assetId, options) })
    const issue = program.issues.find((i) => i.code === 'failed')
    if (issue) return issue.detail ?? 'failed'
    const key = `try${++serial}`
    setValues(key, program, graph)
    const material = programMaterial(program, key)
    this.host.finish(material)
    try {
      return (await this.compile(material)) ? null : 'refused by the GPU'
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    } finally {
      this.release({ material, program: { program, state: 'ready' }, values: key })
    }
  }

  /** An image as a texture of its own settings: at once, and its pixels as they come. */
  texture(assetId: string, options: TextureOptions): THREE.Texture {
    const key = `${assetId}|${options.srgb}|${options.wrap}|${options.nearest}`
    const known = this.textures.get(key)
    if (known) return known
    const texture = new THREE.Texture()
    texture.colorSpace = options.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
    texture.wrapS = texture.wrapT = options.wrap === 'repeat' ? THREE.RepeatWrapping : options.wrap === 'mirror' ? THREE.MirroredRepeatWrapping : THREE.ClampToEdgeWrapping
    if (options.nearest) {
      texture.magFilter = THREE.NearestFilter
      texture.minFilter = THREE.NearestFilter
      texture.generateMipmaps = false
    }
    this.textures.set(key, texture)
    void this.host.image(assetId).then((source) => {
      if (!source || this.host.gone()) return
      texture.image = source.image
      texture.anisotropy = source.anisotropy
      texture.needsUpdate = true
      this.host.changed()
    })
    return texture
  }
}

/** A triangle with the attributes the studio's meshes have: the shader reads no others. */
function probeGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2))
  geometry.computeBoundingBox()
  return geometry
}

/**
 * The tangents an anisotropic surface needs, along the UVs' u: three computes
 * them only for indexed geometry, and the studio's meshes are triangle lists.
 */
export function addTangents(geometry: THREE.BufferGeometry): void {
  if (geometry.index || geometry.hasAttribute('tangent')) return
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  const uv = geometry.getAttribute('uv')
  if (!position || !normal || !uv) return
  const out = new Float32Array(position.count * 4)
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  const [n, t, s] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  for (let i = 0; i + 2 < position.count; i += 3) {
    a.fromBufferAttribute(position, i)
    b.fromBufferAttribute(position, i + 1).sub(a)
    c.fromBufferAttribute(position, i + 2).sub(a)
    const [u0, v0] = [uv.getX(i), uv.getY(i)]
    const [u1, v1, u2, v2] = [uv.getX(i + 1) - u0, uv.getY(i + 1) - v0, uv.getX(i + 2) - u0, uv.getY(i + 2) - v0]
    const det = u1 * v2 - u2 * v1
    const turned = det < 0 ? -1 : 1
    s.set(0, 0, 0).addScaledVector(b, v2 * turned).addScaledVector(c, -v1 * turned)
    for (let k = i; k < i + 3; k++) {
      n.fromBufferAttribute(normal, k)
      t.copy(s).addScaledVector(n, -n.dot(s))
      // no UVs to speak of: any direction along the surface
      if (t.lengthSq() < 1e-16) t.set(Math.abs(n.x) < 0.9 ? 1 : 0, Math.abs(n.x) < 0.9 ? 0 : 1, 0).addScaledVector(n, -n.dot(t))
      t.normalize()
      out.set([t.x, t.y, t.z, turned], k * 4)
    }
  }
  geometry.setAttribute('tangent', new THREE.BufferAttribute(out, 4))
}
