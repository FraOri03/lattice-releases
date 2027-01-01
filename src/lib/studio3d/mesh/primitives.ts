import type { MeshData } from '../model'
import { geometry } from './attributes'

/**
 * The shapes the Add menu makes, as editable polygon meshes.
 *
 * Every primitive is built so its faces wind counter-clockwise seen from
 * outside (`primitives.test.ts` checks the signed volume of each closed one),
 * because the extrude, inset and normal operators trust that winding. Each one
 * is a function of a few numbers, which is what lets the "Adjust last
 * operation" panel rebuild a cylinder with more sides after it was added.
 */

export type PrimitiveKind = 'cube' | 'plane' | 'grid' | 'circle' | 'uvSphere' | 'icoSphere' | 'cylinder' | 'cone' | 'torus'

export interface PrimitiveParam {
  key: string
  min: number
  max: number
  step: number
  integer?: boolean
}

export interface PrimitiveSpec {
  kind: PrimitiveKind
  defaults: Record<string, number>
  params: PrimitiveParam[]
  build(values: Record<string, number>): MeshData
  /** Where its base sits: added so it rests on the grid, not through it. */
  restOffset(values: Record<string, number>): number
}

const TAU = Math.PI * 2

/** A primitive's geometry with v3's attributes: its faces' box-projected UVs baked, every face in slot 0. */
function mesh(positions: number[], faces: number[][], edges: [number, number][] = []): MeshData {
  return geometry(positions, faces, edges)
}

export function cube(size = 2): MeshData {
  const h = size / 2
  return mesh(
    [-h, -h, -h, h, -h, -h, h, h, -h, -h, h, -h, -h, -h, h, h, -h, h, h, h, h, -h, h, h],
    [
      [4, 5, 6, 7],
      [1, 0, 3, 2],
      [1, 2, 6, 5],
      [0, 4, 7, 3],
      [3, 7, 6, 2],
      [0, 1, 5, 4],
    ],
  )
}

export function grid(xDivisions = 10, zDivisions = 10, size = 2): MeshData {
  const nx = Math.max(1, Math.round(xDivisions))
  const nz = Math.max(1, Math.round(zDivisions))
  const h = size / 2
  const positions: number[] = []
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) positions.push(-h + (i * size) / nx, 0, -h + (j * size) / nz)
  }
  const faces: number[][] = []
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i
      faces.push([a, a + nx + 1, a + nx + 2, a + 1])
    }
  }
  return mesh(positions, faces)
}

export function plane(size = 2): MeshData {
  return grid(1, 1, size)
}

/** A ring in the ground plane, facing up; filled with one n-gon or left as a wire. */
export function circle(vertices = 32, radius = 1, fill = 1): MeshData {
  const n = Math.max(3, Math.round(vertices))
  const positions: number[] = []
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU
    positions.push(radius * Math.cos(a), 0, -radius * Math.sin(a))
  }
  if (fill) return mesh(positions, [Array.from({ length: n }, (_, k) => k)])
  return mesh(positions, [], Array.from({ length: n }, (_, k) => [k, (k + 1) % n] as [number, number]))
}

export function cone(vertices = 32, radiusBottom = 1, radiusTop = 0, depth = 2): MeshData {
  const n = Math.max(3, Math.round(vertices))
  const h = depth / 2
  const positions: number[] = []
  const ring = (radius: number, y: number) => {
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU
      positions.push(radius * Math.cos(a), y, -radius * Math.sin(a))
    }
  }
  const faces: number[][] = []
  const bottomApex = radiusBottom <= 1e-9
  const topApex = radiusTop <= 1e-9
  if (bottomApex && topApex) return cone(n, 1, 0, depth)
  let bottom: number[]
  let top: number[]
  if (bottomApex) {
    positions.push(0, -h, 0)
    bottom = Array.from({ length: n }, () => 0)
  } else {
    ring(radiusBottom, -h)
    bottom = Array.from({ length: n }, (_, k) => k)
  }
  const topStart = positions.length / 3
  if (topApex) {
    positions.push(0, h, 0)
    top = Array.from({ length: n }, () => topStart)
  } else {
    ring(radiusTop, h)
    top = Array.from({ length: n }, (_, k) => topStart + k)
  }
  for (let k = 0; k < n; k++) {
    const k1 = (k + 1) % n
    // the side quad [bottom k, bottom k+1, top k+1, top k] with its collapsed end dropped
    if (bottomApex) faces.push([bottom[0], top[k1], top[k]])
    else if (topApex) faces.push([bottom[k], bottom[k1], top[0]])
    else faces.push([bottom[k], bottom[k1], top[k1], top[k]])
  }
  if (!bottomApex) faces.push(Array.from({ length: n }, (_, k) => bottom[n - 1 - k]))
  if (!topApex) faces.push([...top])
  return mesh(positions, faces)
}

export function cylinder(vertices = 32, radius = 1, depth = 2): MeshData {
  return cone(vertices, radius, radius, depth)
}

export function uvSphere(segments = 32, rings = 16, radius = 1): MeshData {
  const s = Math.max(3, Math.round(segments))
  const r = Math.max(2, Math.round(rings))
  const positions: number[] = [0, radius, 0]
  for (let i = 1; i < r; i++) {
    const phi = (Math.PI * i) / r
    const y = radius * Math.cos(phi)
    const rho = radius * Math.sin(phi)
    for (let k = 0; k < s; k++) {
      const a = (k / s) * TAU
      positions.push(rho * Math.cos(a), y, -rho * Math.sin(a))
    }
  }
  const bottom = positions.length / 3
  positions.push(0, -radius, 0)
  const at = (ringIndex: number, k: number) => 1 + (ringIndex - 1) * s + (k % s)
  const faces: number[][] = []
  for (let k = 0; k < s; k++) faces.push([0, at(1, k), at(1, k + 1)])
  for (let i = 1; i < r - 1; i++) {
    for (let k = 0; k < s; k++) faces.push([at(i + 1, k), at(i + 1, k + 1), at(i, k + 1), at(i, k)])
  }
  for (let k = 0; k < s; k++) faces.push([bottom, at(r - 1, k + 1), at(r - 1, k)])
  return mesh(positions, faces)
}

export function icoSphere(subdivisions = 2, radius = 1): MeshData {
  const t = (1 + Math.sqrt(5)) / 2
  const base = [-1, t, 0, 1, t, 0, -1, -t, 0, 1, -t, 0, 0, -1, t, 0, 1, t, 0, -1, -t, 0, 1, -t, t, 0, -1, t, 0, 1, -t, 0, -1, -t, 0, 1]
  let faces: number[][] = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ]
  const positions = [...base]
  const levels = Math.max(0, Math.min(6, Math.round(subdivisions)))
  for (let level = 0; level < levels; level++) {
    const cache = new Map<string, number>()
    const middle = (a: number, b: number) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`
      const known = cache.get(key)
      if (known !== undefined) return known
      positions.push(
        (positions[a * 3] + positions[b * 3]) / 2,
        (positions[a * 3 + 1] + positions[b * 3 + 1]) / 2,
        (positions[a * 3 + 2] + positions[b * 3 + 2]) / 2,
      )
      const index = positions.length / 3 - 1
      cache.set(key, index)
      return index
    }
    const next: number[][] = []
    for (const [a, b, c] of faces) {
      const ab = middle(a, b)
      const bc = middle(b, c)
      const ca = middle(c, a)
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca])
    }
    faces = next
  }
  for (let i = 0; i < positions.length; i += 3) {
    const length = Math.hypot(positions[i], positions[i + 1], positions[i + 2]) || 1
    positions[i] = (positions[i] / length) * radius
    positions[i + 1] = (positions[i + 1] / length) * radius
    positions[i + 2] = (positions[i + 2] / length) * radius
  }
  return mesh(positions, faces)
}

export function torus(majorRadius = 1, minorRadius = 0.25, majorSegments = 48, minorSegments = 12): MeshData {
  const m = Math.max(3, Math.round(majorSegments))
  const n = Math.max(3, Math.round(minorSegments))
  const positions: number[] = []
  for (let i = 0; i < m; i++) {
    const u = (i / m) * TAU
    const cx = Math.cos(u)
    const cz = -Math.sin(u)
    for (let j = 0; j < n; j++) {
      const v = (j / n) * TAU
      const radial = majorRadius + minorRadius * Math.cos(v)
      positions.push(radial * cx, minorRadius * Math.sin(v), radial * cz)
    }
  }
  const at = (i: number, j: number) => (i % m) * n + (j % n)
  const faces: number[][] = []
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < n; j++) faces.push([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)])
  }
  return mesh(positions, faces)
}

const int = (key: string, min: number, max: number): PrimitiveParam => ({ key, min, max, step: 1, integer: true })
const size = (key: string, min = 0.001, max = 1000): PrimitiveParam => ({ key, min, max, step: 0.1 })

export const PRIMITIVES: Record<PrimitiveKind, PrimitiveSpec> = {
  cube: { kind: 'cube', defaults: { size: 2 }, params: [size('size')], build: (v) => cube(v.size), restOffset: (v) => v.size / 2 },
  plane: { kind: 'plane', defaults: { size: 2 }, params: [size('size')], build: (v) => plane(v.size), restOffset: () => 0 },
  grid: {
    kind: 'grid',
    defaults: { xDivisions: 10, zDivisions: 10, size: 2 },
    params: [int('xDivisions', 1, 200), int('zDivisions', 1, 200), size('size')],
    build: (v) => grid(v.xDivisions, v.zDivisions, v.size),
    restOffset: () => 0,
  },
  circle: {
    kind: 'circle',
    defaults: { vertices: 32, radius: 1, fill: 1 },
    params: [int('vertices', 3, 512), size('radius'), int('fill', 0, 1)],
    build: (v) => circle(v.vertices, v.radius, v.fill),
    restOffset: () => 0,
  },
  uvSphere: {
    kind: 'uvSphere',
    defaults: { segments: 32, rings: 16, radius: 1 },
    params: [int('segments', 3, 256), int('rings', 2, 128), size('radius')],
    build: (v) => uvSphere(v.segments, v.rings, v.radius),
    restOffset: (v) => v.radius,
  },
  icoSphere: {
    kind: 'icoSphere',
    defaults: { subdivisions: 2, radius: 1 },
    params: [int('subdivisions', 0, 6), size('radius')],
    build: (v) => icoSphere(v.subdivisions, v.radius),
    restOffset: (v) => v.radius,
  },
  cylinder: {
    kind: 'cylinder',
    defaults: { vertices: 32, radius: 1, depth: 2 },
    params: [int('vertices', 3, 512), size('radius'), size('depth')],
    build: (v) => cylinder(v.vertices, v.radius, v.depth),
    restOffset: (v) => v.depth / 2,
  },
  cone: {
    kind: 'cone',
    defaults: { vertices: 32, radiusBottom: 1, radiusTop: 0, depth: 2 },
    params: [int('vertices', 3, 512), size('radiusBottom', 0), size('radiusTop', 0), size('depth')],
    build: (v) => cone(v.vertices, v.radiusBottom, v.radiusTop, v.depth),
    restOffset: (v) => v.depth / 2,
  },
  torus: {
    kind: 'torus',
    defaults: { majorRadius: 1, minorRadius: 0.25, majorSegments: 48, minorSegments: 12 },
    params: [size('majorRadius'), size('minorRadius'), int('majorSegments', 3, 256), int('minorSegments', 3, 128)],
    build: (v) => torus(v.majorRadius, v.minorRadius, v.majorSegments, v.minorSegments),
    restOffset: (v) => v.minorRadius,
  },
}

export const PRIMITIVE_KINDS = Object.keys(PRIMITIVES) as PrimitiveKind[]
