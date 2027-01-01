import * as THREE from 'three'
import type { CameraData, EmptyDisplay, LightData } from '@/lib/studio3d/model'
import { lensToFov } from '@/lib/studio3d/model'

/**
 * The line drawings that stand for things with no surface: lights, cameras
 * and empties. Each is built in the object's own space, so it follows the
 * object's transform; the parts marked `screenSized` keep their size on screen
 * however far away they are, as an icon would.
 */

function segments(points: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
  return geometry
}

function circle(radius: number, plane: 'xy' | 'xz' | 'yz', steps = 32, dashed = false): number[] {
  const out: number[] = []
  for (let i = 0; i < steps; i++) {
    if (dashed && i % 2) continue
    const a0 = (i / steps) * Math.PI * 2
    const a1 = ((i + 1) / steps) * Math.PI * 2
    const p = (a: number) => {
      const c = Math.cos(a) * radius
      const s = Math.sin(a) * radius
      return plane === 'xy' ? [c, s, 0] : plane === 'xz' ? [c, 0, s] : [0, c, s]
    }
    out.push(...p(a0), ...p(a1))
  }
  return out
}

export interface Helper {
  group: THREE.Group
  /** Parts kept at a constant size on screen. */
  screenSized: THREE.Object3D[]
  /** An invisible solid the picker draws for the object. */
  pick: THREE.BufferGeometry
  /** Whether the pick solid is drawn at screen size too. */
  pickScreenSized: boolean
  dispose(): void
}

const ICON_RADIUS = 1

function lines(geometry: THREE.BufferGeometry, material: THREE.LineBasicMaterial): THREE.LineSegments {
  const object = new THREE.LineSegments(geometry, material)
  object.frustumCulled = false
  return object
}

export function lightHelper(light: LightData, material: THREE.LineBasicMaterial): Helper {
  const group = new THREE.Group()
  const icon = new THREE.Group()
  // a bulb: a ring facing the view would need billboarding; three rings read the same from anywhere
  const bulb = [...circle(ICON_RADIUS, 'xy', 24), ...circle(ICON_RADIUS * 0.55, 'xy', 16, true)]
  icon.add(lines(segments(bulb), material))
  if (light.kind === 'sun') {
    const rays: number[] = []
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      rays.push(Math.cos(a) * 1.35, Math.sin(a) * 1.35, 0, Math.cos(a) * 1.9, Math.sin(a) * 1.9, 0)
    }
    icon.add(lines(segments(rays), material))
  }
  group.add(icon)
  const world: number[] = []
  if (light.kind === 'spot') {
    const length = light.range > 0 ? Math.min(light.range, 4) : 2
    const radius = Math.tan(THREE.MathUtils.degToRad(light.angle / 2)) * length
    const steps = 32
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      world.push(0, 0, 0, Math.cos(a) * radius, Math.sin(a) * radius, -length)
    }
    for (let i = 0; i < steps; i++) {
      const a0 = (i / steps) * Math.PI * 2
      const a1 = ((i + 1) / steps) * Math.PI * 2
      world.push(Math.cos(a0) * radius, Math.sin(a0) * radius, -length, Math.cos(a1) * radius, Math.sin(a1) * radius, -length)
    }
  } else if (light.kind === 'sun') {
    world.push(0, 0, 0, 0, 0, -3)
  } else if (light.kind === 'area') {
    const w = light.width / 2
    const h = light.height / 2
    world.push(-w, -h, 0, w, -h, 0, w, -h, 0, w, h, 0, w, h, 0, -w, h, 0, -w, h, 0, -w, -h, 0, 0, 0, 0, 0, 0, -1)
  }
  if (world.length) group.add(lines(segments(world), material))
  const pick = new THREE.SphereGeometry(ICON_RADIUS * 1.25, 12, 8)
  return {
    group,
    screenSized: [icon],
    pick,
    pickScreenSized: true,
    dispose() {
      group.traverse((child) => {
        if (child instanceof THREE.LineSegments) child.geometry.dispose()
      })
      pick.dispose()
    },
  }
}

/** A camera: its frustum to a unit's depth, at the render's aspect, and a triangle marking up. */
export function cameraHelper(camera: CameraData, aspect: number, material: THREE.LineBasicMaterial, active: boolean): Helper {
  const depth = 1
  let halfW: number
  let halfH: number
  if (camera.projection === 'orthographic') {
    halfW = camera.orthoScale / 2
    halfH = halfW / aspect
  } else {
    const fov = THREE.MathUtils.degToRad(lensToFov(camera.lens, aspect))
    halfH = Math.tan(fov / 2) * depth
    halfW = halfH * aspect
  }
  const z = -depth
  const apexX = camera.projection === 'orthographic' ? halfW : 0
  const apexY = camera.projection === 'orthographic' ? halfH : 0
  const corners = [
    [-halfW, -halfH, z],
    [halfW, -halfH, z],
    [halfW, halfH, z],
    [-halfW, halfH, z],
  ]
  const points: number[] = []
  for (let i = 0; i < 4; i++) {
    const a = corners[i]
    const b = corners[(i + 1) % 4]
    points.push(...a, ...b)
    const apex = [Math.sign(a[0]) * apexX, Math.sign(a[1]) * apexY, 0]
    points.push(...apex, ...a)
  }
  // the up marker: filled for the active camera, as an outline otherwise
  const top = halfH * 1.12
  const tri = [-halfW * 0.35, top, z, halfW * 0.35, top, z, 0, top + halfH * 0.4, z]
  points.push(tri[0], tri[1], tri[2], tri[3], tri[4], tri[5], tri[3], tri[4], tri[5], tri[6], tri[7], tri[8], tri[6], tri[7], tri[8], tri[0], tri[1], tri[2])
  const group = new THREE.Group()
  group.add(lines(segments(points), material))
  if (active) {
    const fill = new THREE.BufferGeometry()
    fill.setAttribute('position', new THREE.Float32BufferAttribute(tri, 3))
    const mesh = new THREE.Mesh(fill, new THREE.MeshBasicMaterial({ color: material.color, side: THREE.DoubleSide, toneMapped: false }))
    group.add(mesh)
  }
  // the picking solid: the frustum as a pyramid
  const pick = new THREE.BufferGeometry()
  const p: number[] = []
  const apex = [0, 0, 0]
  for (let i = 0; i < 4; i++) p.push(...apex, ...corners[i], ...corners[(i + 1) % 4])
  p.push(...corners[0], ...corners[1], ...corners[2], ...corners[0], ...corners[2], ...corners[3])
  pick.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
  return {
    group,
    screenSized: [],
    pick,
    pickScreenSized: false,
    dispose() {
      group.traverse((child) => {
        if (child instanceof THREE.LineSegments || child instanceof THREE.Mesh) {
          child.geometry.dispose()
          if (child instanceof THREE.Mesh) (child.material as THREE.Material).dispose()
        }
      })
      pick.dispose()
    },
  }
}

export function emptyHelper(display: EmptyDisplay, size: number, material: THREE.LineBasicMaterial): Helper {
  let points: number[]
  if (display === 'cube') {
    const s = size
    const c = [
      [-s, -s, -s], [s, -s, -s], [s, s, -s], [-s, s, -s],
      [-s, -s, s], [s, -s, s], [s, s, s], [-s, s, s],
    ]
    const edges = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]
    points = edges.flatMap(([a, b]) => [...c[a], ...c[b]])
  } else if (display === 'sphere') {
    points = [...circle(size, 'xy'), ...circle(size, 'xz'), ...circle(size, 'yz')]
  } else {
    points = [-size, 0, 0, size, 0, 0, 0, -size, 0, 0, size, 0, 0, 0, -size, 0, 0, size]
  }
  const group = new THREE.Group()
  group.add(lines(segments(points), material))
  const pick = display === 'axes' ? new THREE.SphereGeometry(size * 0.18, 10, 6) : new THREE.BoxGeometry(size * 2, size * 2, size * 2)
  return {
    group,
    screenSized: [],
    pick,
    pickScreenSized: false,
    dispose() {
      group.traverse((child) => {
        if (child instanceof THREE.LineSegments) child.geometry.dispose()
      })
      pick.dispose()
    },
  }
}

/** The 3D cursor: a ring with a red and white dashed rim and crosshair ticks, at constant size on screen. */
export function cursorGizmo(): THREE.Group {
  const group = new THREE.Group()
  const ring: number[] = []
  const colors: number[] = []
  const steps = 32
  for (let i = 0; i < steps; i++) {
    const a0 = (i / steps) * Math.PI * 2
    const a1 = ((i + 1) / steps) * Math.PI * 2
    ring.push(Math.cos(a0), Math.sin(a0), 0, Math.cos(a1), Math.sin(a1), 0)
    const c = i % 4 < 2 ? [0.9, 0.18, 0.2] : [0.96, 0.96, 0.96]
    colors.push(...c, ...c)
  }
  const ticks = [1.3, 0, 0, 2.1, 0, 0, -1.3, 0, 0, -2.1, 0, 0, 0, 1.3, 0, 0, 2.1, 0, 0, -1.3, 0, 0, -2.1, 0]
  for (let i = 0; i < ticks.length / 3; i++) colors.push(0.1, 0.1, 0.1)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([...ring, ...ticks], 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  const material = new THREE.LineBasicMaterial({ vertexColors: true, toneMapped: false, depthTest: false, transparent: true })
  const object = new THREE.LineSegments(geometry, material)
  object.renderOrder = 10
  object.frustumCulled = false
  group.add(object)
  group.name = 'studio3d-cursor'
  return group
}
