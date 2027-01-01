import type { MeshData, Vec3 } from '../model'
import { edgeFlagMap, SEAM, SHARP } from './attributes'
import type { Hidden } from './hide'
import { fromEdges, fromFaces, fromVerts, type MeshSelection, type SelectMode } from './selection'
import { allEdges, edgeKey, faceArea, faceNormal, parseEdgeKey, vertexNormals } from './topology'

/**
 * The selection tools people reach for daily (28.16.9, #735): Select Similar
 * (Shift+G) and Shortest Path (Ctrl+click). Circle select (C) is the
 * viewport's: it picks what is under a brush (`Interaction`). Hidden
 * elements are never selected.
 */

export type SimilarKind = 'normal' | 'area' | 'material' | 'sides' | 'length' | 'direction' | 'seam' | 'sharp' | 'faces' | 'valence'

/** Which kinds Select Similar offers in each select mode. */
export const SIMILAR_KINDS: Record<SelectMode, SimilarKind[]> = {
  vert: ['normal', 'valence', 'faces'],
  edge: ['length', 'direction', 'faces', 'seam', 'sharp'],
  face: ['material', 'normal', 'area', 'sides'],
}

/**
 * Add to the selection every element like a selected one: for faces, the
 * same slot, a normal within `threshold` (as 1 − cosine), an area within the
 * threshold (relative) or as many sides; for edges, a length (relative), a
 * direction, as many faces, or a seam or sharp flag alike; for vertices, a
 * normal, as many edges or as many faces.
 */
export function selectSimilar(mesh: MeshData, selection: MeshSelection, mode: SelectMode, kind: SimilarKind, threshold = 0.01, hidden?: Hidden | null): MeshSelection {
  if (mode === 'face') {
    const chosen = [...selection.faces]
    if (!chosen.length) return selection
    const value = (f: number): number[] => {
      if (kind === 'material') return [mesh.faceMaterials[f] ?? 0]
      if (kind === 'sides') return [mesh.faces[f].length]
      if (kind === 'area') return [faceArea(mesh, mesh.faces[f])]
      return faceNormal(mesh, mesh.faces[f])
    }
    const refs = chosen.map(value)
    const out = new Set(selection.faces)
    mesh.faces.forEach((_, f) => {
      if (hidden?.faces.has(f) || out.has(f)) return
      const mine = value(f)
      if (refs.some((ref) => alike(kind, ref, mine, threshold))) out.add(f)
    })
    return fromFaces(mesh, out)
  }
  if (mode === 'edge') {
    const chosen = [...selection.edges]
    if (!chosen.length) return selection
    const faceCount = new Map<string, number>()
    mesh.faces.forEach((face) => face.forEach((v, i) => {
      const key = edgeKey(v, face[(i + 1) % face.length])
      faceCount.set(key, (faceCount.get(key) ?? 0) + 1)
    }))
    const flags = edgeFlagMap(mesh)
    const value = (key: string): number[] => {
      const [a, b] = parseEdgeKey(key)
      const d = sub(pos(mesh, b), pos(mesh, a))
      if (kind === 'length') return [Math.hypot(...d)]
      if (kind === 'faces') return [faceCount.get(key) ?? 0]
      if (kind === 'seam') return [(flags.get(key) ?? 0) & SEAM ? 1 : 0]
      if (kind === 'sharp') return [(flags.get(key) ?? 0) & SHARP ? 1 : 0]
      // a direction is a line: −d is the same direction
      const l = Math.hypot(...d) || 1
      const n = [d[0] / l, d[1] / l, d[2] / l]
      return n[0] < 0 || (n[0] === 0 && (n[1] < 0 || (n[1] === 0 && n[2] < 0))) ? n.map((x) => -x) : n
    }
    const refs = chosen.map(value)
    const out = new Set(selection.edges)
    for (const [a, b] of allEdges(mesh)) {
      const key = edgeKey(a, b)
      if (hidden?.edges.has(key) || out.has(key)) continue
      if (refs.some((ref) => alike(kind, ref, value(key), threshold))) out.add(key)
    }
    return fromEdges(mesh, out)
  }
  const chosen = [...selection.verts]
  if (!chosen.length) return selection
  const normals = vertexNormals(mesh)
  const valence = new Map<number, number>()
  for (const [a, b] of allEdges(mesh)) {
    valence.set(a, (valence.get(a) ?? 0) + 1)
    valence.set(b, (valence.get(b) ?? 0) + 1)
  }
  const faces = new Map<number, number>()
  for (const face of mesh.faces) for (const v of face) faces.set(v, (faces.get(v) ?? 0) + 1)
  const value = (v: number): number[] => (kind === 'valence' ? [valence.get(v) ?? 0] : kind === 'faces' ? [faces.get(v) ?? 0] : [normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]])
  const refs = chosen.map(value)
  const out = new Set(selection.verts)
  for (let v = 0; v < mesh.positions.length / 3; v++) {
    if (hidden?.verts.has(v) || out.has(v)) continue
    if (refs.some((ref) => alike(kind, ref, value(v), threshold))) out.add(v)
  }
  return fromVerts(mesh, out)
}

function alike(kind: SimilarKind, a: number[], b: number[], threshold: number): boolean {
  if (kind === 'normal' || kind === 'direction') return 1 - (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) <= threshold
  if (kind === 'area' || kind === 'length') return Math.abs(a[0] - b[0]) <= threshold * Math.max(Math.abs(a[0]), Math.abs(b[0]), 1e-12)
  return a[0] === b[0]
}

/**
 * The shortest path between two elements, by distance: vertices along edges,
 * edges along the vertex path between them, faces across shared edges from
 * centre to centre. Hidden elements are not walked through. Null when the two
 * are not connected.
 */
export function shortestPath(mesh: MeshData, mode: SelectMode, from: number | string, to: number | string, hidden?: Hidden | null): MeshSelection | null {
  if (mode === 'face') {
    const path = facePath(mesh, from as number, to as number, hidden)
    return path ? fromFaces(mesh, path) : null
  }
  if (mode === 'edge') {
    // from the nearer ends of the two edges
    const [a0, a1] = parseEdgeKey(from as string)
    const [b0, b1] = parseEdgeKey(to as string)
    let best: number[] | null = null
    for (const a of [a0, a1]) for (const b of [b0, b1]) {
      const path = vertexPath(mesh, a, b, hidden)
      if (path && (!best || length(mesh, path) < length(mesh, best))) best = path
    }
    if (!best) return null
    const keys = new Set([from as string, to as string])
    for (let i = 0; i + 1 < best.length; i++) keys.add(edgeKey(best[i], best[i + 1]))
    return fromEdges(mesh, keys)
  }
  const path = vertexPath(mesh, from as number, to as number, hidden)
  return path ? fromVerts(mesh, path) : null
}

function vertexPath(mesh: MeshData, from: number, to: number, hidden?: Hidden | null): number[] | null {
  const neighbours = new Map<number, number[]>()
  for (const [a, b] of allEdges(mesh)) {
    if (hidden?.edges.has(edgeKey(a, b))) continue
    neighbours.set(a, [...(neighbours.get(a) ?? []), b])
    neighbours.set(b, [...(neighbours.get(b) ?? []), a])
  }
  return dijkstra(from, to, (v) => (neighbours.get(v) ?? []).filter((w) => !hidden?.verts.has(w)).map((w) => [w, Math.hypot(...sub(pos(mesh, w), pos(mesh, v)))] as [number, number]))
}

function facePath(mesh: MeshData, from: number, to: number, hidden?: Hidden | null): number[] | null {
  const runs = new Map<string, number>()
  mesh.faces.forEach((face, f) => face.forEach((v, i) => runs.set(`${v}>${face[(i + 1) % face.length]}`, f)))
  const centre = (f: number): Vec3 => {
    const face = mesh.faces[f]
    const sum: Vec3 = [0, 0, 0]
    for (const v of face) for (let k = 0; k < 3; k++) sum[k] += mesh.positions[v * 3 + k] / face.length
    return sum
  }
  return dijkstra(from, to, (f) => {
    const face = mesh.faces[f]
    const out: [number, number][] = []
    face.forEach((v, i) => {
      const g = runs.get(`${face[(i + 1) % face.length]}>${v}`)
      if (g === undefined || hidden?.faces.has(g)) return
      out.push([g, Math.hypot(...sub(centre(g), centre(f)))])
    })
    return out
  })
}

/** Dijkstra over an implicit graph; small meshes and paths, so a plain array as the queue. */
function dijkstra(from: number, to: number, next: (n: number) => [number, number][]): number[] | null {
  const distance = new Map<number, number>([[from, 0]])
  const previous = new Map<number, number>()
  const done = new Set<number>()
  const queue = [from]
  while (queue.length) {
    let bestIndex = 0
    for (let i = 1; i < queue.length; i++) if (distance.get(queue[i])! < distance.get(queue[bestIndex])!) bestIndex = i
    const node = queue.splice(bestIndex, 1)[0]
    if (done.has(node)) continue
    done.add(node)
    if (node === to) break
    for (const [other, cost] of next(node)) {
      const d = distance.get(node)! + cost
      if (d < (distance.get(other) ?? Infinity)) {
        distance.set(other, d)
        previous.set(other, node)
        queue.push(other)
      }
    }
  }
  if (!done.has(to)) return null
  const path = [to]
  while (path[path.length - 1] !== from) path.push(previous.get(path[path.length - 1])!)
  return path.reverse()
}

function length(mesh: MeshData, path: number[]): number {
  let total = 0
  for (let i = 0; i + 1 < path.length; i++) total += Math.hypot(...sub(pos(mesh, path[i + 1]), pos(mesh, path[i])))
  return total
}

const pos = (mesh: MeshData, v: number): Vec3 => [mesh.positions[v * 3], mesh.positions[v * 3 + 1], mesh.positions[v * 3 + 2]]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
