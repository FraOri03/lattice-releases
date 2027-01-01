import { ShapeUtils, Vector2 } from 'three'
import type { MeshData, Vec3 } from '../model'

/**
 * Reading a polygon mesh: positions, normals, edges, adjacency, and the
 * triangles a GPU draws. Pure functions over {@link MeshData}; nothing here
 * changes a mesh (that is `ops.ts`).
 */

export function vertexCount(mesh: MeshData): number {
  return mesh.positions.length / 3
}

export function vertex(mesh: MeshData, index: number): Vec3 {
  const p = mesh.positions
  return [p[index * 3], p[index * 3 + 1], p[index * 3 + 2]]
}

/** An undirected edge's key: the smaller index first. */
export function edgeKey(a: number, b: number): string {
  return a < b ? `${a}_${b}` : `${b}_${a}`
}

export function parseEdgeKey(key: string): [number, number] {
  const at = key.indexOf('_')
  return [Number(key.slice(0, at)), Number(key.slice(at + 1))]
}

/** Every edge of every face, plus the wire edges, each once. */
export function allEdges(mesh: MeshData): [number, number][] {
  const seen = new Set<string>()
  const out: [number, number][] = []
  const add = (a: number, b: number) => {
    if (a === b) return
    const key = edgeKey(a, b)
    if (seen.has(key)) return
    seen.add(key)
    out.push(a < b ? [a, b] : [b, a])
  }
  for (const face of mesh.faces) {
    for (let i = 0; i < face.length; i++) add(face[i], face[(i + 1) % face.length])
  }
  for (const [a, b] of mesh.edges) add(a, b)
  return out
}

/** Edge key → the faces that have that edge. */
export function edgeFaces(mesh: MeshData): Map<string, number[]> {
  const map = new Map<string, number[]>()
  mesh.faces.forEach((face, f) => {
    for (let i = 0; i < face.length; i++) {
      const key = edgeKey(face[i], face[(i + 1) % face.length])
      const list = map.get(key)
      if (list) list.push(f)
      else map.set(key, [f])
    }
  })
  return map
}

/** Vertex → the faces that use it. */
export function vertexFaces(mesh: MeshData): number[][] {
  const out: number[][] = Array.from({ length: vertexCount(mesh) }, () => [])
  mesh.faces.forEach((face, f) => {
    for (const v of face) out[v]?.push(f)
  })
  return out
}

/** Vertex → its neighbours along edges. */
export function vertexNeighbours(mesh: MeshData): Set<number>[] {
  const out: Set<number>[] = Array.from({ length: vertexCount(mesh) }, () => new Set<number>())
  for (const [a, b] of allEdges(mesh)) {
    out[a]?.add(b)
    out[b]?.add(a)
  }
  return out
}

/** Newell's method: robust for any planar-ish polygon. Unit length, or zero for a degenerate face. */
export function faceNormal(mesh: MeshData, face: number[]): Vec3 {
  const p = mesh.positions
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
  const length = Math.hypot(x, y, z)
  return length > 1e-12 ? [x / length, y / length, z / length] : [0, 0, 0]
}

/** Twice the face's area along its normal, unnormalised — a weight. */
export function faceArea(mesh: MeshData, face: number[]): number {
  const p = mesh.positions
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
  return Math.hypot(x, y, z) / 2
}

export function centroid(mesh: MeshData, indices: Iterable<number>): Vec3 {
  const p = mesh.positions
  let x = 0
  let y = 0
  let z = 0
  let n = 0
  for (const v of indices) {
    x += p[v * 3]
    y += p[v * 3 + 1]
    z += p[v * 3 + 2]
    n++
  }
  return n ? [x / n, y / n, z / n] : [0, 0, 0]
}

/** Area-weighted vertex normals, from the faces around each vertex. */
export function vertexNormals(mesh: MeshData): Float32Array {
  const out = new Float32Array(mesh.positions.length)
  const p = mesh.positions
  for (const face of mesh.faces) {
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
    for (const v of face) {
      out[v * 3] += x
      out[v * 3 + 1] += y
      out[v * 3 + 2] += z
    }
  }
  for (let i = 0; i < out.length; i += 3) {
    const length = Math.hypot(out[i], out[i + 1], out[i + 2])
    if (length > 1e-12) {
      out[i] /= length
      out[i + 1] /= length
      out[i + 2] /= length
    }
  }
  return out
}

export function bounds(mesh: MeshData): { min: Vec3; max: Vec3 } | null {
  const p = mesh.positions
  if (!p.length) return null
  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      if (p[i + k] < min[k]) min[k] = p[i + k]
      if (p[i + k] > max[k]) max[k] = p[i + k]
    }
  }
  return { min, max }
}

/**
 * The triangles of one face, as triples of vertex indices.
 *
 * Triangles and convex quads fan; anything else is projected onto the plane
 * its normal is most aligned with and ear-clipped, so a concave n-gon (an L,
 * a star) triangulates the way it looks.
 */
export function triangulateFace(mesh: MeshData, face: number[]): number[] {
  if (face.length < 3) return []
  if (face.length === 3) return [face[0], face[1], face[2]]
  const normal = faceNormal(mesh, face)
  if (face.length === 4 && isConvexQuad(mesh, face, normal)) {
    return [face[0], face[1], face[2], face[0], face[2], face[3]]
  }
  const ax = Math.abs(normal[0])
  const ay = Math.abs(normal[1])
  const az = Math.abs(normal[2])
  // drop the dominant axis; keep the projection's winding the face's own
  const [u, v, flip] = az >= ax && az >= ay ? [0, 1, normal[2] < 0] : ax >= ay ? [1, 2, normal[0] < 0] : [2, 0, normal[1] < 0]
  const contour = face.map((index) => {
    const point = vertex(mesh, index)
    return new Vector2(point[u], flip ? -point[v] : point[v])
  })
  const triangles = ShapeUtils.triangulateShape(contour, [])
  const out: number[] = []
  for (const [a, b, c] of triangles) {
    // earcut returns its own winding; put each triangle back on the face's
    const ccw = ShapeUtils.isClockWise([contour[a], contour[b], contour[c]]) === false
    if (ccw) out.push(face[a], face[b], face[c])
    else out.push(face[a], face[c], face[b])
  }
  return out
}

function isConvexQuad(mesh: MeshData, face: number[], normal: Vec3): boolean {
  for (let i = 0; i < 4; i++) {
    const a = vertex(mesh, face[i])
    const b = vertex(mesh, face[(i + 1) % 4])
    const c = vertex(mesh, face[(i + 2) % 4])
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const e2 = [c[0] - b[0], c[1] - b[1], c[2] - b[2]]
    const cross = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
    if (cross[0] * normal[0] + cross[1] * normal[1] + cross[2] * normal[2] < -1e-12) return false
  }
  return true
}

/** Counts a status bar shows. */
export function stats(mesh: MeshData): { verts: number; edges: number; faces: number; tris: number } {
  let tris = 0
  for (const face of mesh.faces) tris += Math.max(0, face.length - 2)
  return { verts: vertexCount(mesh), edges: allEdges(mesh).length, faces: mesh.faces.length, tris }
}

/**
 * Boundary loops of a set of faces: the edges used by exactly one face of the
 * set, chained head to tail in the direction the faces run them.
 */
export function regionBoundary(mesh: MeshData, region: Set<number>): number[][] {
  const counts = new Map<string, number>()
  for (const f of region) {
    const face = mesh.faces[f]
    for (let i = 0; i < face.length; i++) {
      const key = edgeKey(face[i], face[(i + 1) % face.length])
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  const next = new Map<number, number[]>()
  for (const f of region) {
    const face = mesh.faces[f]
    for (let i = 0; i < face.length; i++) {
      const a = face[i]
      const b = face[(i + 1) % face.length]
      if (counts.get(edgeKey(a, b)) !== 1) continue
      const list = next.get(a)
      if (list) list.push(b)
      else next.set(a, [b])
    }
  }
  const loops: number[][] = []
  const used = new Set<string>()
  for (const [start, targets] of next) {
    for (const first of targets) {
      if (used.has(`${start}>${first}`)) continue
      const loop = [start]
      used.add(`${start}>${first}`)
      let current = first
      let guard = 0
      while (current !== start && guard++ < 1e6) {
        loop.push(current)
        const options = next.get(current) ?? []
        const step = options.find((candidate) => !used.has(`${current}>${candidate}`))
        if (step === undefined) break
        used.add(`${current}>${step}`)
        current = step
      }
      loops.push(loop)
    }
  }
  return loops
}

/** Faces reachable from a start set across shared edges. */
export function linkedFaces(mesh: MeshData, start: Iterable<number>): Set<number> {
  const byEdge = edgeFaces(mesh)
  const seen = new Set<number>(start)
  const queue = [...seen]
  while (queue.length) {
    const f = queue.pop()!
    const face = mesh.faces[f]
    for (let i = 0; i < face.length; i++) {
      for (const other of byEdge.get(edgeKey(face[i], face[(i + 1) % face.length])) ?? []) {
        if (!seen.has(other)) {
          seen.add(other)
          queue.push(other)
        }
      }
    }
  }
  return seen
}

/** Vertices reachable from a start set along edges. */
export function linkedVertices(mesh: MeshData, start: Iterable<number>): Set<number> {
  const neighbours = vertexNeighbours(mesh)
  const seen = new Set<number>(start)
  const queue = [...seen]
  while (queue.length) {
    const v = queue.pop()!
    for (const n of neighbours[v] ?? []) {
      if (!seen.has(n)) {
        seen.add(n)
        queue.push(n)
      }
    }
  }
  return seen
}
