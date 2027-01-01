import type { MeshData } from '../model'
import { allEdges, triangulateFace } from './topology'
import { SHARP } from './attributes'

/**
 * A polygon mesh as the arrays a GPU draws: one entry per triangle corner,
 * with normals flat (per face) or smooth (per vertex, broken at sharp edges),
 * the mesh's own UVs per face corner (28.16.5; box projection was baked into
 * them when a v2 mesh came up, so it looks as it did), and, for picking,
 * which polygon each triangle came from.
 *
 * Triangles are ordered by material slot, so `groups` can say "these
 * triangles wear slot 2" in one run each — what three.js draws a mesh with
 * several materials from, and what glTF export turns into one primitive per
 * material.
 */
export interface MeshBuffers {
  position: Float32Array
  normal: Float32Array
  uv: Float32Array
  /** Triangle → the face it belongs to. */
  triangleFace: Uint32Array
  /** Two vertices per line segment: every edge, for wireframes. */
  lines: Float32Array
  /** Runs of corners (start, count: in vertices) by the slot their faces use, in slot order. */
  groups: { start: number; count: number; slot: number }[]
}

/**
 * What the buffers take from a mesh's topology alone — its faces, their slots
 * and their edge flags — and so can keep while only positions change: a drag
 * in Edit Mode moves vertices and leaves those three arrays as they are
 * (28.16.6 measured a 100,000-triangle drag step at 216 ms rebuilding them
 * every time). Kept per `faces` array, checked against the other two.
 */
interface Layout {
  faceMaterials: number[]
  edgeFlags: number[][]
  /** Per drawn corner: its face and its corner within the face. */
  cornerFace: Int32Array
  cornerIndex: Int32Array
  owners: Uint32Array
  groups: MeshBuffers['groups']
  /** First corner id of each face (corner ids are face-major), and each corner id's smoothing fan. */
  cornerBase: Int32Array
  fanOf: Int32Array
  fans: number
  /** Quads triangulated as convex: a drag that makes one concave rebuilds the layout. */
  convexQuads: Uint8Array
  /** The faces' edges, each once, plus the wire edges: pairs of vertex indices. */
  edgePairs: Int32Array
}

const layouts = new WeakMap<number[][], Layout>()

function layoutOf(mesh: MeshData): Layout {
  const known = layouts.get(mesh.faces)
  if (known && known.faceMaterials === mesh.faceMaterials && known.edgeFlags === mesh.edgeFlags && quadsAgree(mesh, known)) return known
  const layout = buildLayout(mesh)
  layouts.set(mesh.faces, layout)
  return layout
}

function quadsAgree(mesh: MeshData, layout: Layout): boolean {
  for (let f = 0; f < mesh.faces.length; f++) {
    if (mesh.faces[f].length !== 4) continue
    if ((triangulateFace(mesh, mesh.faces[f])[2] === mesh.faces[f][2] ? 1 : 0) !== layout.convexQuads[f]) return false
  }
  return true
}

function buildLayout(mesh: MeshData): Layout {
  // triangles per face, faces visited slot by slot
  const order = mesh.faces.map((_, f) => f).sort((a, b) => (mesh.faceMaterials[a] ?? 0) - (mesh.faceMaterials[b] ?? 0) || a - b)
  const faceOfCorner: number[] = []
  const indexOfCorner: number[] = []
  const owners: number[] = []
  const groups: MeshBuffers['groups'] = []
  const convexQuads = new Uint8Array(mesh.faces.length)
  for (const f of order) {
    const face = mesh.faces[f]
    const tris = triangulateFace(mesh, face)
    if (face.length === 4) convexQuads[f] = tris[2] === face[2] ? 1 : 0
    if (!tris.length) continue
    const slot = mesh.faceMaterials[f] ?? 0
    const last = groups[groups.length - 1]
    if (!last || last.slot !== slot) groups.push({ start: faceOfCorner.length, count: 0, slot })
    // the triangulation names vertices; a vertex appears once per face, so its corner is its index in the face
    for (let i = 0; i < tris.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        faceOfCorner.push(f)
        indexOfCorner.push(face.indexOf(tris[i + k]))
      }
      owners.push(f)
    }
    groups[groups.length - 1].count += tris.length
  }
  const { cornerBase, fanOf, fans } = smoothingFans(mesh)
  return {
    faceMaterials: mesh.faceMaterials,
    edgeFlags: mesh.edgeFlags,
    cornerFace: Int32Array.from(faceOfCorner),
    cornerIndex: Int32Array.from(indexOfCorner),
    owners: Uint32Array.from(owners),
    groups,
    cornerBase,
    fanOf,
    fans,
    convexQuads,
    edgePairs: Int32Array.from(allEdges(mesh).flat()),
  }
}

export function meshBuffers(mesh: MeshData, smooth: boolean, withLines = true): MeshBuffers {
  const layout = layoutOf(mesh)
  const count = layout.cornerFace.length
  const position = new Float32Array(count * 3)
  const normal = new Float32Array(count * 3)
  const uv = new Float32Array(count * 2)
  const faceNormals = newellNormals(mesh, !smooth)
  const fanNormals = smooth ? fanSums(mesh, layout, faceNormals) : null
  const p = mesh.positions
  for (let i = 0; i < count; i++) {
    const f = layout.cornerFace[i]
    const c = layout.cornerIndex[i]
    const v = mesh.faces[f][c]
    position[i * 3] = p[v * 3]
    position[i * 3 + 1] = p[v * 3 + 1]
    position[i * 3 + 2] = p[v * 3 + 2]
    if (fanNormals) {
      const fan = layout.fanOf[layout.cornerBase[f] + c] * 3
      normal[i * 3] = fanNormals[fan]
      normal[i * 3 + 1] = fanNormals[fan + 1]
      normal[i * 3 + 2] = fanNormals[fan + 2]
    } else {
      normal[i * 3] = faceNormals[f * 3]
      normal[i * 3 + 1] = faceNormals[f * 3 + 1]
      normal[i * 3 + 2] = faceNormals[f * 3 + 2]
    }
    const faceUv = mesh.uvs[f]
    uv[i * 2] = faceUv?.[c * 2] ?? 0
    uv[i * 2 + 1] = faceUv?.[c * 2 + 1] ?? 0
  }
  return {
    position,
    normal,
    uv,
    triangleFace: layout.owners,
    lines: withLines ? linesOf(mesh, layout.edgePairs) : new Float32Array(),
    groups: layout.groups,
  }
}

/** Each face's Newell normal (area-weighted: the vector's length is twice the area), unit length when `unit`. */
function newellNormals(mesh: MeshData, unit: boolean): Float64Array {
  const out = new Float64Array(mesh.faces.length * 3)
  const p = mesh.positions
  for (let f = 0; f < mesh.faces.length; f++) {
    const face = mesh.faces[f]
    let x = 0
    let y = 0
    let z = 0
    for (let i = 0; i < face.length; i++) {
      const a = face[i] * 3
      const b = face[(i + 1) % face.length] * 3
      x += (p[a + 1] - p[b + 1]) * (p[a + 2] + p[b + 2])
      y += (p[a + 2] - p[b + 2]) * (p[a] + p[b])
      z += (p[a] - p[b]) * (p[a + 1] + p[b + 1])
    }
    if (unit) {
      const l = Math.hypot(x, y, z)
      if (l > 1e-12) {
        x /= l
        y /= l
        z /= l
      } else x = y = z = 0
    }
    out[f * 3] = x
    out[f * 3 + 1] = y
    out[f * 3 + 2] = z
  }
  return out
}

/** Each fan's normal: the sum of its faces' weighted normals, unit length. */
function fanSums(mesh: MeshData, layout: Layout, weighted: Float64Array): Float64Array {
  const sums = new Float64Array(layout.fans * 3)
  for (let f = 0; f < mesh.faces.length; f++) {
    const base = layout.cornerBase[f]
    for (let i = 0; i < mesh.faces[f].length; i++) {
      const fan = layout.fanOf[base + i] * 3
      sums[fan] += weighted[f * 3]
      sums[fan + 1] += weighted[f * 3 + 1]
      sums[fan + 2] += weighted[f * 3 + 2]
    }
  }
  for (let k = 0; k < sums.length; k += 3) {
    const l = Math.hypot(sums[k], sums[k + 1], sums[k + 2])
    if (l > 1e-12) {
      sums[k] /= l
      sums[k + 1] /= l
      sums[k + 2] /= l
    }
  }
  return sums
}

function linesOf(mesh: MeshData, pairs: Int32Array): Float32Array {
  const out = new Float32Array(pairs.length * 3)
  const p = mesh.positions
  for (let i = 0; i < pairs.length; i++) {
    const v = pairs[i] * 3
    out[i * 3] = p[v]
    out[i * 3 + 1] = p[v + 1]
    out[i * 3 + 2] = p[v + 2]
  }
  return out
}

/**
 * Which smoothing fan each face corner is in: the corners around a vertex
 * joined across every edge two faces share that is not sharp. Corner ids are
 * face-major (`cornerBase[f] + i`). With no sharp edge, a vertex is one fan,
 * and its normal is the plain vertex normal a mesh from before v3 was drawn
 * with.
 */
function smoothingFans(mesh: MeshData): { cornerBase: Int32Array; fanOf: Int32Array; fans: number } {
  const cornerBase = new Int32Array(mesh.faces.length)
  let total = 0
  mesh.faces.forEach((face, f) => {
    cornerBase[f] = total
    total += face.length
  })
  const parent = new Int32Array(total)
  for (let i = 0; i < total; i++) parent[i] = i
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]]
      x = parent[x]
    }
    return x
  }
  const union = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[ra] = rb
  }
  // the corner where each directed edge a → b starts, by a numeric key; an edge's two faces run it opposite ways
  const vertexCount = mesh.positions.length / 3
  const starts = new Map<number, number>()
  const sharp = new Set<number>()
  mesh.faces.forEach((face, f) => {
    const flags = mesh.edgeFlags[f]
    for (let i = 0; i < face.length; i++) {
      const a = face[i]
      const b = face[(i + 1) % face.length]
      starts.set(a * vertexCount + b, cornerBase[f] + i)
      if ((flags?.[i] ?? 0) & SHARP) sharp.add(Math.min(a, b) * vertexCount + Math.max(a, b))
    }
  })
  mesh.faces.forEach((face, f) => {
    for (let i = 0; i < face.length; i++) {
      const a = face[i]
      const next = (i + 1) % face.length
      const b = face[next]
      if (a > b || sharp.has(a * vertexCount + b)) continue
      const other = starts.get(b * vertexCount + a)
      if (other === undefined) continue
      // the neighbour runs b → a from corner `other`; its corner at a is the next one round its face
      const g = faceOfCorner(cornerBase, other)
      const j = other - cornerBase[g]
      const gl = mesh.faces[g].length
      union(cornerBase[f] + i, cornerBase[g] + ((j + 1) % gl))
      union(cornerBase[f] + next, other)
    }
  })
  const fanOf = new Int32Array(total)
  const ids = new Map<number, number>()
  for (let c = 0; c < total; c++) {
    const root = find(c)
    let id = ids.get(root)
    if (id === undefined) {
      id = ids.size
      ids.set(root, id)
    }
    fanOf[c] = id
  }
  return { cornerBase, fanOf, fans: ids.size }
}

/** The face a corner id belongs to: a binary search over the faces' first corners. */
function faceOfCorner(cornerBase: Int32Array, corner: number): number {
  let lo = 0
  let hi = cornerBase.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (cornerBase[mid] <= corner) lo = mid
    else hi = mid - 1
  }
  return lo
}

/**
 * Smooth normals per face corner, broken at sharp edges: area-weighted, as
 * `vertexNormals`, within each fan. With no sharp edge, the plain vertex
 * normal.
 */
export function cornerNormals(mesh: MeshData): [number, number, number][][] {
  const layout = layoutOf(mesh)
  const sums = fanSums(mesh, layout, newellNormals(mesh, false))
  return mesh.faces.map((face, f) =>
    face.map((_, i) => {
      const fan = layout.fanOf[layout.cornerBase[f] + i] * 3
      return [sums[fan], sums[fan + 1], sums[fan + 2]] as [number, number, number]
    }),
  )
}

export function edgeLines(mesh: MeshData): Float32Array {
  const edges = allEdges(mesh)
  const out = new Float32Array(edges.length * 6)
  const p = mesh.positions
  edges.forEach(([a, b], i) => {
    out[i * 6] = p[a * 3]
    out[i * 6 + 1] = p[a * 3 + 1]
    out[i * 6 + 2] = p[a * 3 + 2]
    out[i * 6 + 3] = p[b * 3]
    out[i * 6 + 4] = p[b * 3 + 1]
    out[i * 6 + 5] = p[b * 3 + 2]
  })
  return out
}
