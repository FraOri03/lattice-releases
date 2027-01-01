import * as THREE from 'three/webgpu'
import { float, frontFacing, output, select, toneMapping, vec4 } from 'three/tsl'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { getAssetUrl } from '@/lib/assets/AssetRegistry'
import type { StudioState } from '@/lib/studio3d/editor'
import { editMesh } from '@/lib/studio3d/editor'
import {
  lensToFov,
  type CameraObject,
  type EmptyObject,
  type LightData,
  type LightObject,
  type MeshData,
  type MeshObject,
  type ModelObject,
  type Modifier,
  type SceneDoc,
  type SceneObject,
  type Vec3,
} from '@/lib/studio3d/model'
import { evaluate } from '@/lib/studio3d/mesh/modifiers'
import { meshBuffers } from '@/lib/studio3d/mesh/buffers'
import type { SnapTarget } from '@/lib/studio3d/editor'
import { hasHidden, visibleMesh, type Hidden } from '@/lib/studio3d/mesh/hide'
import { removeElements } from '@/lib/studio3d/mesh/ops'
import type { KnifePoint } from '@/lib/studio3d/mesh/knife'
import { addTangents, PROBE_LAYER, SceneMaterials } from './sceneMaterials'
import { ringSteps } from '@/lib/studio3d/mesh/selection'
import { allEdges, edgeFaces, edgeKey, vertexFaces } from '@/lib/studio3d/mesh/topology'
import type { ElementPick } from '@/lib/studio3d/actions'
import type { TransformValue } from '@/lib/studio3d/transformSession'
import { Navigator, type NamedView } from './navigator'
import { InfiniteGrid, type GridPlane } from './grid'
import { ACTIVE_LAYER, OUTLINE_LAYER, OutlinePass } from './outline'
import { NOTHING, OCCLUDER, Picker, nearestId, type PickBuffer } from './picking'
import { EditOverlay, type OverlayColors } from './editOverlay'
import { cameraHelper, cursorGizmo, emptyHelper, lightHelper, type Helper } from './helpers'
import { loadModel, releaseObject } from './modelLoader'
import type { ViewportPalette } from './palette'

/**
 * The 3D Studio's viewport: a three.js scene kept in step with the studio's
 * document, drawn on demand.
 *
 * `sync` is called with every state the store passes through and does only
 * what changed — a mesh is rebuilt when its data, modifiers or shading are a
 * different reference, a light when its settings are, a transform node always
 * (that is a few numbers). Frames are drawn when something asks for one, never
 * in a loop, except while a view transition animates.
 *
 * The viewport shows the scene; it does not render it. Shadows, the final
 * image and its settings belong to the render engine, which plugs in on top.
 *
 * ## The renderer (28.16.10)
 *
 * three.js's `WebGPURenderer`: WebGPU where the browser has it, WebGL 2 where
 * it does not (or when `localStorage['lattice-studio3d-renderer']` is
 * `webgl2`), with one set of shaders written in TSL for both. It starts
 * asynchronously: nothing is drawn, picked or generated before `ready`.
 *
 * - **Tone mapping is per material.** three's WebGPU renderer tone-maps the
 *   whole frame when it writes it out and ignores a material's `toneMapped`,
 *   which would grey the grid, the outline and the gizmo in Material preview.
 *   So the renderer never tone-maps: Material preview's lit surfaces carry
 *   AgX in their own output node, and everything drawn over them keeps its
 *   exact colour, as on WebGL.
 * - **A lost device is not recovered.** three's WebGPU renderer stops for good
 *   when the GPU device (or the WebGL context) is lost, so the engine says so
 *   (`onLost`) and the viewport builds a new one; the scene lives in the
 *   store, so nothing is lost but a frame.
 */

export type GpuBackend = 'webgpu' | 'webgl2'

export interface EngineCallbacks {
  onAssetError(name: string): void
  /** The view moved or changed: the navigation gizmo and the overlays redraw. */
  onView(): void
  onGizmoStart(): void
  onGizmoChange(value: TransformValue): void
  onGizmoEnd(): void
  /** The renderer started, on this backend. */
  onBackend?(backend: GpuBackend): void
  /** The renderer could not start at all (neither WebGPU nor WebGL 2). */
  onFailed?(): void
  /** The GPU device or context was lost: this engine draws no more. */
  onLost?(): void
}

const RENDERER_KEY = 'lattice-studio3d-renderer'

function forceWebGL(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(RENDERER_KEY) === 'webgl2'
  } catch {
    return false
  }
}

/**
 * A lit surface in Material preview: AgX inside the material, before blending,
 * as WebGL did it. The node takes the whole colour and keeps its alpha.
 */
const TONE_MAPPED = toneMapping(THREE.AgXToneMapping, float(1), output)

function setToneMapped(material: THREE.Material, on: boolean): void {
  const node = material as THREE.NodeMaterial
  if (!node.isNodeMaterial) return
  const next = on ? TONE_MAPPED : null
  if (node.outputNode === next) return
  node.outputNode = next
  node.needsUpdate = true
}

interface Entry {
  id: string
  object: SceneObject
  root: THREE.Group
  surface?: THREE.Mesh
  wire?: THREE.LineSegments
  base?: MeshData
  modifiers?: Modifier[]
  smooth?: boolean
  /** How many slots the mesh's faces reach (the highest used + 1): the length the material list needs (28.16.5). */
  slotCount?: number
  /** What Edit Mode hides of it, as last drawn. */
  hiddenPart?: Hidden
  model?: THREE.Object3D
  modelAsset?: string
  modelToken?: number
  light?: THREE.Light
  lightData?: LightData
  helper?: Helper
  helperKey?: string
}

export type ScreenRect = { x: number; y: number; w: number; h: number }

const toRadians = THREE.MathUtils.degToRad

/**
 * An area light needs three's lookup tables — about 100 kB gzip of numbers —
 * handed to the renderer's area-light node before it can be drawn. They are
 * fetched the first time a scene has one, in a chunk of their own, and the
 * light joins the scene when they are in.
 */
let rectAreaLoaded = false
let rectAreaLoading: Promise<void> | null = null
function loadRectArea(): Promise<void> {
  rectAreaLoading ??= import('three/addons/lights/RectAreaLightTexturesLib.js').then(({ RectAreaLightTexturesLib }) => {
    THREE.RectAreaLightNode.setLTC(RectAreaLightTexturesLib.init())
    rectAreaLoaded = true
  })
  return rectAreaLoading
}

export class StudioEngine {
  readonly renderer: THREE.WebGPURenderer
  /** Resolves once the renderer has started (and rejects if it cannot). */
  readonly ready: Promise<void>
  /** Which GPU interface draws, once started. */
  backend: GpuBackend | null = null
  private initialized = false
  private lost = false
  readonly scene = new THREE.Scene()
  readonly navigator: Navigator
  private readonly world = new THREE.Group()
  private readonly grid = new InfiniteGrid()
  private readonly outline = new OutlinePass()
  private readonly picker = new Picker()
  private readonly overlay: EditOverlay
  private readonly cursor = cursorGizmo()
  private readonly entries = new Map<string, Entry>()
  private readonly gizmo: TransformControls
  private readonly proxy = new THREE.Object3D()
  private gizmoStart: { position: THREE.Vector3; quaternion: THREE.Quaternion } | null = null
  private readonly hemisphere = new THREE.HemisphereLight(0xffffff, 0x3c3c44, 1.25)
  private readonly key = new THREE.DirectionalLight(0xffffff, 2.6)
  private environmentMap: THREE.Texture | null = null
  private environmentPending: Promise<void> = Promise.resolve()
  private environmentLoading = false
  private readonly lineMaterials: Record<'normal' | 'selected' | 'active', THREE.LineBasicMaterial>
  private readonly wireMaterials: Record<'normal' | 'selected' | 'active', THREE.LineBasicMaterial>
  private readonly defaultPbr = new THREE.MeshPhysicalNodeMaterial({ color: '#b9b4ad', roughness: 0.5 })
  /** The scene's materials, compiled from their graphs (28.16.12). */
  readonly materials = new SceneMaterials({
    renderer: () => this.renderer,
    scene: this.scene,
    camera: () => this.navigator.camera,
    ready: async () => {
      await this.ready
      this.environment()
      await this.environmentPending
    },
    gone: () => this.disposed || this.lost,
    image: (assetId) => this.texture(assetId),
    // only ever drawn in Material preview, which tone-maps its lit surfaces
    finish: (material) => setToneMapped(material, true),
    changed: () => {
      if (this.state) this.applyShading(this.state)
      this.requestRender()
    },
  })
  private readonly solid = new Map<string, THREE.MeshStandardMaterial>()
  private readonly textures = new Map<string, Promise<THREE.Texture | null>>()
  /** Blue where a face's front is seen, red where its back is: sRGB values as the GLSL wrote them. */
  private readonly faceOrientation = (() => {
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide })
    const front = new THREE.Color().setRGB(0.2, 0.38, 0.86, THREE.SRGBColorSpace)
    const back = new THREE.Color().setRGB(0.86, 0.22, 0.24, THREE.SRGBColorSpace)
    material.colorNode = select(frontFacing, vec4(front.r, front.g, front.b, 1), vec4(back.r, back.g, back.b, 1))
    material.fog = false
    return material
  })()
  /** The edited mesh's surfaces, offset behind its wire: one per source material (a mesh has a slot each, 28.16.5). */
  private editMaterials = new Map<THREE.Material, THREE.Material>()
  /** The ones the current shading pass asked for: the others are let go at its end. */
  private editMaterialsUsed = new Set<THREE.Material>()
  private readonly constraint: THREE.LineSegments
  private loopPreview: THREE.LineSegments | null = null
  /** The knife's cut so far and the point under the pointer (28.16.8). */
  private knifePreview: THREE.LineSegments | null = null
  private readonly loopMaterial = new THREE.LineBasicMaterial({ color: '#ffd23f', depthTest: false, transparent: true, toneMapped: false })
  private palette: ViewportPalette
  private state: StudioState | null = null
  private frame = 0
  private disposed = false
  private width = 1
  private height = 1
  private readonly observer: ResizeObserver
  private modelTokens = 0

  constructor(private readonly host: HTMLElement, palette: ViewportPalette, private readonly callbacks: EngineCallbacks) {
    this.palette = palette
    this.renderer = new THREE.WebGPURenderer({ antialias: true, powerPreference: 'high-performance', forceWebGL: forceWebGL() })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    // never the whole frame: see "Tone mapping is per material" above
    this.renderer.toneMapping = THREE.NoToneMapping
    this.renderer.onDeviceLost = () => {
      if (this.disposed || this.lost) return
      this.lost = true
      this.callbacks.onLost?.()
    }
    const canvas = this.renderer.domElement
    canvas.style.display = 'block'
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.touchAction = 'none'
    canvas.style.outline = 'none'
    host.append(canvas)
    this.ready = this.renderer.init().then(
      () => {
        if (this.disposed) return
        this.initialized = true
        this.backend = (this.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2'
        this.callbacks.onBackend?.(this.backend)
        this.resize()
        if (this.state) this.applyShading(this.state)
        this.requestRender()
      },
      (error: unknown) => {
        if (!this.disposed) this.callbacks.onFailed?.()
        throw error
      },
    )
    // a renderer that never starts is reported once, through onFailed
    this.ready.catch(() => {})
    setToneMapped(this.defaultPbr, true)
    this.navigator = new Navigator(() => {
      this.requestRender()
      this.callbacks.onView()
    })
    this.scene.add(this.world, this.grid.mesh, this.cursor, this.hemisphere, this.key, this.key.target, this.proxy, this.outline.mesh)
    this.lineMaterials = {
      normal: new THREE.LineBasicMaterial({ toneMapped: false }),
      selected: new THREE.LineBasicMaterial({ toneMapped: false }),
      active: new THREE.LineBasicMaterial({ toneMapped: false }),
    }
    this.wireMaterials = {
      normal: new THREE.LineBasicMaterial({ toneMapped: false, transparent: true, opacity: 0.55 }),
      selected: new THREE.LineBasicMaterial({ toneMapped: false }),
      active: new THREE.LineBasicMaterial({ toneMapped: false }),
    }
    this.overlay = new EditOverlay(this.overlayColors())
    const constraintGeometry = new THREE.BufferGeometry()
    constraintGeometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -1e4, 0, 0, 1e4], 3))
    this.constraint = new THREE.LineSegments(constraintGeometry, new THREE.LineBasicMaterial({ depthTest: false, transparent: true, opacity: 0.9, toneMapped: false }))
    this.constraint.visible = false
    this.constraint.frustumCulled = false
    this.constraint.renderOrder = 5
    this.scene.add(this.constraint)

    this.gizmo = new TransformControls(this.navigator.camera, canvas)
    this.gizmo.setSpace('local')
    this.gizmo.size = 0.9
    this.scene.add(this.gizmo.getHelper())
    this.gizmo.addEventListener('change', () => this.requestRender())
    this.gizmo.addEventListener('mouseDown', () => {
      this.gizmoStart = { position: this.proxy.position.clone(), quaternion: this.proxy.quaternion.clone() }
      this.callbacks.onGizmoStart()
    })
    this.gizmo.addEventListener('objectChange', () => {
      if (this.gizmoStart) this.callbacks.onGizmoChange(this.gizmoValue())
    })
    this.gizmo.addEventListener('mouseUp', () => {
      this.gizmoStart = null
      this.proxy.scale.set(1, 1, 1)
      this.callbacks.onGizmoEnd()
    })

    this.hemisphere.layers.enable(PROBE_LAYER)
    this.key.layers.enable(PROBE_LAYER)
    this.setPalette(palette)
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(host)
    this.resize()
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement
  }

  /** Draw a frame now (the development benchmark's, `window.__studio3d`). */
  renderNow(): void {
    this.render()
  }

  /** Until the GPU has finished what it was given (the development benchmark's). */
  async gpuIdle(): Promise<void> {
    const backend = this.renderer.backend as { isWebGPUBackend?: boolean; device?: GPUDevice; gl?: WebGL2RenderingContext }
    if (backend.isWebGPUBackend && backend.device) await backend.device.queue.onSubmittedWorkDone()
    else backend.gl?.finish()
  }

  get gizmoDragging(): boolean {
    return this.gizmo.dragging
  }

  /** Whether the pointer is over a gizmo handle (it would take a press). */
  get gizmoHovered(): boolean {
    return this.gizmo.axis !== null && this.gizmo.enabled && !!this.gizmo.object
  }

  setPalette(palette: ViewportPalette): void {
    this.palette = palette
    this.grid.setColors(palette.grid, palette.gridMajor)
    this.lineMaterials.normal.color.set(palette.helper)
    this.lineMaterials.selected.color.set(palette.selected)
    this.lineMaterials.active.color.set(palette.active)
    this.wireMaterials.normal.color.set(palette.wire)
    this.wireMaterials.selected.color.set(palette.selected)
    this.wireMaterials.active.color.set(palette.active)
    this.outline.setColors(palette.selected, palette.active)
    this.overlay.setColors(this.overlayColors())
    this.defaultPbr.color.set(palette.surface)
    for (const material of this.solid.values()) material.dispose()
    this.solid.clear()
    if (this.state) this.sync(this.state)
    this.requestRender()
  }

  private overlayColors(): OverlayColors {
    const p = this.palette
    return { vertex: new THREE.Color(p.vertex), edge: new THREE.Color(p.edge), selected: new THREE.Color(p.selected), active: new THREE.Color(p.active), face: new THREE.Color(p.face) }
  }

  /* ---------------- size and frames ---------------- */

  private resize(): void {
    if (this.disposed) return
    this.width = Math.max(1, this.host.clientWidth)
    this.height = Math.max(1, this.host.clientHeight)
    this.renderer.setSize(this.width, this.height, false)
    this.navigator.setSize(this.width, this.height)
    this.outline.setSize(this.width, this.height, this.renderer.getPixelRatio())
    this.overlay.setPixelRatio(this.renderer.getPixelRatio())
    if (this.navigator.inCameraView && this.state) this.followCamera(this.state.doc)
    this.requestRender()
    this.callbacks.onView()
  }

  get size(): { width: number; height: number } {
    return { width: this.width, height: this.height }
  }

  requestRender(): void {
    if (this.disposed || this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.render()
    })
  }

  private render(): void {
    // before the renderer has started, after it has lost its device: nothing to draw with
    if (this.disposed || !this.initialized || this.lost) return
    const animating = this.navigator.tick()
    const camera = this.navigator.camera
    this.gizmo.camera = camera
    const state = this.state
    const orthographic = camera instanceof THREE.OrthographicCamera
    const named = this.navigator.named
    const plane: GridPlane = orthographic && (named === 'front' || named === 'back') ? 'xy' : orthographic && (named === 'right' || named === 'left') ? 'zy' : 'xz'
    this.grid.setPlane(plane)
    this.grid.mesh.visible = (state?.overlays.grid ?? true) && !this.navigator.inCameraView
    this.grid.update(camera, this.navigator.state.target, this.navigator.unitsPerPixel(), orthographic, state?.overlays.axes ?? true)
    // the solid look's studio light comes from over the viewer's left shoulder
    const q = camera.quaternion
    const toLight = new THREE.Vector3(-0.45, 0.75, 0.55).applyQuaternion(q).normalize()
    this.key.position.copy(toLight)
    this.key.target.position.set(0, 0, 0)
    this.key.updateMatrixWorld()
    this.key.target.updateMatrixWorld()
    this.sizeOnScreen(camera)
    // the outline's mask first; its edge is drawn inside the frame itself
    const outlined = !!state && state.mode === 'object' && state.overlays.outline && state.selection.ids.length > 0
    if (outlined) this.outline.renderMask(this.renderer, this.scene, camera)
    this.outline.mesh.visible = outlined
    this.renderer.autoClear = true
    this.renderer.render(this.scene, camera)
    if (animating) this.requestRender()
  }

  /** Lights' icons and the 3D cursor keep their size on screen, and face the view. */
  private sizeOnScreen(camera: THREE.PerspectiveCamera | THREE.OrthographicCamera): void {
    const worldPosition = new THREE.Vector3()
    const worldQuaternion = new THREE.Quaternion()
    const worldScale = new THREE.Vector3()
    for (const entry of this.entries.values()) {
      const helper = entry.helper
      if (!helper?.screenSized.length) continue
      entry.root.updateWorldMatrix(true, false)
      entry.root.matrixWorld.decompose(worldPosition, worldQuaternion, worldScale)
      const s = (this.unitsPerPixelAt(worldPosition, camera) * 12) / Math.max(1e-6, Math.max(Math.abs(worldScale.x), Math.abs(worldScale.y), Math.abs(worldScale.z)))
      const facing = worldQuaternion.clone().invert().multiply(camera.quaternion)
      for (const part of helper.screenSized) {
        part.scale.setScalar(s)
        part.quaternion.copy(facing)
      }
    }
    this.cursor.scale.setScalar(this.unitsPerPixelAt(this.cursor.position, camera) * 11)
    this.cursor.quaternion.copy(camera.quaternion)
  }

  unitsPerPixelAt(point: THREE.Vector3, camera = this.navigator.camera): number {
    if (camera instanceof THREE.OrthographicCamera) return (camera.top - camera.bottom) / camera.zoom / this.height
    const perspective = camera as THREE.PerspectiveCamera
    const forward = new THREE.Vector3()
    perspective.getWorldDirection(forward)
    const depth = Math.max(1e-3, point.clone().sub(perspective.position).dot(forward))
    return (2 * depth * Math.tan(toRadians(perspective.fov / 2))) / this.height
  }

  /* ---------------- keeping the scene in step ---------------- */

  sync(state: StudioState): void {
    if (this.disposed) return
    const previous = this.state
    this.state = state
    const { doc } = state
    for (const [id, entry] of [...this.entries]) {
      const object = doc.objects[id]
      if (!object || object.type !== entry.object.type) this.removeEntry(id)
    }
    for (const id of doc.order) {
      const object = doc.objects[id]
      if (!object) continue
      const entry = this.entries.get(id) ?? this.createEntry(object)
      this.updateEntry(entry, object, state)
    }
    for (const id of doc.order) {
      const entry = this.entries.get(id)
      const object = doc.objects[id]
      if (!entry || !object) continue
      const parent = object.parentId ? this.entries.get(object.parentId)?.root ?? this.world : this.world
      if (entry.root.parent !== parent) parent.add(entry.root)
    }
    if (!previous || previous.doc.materials !== doc.materials) this.materials.prune(doc)
    this.world.updateMatrixWorld(true)
    this.applyShading(state)
    this.applySelection(state)
    this.applyEdit(state)
    this.cursor.position.set(...doc.cursor)
    this.updateGizmo(state)
    if (this.navigator.inCameraView) this.followCamera(doc)
    this.requestRender()
  }

  private createEntry(object: SceneObject): Entry {
    const root = new THREE.Group()
    root.name = object.id
    root.userData.studioId = object.id
    const entry: Entry = { id: object.id, object, root }
    this.entries.set(object.id, entry)
    this.world.add(root)
    return entry
  }

  private removeEntry(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    // children keep living: they are re-parented in this same sync
    for (const child of [...entry.root.children]) {
      if (child.userData.studioId) this.world.add(child)
    }
    if (this.overlay.group.parent === entry.root) entry.root.remove(this.overlay.group)
    entry.root.removeFromParent()
    entry.surface?.geometry.dispose()
    entry.wire?.geometry.dispose()
    entry.helper?.dispose()
    if (entry.model) releaseObject(entry.model)
    entry.light?.dispose()
    this.entries.delete(id)
  }

  private updateEntry(entry: Entry, object: SceneObject, state: StudioState): void {
    const root = entry.root
    root.position.set(...object.position)
    root.rotation.set(toRadians(object.rotation[0]), toRadians(object.rotation[1]), toRadians(object.rotation[2]), 'XYZ')
    root.scale.set(...object.scale)
    root.visible = !object.hidden
    entry.object = object
    if (object.type === 'mesh') this.updateMesh(entry, object, state.doc, state.edit?.objectId === object.id ? state.edit.hidden : undefined)
    else if (object.type === 'light') this.updateLight(entry, object)
    else if (object.type === 'camera') this.updateCamera(entry, object, state.doc)
    else if (object.type === 'empty') this.updateEmpty(entry, object)
    else this.updateModel(entry, object)
  }

  private updateMesh(entry: Entry, object: MeshObject, doc: SceneDoc, hidden?: Hidden): void {
    const base = doc.meshes[object.meshId]
    if (!base) return
    if (base === entry.base && object.modifiers === entry.modifiers && object.smooth === entry.smooth && hidden === entry.hiddenPart && entry.surface) return
    entry.hiddenPart = hidden
    entry.base = base
    entry.modifiers = object.modifiers
    entry.smooth = object.smooth
    // what Edit Mode hides is not drawn (28.16.9)
    const evaluated = object.modifiers.some((m) => m.enabled) ? evaluate(hasHidden(hidden) ? removeElements(base, new Set(), hidden.faces) : base, object.modifiers) : visibleMesh(base, hidden)
    const buffers = meshBuffers(evaluated, object.smooth)
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(buffers.position, 3))
    geometry.setAttribute('normal', new THREE.BufferAttribute(buffers.normal, 3))
    geometry.setAttribute('uv', new THREE.BufferAttribute(buffers.uv, 2))
    // one run of triangles per material slot (28.16.5): drawn with the object's slot list
    for (const group of buffers.groups) geometry.addGroup(group.start, group.count, group.slot)
    entry.slotCount = buffers.groups.reduce((most, group) => Math.max(most, group.slot + 1), 1)
    geometry.computeBoundingSphere()
    geometry.computeBoundingBox()
    const wireGeometry = new THREE.BufferGeometry()
    wireGeometry.setAttribute('position', new THREE.BufferAttribute(buffers.lines, 3))
    if (!entry.surface || !entry.wire) {
      entry.surface = new THREE.Mesh(geometry, this.defaultPbr)
      entry.surface.userData.studioSurface = true
      entry.wire = new THREE.LineSegments(wireGeometry, this.wireMaterials.normal)
      entry.wire.renderOrder = 1
      entry.root.add(entry.surface, entry.wire)
    } else {
      entry.surface.geometry.dispose()
      entry.surface.geometry = geometry
      entry.wire.geometry.dispose()
      entry.wire.geometry = wireGeometry
    }
  }

  private updateLight(entry: Entry, object: LightObject): void {
    const data = object.light
    if (entry.lightData === data && entry.light) return
    entry.lightData = data
    if (entry.light) {
      entry.light.removeFromParent()
      entry.light.dispose()
    }
    entry.helper?.group.removeFromParent()
    entry.helper?.dispose()
    let light: THREE.Light
    if (data.kind === 'spot') {
      const spot = new THREE.SpotLight(data.color, data.intensity, data.range, toRadians(Math.min(179, data.angle) / 2), data.blend, 2)
      spot.target.position.set(0, 0, -1)
      spot.add(spot.target)
      light = spot
    } else if (data.kind === 'sun') {
      const sun = new THREE.DirectionalLight(data.color, data.intensity)
      sun.target.position.set(0, 0, -1)
      sun.add(sun.target)
      light = sun
    } else if (data.kind === 'area') {
      light = new THREE.RectAreaLight(data.color, data.intensity, data.width, data.height)
      if (!rectAreaLoaded) {
        void loadRectArea()
          .then(() => {
            if (this.disposed || !this.state) return
            this.applyShading(this.state)
            this.requestRender()
          })
          .catch(() => {})
      }
    } else {
      light = new THREE.PointLight(data.color, data.intensity, data.range, 2)
    }
    entry.light = light
    light.layers.enable(PROBE_LAYER)
    entry.root.add(light)
    entry.helper = lightHelper(data, this.lineMaterials.normal)
    entry.root.add(entry.helper.group)
  }

  private updateCamera(entry: Entry, object: CameraObject, doc: SceneDoc): void {
    const aspect = doc.output.width / Math.max(1, doc.output.height)
    const active = doc.activeCameraId === object.id
    const key = JSON.stringify([object.camera, aspect, active])
    if (entry.helperKey === key && entry.helper) return
    entry.helperKey = key
    entry.helper?.group.removeFromParent()
    entry.helper?.dispose()
    entry.helper = cameraHelper(object.camera, aspect, this.lineMaterials.normal, active)
    entry.root.add(entry.helper.group)
  }

  private updateEmpty(entry: Entry, object: EmptyObject): void {
    const key = `${object.display}:${object.size}`
    if (entry.helperKey === key && entry.helper) return
    entry.helperKey = key
    entry.helper?.group.removeFromParent()
    entry.helper?.dispose()
    entry.helper = emptyHelper(object.display, object.size, this.lineMaterials.normal)
    entry.root.add(entry.helper.group)
  }

  private updateModel(entry: Entry, object: ModelObject): void {
    if (entry.modelAsset === object.assetId) return
    entry.modelAsset = object.assetId
    if (entry.model) {
      entry.model.removeFromParent()
      releaseObject(entry.model)
      entry.model = undefined
    }
    const token = ++this.modelTokens
    entry.modelToken = token
    loadModel(object.assetId)
      .then((model) => {
        if (this.disposed || entry.modelToken !== token || this.entries.get(entry.id) !== entry) {
          releaseObject(model)
          return
        }
        // a model's own materials as node materials, so Material preview can tone-map them itself
        const converted = new Map<THREE.Material, THREE.Material>()
        const toNode = (material: THREE.Material): THREE.Material => {
          if ((material as THREE.NodeMaterial).isNodeMaterial) return material
          let node = converted.get(material)
          if (!node) {
            node = this.renderer.library.fromMaterial(material) ?? material
            converted.set(material, node)
          }
          return node
        }
        model.traverse((child) => {
          if (!(child instanceof THREE.Mesh)) return
          child.material = Array.isArray(child.material) ? child.material.map(toNode) : toNode(child.material)
          child.userData.studioOriginal = child.material
        })
        entry.model = model
        entry.root.add(model)
        this.world.updateMatrixWorld(true)
        if (this.state) {
          this.applyShading(this.state)
          this.applySelection(this.state)
        }
        this.requestRender()
      })
      .catch(() => {
        if (!this.disposed && entry.modelToken === token) this.callbacks.onAssetError(entry.object.name)
      })
  }

  /* ---------------- materials and shading ---------------- */

  private pbrMaterial(doc: SceneDoc, materialId: string | null): THREE.Material {
    return (materialId && this.materials.get(doc, materialId)) || this.defaultPbr
  }

  private texture(assetId: string): Promise<THREE.Texture | null> {
    let pending = this.textures.get(assetId)
    if (!pending) {
      pending = getAssetUrl(assetId)
        .then((url) => (url ? new THREE.TextureLoader().loadAsync(url) : null))
        .then((texture) => {
          if (texture) {
            texture.colorSpace = THREE.SRGBColorSpace
            texture.anisotropy = this.initialized ? Math.min(8, this.renderer.getMaxAnisotropy()) : 1
          }
          return texture
        })
        .catch(() => null)
      this.textures.set(assetId, pending)
    }
    return pending
  }

  private solidMaterial(color: string, xray: boolean): THREE.MeshStandardMaterial {
    const key = `${color}|${xray}`
    let material = this.solid.get(key)
    if (!material) {
      material = new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0, transparent: xray, opacity: xray ? 0.32 : 1, depthWrite: !xray })
      this.solid.set(key, material)
    }
    return material
  }

  /** The studio light of Material preview: a soft room, fetched the first time it is looked at. */
  private environment(): THREE.Texture | null {
    if (!this.environmentMap && !this.environmentLoading) {
      this.environmentLoading = true
      this.environmentPending = Promise.all([import('three/addons/environments/RoomEnvironment.js'), this.ready])
        .then(([{ RoomEnvironment }]) => {
          if (this.disposed || this.lost) return
          const generator = new THREE.PMREMGenerator(this.renderer)
          const room = new RoomEnvironment()
          this.environmentMap = generator.fromScene(room, 0.04).texture
          room.dispose()
          generator.dispose()
          if (this.state) this.applyShading(this.state)
          this.requestRender()
        })
        .catch(() => {
          this.environmentLoading = false
        })
    }
    return this.environmentMap
  }

  private applyShading(state: StudioState): void {
    const { shading, doc } = state
    const material = shading === 'material'
    this.scene.background = new THREE.Color(material ? doc.world.background : this.palette.background)
    this.scene.environment = material ? this.environment() : null
    this.scene.environmentIntensity = doc.world.environment ? doc.world.environmentStrength : 0.25
    this.hemisphere.visible = shading === 'solid'
    this.key.visible = shading === 'solid'
    // in the wireframe look the wires are all there is: light on the dark ground, fully drawn
    this.wireMaterials.normal.color.set(shading === 'wireframe' ? this.palette.wireframe : this.palette.wire)
    this.wireMaterials.normal.opacity = shading === 'wireframe' ? 0.9 : 0.55
    const xray = state.xray && shading === 'solid'
    const editing = state.mode === 'edit' ? state.edit?.objectId ?? null : null
    for (const entry of this.entries.values()) {
      const object = entry.object
      // an area light waits for its tables
      if (entry.light) entry.light.visible = material && state.sceneLights && (rectAreaLoaded || !(entry.light instanceof THREE.RectAreaLight))
      if (entry.helper) entry.helper.group.visible = state.overlays.helpers
      if (object.type === 'mesh' && entry.surface && entry.wire) {
        entry.surface.visible = shading !== 'wireframe'
        // a material per slot, as many as the faces reach; an empty slot (or one past the list) draws the default
        const slotMaterial = (slot: number): THREE.Material => {
          const id = object.slots[slot] ?? null
          const color = id && doc.materials[id] ? doc.materials[id].color : this.palette.surface
          return material ? this.pbrMaterial(doc, id) : this.solidMaterial(color, xray)
        }
        const count = Math.max(1, entry.slotCount ?? 1)
        let surface: THREE.Material | THREE.Material[] = state.overlays.faceOrientation
          ? this.faceOrientation
          : count === 1
            ? slotMaterial(0)
            : Array.from({ length: count }, (_, slot) => slotMaterial(slot))
        if (editing === entry.id) surface = Array.isArray(surface) ? surface.map((m) => this.offsetMaterial(m)) : this.offsetMaterial(surface)
        if ((Array.isArray(surface) ? surface : [surface]).some((m) => (m as { anisotropyNode?: unknown }).anisotropyNode)) addTangents(entry.surface.geometry)
        entry.surface.material = surface
        entry.wire.visible = editing !== entry.id && (shading === 'wireframe' || state.overlays.wireframe)
      }
      if (object.type === 'model' && entry.model) {
        const override = object.materialId && doc.materials[object.materialId] ? object.materialId : null
        entry.model.traverse((child) => {
          if (!(child instanceof THREE.Mesh)) return
          const original = child.userData.studioOriginal as THREE.Material | THREE.Material[]
          child.material = override
            ? material
              ? this.pbrMaterial(doc, override)
              : this.solidMaterial(doc.materials[override].color, xray)
            : original
          const list: THREE.Material[] = Array.isArray(child.material) ? child.material : [child.material]
          for (const m of list) {
            // a model's own materials are lit in both looks, tone-mapped in Material preview only
            if (!override) setToneMapped(m, material)
            const wireframe = shading === 'wireframe'
            if ('wireframe' in m && (m as THREE.MeshStandardMaterial).wireframe !== wireframe) {
              ;(m as THREE.MeshStandardMaterial).wireframe = wireframe
              m.needsUpdate = true
            }
          }
        })
      }
    }
    for (const [source, offset] of this.editMaterials) {
      if (this.editMaterialsUsed.has(source)) continue
      offset.dispose()
      this.editMaterials.delete(source)
    }
    this.editMaterialsUsed.clear()
  }

  /** The edited mesh's surface sits a hair behind its own wire and dots. */
  private offsetMaterial(source: THREE.Material): THREE.Material {
    this.editMaterialsUsed.add(source)
    let material = this.editMaterials.get(source)
    if (!material) {
      material = source.clone()
      material.polygonOffset = true
      material.polygonOffsetFactor = 1
      material.polygonOffsetUnits = 1
      this.editMaterials.set(source, material)
    }
    return material
  }

  private applySelection(state: StudioState): void {
    const selected = new Set(state.mode === 'object' ? state.selection.ids : [])
    const active = state.mode === 'object' ? state.selection.active : null
    for (const entry of this.entries.values()) {
      const isActive = entry.id === active && selected.has(entry.id)
      const isSelected = selected.has(entry.id)
      const layer = (object: THREE.Object3D) => {
        object.layers.set(0)
        if (isActive) object.layers.enable(ACTIVE_LAYER)
        else if (isSelected) object.layers.enable(OUTLINE_LAYER)
      }
      if (entry.surface) layer(entry.surface)
      entry.model?.traverse((child) => {
        if (child instanceof THREE.Mesh) layer(child)
      })
      const look = isActive ? 'active' : isSelected ? 'selected' : 'normal'
      if (entry.wire) entry.wire.material = this.wireMaterials[look]
      if (entry.helper) {
        entry.helper.group.traverse((child) => {
          if (child instanceof THREE.LineSegments) child.material = this.lineMaterials[look]
          if (child instanceof THREE.Mesh) (child.material as THREE.MeshBasicMaterial).color.copy(this.lineMaterials[look].color)
        })
      }
    }
  }

  private applyEdit(state: StudioState): void {
    const target = editMesh(state)
    if (!target) {
      this.overlay.group.removeFromParent()
      this.overlay.reset()
      this.showLoopCut(null)
      return
    }
    const entry = this.entries.get(target.object.id)
    if (!entry) return
    if (this.overlay.group.parent !== entry.root) entry.root.add(this.overlay.group)
    this.overlay.update(visibleMesh(target.mesh, target.edit.hidden), target.edit.selection, target.edit.selectMode, state.xray || state.shading === 'wireframe', target.edit.hidden)
  }

  /* ---------------- the gizmo ---------------- */

  private modal = false

  /** While G, R or S runs, the gizmo steps aside. */
  setModal(active: boolean): void {
    this.modal = active
    if (this.state) this.updateGizmo(this.state)
    this.requestRender()
  }

  private updateGizmo(state: StudioState): void {
    if (this.gizmo.dragging) return
    const mode = state.tool === 'move' ? 'translate' : state.tool === 'rotate' ? 'rotate' : state.tool === 'scale' ? 'scale' : null
    const pivot = mode && !state.readOnly && !this.modal ? this.pivotOf(state) : null
    if (!mode || !pivot) {
      this.gizmo.detach()
      return
    }
    this.proxy.position.copy(pivot.position)
    this.proxy.quaternion.copy(pivot.quaternion)
    this.proxy.scale.set(1, 1, 1)
    this.proxy.updateMatrixWorld(true)
    if (this.gizmo.object !== this.proxy) this.gizmo.attach(this.proxy)
    this.gizmo.setMode(mode)
    this.gizmo.setTranslationSnap(state.snap ? state.snapIncrement : null)
    this.gizmo.setRotationSnap(state.snap ? toRadians(15) : null)
    this.gizmo.setScaleSnap(state.snap ? 0.1 : null)
  }

  /** Where the selection's handle sits, and which way its axes point. */
  pivotOf(state: StudioState): { position: THREE.Vector3; quaternion: THREE.Quaternion } | null {
    const { doc } = state
    const target = editMesh(state)
    const quaternion = new THREE.Quaternion()
    if (target) {
      const verts = target.edit.selection.verts
      if (!verts.size) return null
      const entry = this.entries.get(target.object.id)
      if (!entry) return null
      const p = target.mesh.positions
      const center = new THREE.Vector3()
      for (const v of verts) center.add(new THREE.Vector3(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]))
      center.divideScalar(verts.size).applyMatrix4(entry.root.matrixWorld)
      if (state.orientation === 'local') entry.root.matrixWorld.decompose(new THREE.Vector3(), quaternion, new THREE.Vector3())
      return { position: state.pivot === 'cursor' ? new THREE.Vector3(...doc.cursor) : center, quaternion }
    }
    const ids = state.selection.ids.filter((id) => this.entries.has(id) && !doc.objects[id]?.hidden && !doc.objects[id]?.locked)
    if (!ids.length) return null
    const positions = ids.map((id) => new THREE.Vector3().setFromMatrixPosition(this.entries.get(id)!.root.matrixWorld))
    let position = positions.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(positions.length)
    const activeEntry = state.selection.active ? this.entries.get(state.selection.active) : undefined
    if (state.pivot === 'cursor') position = new THREE.Vector3(...doc.cursor)
    else if (state.pivot === 'active' && activeEntry) position = new THREE.Vector3().setFromMatrixPosition(activeEntry.root.matrixWorld)
    if (state.orientation === 'local') (activeEntry ?? this.entries.get(ids[0])!).root.matrixWorld.decompose(new THREE.Vector3(), quaternion, new THREE.Vector3())
    return { position, quaternion }
  }

  private gizmoValue(): TransformValue {
    const start = this.gizmoStart!
    const mode = this.gizmo.mode
    if (mode === 'translate') return { kind: 'translate', translate: this.proxy.position.clone().sub(start.position) }
    if (mode === 'rotate') {
      const delta = this.proxy.quaternion.clone().multiply(start.quaternion.clone().invert()).normalize()
      const angle = 2 * Math.acos(Math.min(1, Math.abs(delta.w)))
      const s = Math.sqrt(Math.max(0, 1 - delta.w * delta.w))
      const axis = s < 1e-6 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(delta.x / s, delta.y / s, delta.z / s)
      return { kind: 'rotate', axis: delta.w < 0 ? axis.negate() : axis, angle }
    }
    return { kind: 'scale', scale: this.proxy.scale.clone() }
  }

  /* ---------------- overlays the interaction draws ---------------- */

  /** The line a constrained move follows. */
  setConstraint(line: { origin: THREE.Vector3; direction: THREE.Vector3; color: string } | null): void {
    if (!line) {
      this.constraint.visible = false
    } else {
      this.constraint.visible = true
      this.constraint.position.copy(line.origin)
      this.constraint.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), line.direction.clone().normalize())
      ;(this.constraint.material as THREE.LineBasicMaterial).color.set(line.color)
    }
    this.requestRender()
  }

  /** The loop a cut through this edge would make, drawn on the mesh being edited. */
  showLoopCut(edge: string | null, cuts = 1): void {
    if (this.loopPreview) {
      this.loopPreview.removeFromParent()
      this.loopPreview.geometry.dispose()
      this.loopPreview = null
    }
    const state = this.state
    const target = state ? editMesh(state) : null
    if (!edge || !target) {
      this.requestRender()
      return
    }
    const entry = this.entries.get(target.object.id)
    const mesh = target.mesh
    const steps = ringSteps(mesh, edge)
    if (!entry || steps.length < 2) return
    const p = mesh.positions
    const at = (a: number, b: number, t: number) => [p[a * 3] + (p[b * 3] - p[a * 3]) * t, p[a * 3 + 1] + (p[b * 3 + 1] - p[a * 3 + 1]) * t, p[a * 3 + 2] + (p[b * 3 + 2] - p[a * 3 + 2]) * t]
    const byEdge = edgeFaces(mesh)
    const first = new Set(byEdge.get(edgeKey(...steps[0])) ?? [])
    const closed = steps.length > 2 && (byEdge.get(edgeKey(...steps[steps.length - 1])) ?? []).some((f) => first.has(f))
    const points: number[] = []
    const n = Math.max(1, Math.round(cuts))
    for (let k = 1; k <= n; k++) {
      const t = k / (n + 1)
      for (let i = 0; i < steps.length - (closed ? 0 : 1); i++) {
        const [a0, b0] = steps[i]
        const [a1, b1] = steps[(i + 1) % steps.length]
        points.push(...at(a0, b0, t), ...at(a1, b1, t))
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
    this.loopPreview = new THREE.LineSegments(geometry, this.loopMaterial)
    this.loopPreview.renderOrder = 6
    this.loopPreview.frustumCulled = false
    entry.root.add(this.loopPreview)
    this.requestRender()
  }

  /* ---------------- looking ---------------- */

  /** Look through the active camera, fitting its frame in the viewport with a margin. */
  lookThroughActive(doc: SceneDoc): boolean {
    const camera = doc.activeCameraId ? doc.objects[doc.activeCameraId] : undefined
    if (!camera || camera.type !== 'camera') return false
    this.navigator.lookThrough(this.throughOf(camera, doc))
    return true
  }

  private followCamera(doc: SceneDoc): void {
    const camera = doc.activeCameraId ? doc.objects[doc.activeCameraId] : undefined
    if (!camera || camera.type !== 'camera') {
      this.navigator.lookThrough(null)
      return
    }
    this.navigator.updateThrough(this.throughOf(camera, doc))
  }

  private throughOf(camera: CameraObject, doc: SceneDoc) {
    const entry = this.entries.get(camera.id)
    entry?.root.updateWorldMatrix(true, false)
    const matrix = entry ? entry.root.matrixWorld.clone() : new THREE.Matrix4()
    // no scale in a camera's view
    const position = new THREE.Vector3()
    const quaternion = new THREE.Quaternion()
    matrix.decompose(position, quaternion, new THREE.Vector3())
    matrix.compose(position, quaternion, new THREE.Vector3(1, 1, 1))
    const frame = this.cameraFrame(doc)
    const outputAspect = doc.output.width / Math.max(1, doc.output.height)
    const outputFov = lensToFov(camera.camera.lens, outputAspect)
    const viewFov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(toRadians(outputFov / 2)) * (this.height / frame.h)))
    return {
      matrix,
      fov: viewFov,
      projection: camera.camera.projection,
      orthoScale: camera.camera.orthoScale * (this.width / frame.w),
      near: camera.camera.clipStart,
      far: camera.camera.clipEnd,
    }
  }

  /** The output frame inside the viewport while looking through a camera (CSS pixels). */
  cameraFrame(doc: SceneDoc): ScreenRect {
    const aspect = doc.output.width / Math.max(1, doc.output.height)
    const margin = 0.88
    let w = this.width * margin
    let h = w / aspect
    if (h > this.height * margin) {
      h = this.height * margin
      w = h * aspect
    }
    return { x: (this.width - w) / 2, y: (this.height - h) / 2, w, h }
  }

  get namedView(): NamedView {
    return this.navigator.named
  }

  /** The world matrix of the view, for "align camera to view". */
  viewMatrix(): THREE.Matrix4 {
    return this.navigator.viewMatrixWorld()
  }

  /** Bounds of objects (all visible ones, or these), as a sphere. */
  boundsOf(ids?: readonly string[]): THREE.Sphere | null {
    const box = new THREE.Box3()
    const point = new THREE.Vector3()
    const list = ids ? ids.map((id) => this.entries.get(id)).filter((e): e is Entry => !!e) : [...this.entries.values()]
    for (const entry of list) {
      if (!this.visibleInWorld(entry.root)) continue
      entry.root.updateWorldMatrix(true, false)
      if (entry.surface?.geometry.boundingBox) {
        box.union(entry.surface.geometry.boundingBox.clone().applyMatrix4(entry.surface.matrixWorld))
      } else if (entry.model) {
        box.union(new THREE.Box3().setFromObject(entry.model))
      } else {
        box.expandByPoint(point.setFromMatrixPosition(entry.root.matrixWorld))
      }
    }
    if (box.isEmpty()) return null
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    sphere.radius = Math.max(sphere.radius, 0.5)
    return sphere
  }

  /** Bounds of the selected elements of the mesh being edited. */
  editBounds(state: StudioState): THREE.Sphere | null {
    const target = editMesh(state)
    const entry = target ? this.entries.get(target.object.id) : undefined
    if (!target || !entry) return null
    const verts = target.edit.selection.verts.size ? [...target.edit.selection.verts] : Array.from({ length: target.mesh.positions.length / 3 }, (_, i) => i)
    const points = verts.map((v) => new THREE.Vector3(target.mesh.positions[v * 3], target.mesh.positions[v * 3 + 1], target.mesh.positions[v * 3 + 2]).applyMatrix4(entry.root.matrixWorld))
    if (!points.length) return null
    const sphere = new THREE.Sphere().setFromPoints(points)
    sphere.radius = Math.max(sphere.radius, 0.3)
    return sphere
  }

  private visibleInWorld(object: THREE.Object3D): boolean {
    let current: THREE.Object3D | null = object
    while (current) {
      if (!current.visible) return false
      current = current.parent
    }
    return true
  }

  /* ---------------- picking ---------------- */

  /** Screen position (CSS pixels) and depth of a world point; null behind the camera. */
  project(point: THREE.Vector3): { x: number; y: number; z: number } | null {
    const p = point.clone().project(this.navigator.camera)
    if (p.z < -1 || p.z > 1) return null
    return { x: ((p.x + 1) / 2) * this.width, y: ((1 - p.y) / 2) * this.height, z: p.z }
  }

  ndc(x: number, y: number): THREE.Vector2 {
    return new THREE.Vector2((x / this.width) * 2 - 1, 1 - (y / this.height) * 2)
  }

  ray(x: number, y: number): THREE.Ray {
    const caster = new THREE.Raycaster()
    caster.setFromCamera(this.ndc(x, y), this.navigator.camera)
    return caster.ray.clone()
  }

  /** The first visible surface under a point, else the floor, else the plane through the view's target. */
  surfacePoint(x: number, y: number): THREE.Vector3 {
    const caster = new THREE.Raycaster()
    caster.setFromCamera(this.ndc(x, y), this.navigator.camera)
    const surfaces: THREE.Object3D[] = []
    for (const entry of this.entries.values()) {
      if (!this.visibleInWorld(entry.root)) continue
      if (entry.surface) surfaces.push(entry.surface)
      if (entry.model) surfaces.push(entry.model)
    }
    const hit = caster.intersectObjects(surfaces, true)[0]
    if (hit) return hit.point
    const floor = caster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3())
    return floor ?? this.navigator.pointOnTargetPlane(this.ndc(x, y))
  }

  /**
   * The geometry a move would snap to at a screen point (28.16.9), in world
   * space: the vertex, edge point or edge middle nearest the pointer within
   * the radius (among about as near, the one in front; seen or not), or the
   * surface under it with its normal. What is moving is left out.
   */
  snapTarget(state: StudioState, x: number, y: number, kind: Exclude<SnapTarget, 'increment'>, moving: { objects: ReadonlySet<string>; verts: ReadonlySet<number> }, radius = 18): { point: THREE.Vector3; normal?: THREE.Vector3 } | null {
    const editing = state.edit?.objectId
    if (kind === 'face') {
      const caster = new THREE.Raycaster()
      caster.setFromCamera(this.ndc(x, y), this.navigator.camera)
      const surfaces: THREE.Object3D[] = []
      for (const entry of this.entries.values()) {
        if (!this.visibleInWorld(entry.root) || moving.objects.has(entry.id) || entry.id === editing) continue
        if (entry.surface) surfaces.push(entry.surface)
        if (entry.model) surfaces.push(entry.model)
      }
      const hit = caster.intersectObjects(surfaces, true)[0]
      if (!hit) return null
      const normal = hit.face?.normal.clone().applyMatrix3(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize()
      return { point: hit.point, normal }
    }
    let best: THREE.Vector3 | null = null
    let bestDistance = radius * radius
    let bestDepth = Infinity
    const offer = (screen: { x: number; y: number; z: number }, point: () => THREE.Vector3) => {
      const d = (screen.x - x) ** 2 + (screen.y - y) ** 2
      if (d > radius * radius || !(d < bestDistance - 4 || (d <= bestDistance + 4 && screen.z < bestDepth))) return
      best = point()
      bestDistance = Math.min(d, bestDistance)
      bestDepth = screen.z
    }
    for (const entry of this.entries.values()) {
      if (entry.object.type !== 'mesh' || !this.visibleInWorld(entry.root) || moving.objects.has(entry.id)) continue
      const source = state.doc.meshes[entry.object.meshId]
      if (!source) continue
      const mine = entry.id === editing
      const hidden = mine ? state.edit?.hidden : undefined
      const skip = (v: number) => mine && (moving.verts.has(v) || !!hidden?.verts.has(v))
      const mesh = visibleMesh(source, hidden)
      entry.root.updateWorldMatrix(true, false)
      const world = (v: number) => new THREE.Vector3(mesh.positions[v * 3], mesh.positions[v * 3 + 1], mesh.positions[v * 3 + 2]).applyMatrix4(entry.root.matrixWorld)
      if (kind === 'vertex') {
        for (let v = 0; v < mesh.positions.length / 3; v++) {
          if (skip(v)) continue
          const p = world(v)
          const s = this.project(p)
          if (s) offer(s, () => p)
        }
        continue
      }
      for (const [a, b] of allEdges(mesh)) {
        if (skip(a) || skip(b)) continue
        const pa = world(a)
        const pb = world(b)
        if (kind === 'edgeMid') {
          const p = pa.add(pb).multiplyScalar(0.5)
          const s = this.project(p)
          if (s) offer(s, () => p)
          continue
        }
        const sa = this.project(pa)
        const sb = this.project(pb)
        if (!sa || !sb) continue
        const c = closestOnSegment({ x, y }, sa, sb)
        // the point of the edge seen there: the nearest of the edge to the pointer's ray
        offer({ x: c.x, y: c.y, z: sa.z + (sb.z - sa.z) * c.t }, () => {
          const onEdge = new THREE.Vector3()
          this.ray(c.x, c.y).distanceSqToSegment(pa, pb, undefined, onEdge)
          return onEdge
        })
      }
    }
    return best ? { point: best } : null
  }

  private buildObjectPicks(): string[] {
    this.picker.reset()
    const ids: string[] = []
    const camera = this.navigator.camera
    const state = this.state
    for (const entry of this.entries.values()) {
      if (!this.visibleInWorld(entry.root) || entry.object.locked) continue
      if (state && entry.helper && !state.overlays.helpers && !entry.surface && !entry.model) continue
      ids.push(entry.id)
      const id = ids.length
      entry.root.updateWorldMatrix(true, true)
      if (entry.surface) this.picker.addSolid(entry.surface.geometry, entry.surface.matrixWorld, id, { doubleSided: true })
      entry.model?.traverse((child) => {
        if (child instanceof THREE.Mesh && child.visible) this.picker.addSolid(child.geometry, child.matrixWorld, id, { doubleSided: true })
      })
      if (entry.helper) {
        let matrix = entry.root.matrixWorld
        if (entry.helper.pickScreenSized) {
          const position = new THREE.Vector3().setFromMatrixPosition(matrix)
          const s = this.unitsPerPixelAt(position, camera) * 12
          matrix = new THREE.Matrix4().compose(position, new THREE.Quaternion(), new THREE.Vector3(s, s, s))
        }
        this.picker.addSolid(entry.helper.pick, matrix, id, { doubleSided: true })
      }
    }
    return ids
  }

  /** Read the pick scene back, once the renderer can draw; an empty buffer when it cannot. */
  private async readPicks(rect: ScreenRect): Promise<PickBuffer | null> {
    await this.ready
    if (this.disposed || this.lost) return null
    return this.picker.read(this.renderer, this.navigator.camera, this.width, this.height, rect)
  }

  /** The object under a point. */
  async pickObject(x: number, y: number): Promise<string | null> {
    const ids = this.buildObjectPicks()
    const r = 5
    const buffer = await this.readPicks({ x: x - r, y: y - r, w: r * 2 + 1, h: r * 2 + 1 })
    if (!buffer) return null
    const id = nearestId(buffer, x, y, r)
    return id === NOTHING ? null : ids[id - 1] ?? null
  }

  /** Which material slot of a mesh object is seen at a point: the face's there, else its first. */
  slotAt(objectId: string, x: number, y: number): number {
    const surface = this.entries.get(objectId)?.surface
    if (!surface) return 0
    const caster = new THREE.Raycaster()
    caster.setFromCamera(this.ndc(x, y), this.navigator.camera)
    return caster.intersectObject(surface, false)[0]?.face?.materialIndex ?? 0
  }

  /** Every object seen inside a rectangle. */
  async pickObjects(rect: ScreenRect): Promise<string[]> {
    const ids = this.buildObjectPicks()
    const buffer = await this.readPicks(rect)
    if (!buffer) return []
    const seen = new Set<number>()
    for (const id of buffer.ids) if (id !== NOTHING) seen.add(id)
    return [...seen].map((id) => ids[id - 1]).filter((id): id is string => !!id)
  }

  /** Draw the edited mesh's faces by number, and everything else as what hides them. */
  private buildEditPicks(state: StudioState): { entry: Entry; mesh: MeshData } | null {
    const target = editMesh(state)
    const entry = target ? this.entries.get(target.object.id) : undefined
    if (!target || !entry) return null
    this.picker.reset()
    entry.root.updateWorldMatrix(true, true)
    const mesh = visibleMesh(target.mesh, target.edit.hidden)
    const buffers = meshBuffers(mesh, false, false)
    const ids = new Uint32Array(buffers.triangleFace.length)
    for (let t = 0; t < ids.length; t++) ids[t] = buffers.triangleFace[t] + 1
    this.picker.addPerTriangle(buffers.position, ids, entry.root.matrixWorld, true)
    for (const other of this.entries.values()) {
      if (other === entry || !this.visibleInWorld(other.root)) continue
      if (other.surface) this.picker.addSolid(other.surface.geometry, other.surface.matrixWorld, OCCLUDER)
      other.model?.traverse((child) => {
        if (child instanceof THREE.Mesh) this.picker.addSolid(child.geometry, child.matrixWorld, OCCLUDER)
      })
    }
    return { entry, mesh }
  }

  /**
   * Elements of the edited mesh under a point (the nearest one) or inside a
   * rectangle. Without X-ray, only what is seen counts.
   */
  async pickElements(state: StudioState, area: { point?: { x: number; y: number }; rect?: ScreenRect; circle?: { x: number; y: number; r: number } }, xray: boolean): Promise<ElementPick[]> {
    const built = this.buildEditPicks(state)
    if (!built || !state.edit) return []
    const { entry, mesh } = built
    const mode = state.edit.selectMode
    const margin = 14
    const circle = area.circle
    const rect = circle ? { x: circle.x - circle.r, y: circle.y - circle.r, w: circle.r * 2, h: circle.r * 2 } : area.rect ?? { x: area.point!.x - margin, y: area.point!.y - margin, w: margin * 2 + 1, h: margin * 2 + 1 }
    const read = { x: rect.x - 2, y: rect.y - 2, w: rect.w + 4, h: rect.h + 4 }
    const buffer = await this.readPicks(read)
    if (!buffer) return []
    const matrix = entry.root.matrixWorld
    const count = mesh.positions.length / 3
    const screen: ({ x: number; y: number; z: number } | null)[] = new Array(count)
    const v = new THREE.Vector3()
    for (let i = 0; i < count; i++) {
      v.set(mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]).applyMatrix4(matrix)
      screen[i] = state.edit.hidden?.verts.has(i) ? null : this.project(v)
    }
    const byVertex = vertexFaces(mesh)
    const seenAround = (x: number, y: number, faces: ReadonlySet<number> | number[]) => {
      const set = faces instanceof Set ? faces : new Set(faces as number[])
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const id = buffer.at(x + dx, y + dy)
          if (id === NOTHING) return true
          if (id !== OCCLUDER && set.has(id - 1)) return true
        }
      }
      return false
    }
    const inside = (p: { x: number; y: number }) => circle ? (p.x - circle.x) ** 2 + (p.y - circle.y) ** 2 <= circle.r ** 2 : p.x >= rect.x && p.x <= rect.x + rect.w && p.y >= rect.y && p.y <= rect.y + rect.h
    if (mode === 'vert') {
      const visible = (i: number) => {
        const p = screen[i]
        return !!p && (xray || seenAround(p.x, p.y, byVertex[i] ?? []))
      }
      if (area.point) {
        let best = -1
        let bestDistance = margin * margin
        for (let i = 0; i < count; i++) {
          const p = screen[i]
          if (!p) continue
          const d = (p.x - area.point.x) ** 2 + (p.y - area.point.y) ** 2
          if (d < bestDistance && visible(i)) {
            best = i
            bestDistance = d
          }
        }
        return best >= 0 ? [{ kind: 'vert', index: best }] : []
      }
      const out: ElementPick[] = []
      for (let i = 0; i < count; i++) {
        const p = screen[i]
        if (p && inside(p) && visible(i)) out.push({ kind: 'vert', index: i })
      }
      return out
    }
    if (mode === 'edge') {
      const byEdge = edgeFaces(mesh)
      const edges = allEdges(mesh)
      if (area.point) {
        let best: string | null = null
        let bestDistance = 10 * 10
        for (const [a, b] of edges) {
          const pa = screen[a]
          const pb = screen[b]
          if (!pa || !pb) continue
          const closest = closestOnSegment(area.point, pa, pb)
          const d = (closest.x - area.point.x) ** 2 + (closest.y - area.point.y) ** 2
          if (d >= bestDistance) continue
          if (!xray && !seenAround(closest.x, closest.y, byEdge.get(edgeKey(a, b)) ?? [])) continue
          best = edgeKey(a, b)
          bestDistance = d
        }
        return best ? [{ kind: 'edge', key: best }] : []
      }
      const out: ElementPick[] = []
      for (const [a, b] of edges) {
        const pa = screen[a]
        const pb = screen[b]
        if (!pa || !pb) continue
        // a box takes the edges wholly in it, a brush the edges it touches
        if (circle ? !inside(closestOnSegment(circle, pa, pb)) : !inside(pa) || !inside(pb)) continue
        const faces = byEdge.get(edgeKey(a, b)) ?? []
        const mid = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 }
        if (xray || seenAround(mid.x, mid.y, faces)) out.push({ kind: 'edge', key: edgeKey(a, b) })
      }
      return out
    }
    // faces
    const centers = mesh.faces.map((face) => {
      const c = new THREE.Vector3()
      for (const index of face) c.add(new THREE.Vector3(mesh.positions[index * 3], mesh.positions[index * 3 + 1], mesh.positions[index * 3 + 2]))
      return this.project(c.divideScalar(face.length).applyMatrix4(matrix))
    })
    if (area.point) {
      if (!xray) {
        const id = nearestId(buffer, area.point.x, area.point.y, 3, (value) => value !== NOTHING)
        return id !== NOTHING && id !== OCCLUDER ? [{ kind: 'face', index: id - 1 }] : []
      }
      let best = -1
      let bestDistance = 16 * 16
      centers.forEach((p, f) => {
        if (!p) return
        const d = (p.x - area.point!.x) ** 2 + (p.y - area.point!.y) ** 2
        if (d < bestDistance) {
          best = f
          bestDistance = d
        }
      })
      return best >= 0 ? [{ kind: 'face', index: best }] : []
    }
    if (xray) return centers.flatMap((p, f) => (p && inside(p) ? [{ kind: 'face' as const, index: f }] : []))
    const seen = new Set<number>()
    collectIds(buffer, rect, (id, x, y) => {
      if (circle && !inside({ x, y })) return
      if (id !== NOTHING && id !== OCCLUDER) seen.add(id - 1)
    })
    return [...seen].map((index) => ({ kind: 'face' as const, index }))
  }

  /** The edge nearest a point on the edited mesh, seen or not: for loop cuts and loop selection. */
  /**
   * Where the knife would cut at a screen point (28.16.8): the nearest
   * vertex within the radius, else the nearest edge — at its middle when the
   * pointer is within 8 px of it, else at the point nearest the pointer. The
   * mesh's own coordinates, and the cut point to hand the kernel.
   */
  knifeSnap(state: StudioState, x: number, y: number, radius = 14): { point: KnifePoint; position: Vec3 } | null {
    const target = editMesh(state)
    const entry = target ? this.entries.get(target.object.id) : undefined
    if (!target || !entry) return null
    entry.root.updateWorldMatrix(true, false)
    const mesh = visibleMesh(target.mesh, target.edit.hidden)
    const v = new THREE.Vector3()
    const local = (i: number): Vec3 => [mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]]
    const screen = (i: number) => this.project(v.set(...local(i)).applyMatrix4(entry.root.matrixWorld))
    let bestVertex = -1
    let bestVertexD = radius * radius
    let bestVertexDepth = Infinity
    for (let i = 0; i < mesh.positions.length / 3; i++) {
      const p = target.edit.hidden?.verts.has(i) ? null : screen(i)
      if (!p) continue
      const d = (p.x - x) ** 2 + (p.y - y) ** 2
      if (d < bestVertexD - 4 || (d <= bestVertexD + 4 && p.z < bestVertexDepth)) {
        bestVertex = i
        bestVertexD = Math.min(d, bestVertexD)
        bestVertexDepth = p.z
      }
    }
    if (bestVertex >= 0 && bestVertexD <= 64) return { point: { v: bestVertex }, position: local(bestVertex) }
    const key = this.nearestEdge(state, x, y, radius)
    if (!key) return bestVertex >= 0 ? { point: { v: bestVertex }, position: local(bestVertex) } : null
    const [a, b] = key.split('_').map(Number)
    const pa = screen(a)
    const pb = screen(b)
    if (!pa || !pb) return null
    const closest = closestOnSegment({ x, y }, pa, pb)
    const length = Math.hypot(pb.x - pa.x, pb.y - pa.y)
    const t = Math.abs(closest.t - 0.5) * length < 8 ? 0.5 : Math.min(0.98, Math.max(0.02, closest.t))
    const la = local(a)
    const lb = local(b)
    return { point: { a, b, t }, position: [la[0] + (lb[0] - la[0]) * t, la[1] + (lb[1] - la[1]) * t, la[2] + (lb[2] - la[2]) * t] }
  }

  /** Draw the knife's cut so far, and the step to the point under the pointer; null clears it. */
  showKnife(points: Vec3[] | null, hover: Vec3 | null = null): void {
    if (this.knifePreview) {
      this.knifePreview.removeFromParent()
      this.knifePreview.geometry.dispose()
      this.knifePreview = null
    }
    const state = this.state
    const target = state ? editMesh(state) : null
    const entry = target ? this.entries.get(target.object.id) : undefined
    if (!points || !entry) {
      this.requestRender()
      return
    }
    const path = hover ? [...points, hover] : points
    const segments: number[] = []
    for (let i = 0; i + 1 < path.length; i++) segments.push(...path[i], ...path[i + 1])
    // a lone point shows as a small cross
    if (path.length === 1) {
      const [px, py, pz] = path[0]
      const s = 0.02
      segments.push(px - s, py, pz, px + s, py, pz, px, py - s, pz, px, py + s, pz, px, py, pz - s, px, py, pz + s)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(segments, 3))
    this.knifePreview = new THREE.LineSegments(geometry, this.loopMaterial)
    this.knifePreview.renderOrder = 6
    this.knifePreview.frustumCulled = false
    entry.root.add(this.knifePreview)
    this.requestRender()
  }

  nearestEdge(state: StudioState, x: number, y: number, radius = 18): string | null {
    const target = editMesh(state)
    const entry = target ? this.entries.get(target.object.id) : undefined
    if (!target || !entry) return null
    entry.root.updateWorldMatrix(true, false)
    const mesh = visibleMesh(target.mesh, target.edit.hidden)
    const v = new THREE.Vector3()
    const screen = (i: number) => this.project(v.set(mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]).applyMatrix4(entry.root.matrixWorld))
    let best: string | null = null
    let bestDistance = radius * radius
    let bestDepth = Infinity
    for (const [a, b] of allEdges(mesh)) {
      const pa = screen(a)
      const pb = screen(b)
      if (!pa || !pb) continue
      const closest = closestOnSegment({ x, y }, pa, pb)
      const d = (closest.x - x) ** 2 + (closest.y - y) ** 2
      const depth = pa.z + (pb.z - pa.z) * closest.t
      // among edges about as near, the one in front
      if (d < bestDistance - 4 || (d <= bestDistance + 4 && depth < bestDepth)) {
        best = edgeKey(a, b)
        bestDistance = Math.min(d, bestDistance)
        bestDepth = depth
      }
    }
    return best
  }

  /* ---------------- images ---------------- */

  /** What the viewport shows now, without its handles and overlays, as a PNG. */
  async snapshot(): Promise<Blob | null> {
    await this.ready.catch(() => {})
    if (!this.initialized || this.lost || this.disposed) return null
    const hidden: THREE.Object3D[] = [this.grid.mesh, this.cursor, this.gizmo.getHelper(), this.constraint, this.overlay.group, this.outline.mesh]
    for (const entry of this.entries.values()) if (entry.helper) hidden.push(entry.helper.group)
    if (this.loopPreview) hidden.push(this.loopPreview)
    const was = hidden.map((object) => object.visible)
    hidden.forEach((object) => (object.visible = false))
    try {
      // drawn and read in the same task, before the browser presents the canvas
      this.renderer.render(this.scene, this.navigator.camera)
      return await new Promise<Blob | null>((resolve) => this.renderer.domElement.toBlob(resolve, 'image/png'))
    } finally {
      hidden.forEach((object, i) => (object.visible = was[i]))
      this.requestRender()
    }
  }

  dispose(): void {
    this.disposed = true
    if (this.frame) cancelAnimationFrame(this.frame)
    this.observer.disconnect()
    this.gizmo.detach()
    this.gizmo.dispose()
    for (const id of [...this.entries.keys()]) this.removeEntry(id)
    this.overlay.dispose()
    this.grid.dispose()
    this.outline.dispose()
    this.picker.dispose()
    this.environmentMap?.dispose()
    for (const material of this.solid.values()) material.dispose()
    this.materials.dispose()
    this.defaultPbr.dispose()
    this.faceOrientation.dispose()
    for (const material of this.editMaterials.values()) material.dispose()
    this.editMaterials.clear()
    this.loopMaterial.dispose()
    Object.values(this.lineMaterials).forEach((m) => m.dispose())
    Object.values(this.wireMaterials).forEach((m) => m.dispose())
    this.constraint.geometry.dispose()
    ;(this.constraint.material as THREE.Material).dispose()
    for (const pending of this.textures.values()) void pending.then((texture) => texture?.dispose())
    this.cursor.traverse((child) => {
      if (child instanceof THREE.LineSegments) {
        child.geometry.dispose()
        ;(child.material as THREE.Material).dispose()
      }
    })
    // three's renderer cannot be disposed while it is still starting (a viewport
    // unmounted at once, as React's development double mount does): it is let go
    // when it has started
    const release = () => {
      this.renderer.dispose()
      // the context back to the browser now, not whenever the canvas is collected: a browser keeps
      // only so many live (about 16) and drops the oldest, and every scene tab shown makes a viewport (28.16.2)
      const backend = this.renderer.backend as { gl?: WebGL2RenderingContext; device?: { destroy?(): void } }
      try {
        backend.gl?.getExtension('WEBGL_lose_context')?.loseContext()
        backend.device?.destroy?.()
      } catch {
        // already lost: nothing to give back
      }
    }
    if (this.initialized) release()
    else void this.ready.then(release).catch(() => {})
    this.renderer.domElement.remove()
  }
}

function closestOnSegment(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSq = dx * dx + dy * dy
  const t = lengthSq < 1e-9 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq))
  return { x: a.x + dx * t, y: a.y + dy * t, t }
}

function collectIds(buffer: PickBuffer, rect: ScreenRect, each: (id: number, x: number, y: number) => void): void {
  const x0 = Math.floor(rect.x)
  const y0 = Math.floor(rect.y)
  const x1 = Math.ceil(rect.x + rect.w)
  const y1 = Math.ceil(rect.y + rect.h)
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) each(buffer.at(x, y), x, y)
}
