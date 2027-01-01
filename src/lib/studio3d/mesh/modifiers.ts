import type { MeshData, Modifier, ModifierType, Vec3 } from '../model'
import { newId } from '../model'
import { bounds, edgeKey, vertex, vertexCount, vertexNormals } from './topology'
import { centerUv, cornerUv, faceAt, facesOf, lerpUv, meshFrom, remapped, reversed, type Face } from './attributes'
import { bevelModifier } from './bevel'

/**
 * Modifiers: non-destructive steps between the mesh a person edits and the
 * mesh the viewport draws. The stack runs top to bottom; "Apply" bakes a
 * step's result into the mesh itself.
 *
 * Each keeps mesh format v3's attributes (`attributes.ts`): subdivision
 * interpolates UVs over each face as it splits it, mirror and array copy the
 * faces with theirs (a mirrored face turned over), solidify gives the inner
 * shell its outer face's UVs and slot, and its rim the slot of the face it
 * closes.
 */

export function newModifier(type: ModifierType): Modifier {
  const id = newId('mod')
  switch (type) {
    case 'subdivision':
      return { id, type, enabled: true, levels: 2 }
    case 'mirror':
      return { id, type, enabled: true, axes: [true, false, false], merge: true }
    case 'array':
      return { id, type, enabled: true, count: 3, relative: true, offset: [1.1, 0, 0] }
    case 'solidify':
      return { id, type, enabled: true, thickness: 0.05 }
    case 'bevel':
      return { id, type, enabled: true, width: 0.05, segments: 2, profile: 0.5, angle: 30 }
  }
}

export function evaluate(mesh: MeshData, modifiers: readonly Modifier[], limit = modifiers.length): MeshData {
  let current = mesh
  for (let i = 0; i < Math.min(limit, modifiers.length); i++) {
    const modifier = modifiers[i]
    if (!modifier.enabled) continue
    current = applyModifier(current, modifier)
  }
  return current
}

export function applyModifier(mesh: MeshData, modifier: Modifier): MeshData {
  switch (modifier.type) {
    case 'subdivision':
      return subdivisionSurface(mesh, modifier.levels)
    case 'mirror':
      return mirror(mesh, modifier.axes, modifier.merge)
    case 'array':
      return array(mesh, modifier.count, modifier.relative, modifier.offset)
    case 'solidify':
      return solidify(mesh, modifier.thickness)
    case 'bevel':
      return bevelModifier(mesh, modifier)
  }
}

/**
 * Catmull–Clark subdivision, `levels` times: every n-gon becomes n quads,
 * and the surface relaxes towards its smooth limit. Open borders follow the
 * border rule (they stay put along their own curve); a corner of a border,
 * or a vertex where the surface is not a manifold, stays where it is.
 */
export function subdivisionSurface(mesh: MeshData, levels: number): MeshData {
  let current = mesh
  for (let level = 0; level < Math.max(0, Math.min(5, Math.round(levels))); level++) current = catmullClark(current)
  return current
}

function catmullClark(mesh: MeshData): MeshData {
  const V = vertexCount(mesh)
  if (!mesh.faces.length) return mesh
  const p = mesh.positions
  const facePoints: Vec3[] = mesh.faces.map((face) => {
    let x = 0
    let y = 0
    let z = 0
    for (const v of face) {
      x += p[v * 3]
      y += p[v * 3 + 1]
      z += p[v * 3 + 2]
    }
    return [x / face.length, y / face.length, z / face.length]
  })
  interface EdgeInfo { a: number; b: number; faces: number[]; index: number }
  const edges = new Map<string, EdgeInfo>()
  mesh.faces.forEach((face, f) => {
    for (let i = 0; i < face.length; i++) {
      const a = face[i]
      const b = face[(i + 1) % face.length]
      const key = edgeKey(a, b)
      const known = edges.get(key)
      if (known) known.faces.push(f)
      else edges.set(key, { a, b, faces: [f], index: edges.size })
    }
  })
  const E = edges.size
  const positions = new Array<number>((V + E + mesh.faces.length) * 3)
  // edge points
  const vertexEdges: EdgeInfo[][] = Array.from({ length: V }, () => [])
  for (const edge of edges.values()) {
    const pa = vertex(mesh, edge.a)
    const pb = vertex(mesh, edge.b)
    let point: Vec3
    if (edge.faces.length === 2) {
      const f0 = facePoints[edge.faces[0]]
      const f1 = facePoints[edge.faces[1]]
      point = [(pa[0] + pb[0] + f0[0] + f1[0]) / 4, (pa[1] + pb[1] + f0[1] + f1[1]) / 4, (pa[2] + pb[2] + f0[2] + f1[2]) / 4]
    } else {
      point = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2]
    }
    const at = (V + edge.index) * 3
    positions[at] = point[0]
    positions[at + 1] = point[1]
    positions[at + 2] = point[2]
    vertexEdges[edge.a].push(edge)
    vertexEdges[edge.b].push(edge)
  }
  // vertex points
  const vertexFaces: number[][] = Array.from({ length: V }, () => [])
  mesh.faces.forEach((face, f) => {
    for (const v of face) vertexFaces[v].push(f)
  })
  for (let v = 0; v < V; v++) {
    const P = vertex(mesh, v)
    const around = vertexEdges[v]
    const borders = around.filter((edge) => edge.faces.length === 1)
    const manifold = around.every((edge) => edge.faces.length <= 2)
    let point: Vec3 = P
    if (!vertexFaces[v].length) point = P
    else if (borders.length === 2 && manifold) {
      const n0 = vertex(mesh, borders[0].a === v ? borders[0].b : borders[0].a)
      const n1 = vertex(mesh, borders[1].a === v ? borders[1].b : borders[1].a)
      point = [(n0[0] + 6 * P[0] + n1[0]) / 8, (n0[1] + 6 * P[1] + n1[1]) / 8, (n0[2] + 6 * P[2] + n1[2]) / 8]
    } else if (borders.length === 0 && manifold && around.length >= 3) {
      const n = around.length
      const Q: Vec3 = [0, 0, 0]
      for (const f of vertexFaces[v]) {
        Q[0] += facePoints[f][0]
        Q[1] += facePoints[f][1]
        Q[2] += facePoints[f][2]
      }
      Q[0] /= vertexFaces[v].length
      Q[1] /= vertexFaces[v].length
      Q[2] /= vertexFaces[v].length
      const R: Vec3 = [0, 0, 0]
      for (const edge of around) {
        const o = vertex(mesh, edge.a === v ? edge.b : edge.a)
        R[0] += (P[0] + o[0]) / 2
        R[1] += (P[1] + o[1]) / 2
        R[2] += (P[2] + o[2]) / 2
      }
      R[0] /= n
      R[1] /= n
      R[2] /= n
      point = [(Q[0] + 2 * R[0] + (n - 3) * P[0]) / n, (Q[1] + 2 * R[1] + (n - 3) * P[1]) / n, (Q[2] + 2 * R[2] + (n - 3) * P[2]) / n]
    }
    positions[v * 3] = point[0]
    positions[v * 3 + 1] = point[1]
    positions[v * 3 + 2] = point[2]
  }
  facePoints.forEach((point, f) => {
    const at = (V + E + f) * 3
    positions[at] = point[0]
    positions[at + 1] = point[1]
    positions[at + 2] = point[2]
  })
  const edgeIndex = (a: number, b: number) => V + edges.get(edgeKey(a, b))!.index
  const faces: Face[] = []
  mesh.faces.forEach((face, f) => {
    const src = faceAt(mesh, f)
    const center = V + E + f
    const middle = centerUv(src)
    const n = face.length
    for (let i = 0; i < n; i++) {
      const v = face[i]
      const next = face[(i + 1) % n]
      const p = (i - 1 + n) % n
      const previous = face[p]
      const here = cornerUv(src, i)
      faces.push({
        v: [v, edgeIndex(v, next), center, edgeIndex(previous, v)],
        uv: [...here, ...lerpUv(here, cornerUv(src, (i + 1) % n), 0.5), ...middle, ...lerpUv(cornerUv(src, p), here, 0.5)],
        // the halves of an edge keep its flags; the new edges into the centre have none
        flags: [src.flags[i], 0, 0, src.flags[p]],
        mat: src.mat,
      })
    }
  })
  // wire edges are split at their middle and carried along
  const wires: [number, number][] = []
  for (const [a, b] of mesh.edges) {
    const middle = positions.length / 3
    positions.push((p[a * 3] + p[b * 3]) / 2, (p[a * 3 + 1] + p[b * 3 + 1]) / 2, (p[a * 3 + 2] + p[b * 3 + 2]) / 2)
    wires.push([a, middle], [middle, b])
  }
  return meshFrom(positions, faces, wires)
}

const PLANE_EPSILON = 1e-5

/** Mirror across the object's own axes; vertices on a mirror plane are shared, so the seam closes. */
export function mirror(mesh: MeshData, axes: readonly [boolean, boolean, boolean], merge = true): MeshData {
  let current = mesh
  axes.forEach((on, axis) => {
    if (!on) return
    const V = vertexCount(current)
    const positions = [...current.positions]
    const map = new Int32Array(V)
    for (let v = 0; v < V; v++) {
      const value = current.positions[v * 3 + axis]
      if (merge && Math.abs(value) <= PLANE_EPSILON) {
        map[v] = v
        positions[v * 3 + axis] = 0
      } else {
        map[v] = positions.length / 3
        positions.push(current.positions[v * 3], current.positions[v * 3 + 1], current.positions[v * 3 + 2])
        positions[map[v] * 3 + axis] = -value
      }
    }
    const source = facesOf(current)
    const faces = [...source]
    for (const face of source) {
      if (face.v.every((v) => map[v] === v)) continue
      faces.push(reversed(remapped(face, (v) => map[v])))
    }
    const edges: [number, number][] = [...current.edges]
    for (const [a, b] of current.edges) if (map[a] !== a || map[b] !== b) edges.push([map[a], map[b]])
    current = meshFrom(positions, faces, edges)
  })
  return current
}

/** Copies in a row: offset relative to the mesh's size, or in scene units. */
export function array(mesh: MeshData, count: number, relative: boolean, offset: Vec3): MeshData {
  const n = Math.max(1, Math.min(1000, Math.round(count)))
  const box = bounds(mesh)
  const size: Vec3 = box ? [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]] : [0, 0, 0]
  const step: Vec3 = relative ? [offset[0] * size[0], offset[1] * size[1], offset[2] * size[2]] : offset
  const V = vertexCount(mesh)
  const positions: number[] = []
  const faces: Face[] = []
  const edges: [number, number][] = []
  const source = facesOf(mesh)
  for (let k = 0; k < n; k++) {
    for (let v = 0; v < V; v++) {
      positions.push(mesh.positions[v * 3] + step[0] * k, mesh.positions[v * 3 + 1] + step[1] * k, mesh.positions[v * 3 + 2] + step[2] * k)
    }
    for (const face of source) faces.push(remapped(face, (v) => v + k * V))
    for (const [a, b] of mesh.edges) edges.push([a + k * V, b + k * V])
  }
  return meshFrom(positions, faces, edges)
}

/** Give a surface thickness: an inner copy along the normals, joined to it at the borders. */
export function solidify(mesh: MeshData, thickness: number): MeshData {
  if (!mesh.faces.length || Math.abs(thickness) < 1e-9) return mesh
  const V = vertexCount(mesh)
  const normals = vertexNormals(mesh)
  const positions = [...mesh.positions]
  for (let v = 0; v < V; v++) {
    positions.push(
      mesh.positions[v * 3] - normals[v * 3] * thickness,
      mesh.positions[v * 3 + 1] - normals[v * 3 + 1] * thickness,
      mesh.positions[v * 3 + 2] - normals[v * 3 + 2] * thickness,
    )
  }
  const source = facesOf(mesh)
  const faces = [...source]
  for (const face of source) faces.push(reversed(remapped(face, (v) => v + V)))
  const counts = new Map<string, number>()
  for (const face of mesh.faces) {
    for (let i = 0; i < face.length; i++) {
      const key = edgeKey(face[i], face[(i + 1) % face.length])
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  for (const face of source) {
    const n = face.v.length
    for (let i = 0; i < n; i++) {
      const a = face.v[i]
      const b = face.v[(i + 1) % n]
      if (counts.get(edgeKey(a, b)) !== 1) continue
      // the rim along an open border: the border's UVs at both depths, the face's slot, its flag on the border
      const ua = cornerUv(face, i)
      const ub = cornerUv(face, (i + 1) % n)
      faces.push({ v: [b, a, a + V, b + V], uv: [...ub, ...ua, ...ua, ...ub], flags: [face.flags[i], 0, face.flags[i], 0], mat: face.mat })
    }
  }
  return meshFrom(positions, faces, [...mesh.edges])
}
