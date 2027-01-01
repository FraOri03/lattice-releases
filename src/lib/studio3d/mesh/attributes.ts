import type { MeshData, Vec3 } from '../model'
import { edgeKey } from './topology'

/**
 * Mesh format v3's attributes (28.16.5, #731), and the rules every operation
 * follows to keep them.
 *
 * - **UVs per face corner**, not per vertex: `uvs[f]` holds `u, v` for each
 *   corner of `faces[f]`, in order. A vertex where two UV islands meet has a
 *   different UV in each face, which is what a seam is.
 * - **A material slot per face**: `faceMaterials[f]` indexes the object's slot
 *   list (`MeshObject.slots`).
 * - **Edge flags** `sharp` (shading breaks there) and `seam` (unwrapping cuts
 *   there), kept per face corner: `edgeFlags[f][i]` says what the edge from
 *   corner `i` to corner `i + 1` is. A face carries its own edges' flags, so
 *   an operation that keeps, moves or copies a face keeps them with no
 *   bookkeeping of its own; an edge two faces share is flagged in both, and
 *   reads as flagged when either says so. A wire edge (no face) has no flags:
 *   neither shading nor unwrapping sees it.
 *
 * The rules, per kind of change, that the operations below and in `ops.ts`,
 * `modifiers.ts` and the tools share:
 *
 * - a face kept, moved, copied or re-pointed at other vertices keeps its
 *   corners' UVs, flags and slot;
 * - a vertex inserted on an edge of a face takes the UV interpolated along
 *   that edge in that face, and both halves of the edge keep its flags;
 * - a face made inside a face (a grid, a fan, a loop cut, an inset rim) takes
 *   UVs interpolated over the parent face (bilinear on a quad, barycentric on
 *   a triangle, towards the centre on an n-gon), the parent's slot, the
 *   parent's flags on the parts of its outline and none on new inner edges;
 * - a face made from nothing (fill, a vertex extruded into an edge) takes the
 *   box projection of its own shape, the slot of the faces around it, and no
 *   flags;
 * - reversing a face reverses its corners and keeps each flag on its edge.
 */

export const SHARP = 1
export const SEAM = 2

export type UV = [number, number]

/** A face with its corner attributes: what an operation builds and takes apart. */
export interface Face {
  v: number[]
  /** u, v per corner. */
  uv: number[]
  /** Flags of the edge from each corner to the next. */
  flags: number[]
  mat: number
}

export function cornerUv(face: Face, i: number): UV {
  return [face.uv[i * 2] ?? 0, face.uv[i * 2 + 1] ?? 0]
}

export function lerpUv(a: UV, b: UV, t: number): UV {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
}

export function faceAt(mesh: MeshData, f: number): Face {
  const v = mesh.faces[f]
  const uv = mesh.uvs[f]
  const flags = mesh.edgeFlags[f]
  return {
    v: [...v],
    uv: uv && uv.length === v.length * 2 ? [...uv] : boxUv(mesh.positions, v),
    flags: flags && flags.length === v.length ? [...flags] : new Array<number>(v.length).fill(0),
    mat: mesh.faceMaterials[f] ?? 0,
  }
}

export function facesOf(mesh: MeshData): Face[] {
  return mesh.faces.map((_, f) => faceAt(mesh, f))
}

/** A mesh from its positions, its faces with their attributes, and its wire edges. */
export function meshFrom(positions: number[], faces: readonly Face[], edges: [number, number][]): MeshData {
  return {
    positions,
    faces: faces.map((face) => face.v),
    edges,
    uvs: faces.map((face) => face.uv),
    faceMaterials: faces.map((face) => face.mat),
    edgeFlags: faces.map((face) => face.flags),
  }
}

/** The same face with its vertices renumbered. */
export function remapped(face: Face, map: (v: number) => number): Face {
  return { ...face, v: face.v.map(map), uv: [...face.uv], flags: [...face.flags] }
}

/** The face turned over: corners reversed, each flag still on its own edge. */
export function reversed(face: Face): Face {
  const n = face.v.length
  const v: number[] = []
  const uv: number[] = []
  const flags: number[] = []
  for (let j = 0; j < n; j++) {
    const old = n - 1 - j
    v.push(face.v[old])
    uv.push(face.uv[old * 2], face.uv[old * 2 + 1])
    // the new edge j runs old corner (n-1-j) back to (n-2-j): the old edge from (n-2-j)
    flags.push(face.flags[(n - 2 - j + n) % n])
  }
  return { v, uv, flags, mat: face.mat }
}

/**
 * Box projection of a polygon, as the viewport did before v3: the face takes
 * the plane it faces most, in scene units. What a v2 mesh is baked with, so it
 * looks the same, and what a face made from nothing starts with.
 */
export function boxUv(positions: readonly number[], loop: readonly number[]): number[] {
  const n = polygonNormal(positions, loop)
  const ax = Math.abs(n[0])
  const ay = Math.abs(n[1])
  const az = Math.abs(n[2])
  const out: number[] = []
  for (const v of loop) {
    const x = positions[v * 3]
    const y = positions[v * 3 + 1]
    const z = positions[v * 3 + 2]
    if (ax >= ay && ax >= az) out.push(n[0] >= 0 ? -z : z, y)
    else if (ay >= az) out.push(x, n[1] >= 0 ? -z : z)
    else out.push(n[2] >= 0 ? x : -x, y)
  }
  return out
}

/** Newell's normal of a polygon, unit length (zero for a degenerate one). */
export function polygonNormal(positions: readonly number[], loop: readonly number[]): Vec3 {
  let x = 0
  let y = 0
  let z = 0
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i] * 3
    const b = loop[(i + 1) % loop.length] * 3
    x += (positions[a + 1] - positions[b + 1]) * (positions[a + 2] + positions[b + 2])
    y += (positions[a + 2] - positions[b + 2]) * (positions[a] + positions[b])
    z += (positions[a] - positions[b]) * (positions[a + 1] + positions[b + 1])
  }
  const l = Math.hypot(x, y, z)
  return l > 1e-12 ? [x / l, y / l, z / l] : [0, 0, 0]
}

/** A face made from nothing: box UVs, no flags, a slot given. */
export function newFace(positions: readonly number[], loop: number[], mat = 0): Face {
  return { v: loop, uv: boxUv(positions, loop), flags: new Array<number>(loop.length).fill(0), mat }
}

/**
 * A mesh as v3 has it: a mesh from before (v2: positions, faces, edges) gets
 * its box-projected UVs baked once, every face in slot 0, no flags — so it
 * looks as it did. Attributes of the wrong length are rebuilt the same way.
 */
export function withAttributes(mesh: Pick<MeshData, 'positions' | 'faces' | 'edges'> & Partial<MeshData>): MeshData {
  const faces = mesh.faces
  const uvs = faces.map((face, f) => {
    const given = mesh.uvs?.[f]
    return given && given.length === face.length * 2 && given.every(Number.isFinite) ? given : boxUv(mesh.positions, face)
  })
  const faceMaterials = faces.map((_, f) => {
    const slot = mesh.faceMaterials?.[f]
    return typeof slot === 'number' && Number.isInteger(slot) && slot >= 0 ? slot : 0
  })
  const edgeFlags = faces.map((face, f) => {
    const given = mesh.edgeFlags?.[f]
    return given && given.length === face.length ? given.map((flag) => (Number.isInteger(flag) ? flag & (SHARP | SEAM) : 0)) : new Array<number>(face.length).fill(0)
  })
  return { positions: mesh.positions, faces, edges: mesh.edges, uvs, faceMaterials, edgeFlags }
}

/** A mesh with only geometry, attributes defaulted: what a primitive or a test builds. */
export function geometry(positions: number[], faces: number[][], edges: [number, number][] = []): MeshData {
  return withAttributes({ positions, faces, edges })
}

/* ---------------- edges ---------------- */

const key = edgeKey

/** Every flagged edge, by key (`edgeKey`), with its flags OR-ed across the faces that hold it. */
export function edgeFlagMap(mesh: MeshData): Map<string, number> {
  const out = new Map<string, number>()
  mesh.faces.forEach((face, f) => {
    const flags = mesh.edgeFlags[f]
    if (!flags) return
    for (let i = 0; i < face.length; i++) {
      const flag = flags[i]
      if (!flag) continue
      const k = key(face[i], face[(i + 1) % face.length])
      out.set(k, (out.get(k) ?? 0) | flag)
    }
  })
  return out
}

export function edgeHas(mesh: MeshData, a: number, b: number, flag: number): boolean {
  return ((edgeFlagMap(mesh).get(key(a, b)) ?? 0) & flag) !== 0
}

/** Set or clear a flag on edges (by key), in every face that holds them. */
export function setEdgeFlag(mesh: MeshData, edges: ReadonlySet<string>, flag: number, on: boolean): MeshData {
  if (!edges.size) return mesh
  let changed = false
  const edgeFlags = mesh.faces.map((face, f) => {
    const flags = mesh.edgeFlags[f] ?? new Array<number>(face.length).fill(0)
    let next = flags
    for (let i = 0; i < face.length; i++) {
      if (!edges.has(key(face[i], face[(i + 1) % face.length]))) continue
      const value = on ? flags[i] | flag : flags[i] & ~flag
      if (value === flags[i]) continue
      if (next === flags) next = [...flags]
      next[i] = value
      changed = true
    }
    return next
  })
  return changed ? { ...mesh, edgeFlags } : mesh
}

/** Give faces a slot. */
export function setFaceMaterial(mesh: MeshData, faces: Iterable<number>, slot: number): MeshData {
  const faceMaterials = [...mesh.faceMaterials]
  let changed = false
  for (const f of faces) {
    if (f < 0 || f >= faceMaterials.length || faceMaterials[f] === slot) continue
    faceMaterials[f] = slot
    changed = true
  }
  return changed ? { ...mesh, faceMaterials } : mesh
}

/** The slots a mesh's faces use. */
export function usedSlots(mesh: MeshData): Set<number> {
  return new Set(mesh.faceMaterials)
}

/**
 * Inside a face: a point at barycentric weights over its corners, for UVs.
 * Quads are interpolated bilinearly by `(s, t)` from corner 0 → 1 (s) and
 * 0 → 3 (t); triangles barycentrically; others towards their centre.
 */
export function bilinearUv(face: Face, s: number, t: number): UV {
  const a = lerpUv(cornerUv(face, 0), cornerUv(face, 1), s)
  const d = lerpUv(cornerUv(face, 3), cornerUv(face, 2), s)
  return lerpUv(a, d, t)
}

export function centerUv(face: Face): UV {
  let u = 0
  let v = 0
  const n = face.v.length
  for (let i = 0; i < n; i++) {
    u += face.uv[i * 2]
    v += face.uv[i * 2 + 1]
  }
  return n ? [u / n, v / n] : [0, 0]
}

/**
 * A face's UV mapping as a function of position: the affine map its corners
 * define in its plane (fitted on its widest triangle), a point off the plane
 * projected onto it. What an operation that moves vertices inside a face's
 * plane — inset — re-reads UVs from, so the surface does not stretch.
 */
export function affineUv(positions: readonly number[], face: Face): ((p: Vec3) => UV) | null {
  const n = face.v.length
  if (n < 3) return null
  const at = (i: number): Vec3 => [positions[face.v[i] * 3], positions[face.v[i] * 3 + 1], positions[face.v[i] * 3 + 2]]
  const p0 = at(0)
  let best = { j: 1, k: 2, area: -1 }
  for (let j = 1; j < n; j++) {
    for (let k = j + 1; k < n; k++) {
      const e1 = sub3(at(j), p0)
      const e2 = sub3(at(k), p0)
      const c = cross3(e1, e2)
      const area = c[0] * c[0] + c[1] * c[1] + c[2] * c[2]
      if (area > best.area) best = { j, k, area }
    }
  }
  if (best.area < 1e-20) return null
  const e1 = sub3(at(best.j), p0)
  const e2 = sub3(at(best.k), p0)
  const a = dot3(e1, e1)
  const b = dot3(e1, e2)
  const c = dot3(e2, e2)
  const det = a * c - b * b
  if (Math.abs(det) < 1e-24) return null
  const uv0 = cornerUv(face, 0)
  const uv1 = cornerUv(face, best.j)
  const uv2 = cornerUv(face, best.k)
  return (p) => {
    const d = sub3(p, p0)
    const d1 = dot3(d, e1)
    const d2 = dot3(d, e2)
    const s = (c * d1 - b * d2) / det
    const t = (a * d2 - b * d1) / det
    return [uv0[0] + (uv1[0] - uv0[0]) * s + (uv2[0] - uv0[0]) * t, uv0[1] + (uv1[1] - uv0[1]) * s + (uv2[1] - uv0[1]) * t]
  }
}

const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
