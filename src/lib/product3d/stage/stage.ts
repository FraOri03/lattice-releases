import {
  Box3,
  CanvasTexture,
  DirectionalLight,
  Group,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  OrthographicCamera,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
  type MeshPhysicalMaterial,
  type Object3D,
} from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { DEFAULT_VIEWS, type CameraPose, type ProductDoc, type SurfaceLink, type ViewId } from '../model'
import type { Leafing } from '../leafing'
import { buildProduct } from './build'
import type { Spine } from './book'
import type { Part } from './mesh'
import { letGo, setMirrorRoom, type Pictures } from './paint'
import { mirrorRoom } from './room'

/**
 * The studio a product is seen in (28.18): one renderer for every picture of
 * every product — the preview of the wizard, the view being worked in, the four
 * at once, a file, what is placed on a page — each drawn into a 2D canvas of its
 * own. A browser holds few WebGL contexts, and the 3D Studio has one already.
 */

/** One picture of a product. */
export interface Shot {
  doc: ProductDoc
  view: ViewId
  camera: CameraPose
  /** Pixels. */
  width: number
  height: number
  /** Replaces the studio's own background. */
  background?: string | null
  /** Where a book is open while it is leafed through, and the pages that takes, by their ids. Absent: as the product says. */
  leaf?: Leafing | null
  pages?: ReadonlyMap<string, SurfaceLink> | null
}

interface Built {
  group: Group
  /** At rest, in millimetres. */
  box: Box3
  spine: Spine | null
  /** What was drawn with: another picture arriving makes another. */
  epoch: number
}

export interface Hold {
  /** From the spine: 1 is the fore-edge on the right, −1 the one on the left. */
  across: number
  /** 0 the foot, 1 the head. */
  up: number
  /** From the right fore-edge to the left one, in fractions of the frame. */
  way: { x: number; y: number }
}

/** How much of the frame a product takes at a zoom of 1. */
const FILL = 0.74

class Stage {
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly holder = new Group()
  private readonly key = new DirectionalLight('#fff8ee', 2)
  private readonly fill = new DirectionalLight('#e8f0ff', 0.5)
  private readonly ground: Mesh
  private readonly contact: Mesh
  private readonly built = new Map<string, Built>()

  constructor() {
    const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = PCFShadowMap
    // colours of the artwork are kept: only what is brighter than paper is brought back
    renderer.toneMapping = NeutralToneMapping
    renderer.outputColorSpace = SRGBColorSpace
    this.renderer = renderer
    const room = new PMREMGenerator(renderer)
    this.scene.environment = room.fromScene(new RoomEnvironment(), 0.04).texture
    setMirrorRoom(room.fromScene(mirrorRoom()).texture)
    room.dispose()
    this.key.castShadow = true
    this.key.shadow.mapSize.set(1024, 1024)
    this.key.shadow.radius = 9
    this.key.shadow.bias = -0.0004
    this.key.shadow.normalBias = 0.004
    Object.assign(this.key.shadow.camera, { left: -1.7, right: 1.7, top: 1.7, bottom: -1.7, near: 0.1, far: 9 })
    this.ground = new Mesh(new PlaneGeometry(12, 12), fadingShadow())
    this.ground.receiveShadow = true
    this.contact = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: softShadow(), transparent: true, depthWrite: false, toneMapped: false }))
    this.ground.rotation.x = this.contact.rotation.x = -Math.PI / 2
    this.scene.add(this.holder, this.key, this.key.target, this.fill, this.ground, this.contact)
  }

  get lost(): boolean {
    return this.renderer.getContext().isContextLost()
  }

  /** Draw a product and leave the picture in `target`, which takes the size of the shot. */
  draw(target: HTMLCanvasElement | OffscreenCanvas, shot: Shot, pictures: Pictures, epoch: number): void {
    const { width, height } = shot
    const camera = this.set(shot, pictures, epoch)
    this.renderer.setPixelRatio(1)
    this.renderer.setSize(width, height, false)
    this.renderer.render(this.scene, camera)
    if (target.width !== width) target.width = width
    if (target.height !== height) target.height = height
    const ctx = target.getContext('2d') as CanvasRenderingContext2D
    const background = shot.background === undefined ? shot.doc.studio.background : shot.background
    ctx.clearRect(0, 0, width, height)
    if (background) {
      ctx.fillStyle = background
      ctx.fillRect(0, 0, width, height)
    }
    ctx.drawImage(this.renderer.domElement, 0, 0, width, height)
  }

  /** Which part of the product is under a point of the frame, from 0 to 1. */
  pick(shot: Shot, at: { x: number; y: number }, pictures: Pictures, epoch: number): Part['role'] | null {
    const ray = new Raycaster()
    ray.setFromCamera(new Vector2(at.x * 2 - 1, 1 - at.y * 2), this.set(shot, pictures, epoch))
    const [hit] = ray.intersectObject(this.holder, true)
    if (!hit) return null
    // the two faces of a card are one mesh: which was hit is in its groups
    const group = hit.face?.materialIndex
    const role = hit.object.userData.role as Part['role']
    return (role === 'front' || role === 'back') && group === 1 && !this.reverseIsPlain(shot.doc) ? (role === 'front' ? 'back' : 'front') : role
  }

  /**
   * What a hand would take hold of at a point of the frame: which half of a book,
   * how far from its spine and how high, and the way a page goes from one side to
   * the other, in fractions of the frame. Null where there is no book.
   */
  hold(shot: Shot, at: { x: number; y: number }, pictures: Pictures, epoch: number): Hold | null {
    const camera = this.set(shot, pictures, epoch)
    const { group, spine } = this.of(shot, pictures, epoch)
    if (!spine) return null
    const ray = new Raycaster()
    ray.setFromCamera(new Vector2(at.x * 2 - 1, 1 - at.y * 2), camera)
    const [hit] = ray.intersectObject(this.holder, true)
    if (!hit) return null
    group.updateMatrixWorld(true)
    const p = group.worldToLocal(hit.point.clone())
    const [across, up] = [(p.x - spine.x) / spine.width, (spine.flat ? -p.z : p.y) / spine.height]
    const project = (x: number) => {
      const v = (spine.flat ? new Vector3(x, p.y, -up * spine.height) : new Vector3(x, up * spine.height, 0)).applyMatrix4(group.matrixWorld).project(camera)
      return { x: (v.x + 1) / 2, y: (1 - v.y) / 2 }
    }
    const [right, left] = [project(spine.x + spine.width), project(spine.x - spine.width)]
    return { across, up, way: { x: left.x - right.x, y: left.y - right.y } }
  }

  private reverseIsPlain(doc: ProductDoc): boolean {
    return !doc.surfaces.back || !['bookmark', 'card-flat', 'poster', 'flyer', 'display-counter', 'display-floor'].includes(doc.type)
  }

  private set(shot: Shot, pictures: Pictures, epoch: number): PerspectiveCamera | OrthographicCamera {
    const { doc, view } = shot
    const { group, box } = this.of(shot, pictures, epoch)
    const size = box.getSize(new Vector3())
    const k = 1 / Math.max(size.x, size.y, size.z, 1)
    const { pose, studio, build } = doc
    this.holder.clear()
    this.holder.add(group)
    group.position.set(pose.x * k, pose.y * k, pose.z * k)
    group.rotation.set((pose.pitch * Math.PI) / 180, (pose.yaw * Math.PI) / 180, (pose.roll * Math.PI) / 180, 'YXZ')
    group.scale.setScalar(k * pose.scale)

    // seen from behind, the light is behind whoever looks, as it is from the front
    const turn = ((studio.rotation + (view === 'back' ? 180 : 0)) * Math.PI) / 180
    const [side, up, near] = { soft: [0.9, 2.3, 1.5], side: [1.9, 0.75, 0.7], top: [0.25, 2.5, 0.6] }[studio.light]
    this.key.position.set(Math.sin(turn) * near + Math.cos(turn) * side * 0.4, up, Math.cos(turn) * near + Math.sin(turn) * side * 0.4)
    this.key.target.position.set(0, size.y * k * 0.4, 0)
    this.key.intensity = 2.1 * studio.intensity
    this.key.shadow.radius = studio.light === 'side' ? 5 : 9
    this.fill.position.set(-this.key.position.x, 0.8, -this.key.position.z * 0.4)
    this.fill.intensity = 0.45 * studio.intensity
    this.scene.environmentRotation.y = view === 'back' ? Math.PI : 0
    this.scene.environmentIntensity = 0.62 * studio.intensity
    // what shines is lit by the same lamp: turned with it, and with whoever looks
    group.traverse((o) => {
      if (!(o instanceof Mesh)) return
      for (const m of [o.material].flat() as MeshPhysicalMaterial[]) {
        if (!m.userData.mirror) continue
        m.envMapRotation.y = turn - Math.PI / 4
        m.envMapIntensity = (m.userData.shine ??= m.envMapIntensity) * studio.intensity
      }
    })
    this.renderer.toneMappingExposure = Math.pow(2, studio.exposure)

    const wall = build.onWall
    this.ground.visible = studio.ground
    this.ground.rotation.x = wall ? 0 : -Math.PI / 2
    this.ground.position.set(0, 0, wall ? -0.004 : 0)
    this.contact.visible = studio.contactShadow && !wall
    this.contact.scale.set(size.x * k * 1.5 + 0.1, size.z * k * 1.6 + 0.24, 1)
    this.contact.position.set(pose.x * k + ((box.min.x + box.max.x) / 2) * k, 0.0015, pose.z * k + ((box.min.z + box.max.z) / 2) * k)
    return cameraFor(shot, box, k)
  }

  private of({ doc, view, leaf = null, pages = null }: Shot, pictures: Pictures, epoch: number): Built {
    // a book ajar and a book on the table are two; the same card from the front and from behind is one
    const { views: _v, studio: _s, pose: _p, projection: _j, focal: _f, revision: _r, revisedAt: _a, revisedAs: _w, source: _d, live: _l, ...shape } = doc
    // a book closed on its front is the same from either side; one leafed through is where it is
    const key = `${view === 'back' ? 'front' : view}|${JSON.stringify([shape, leaf, pages && [...pages.keys()]])}`
    const hit = this.built.get(key)
    if (hit && hit.epoch === epoch) {
      this.built.delete(key)
      this.built.set(key, hit)
      return hit
    }
    if (hit) this.drop(key)
    const group = buildProduct(doc, view === 'back' ? 'front' : view, pictures, leaf, pages)
    group.updateMatrixWorld(true)
    const inner = new Group()
    inner.add(...group.children)
    const made: Built = { group: new Group().add(inner), box: (group.userData.box as Box3 | undefined) ?? new Box3().setFromObject(inner, true), spine: (group.userData.spine as Spine | undefined) ?? null, epoch }
    this.built.set(key, made)
    // four views of one product, and the one before a change
    while (this.built.size > 6) this.drop(this.built.keys().next().value as string)
    return made
  }

  private drop(key: string): void {
    const made = this.built.get(key)
    this.built.delete(key)
    if (made) release(made.group)
  }
}

function release(root: Object3D): void {
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return
    o.geometry.dispose()
    for (const m of [o.material].flat() as Material[]) if (!m.userData.kept) letGo(m)
  })
}

function cameraFor({ doc, view, camera: pose, width, height }: Shot, box: Box3, k: number): PerspectiveCamera | OrthographicCamera {
  const aspect = width / height
  const centre = box.getCenter(new Vector3()).multiplyScalar(k)
  const look = (yaw: number, pitch: number) => {
    const [a, b] = [(yaw * Math.PI) / 180, (pitch * Math.PI) / 180]
    const toward = new Vector3(Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b))
    const right = new Vector3(Math.cos(a), 0, -Math.sin(a))
    return { toward, right, up: new Vector3().crossVectors(toward, right) }
  }
  // how far away the whole of it is seen, from where this view starts: turning round it then changes nothing of its size
  const home = look(DEFAULT_VIEWS[view].yaw, DEFAULT_VIEWS[view].pitch)
  const tan = 12 / doc.focal
  let distance = 0
  let half = 0
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) {
        const p = new Vector3(x, y, z).multiplyScalar(k).sub(centre)
        const reach = Math.max(Math.abs(p.dot(home.right)) / aspect, Math.abs(p.dot(home.up))) / FILL
        distance = Math.max(distance, p.dot(home.toward) + reach / tan)
        half = Math.max(half, reach)
      }
    }
  }
  const { toward, right, up } = look(pose.yaw, pose.pitch)
  const flat = doc.projection === 'orthographic'
  const frame = flat ? half / pose.zoom : (distance * tan) / pose.zoom
  const target = centre.clone().addScaledVector(right, -pose.panX * frame * 2 * aspect).addScaledVector(up, pose.panY * frame * 2)
  // zooming brings the frame closer, not the camera: the perspective chosen with the focal length stays
  const camera = flat ? new OrthographicCamera(-half * aspect, half * aspect, half, -half, 0.01, 60) : new PerspectiveCamera((Math.atan(tan) * 360) / Math.PI, aspect, distance * 0.2, distance + 14)
  camera.zoom = pose.zoom
  camera.position.copy(target).addScaledVector(toward, flat ? 6 : distance)
  camera.up.copy(up)
  camera.lookAt(target)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld(true)
  return camera
}

/** A shadow on a floor without an edge: it goes out before the frame cuts it. */
function fadingShadow(): ShadowMaterial {
  const material = new ShadowMaterial({ opacity: 0.24 })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('void main() {', 'varying vec2 vFrom;\nvoid main() {\n  vFrom = position.xy;')
    shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'varying vec2 vFrom;\nvoid main() {').replace('#include <tonemapping_fragment>', 'gl_FragColor.a *= 1.0 - smoothstep(0.3, 1.05, length(vFrom));\n#include <tonemapping_fragment>')
  }
  return material
}

function softShadow(): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d')!
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128)
  for (const [at, a] of [[0, 0.5], [0.35, 0.36], [0.65, 0.14], [1, 0]] as const) g.addColorStop(at, `rgba(0,0,0,${a})`)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 256, 256)
  return new CanvasTexture(canvas)
}

let stage: Stage | null = null
let failed = false

/** The studio, or null where this browser has no WebGL to draw with. */
export function productStage(): Stage | null {
  if (stage && !stage.lost) return stage
  if (failed) return null
  try {
    stage = new Stage()
  } catch {
    failed = true
    return null
  }
  return stage
}
