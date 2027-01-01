import type { MeshData } from '../model'
import { meshFrom, SEAM, SHARP, type Face } from './attributes'
import { edgeKey } from './topology'

/**
 * An imported model's geometry as an editable mesh (28.16.6, #732).
 *
 * A model arrives as GPU triangles: every vertex split at every UV and
 * normal seam, so a cube is 24 vertices and 12 unconnected-looking
 * triangles. Editing needs the shared vertices back, without losing what the
 * splits were for. So, per primitive (one material of one mesh):
 *
 * - **Conservative weld.** Vertices are welded by position — within the same
 *   primitive only, never across two — and a weld that would make an edge
 *   shared by more than two faces is undone for the triangles at that edge:
 *   coincident positions alone can fuse distinct surfaces (a closed lid on a
 *   box, two cards touching).
 * - **What the split was for becomes an attribute.** Where the corners welded
 *   together had different normals, the edge between their faces becomes
 *   `sharp`; where they had different UVs, a `seam`. Each face keeps its own
 *   corners' UVs (v3 keeps UVs per corner). So the mesh shades and textures as
 *   the model did.
 * - **A slot per material**, in the order the materials were first met.
 *
 * Pure: no three.js here. The caller (the studio) reads a loaded model into
 * {@link ImportedPrimitive}s — positions already in the model root's space —
 * and refuses animated, skinned or morphing models before it gets here.
 */

export interface ImportedPrimitive {
  /** x, y, z per vertex. */
  positions: ArrayLike<number>
  /** x, y, z per vertex; absent → the edge flags come from UVs only. */
  normals?: ArrayLike<number>
  /** u, v per vertex, in the studio's convention (v up). */
  uvs?: ArrayLike<number>
  /** Three per triangle; absent → consecutive vertices. */
  indices?: ArrayLike<number>
  /** Which slot its triangles wear. */
  slot: number
}

export interface ConvertResult {
  mesh: MeshData
  /** Welds undone because they would have made an edge shared by more than two faces. */
  unwelded: number
  /** Triangles dropped as degenerate (two corners at one position). */
  degenerate: number
}

/** Positions closer than this are one vertex (model units; a millimetre on a metre-scale model is 1e-3). */
export const WELD_EPSILON = 1e-6
/** Normals further apart than this (cosine) make an edge sharp: about 1°. */
const SAME_NORMAL = 0.99985
const SAME_UV = 1e-6

export function convertPrimitives(primitives: readonly ImportedPrimitive[]): ConvertResult {
  const positions: number[] = []
  const faces: Face[] = []
  let unwelded = 0
  let degenerate = 0
  for (const primitive of primitives) {
    const result = convertOne(primitive, positions.length / 3)
    // a loop, not a spread: a large model's arrays are beyond what a call's arguments can hold
    for (const value of result.positions) positions.push(value)
    for (const face of result.faces) faces.push(face)
    unwelded += result.unwelded
    degenerate += result.degenerate
  }
  return { mesh: meshFrom(positions, faces, []), unwelded, degenerate }
}

function convertOne(primitive: ImportedPrimitive, offset: number): { positions: number[]; faces: Face[]; unwelded: number; degenerate: number } {
  const p = primitive.positions
  const count = Math.floor(p.length / 3)
  const indices = primitive.indices ?? Array.from({ length: count - (count % 3) }, (_, i) => i)
  // weld by quantised position: the first vertex at a place stands for all of them
  const quantum = WELD_EPSILON
  const byPlace = new Map<string, number>()
  const welded = new Int32Array(count)
  let next = 0
  const representative: number[] = []
  for (let v = 0; v < count; v++) {
    const key = `${Math.round(p[v * 3] / quantum)},${Math.round(p[v * 3 + 1] / quantum)},${Math.round(p[v * 3 + 2] / quantum)}`
    let w = byPlace.get(key)
    if (w === undefined) {
      w = next++
      byPlace.set(key, w)
      representative.push(v)
    }
    welded[v] = w
  }
  // the triangles over welded vertices; a degenerate one goes
  const triangles: number[][] = []
  let degenerate = 0
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const corners = [indices[t], indices[t + 1], indices[t + 2]]
    const w = corners.map((v) => welded[v])
    if (w[0] === w[1] || w[1] === w[2] || w[0] === w[2]) {
      degenerate++
      continue
    }
    triangles.push(corners)
  }
  // a weld that makes an edge shared by more than two faces is undone at that edge: its triangles keep their own vertices there
  const split = new Map<number, number>()
  const vertexOf = (v: number) => split.get(v) ?? welded[v]
  let unwelded = 0
  for (let pass = 0; pass < 4; pass++) {
    const uses = new Map<string, number[]>()
    triangles.forEach((corners, t) => {
      for (let i = 0; i < 3; i++) {
        const key = edgeKey(vertexOf(corners[i]), vertexOf(corners[(i + 1) % 3]))
        const list = uses.get(key)
        if (list) list.push(t)
        else uses.set(key, [t])
      }
    })
    let changed = false
    for (const [key, list] of uses) {
      if (list.length <= 2) continue
      const [a, b] = key.split('_').map(Number)
      for (const t of list) {
        for (const v of triangles[t]) {
          const w = vertexOf(v)
          if ((w !== a && w !== b) || split.has(v)) continue
          // the original vertex becomes a vertex of its own again
          split.set(v, next++)
          representative.push(v)
          changed = true
          unwelded++
        }
      }
    }
    if (!changed) break
  }
  const out: number[] = []
  for (const v of representative) out.push(p[v * 3], p[v * 3 + 1], p[v * 3 + 2])
  const n = primitive.normals
  const uv = primitive.uvs
  const faces: Face[] = triangles.map((corners) => ({
    v: corners.map((v) => vertexOf(v) + offset),
    uv: uv ? corners.flatMap((v) => [uv[v * 2] ?? 0, uv[v * 2 + 1] ?? 0]) : [0, 0, 0, 0, 0, 0],
    flags: [0, 0, 0],
    mat: primitive.slot,
  }))
  // an edge whose two faces disagree about a corner's normal is sharp; about its UV, a seam
  const byEdge = new Map<string, { t: number; i: number }[]>()
  faces.forEach((face, t) => {
    for (let i = 0; i < 3; i++) {
      const key = edgeKey(face.v[i], face.v[(i + 1) % 3])
      const list = byEdge.get(key)
      if (list) list.push({ t, i })
      else byEdge.set(key, [{ t, i }])
    }
  })
  for (const list of byEdge.values()) {
    if (list.length !== 2) continue
    const [x, y] = list
    let flag = 0
    for (const end of [0, 1]) {
      const vx = faces[x.t].v[(x.i + end) % 3]
      const cx = (x.i + end) % 3
      const cy = faces[y.t].v.indexOf(vx)
      const ox = triangles[x.t][cx]
      const oy = triangles[y.t][cy]
      if (n && !sameNormal(n, ox, oy)) flag |= SHARP
      if (uv && (Math.abs(uv[ox * 2] - uv[oy * 2]) > SAME_UV || Math.abs(uv[ox * 2 + 1] - uv[oy * 2 + 1]) > SAME_UV)) flag |= SEAM
    }
    if (!flag) continue
    faces[x.t].flags[x.i] |= flag
    faces[y.t].flags[y.i] |= flag
  }
  return { positions: out, faces, unwelded, degenerate }
}

function sameNormal(n: ArrayLike<number>, a: number, b: number): boolean {
  if (a === b) return true
  const ax = n[a * 3]
  const ay = n[a * 3 + 1]
  const az = n[a * 3 + 2]
  const bx = n[b * 3]
  const by = n[b * 3 + 1]
  const bz = n[b * 3 + 2]
  const la = Math.hypot(ax, ay, az)
  const lb = Math.hypot(bx, by, bz)
  if (la < 1e-12 || lb < 1e-12) return true
  return (ax * bx + ay * by + az * bz) / (la * lb) >= SAME_NORMAL
}
