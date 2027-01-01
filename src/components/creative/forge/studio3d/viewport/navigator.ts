import * as THREE from 'three'

/**
 * The view: where the viewport camera is and how it moves.
 *
 * A turntable, the way 3D artists expect one: it turns about the world's up
 * axis and tilts about its own horizontal, so the horizon never rolls. The
 * camera is described by a target, a distance, a heading and an elevation, and
 * the matrices follow from those — which is what lets a view be animated, a
 * named view be exact, and perspective and orthographic agree on scale at the
 * target when one is swapped for the other.
 */

export type Projection = 'perspective' | 'orthographic'
export type NamedView = 'user' | 'front' | 'back' | 'right' | 'left' | 'top' | 'bottom' | 'camera'

export interface ViewState {
  target: THREE.Vector3
  distance: number
  /** Heading about +Y, radians: 0 looks from +Z towards −Z. */
  yaw: number
  /** Elevation, radians: positive looks down from above. */
  pitch: number
  projection: Projection
  /** Vertical field of view, degrees. */
  fov: number
}

const HALF_PI = Math.PI / 2
const NAMED: Record<Exclude<NamedView, 'user' | 'camera'>, { yaw: number; pitch: number }> = {
  front: { yaw: 0, pitch: 0 },
  back: { yaw: Math.PI, pitch: 0 },
  right: { yaw: HALF_PI, pitch: 0 },
  left: { yaw: -HALF_PI, pitch: 0 },
  top: { yaw: 0, pitch: HALF_PI },
  bottom: { yaw: 0, pitch: -HALF_PI },
}

const ease = (t: number) => 1 - Math.pow(1 - t, 3)

function shortestAngle(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2)
  if (delta > Math.PI) delta -= Math.PI * 2
  if (delta < -Math.PI) delta += Math.PI * 2
  return from + delta
}

export class Navigator {
  readonly perspective = new THREE.PerspectiveCamera(50, 1, 0.01, 5000)
  readonly orthographic = new THREE.OrthographicCamera(-1, 1, 1, -1, -2500, 5000)
  state: ViewState = {
    target: new THREE.Vector3(0, 0.6, 0),
    distance: 12,
    yaw: Math.PI / 4,
    pitch: 0.42,
    projection: 'perspective',
    fov: 50,
  }
  named: NamedView = 'user'
  /** Switch to orthographic on a named view, and back on orbiting away (the "auto perspective" preference). */
  autoPerspective = true
  private aspect = 1
  private viewportHeight = 1
  private animation: { from: ViewState; to: ViewState; start: number; duration: number } | null = null
  /** Set while looking through a scene camera: its world matrix and field of view. */
  private through: { matrix: THREE.Matrix4; fov: number; projection: Projection; orthoScale: number; near: number; far: number } | null = null
  private wasOrtho = false

  constructor(private readonly onChange: () => void) {
    this.apply()
  }

  get camera(): THREE.PerspectiveCamera | THREE.OrthographicCamera {
    const projection = this.through ? this.through.projection : this.state.projection
    return projection === 'orthographic' ? this.orthographic : this.perspective
  }

  get inCameraView(): boolean {
    return this.through !== null
  }

  get animating(): boolean {
    return this.animation !== null
  }

  setSize(width: number, height: number): void {
    this.aspect = width / Math.max(1, height)
    this.viewportHeight = Math.max(1, height)
    this.apply()
  }

  /** World units per screen pixel at the target's depth. */
  unitsPerPixel(): number {
    const halfHeight = this.halfHeight()
    return (halfHeight * 2) / this.viewportHeight
  }

  private halfHeight(state = this.state): number {
    return state.distance * Math.tan(THREE.MathUtils.degToRad(state.fov / 2))
  }

  private orientation(state = this.state): THREE.Quaternion {
    return new THREE.Quaternion().setFromEuler(new THREE.Euler(-state.pitch, state.yaw, 0, 'YXZ'))
  }

  /** Point the cameras at the state (or at the scene camera, when looking through one). */
  apply(): void {
    const p = this.perspective
    const o = this.orthographic
    if (this.through) {
      const t = this.through
      for (const camera of [p, o]) {
        camera.matrixAutoUpdate = true
        t.matrix.decompose(camera.position, camera.quaternion, new THREE.Vector3())
      }
      p.fov = t.fov
      p.near = t.near
      p.far = t.far
      const half = t.orthoScale / 2
      o.left = -half
      o.right = half
      o.top = half / this.aspect
      o.bottom = -half / this.aspect
      o.near = t.near
      o.far = t.far
    } else {
      const s = this.state
      const q = this.orientation()
      const offset = new THREE.Vector3(0, 0, s.distance).applyQuaternion(q)
      p.position.copy(s.target).add(offset)
      p.quaternion.copy(q)
      p.fov = s.fov
      p.near = Math.max(0.001, s.distance / 2000)
      p.far = Math.max(1000, s.distance * 200)
      const half = this.halfHeight()
      o.position.copy(p.position)
      o.quaternion.copy(q)
      o.top = half
      o.bottom = -half
      o.left = -half * this.aspect
      o.right = half * this.aspect
      o.near = -s.distance * 200 - 1000
      o.far = s.distance * 200 + 1000
    }
    p.aspect = this.aspect
    p.updateProjectionMatrix()
    o.updateProjectionMatrix()
    p.updateMatrixWorld(true)
    o.updateMatrixWorld(true)
  }

  private changed(): void {
    this.apply()
    this.onChange()
  }

  /** Leave the scene camera's view where it was, as a free view one can orbit from. */
  private leaveCameraView(): void {
    if (!this.through) return
    const position = new THREE.Vector3()
    const q = new THREE.Quaternion()
    this.through.matrix.decompose(position, q, new THREE.Vector3())
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(q)
    const euler = new THREE.Euler().setFromQuaternion(q, 'YXZ')
    const distance = Math.max(1, this.state.distance)
    this.state = {
      ...this.state,
      target: position.clone().add(forward.multiplyScalar(distance)),
      distance,
      yaw: euler.y,
      pitch: -euler.x,
      fov: this.through.fov,
      projection: this.through.projection,
    }
    this.through = null
    this.named = 'user'
  }

  orbit(dx: number, dy: number): void {
    this.leaveCameraView()
    this.animation = null
    const speed = 0.0065
    this.state.yaw -= dx * speed
    this.state.pitch = THREE.MathUtils.clamp(this.state.pitch + dy * speed, -HALF_PI, HALF_PI)
    if (this.named !== 'user') {
      this.named = 'user'
      if (this.autoPerspective && this.wasOrtho === false && this.state.projection === 'orthographic') this.state.projection = 'perspective'
    }
    this.changed()
  }

  /** Turn by a step, as the numpad's 2 4 6 8 do. */
  orbitStep(yaw: number, pitch: number): void {
    this.leaveCameraView()
    const to = { ...this.state, target: this.state.target.clone(), yaw: this.state.yaw + yaw, pitch: THREE.MathUtils.clamp(this.state.pitch + pitch, -HALF_PI, HALF_PI) }
    this.named = 'user'
    this.animateTo(to)
  }

  pan(dx: number, dy: number): void {
    this.leaveCameraView()
    this.animation = null
    const units = this.unitsPerPixel()
    const q = this.orientation()
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q)
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q)
    this.state.target.addScaledVector(right, -dx * units).addScaledVector(up, dy * units)
    this.changed()
  }

  /**
   * Move closer by a factor (below 1 is closer), towards the point under the
   * pointer when one is given (normalised device coordinates).
   */
  dolly(factor: number, ndc?: THREE.Vector2): void {
    this.leaveCameraView()
    this.animation = null
    const s = this.state
    const next = THREE.MathUtils.clamp(s.distance * factor, 0.01, 1e5)
    if (ndc) {
      // the point under the pointer on the plane through the target, facing the view
      const before = this.pointOnTargetPlane(ndc)
      s.distance = next
      this.apply()
      const after = this.pointOnTargetPlane(ndc)
      s.target.add(before.sub(after))
    } else {
      s.distance = next
    }
    this.changed()
  }

  /** Where a ray through a screen point meets the plane through the target that faces the view. */
  pointOnTargetPlane(ndc: THREE.Vector2): THREE.Vector3 {
    const camera = this.camera
    const ray = new THREE.Raycaster()
    ray.setFromCamera(ndc, camera)
    const normal = new THREE.Vector3()
    camera.getWorldDirection(normal)
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, this.state.target)
    return ray.ray.intersectPlane(plane, new THREE.Vector3()) ?? this.state.target.clone()
  }

  setView(view: Exclude<NamedView, 'user' | 'camera'>): void {
    this.leaveCameraView()
    const preset = NAMED[view]
    const to = { ...this.state, target: this.state.target.clone(), yaw: preset.yaw, pitch: preset.pitch }
    if (this.autoPerspective) {
      if (this.named === 'user') this.wasOrtho = this.state.projection === 'orthographic'
      to.projection = 'orthographic'
    }
    this.named = view
    this.animateTo(to)
  }

  /** The view from the other side: numpad 9. */
  opposite(): void {
    const opposites: Partial<Record<NamedView, Exclude<NamedView, 'user' | 'camera'>>> = { front: 'back', back: 'front', right: 'left', left: 'right', top: 'bottom', bottom: 'top' }
    const named = opposites[this.named]
    if (named) {
      this.setView(named)
      return
    }
    this.orbitStep(Math.PI, 0)
  }

  toggleProjection(): void {
    this.leaveCameraView()
    this.state.projection = this.state.projection === 'perspective' ? 'orthographic' : 'perspective'
    this.wasOrtho = this.state.projection === 'orthographic'
    this.changed()
  }

  /** Look at a sphere: its centre the target, near enough to fill the view. */
  frame(center: THREE.Vector3, radius: number, animate = true): void {
    this.leaveCameraView()
    const r = Math.max(radius, 0.05)
    const fov = THREE.MathUtils.degToRad(this.state.fov)
    const fit = Math.min(fov, 2 * Math.atan(Math.tan(fov / 2) * this.aspect))
    // a margin around it, as a framed picture has
    const distance = (r / Math.sin(fit / 2)) * 1.45
    const to = { ...this.state, target: center.clone(), distance }
    if (animate) this.animateTo(to)
    else {
      this.state = to
      this.changed()
    }
  }

  /** Look through a scene camera (numpad 0), or stop (null). */
  lookThrough(camera: { matrix: THREE.Matrix4; fov: number; projection: Projection; orthoScale: number; near: number; far: number } | null): void {
    if (!camera) {
      this.leaveCameraView()
      this.changed()
      return
    }
    this.animation = null
    this.through = camera
    this.named = 'camera'
    this.changed()
  }

  /** Follow the scene camera while it is looked through and edited. */
  updateThrough(camera: { matrix: THREE.Matrix4; fov: number; projection: Projection; orthoScale: number; near: number; far: number }): void {
    if (!this.through) return
    this.through = camera
    this.apply()
  }

  /** The free view's world matrix, for "camera to view". */
  viewMatrixWorld(): THREE.Matrix4 {
    const camera = this.camera
    camera.updateMatrixWorld(true)
    return camera.matrixWorld.clone()
  }

  setFov(fov: number): void {
    this.state.fov = THREE.MathUtils.clamp(fov, 5, 120)
    this.changed()
  }

  private animateTo(to: ViewState): void {
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const target = { ...to, yaw: shortestAngle(this.state.yaw, to.yaw) }
    if (reduced) {
      this.state = target
      this.changed()
      return
    }
    this.animation = { from: { ...this.state, target: this.state.target.clone() }, to: target, start: performance.now(), duration: 220 }
    this.onChange()
  }

  /** Advance an animation; true while one is still running. */
  tick(now = performance.now()): boolean {
    const a = this.animation
    if (!a) return false
    const t = Math.min(1, (now - a.start) / a.duration)
    const k = ease(t)
    // the projection flips at the start going to orthographic, at the end coming back
    const projection = a.to.projection === 'orthographic' || t >= 1 ? a.to.projection : a.from.projection
    this.state = {
      target: a.from.target.clone().lerp(a.to.target, k),
      distance: a.from.distance + (a.to.distance - a.from.distance) * k,
      yaw: a.from.yaw + (a.to.yaw - a.from.yaw) * k,
      pitch: a.from.pitch + (a.to.pitch - a.from.pitch) * k,
      projection,
      fov: a.from.fov + (a.to.fov - a.from.fov) * k,
    }
    this.apply()
    if (t >= 1) {
      this.animation = null
      return false
    }
    return true
  }

  /** What the view should remember between visits. */
  serialize() {
    const s = this.state
    return { target: s.target.toArray(), distance: s.distance, yaw: s.yaw, pitch: s.pitch, projection: s.projection, fov: s.fov }
  }

  restore(saved: unknown): void {
    if (!saved || typeof saved !== 'object') return
    const v = saved as Record<string, unknown>
    const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
    if (Array.isArray(v.target) && v.target.length === 3 && v.target.every(finite)) this.state.target.fromArray(v.target as number[])
    if (finite(v.distance) && v.distance > 0) this.state.distance = v.distance
    if (finite(v.yaw)) this.state.yaw = v.yaw
    if (finite(v.pitch)) this.state.pitch = THREE.MathUtils.clamp(v.pitch, -HALF_PI, HALF_PI)
    if (v.projection === 'orthographic' || v.projection === 'perspective') this.state.projection = v.projection
    if (finite(v.fov)) this.state.fov = THREE.MathUtils.clamp(v.fov, 5, 120)
    this.apply()
  }
}
