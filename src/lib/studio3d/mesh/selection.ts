import type { MeshData } from '../model'
import { allEdges, edgeFaces, edgeKey, linkedVertices, parseEdgeKey, vertexCount, vertexNeighbours } from './topology'

/**
 * What is selected inside a mesh being edited: vertices, edges and faces.
 *
 * The three sets are kept consistent with each other ("flushed") from
 * whichever the select mode works in, the way a person expects: in vertex
 * mode an edge is selected when both its ends are, a face when all its
 * corners are; in face mode a face's corners and sides come with it.
 */

export type SelectMode = 'vert' | 'edge' | 'face'

export interface MeshSelection {
  verts: ReadonlySet<number>
  edges: ReadonlySet<string>
  faces: ReadonlySet<number>
}

export const NOTHING: MeshSelection = { verts: new Set(), edges: new Set(), faces: new Set() }

export function fromVerts(mesh: MeshData, verts: Iterable<number>): MeshSelection {
  const v = new Set(verts)
  const edges = new Set<string>()
  for (const [a, b] of allEdges(mesh)) if (v.has(a) && v.has(b)) edges.add(edgeKey(a, b))
  const faces = new Set<number>()
  mesh.faces.forEach((face, f) => {
    if (face.every((index) => v.has(index))) faces.add(f)
  })
  return { verts: v, edges, faces }
}

export function fromEdges(mesh: MeshData, edges: Iterable<string>): MeshSelection {
  const e = new Set(edges)
  const verts = new Set<number>()
  for (const key of e) {
    const [a, b] = parseEdgeKey(key)
    verts.add(a)
    verts.add(b)
  }
  const faces = new Set<number>()
  mesh.faces.forEach((face, f) => {
    let all = true
    for (let i = 0; i < face.length && all; i++) all = e.has(edgeKey(face[i], face[(i + 1) % face.length]))
    if (all) faces.add(f)
  })
  return { verts, edges: e, faces }
}

export function fromFaces(mesh: MeshData, faces: Iterable<number>): MeshSelection {
  const f = new Set(faces)
  const verts = new Set<number>()
  const edges = new Set<string>()
  for (const index of f) {
    const face = mesh.faces[index]
    if (!face) continue
    for (let i = 0; i < face.length; i++) {
      verts.add(face[i])
      edges.add(edgeKey(face[i], face[(i + 1) % face.length]))
    }
  }
  return { verts, edges, faces: f }
}

/** Re-derive the other two sets from the one the mode works in. */
export function flush(mesh: MeshData, selection: MeshSelection, mode: SelectMode): MeshSelection {
  if (mode === 'vert') return fromVerts(mesh, selection.verts)
  if (mode === 'edge') return fromEdges(mesh, selection.edges)
  return fromFaces(mesh, selection.faces)
}

/** Switching modes keeps what can be kept: vertices → edges between them → faces within them. */
export function convert(mesh: MeshData, selection: MeshSelection, to: SelectMode): MeshSelection {
  if (to === 'vert') return fromVerts(mesh, selection.verts)
  if (to === 'edge') return fromEdges(mesh, fromVerts(mesh, selection.verts).edges)
  return fromFaces(mesh, fromVerts(mesh, selection.verts).faces)
}

export function selectAll(mesh: MeshData): MeshSelection {
  return fromVerts(mesh, Array.from({ length: vertexCount(mesh) }, (_, i) => i))
}

export function isEmpty(selection: MeshSelection): boolean {
  return selection.verts.size === 0 && selection.edges.size === 0 && selection.faces.size === 0
}

export function invert(mesh: MeshData, selection: MeshSelection, mode: SelectMode): MeshSelection {
  if (mode === 'vert') {
    const out: number[] = []
    for (let v = 0; v < vertexCount(mesh); v++) if (!selection.verts.has(v)) out.push(v)
    return fromVerts(mesh, out)
  }
  if (mode === 'edge') {
    return fromEdges(mesh, allEdges(mesh).map(([a, b]) => edgeKey(a, b)).filter((key) => !selection.edges.has(key)))
  }
  return fromFaces(mesh, mesh.faces.map((_, f) => f).filter((f) => !selection.faces.has(f)))
}

/** Everything connected to what is selected. */
export function linked(mesh: MeshData, selection: MeshSelection, mode: SelectMode): MeshSelection {
  const verts = linkedVertices(mesh, selection.verts)
  const all = fromVerts(mesh, verts)
  return mode === 'vert' ? all : flush(mesh, all, mode)
}

/** One ring of neighbours more. */
export function grow(mesh: MeshData, selection: MeshSelection, mode: SelectMode): MeshSelection {
  const neighbours = vertexNeighbours(mesh)
  const verts = new Set(selection.verts)
  for (const v of selection.verts) for (const n of neighbours[v] ?? []) verts.add(n)
  if (mode === 'face') {
    // a face joins when it shares a vertex with the selection
    const faces = new Set(selection.faces)
    mesh.faces.forEach((face, f) => {
      if (face.some((index) => selection.verts.has(index))) faces.add(f)
    })
    return fromFaces(mesh, faces)
  }
  return convert(mesh, fromVerts(mesh, verts), mode)
}

/** One ring of the selection's edge less. */
export function shrink(mesh: MeshData, selection: MeshSelection, mode: SelectMode): MeshSelection {
  const neighbours = vertexNeighbours(mesh)
  const verts = new Set<number>()
  for (const v of selection.verts) {
    let inside = true
    for (const n of neighbours[v] ?? []) if (!selection.verts.has(n)) inside = false
    if (inside) verts.add(v)
  }
  return convert(mesh, fromVerts(mesh, verts), mode)
}

/**
 * The edge loop through an edge: across every four-way vertex, the edge that
 * shares no face with the one arriving. Along a mesh's border, the border.
 */
export function edgeLoop(mesh: MeshData, start: string): Set<string> {
  const byEdge = edgeFaces(mesh)
  const edgesAt = new Map<number, string[]>()
  for (const [a, b] of allEdges(mesh)) {
    const key = edgeKey(a, b)
    edgesAt.set(a, [...(edgesAt.get(a) ?? []), key])
    edgesAt.set(b, [...(edgesAt.get(b) ?? []), key])
  }
  const boundary = (key: string) => (byEdge.get(key)?.length ?? 0) === 1
  const loop = new Set<string>([start])
  const walk = (from: number, edge: string) => {
    let vertexAt = from
    let current = edge
    for (let guard = 0; guard < 100000; guard++) {
      const [a, b] = parseEdgeKey(current)
      const next = a === vertexAt ? b : a
      const around = edgesAt.get(next) ?? []
      let step: string | undefined
      if (boundary(current)) {
        const others = around.filter((key) => key !== current && boundary(key))
        if (others.length === 1) step = others[0]
      } else if (around.length === 4) {
        const faces = new Set(byEdge.get(current) ?? [])
        step = around.find((key) => key !== current && !(byEdge.get(key) ?? []).some((f) => faces.has(f)))
      }
      if (!step || loop.has(step)) return
      loop.add(step)
      vertexAt = next
      current = step
    }
  }
  const [a, b] = parseEdgeKey(start)
  walk(a, start)
  walk(b, start)
  return loop
}

/** Edges of an edge ring: across each quad, the opposite side. */
export function edgeRing(mesh: MeshData, start: string): string[] {
  return ringSteps(mesh, start).map((step) => edgeKey(step[0], step[1]))
}

/**
 * The ring through an edge as ordered, consistently oriented edges: for each
 * ring edge (a, b), every `a` lies on the same side of the ring. Walks both
 * ways from the start across quads, and stops at a border, at a face that is
 * not a quad, or where it closes.
 */
export function ringSteps(mesh: MeshData, start: string): [number, number][] {
  const byEdge = edgeFaces(mesh)
  const [sa, sb] = parseEdgeKey(start)
  const forward: [number, number][] = [[sa, sb]]
  const seenFaces = new Set<number>()
  const advance = (edge: [number, number], list: [number, number][]) => {
    let [a, b] = edge
    for (let guard = 0; guard < 100000; guard++) {
      const faces = (byEdge.get(edgeKey(a, b)) ?? []).filter((f) => !seenFaces.has(f) && mesh.faces[f].length === 4)
      const f = faces[0]
      if (f === undefined) return false
      seenFaces.add(f)
      const quad = mesh.faces[f]
      const i = quad.indexOf(a)
      let na: number
      let nb: number
      if (quad[(i + 1) % 4] === b) {
        na = quad[(i + 3) % 4]
        nb = quad[(i + 2) % 4]
      } else {
        na = quad[(i + 1) % 4]
        nb = quad[(i + 2) % 4]
      }
      if (edgeKey(na, nb) === start) return true
      list.push([na, nb])
      a = na
      b = nb
    }
    return false
  }
  const closed = advance([sa, sb], forward)
  if (closed) return forward
  const backward: [number, number][] = []
  advance([sa, sb], backward)
  return [...backward.reverse(), ...forward]
}
