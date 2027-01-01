import type { MeshData } from '../model'
import { NOTHING, type MeshSelection, type SelectMode } from './selection'
import { allEdges, edgeKey, parseEdgeKey } from './topology'

/**
 * Hiding in Edit Mode (28.16.9, #735): elements set aside while modelling.
 *
 * What is hidden is editor state (`EditState.hidden`), so it is part of the
 * undo snapshot and lasts for the Edit Mode session: H hides the selection,
 * Shift+H everything else, Alt+H reveals all (and selects what comes back);
 * leaving Edit Mode reveals everything. Hidden elements are not drawn, not
 * picked, never selected — the studio's store takes them out of any
 * selection — and so no operation, which acts on the selection, touches
 * them. An operation that changes the topology renumbers elements; the
 * hidden set follows by position (`remapHidden`), which is exact because
 * nothing hidden moved.
 */

export type Hidden = MeshSelection

export function hasHidden(hidden: Hidden | undefined | null): hidden is Hidden {
  return !!hidden && (hidden.verts.size > 0 || hidden.edges.size > 0 || hidden.faces.size > 0)
}

/**
 * The hidden set after hiding a selection. In vertex mode a hidden vertex
 * takes its edges and faces with it; in edge mode an edge its faces; in face
 * mode the faces go, and a vertex or edge goes when every face it bounds has.
 */
export function hideSelection(mesh: MeshData, selection: MeshSelection, mode: SelectMode, hidden: Hidden = NOTHING): Hidden {
  const faces = new Set(hidden.faces)
  const verts = new Set(hidden.verts)
  const edges = new Set(hidden.edges)
  if (mode === 'vert') for (const v of selection.verts) verts.add(v)
  if (mode === 'edge') for (const key of selection.edges) edges.add(key)
  mesh.faces.forEach((face, f) => {
    if (selection.faces.has(f)) faces.add(f)
    else if (mode === 'vert' && face.some((v) => verts.has(v))) faces.add(f)
    else if (mode === 'edge' && face.some((v, i) => edges.has(edgeKey(v, face[(i + 1) % face.length])))) faces.add(f)
  })
  return settle(mesh, { verts, edges, faces })
}

/** Everything but the selection, hidden (Shift+H). */
export function hideUnselected(mesh: MeshData, selection: MeshSelection, mode: SelectMode, hidden: Hidden = NOTHING): Hidden {
  const rest: MeshSelection = mode === 'vert'
    ? { verts: new Set(range(mesh.positions.length / 3).filter((v) => !selection.verts.has(v))), edges: new Set(), faces: new Set() }
    : mode === 'edge'
      ? { verts: new Set(), edges: new Set(allEdges(mesh).map(([a, b]) => edgeKey(a, b)).filter((key) => !selection.edges.has(key))), faces: new Set() }
      : { verts: new Set(), edges: new Set(), faces: new Set(range(mesh.faces.length).filter((f) => !selection.faces.has(f))) }
  return hideSelection(mesh, rest, mode, hidden)
}

/** A vertex or edge every face of which is hidden is hidden too (a wire edge, when both its ends are). */
function settle(mesh: MeshData, hidden: { verts: Set<number>; edges: Set<string>; faces: Set<number> }): Hidden {
  const facesOfVertex = new Map<number, number[]>()
  const facesOfEdge = new Map<string, number[]>()
  mesh.faces.forEach((face, f) => {
    face.forEach((v, i) => {
      facesOfVertex.set(v, [...(facesOfVertex.get(v) ?? []), f])
      const key = edgeKey(v, face[(i + 1) % face.length])
      facesOfEdge.set(key, [...(facesOfEdge.get(key) ?? []), f])
    })
  })
  for (const [v, faces] of facesOfVertex) if (faces.every((f) => hidden.faces.has(f))) hidden.verts.add(v)
  for (const [key, faces] of facesOfEdge) if (faces.every((f) => hidden.faces.has(f))) hidden.edges.add(key)
  for (const [a, b] of mesh.edges) if (hidden.verts.has(a) || hidden.verts.has(b)) hidden.edges.add(edgeKey(a, b))
  // an edge with a hidden end is hidden
  for (const key of facesOfEdge.keys()) {
    const [a, b] = parseEdgeKey(key)
    if (hidden.verts.has(a) || hidden.verts.has(b)) hidden.edges.add(key)
  }
  return hidden
}

/** A selection with nothing hidden in it — the same object when nothing was. */
export function withoutHidden(selection: MeshSelection, hidden: Hidden | undefined | null): MeshSelection {
  if (!hasHidden(hidden)) return selection
  const overlap = [...selection.verts].some((v) => hidden.verts.has(v)) || [...selection.edges].some((e) => hidden.edges.has(e)) || [...selection.faces].some((f) => hidden.faces.has(f))
  if (!overlap) return selection
  return {
    verts: new Set([...selection.verts].filter((v) => !hidden.verts.has(v))),
    edges: new Set([...selection.edges].filter((e) => !hidden.edges.has(e))),
    faces: new Set([...selection.faces].filter((f) => !hidden.faces.has(f))),
  }
}

/** Every visible element of a mesh: what Select All reaches. */
export function visibleOnly(mesh: MeshData, hidden: Hidden | undefined | null): MeshSelection {
  return {
    verts: new Set(range(mesh.positions.length / 3).filter((v) => !hidden?.verts.has(v))),
    edges: new Set(allEdges(mesh).map(([a, b]) => edgeKey(a, b)).filter((e) => !hidden?.edges.has(e))),
    faces: new Set(range(mesh.faces.length).filter((f) => !hidden?.faces.has(f))),
  }
}

const place = (mesh: MeshData, v: number) => `${mesh.positions[v * 3]},${mesh.positions[v * 3 + 1]},${mesh.positions[v * 3 + 2]}`

/**
 * The hidden set carried from one mesh to the next after an operation that
 * renumbered elements: a hidden element is the element at the same place —
 * a vertex at the same position, an edge between the same two, a face with
 * the same corners in the same turn. Nothing hidden moved, so nothing is lost.
 */
export function remapHidden(before: MeshData, after: MeshData, hidden: Hidden): Hidden {
  if (before.faces === after.faces && before.positions.length === after.positions.length) return hidden
  // vertices at one place (an extrusion not yet moved) keep their order: the first there is the first there after
  const vertexAt = new Map<string, number[]>()
  for (let v = 0; v < after.positions.length / 3; v++) {
    const key = place(after, v)
    const list = vertexAt.get(key)
    if (list) list.push(v)
    else vertexAt.set(key, [v])
  }
  const seen = new Map<string, number>()
  const nth = Array.from({ length: before.positions.length / 3 }, (_, v) => {
    const key = place(before, v)
    const n = seen.get(key) ?? 0
    seen.set(key, n + 1)
    return n
  })
  const map = (v: number) => vertexAt.get(place(before, v))?.[nth[v]]
  const verts = new Set<number>()
  for (const v of hidden.verts) {
    const w = map(v)
    if (w !== undefined) verts.add(w)
  }
  const edges = new Set<string>()
  for (const key of hidden.edges) {
    const [a, b] = parseEdgeKey(key)
    const x = map(a)
    const y = map(b)
    if (x !== undefined && y !== undefined) edges.add(edgeKey(x, y))
  }
  const turn = (loop: number[]) => {
    const start = loop.indexOf(Math.min(...loop))
    return [...loop.slice(start), ...loop.slice(0, start)].join(',')
  }
  const faceAt = new Map<string, number>()
  after.faces.forEach((face, f) => faceAt.set(turn(face), f))
  const faces = new Set<number>()
  for (const f of hidden.faces) {
    const loop = before.faces[f]?.map(map)
    if (!loop || loop.some((v) => v === undefined)) continue
    const found = faceAt.get(turn(loop as number[]))
    if (found !== undefined) faces.add(found)
  }
  return { verts, edges, faces }
}

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i)
}

const visible = new WeakMap<Hidden, { faces: number[][]; edges: [number, number][]; shown: Pick<MeshData, 'faces' | 'edges'> }>()

/**
 * The mesh as Edit Mode draws and picks it: a hidden face has no corners (so
 * every face keeps its number), a hidden wire edge is gone. The same arrays
 * while only positions change, so a drag keeps what is cached by topology.
 */
export function visibleMesh(mesh: MeshData, hidden: Hidden | undefined | null): MeshData {
  if (!hasHidden(hidden)) return mesh
  let known = visible.get(hidden)
  if (!known || known.faces !== mesh.faces || known.edges !== mesh.edges) {
    known = {
      faces: mesh.faces,
      edges: mesh.edges,
      shown: { faces: mesh.faces.map((face, f) => (hidden.faces.has(f) ? [] : face)), edges: mesh.edges.filter(([a, b]) => !hidden.edges.has(edgeKey(a, b))) },
    }
    visible.set(hidden, known)
  }
  return { ...mesh, ...known.shown }
}
