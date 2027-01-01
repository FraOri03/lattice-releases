import type { MeshData, Vec3 } from '../model'
import { fromEdges, fromFaces, fromVerts, ringSteps, type MeshSelection } from './selection'
import { affineUv, bilinearUv, centerUv, cornerUv, faceAt, facesOf, lerpUv, meshFrom, newFace, remapped, reversed, type Face, type UV } from './attributes'
import {
  allEdges,
  centroid,
  edgeFaces,
  edgeKey,
  faceNormal,
  parseEdgeKey,
  regionBoundary,
  vertex,
  vertexCount,
  vertexNormals,
} from './topology'

/**
 * Operations that change a mesh. Every one is pure — it returns a new mesh and
 * the selection that should follow it — so the editor can keep the old one
 * for undo, and the tests can check a cube in and a cube out.
 *
 * Every one keeps mesh format v3's attributes — corner UVs, face slots, edge
 * flags — by the rules written in `attributes.ts`; where an operation applies
 * one of them in its own way, its comment says how.
 */

export interface EditResult {
  mesh: MeshData
  selection: MeshSelection
}

function clone(mesh: MeshData): MeshData {
  return {
    positions: [...mesh.positions],
    faces: mesh.faces.map((face) => [...face]),
    edges: mesh.edges.map(([a, b]) => [a, b]),
    uvs: mesh.uvs.map((uv) => [...uv]),
    faceMaterials: [...mesh.faceMaterials],
    edgeFlags: mesh.edgeFlags.map((flags) => [...flags]),
  }
}

/** A mesh's faces with only some kept (by index), attributes and all. */
function keepFaces(mesh: MeshData, keep: (f: number) => boolean): Pick<MeshData, 'faces' | 'uvs' | 'faceMaterials' | 'edgeFlags'> {
  const faces: number[][] = []
  const uvs: number[][] = []
  const faceMaterials: number[] = []
  const edgeFlags: number[][] = []
  mesh.faces.forEach((face, f) => {
    if (!keep(f)) return
    faces.push(face)
    uvs.push(mesh.uvs[f])
    faceMaterials.push(mesh.faceMaterials[f])
    edgeFlags.push(mesh.edgeFlags[f])
  })
  return { faces, uvs, faceMaterials, edgeFlags }
}

/** Put a face (with its attributes) at the end of a mesh being built. */
function pushFace(mesh: MeshData, face: Face): number {
  mesh.faces.push(face.v)
  mesh.uvs.push(face.uv)
  mesh.faceMaterials.push(face.mat)
  mesh.edgeFlags.push(face.flags)
  return mesh.faces.length - 1
}

function addVertex(mesh: MeshData, point: Vec3): number {
  mesh.positions.push(point[0], point[1], point[2])
  return mesh.positions.length / 3 - 1
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2])
const normalize = (a: Vec3): Vec3 => {
  const l = length(a)
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]
}
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

/** Move vertices through a function of their position. */
export function transformVertices(mesh: MeshData, verts: Iterable<number>, map: (point: Vec3, index: number) => Vec3): MeshData {
  const positions = [...mesh.positions]
  for (const v of verts) {
    const next = map(vertex(mesh, v), v)
    positions[v * 3] = next[0]
    positions[v * 3 + 1] = next[1]
    positions[v * 3 + 2] = next[2]
  }
  return { ...mesh, positions }
}

/**
 * Remove vertices, every face and edge that uses them, and renumber what is
 * left. Faces and edges can be dropped by index alongside.
 */
export function removeElements(
  mesh: MeshData,
  removeVerts: ReadonlySet<number>,
  removeFaces: ReadonlySet<number> = new Set(),
  removeEdges: ReadonlySet<string> = new Set(),
): MeshData {
  const remap = new Int32Array(vertexCount(mesh)).fill(-1)
  const positions: number[] = []
  for (let v = 0; v < vertexCount(mesh); v++) {
    if (removeVerts.has(v)) continue
    remap[v] = positions.length / 3
    positions.push(mesh.positions[v * 3], mesh.positions[v * 3 + 1], mesh.positions[v * 3 + 2])
  }
  const kept = keepFaces(mesh, (f) => !removeFaces.has(f) && !mesh.faces[f].some((v) => remap[v] < 0))
  const faces = kept.faces.map((face) => face.map((v) => remap[v]))
  const edges: [number, number][] = []
  for (const [a, b] of mesh.edges) {
    if (removeEdges.has(edgeKey(a, b)) || remap[a] < 0 || remap[b] < 0) continue
    edges.push([remap[a], remap[b]])
  }
  return { ...kept, positions, faces, edges }
}

/** Vertices no face and no edge uses. */
function unusedVertices(mesh: MeshData, among?: Iterable<number>): Set<number> {
  const used = new Set<number>()
  for (const face of mesh.faces) for (const v of face) used.add(v)
  for (const [a, b] of mesh.edges) {
    used.add(a)
    used.add(b)
  }
  const out = new Set<number>()
  const candidates = among ?? Array.from({ length: vertexCount(mesh) }, (_, i) => i)
  for (const v of candidates) if (!used.has(v)) out.add(v)
  return out
}

export type DeleteKind = 'verts' | 'edges' | 'faces' | 'onlyFaces'

export function deleteSelected(mesh: MeshData, selection: MeshSelection, kind: DeleteKind): MeshData {
  if (kind === 'verts') return removeElements(mesh, selection.verts)
  if (kind === 'edges') {
    const faces = new Set<number>()
    mesh.faces.forEach((face, f) => {
      for (let i = 0; i < face.length; i++) {
        if (selection.edges.has(edgeKey(face[i], face[(i + 1) % face.length]))) faces.add(f)
      }
    })
    const stripped: MeshData = {
      ...keepFaces(mesh, (f) => !faces.has(f)),
      positions: mesh.positions,
      edges: mesh.edges.filter(([a, b]) => !selection.edges.has(edgeKey(a, b))),
    }
    return removeElements(stripped, unusedVertices(stripped, selection.verts))
  }
  const remaining: MeshData = { ...keepFaces(mesh, (f) => !selection.faces.has(f)), positions: mesh.positions, edges: [...mesh.edges] }
  if (kind === 'onlyFaces') {
    // their sides stay, as wire edges where no other face keeps them
    const kept = new Set(allEdges({ ...remaining, edges: [] }).map(([a, b]) => edgeKey(a, b)))
    const wires = new Set(remaining.edges.map(([a, b]) => edgeKey(a, b)))
    for (const f of selection.faces) {
      const face = mesh.faces[f]
      for (let i = 0; i < face.length; i++) {
        const a = face[i]
        const b = face[(i + 1) % face.length]
        const key = edgeKey(a, b)
        if (!kept.has(key) && !wires.has(key)) {
          wires.add(key)
          remaining.edges.push([a, b])
        }
      }
    }
    return remaining
  }
  return removeElements(remaining, unusedVertices(remaining, selection.verts))
}

/**
 * Extrude what is selected, in place: the next move carries it out.
 *
 * - **Faces** extrude as one region: the vertices along the region's border
 *   are doubled, the region's faces take the copies, and a quad joins each
 *   border edge to its copy. Faces inside the region move without new
 *   geometry between them.
 * - **Edges** not on a selected face become quads, their copies selected.
 * - **Vertices** on no selected edge each grow a wire edge to a copy.
 *
 * `normal` is the region's average normal, the direction the move that
 * follows is constrained to; null when there is no region.
 *
 * Attributes: the region's faces keep theirs (they are the same faces, on the
 * copies). A side quad takes the UVs of its edge in the region face — so it
 * starts flat in UV space, as the move has not happened yet — that face's
 * slot, the outside face's flag on the edge it shares with it and the region
 * face's on the edge along the copies. A quad grown from a lone edge takes the
 * face beside it the same way.
 */
export function extrude(mesh: MeshData, selection: MeshSelection): EditResult & { normal: Vec3 | null } {
  const out = clone(mesh)
  const regionFaces = new Set(selection.faces)
  /** What the lone edges and vertices grew: selected after, beside the region. */
  const newVerts = new Set<number>()
  const newEdges = new Set<string>()
  let normal: Vec3 | null = null

  if (regionFaces.size) {
    const copy = new Map<number, number>()
    const copyOf = (v: number) => {
      let c = copy.get(v)
      if (c === undefined) {
        c = addVertex(out, vertex(mesh, v))
        copy.set(v, c)
      }
      return c
    }
    // vertices shared with the rest of the mesh, or on the region's border, are doubled
    const outside = new Set<number>()
    mesh.faces.forEach((face, f) => {
      if (!regionFaces.has(f)) for (const v of face) outside.add(v)
    })
    for (const [a, b] of mesh.edges) {
      outside.add(a)
      outside.add(b)
    }
    const loops = regionBoundary(mesh, regionFaces)
    const border = new Set<number>()
    for (const loop of loops) for (const v of loop) border.add(v)
    let sum: Vec3 = [0, 0, 0]
    for (const f of regionFaces) {
      const face = mesh.faces[f]
      sum = add(sum, scale(faceNormal(mesh, face), 1))
      out.faces[f] = face.map((v) => (outside.has(v) || border.has(v) ? copyOf(v) : v))
    }
    normal = normalize(sum)
    // directed edge a→b → the face that runs it, with the corner it starts at
    const runs = new Map<string, { f: number; i: number }>()
    mesh.faces.forEach((face, f) => {
      for (let i = 0; i < face.length; i++) runs.set(`${face[i]}>${face[(i + 1) % face.length]}`, { f, i })
    })
    for (const loop of loops) {
      for (let i = 0; i < loop.length; i++) {
        const a = loop[i]
        const b = loop[(i + 1) % loop.length]
        const inner = runs.get(`${a}>${b}`)
        const outer = runs.get(`${b}>${a}`)
        const region = inner ? faceAt(mesh, inner.f) : null
        const ua: UV = region ? cornerUv(region, inner!.i) : [0, 0]
        const ub: UV = region ? cornerUv(region, (inner!.i + 1) % region.v.length) : [0, 0]
        const outerFlag = outer ? mesh.edgeFlags[outer.f]?.[outer.i] ?? 0 : 0
        const innerFlag = region ? region.flags[inner!.i] : 0
        pushFace(out, { v: [a, b, copyOf(b), copyOf(a)], uv: [...ua, ...ub, ...ub, ...ua], flags: [outerFlag, 0, innerFlag, 0], mat: region?.mat ?? 0 })
      }
    }
  }

  // edges with no selected face of their own
  const regionEdges = new Set<string>()
  for (const f of regionFaces) {
    const face = mesh.faces[f]
    for (let i = 0; i < face.length; i++) regionEdges.add(edgeKey(face[i], face[(i + 1) % face.length]))
  }
  const loneEdges = [...selection.edges].filter((key) => !regionEdges.has(key))
  if (loneEdges.length) {
    const copy = new Map<number, number>()
    const copyOf = (v: number) => {
      let c = copy.get(v)
      if (c === undefined) {
        c = addVertex(out, vertex(mesh, v))
        copy.set(v, c)
      }
      return c
    }
    const byEdge = edgeFaces(mesh)
    const wire = new Set(mesh.edges.map(([a, b]) => edgeKey(a, b)))
    for (const key of loneEdges) {
      let [a, b] = parseEdgeKey(key)
      // wind the new quad against the face beside it, so the two agree
      const beside = byEdge.get(key)?.[0]
      let side: Face | null = null
      if (beside !== undefined) {
        const face = mesh.faces[beside]
        const i = face.indexOf(a)
        if (face[(i + 1) % face.length] === b) [a, b] = [b, a]
        side = faceAt(mesh, beside)
      }
      const ua: UV = side ? cornerUv(side, side.v.indexOf(a)) : [0, 0]
      const ub: UV = side ? cornerUv(side, side.v.indexOf(b)) : [0, 0]
      const along = side ? side.flags[side.v.indexOf(b)] ?? 0 : 0
      if (side) pushFace(out, { v: [a, b, copyOf(b), copyOf(a)], uv: [...ua, ...ub, ...ub, ...ua], flags: [along, 0, 0, 0], mat: side.mat })
      else pushFace(out, newFace(out.positions, [a, b, copyOf(b), copyOf(a)]))
      if (wire.has(key)) out.edges = out.edges.filter(([x, y]) => edgeKey(x, y) !== key)
      newEdges.add(edgeKey(copyOf(a), copyOf(b)))
      newVerts.add(copyOf(a))
      newVerts.add(copyOf(b))
    }
  }

  // vertices on no selected edge
  const onEdge = new Set<number>()
  for (const key of selection.edges) for (const v of parseEdgeKey(key)) onEdge.add(v)
  for (const v of selection.verts) {
    if (onEdge.has(v)) continue
    const c = addVertex(out, vertex(mesh, v))
    out.edges.push([v, c])
    newVerts.add(c)
  }

  if (!regionFaces.size) {
    return { mesh: out, selection: loneEdges.length ? fromEdges(out, newEdges) : fromVerts(out, newVerts), normal }
  }
  const region = fromFaces(out, regionFaces)
  if (!newVerts.size) return { mesh: out, selection: region, normal }
  // a mixed selection keeps every new element
  return { mesh: out, selection: fromVerts(out, new Set([...region.verts, ...newVerts])), normal }
}

/**
 * Inset faces: each region (or each face, `individual`) is extruded in place
 * and its border pulled inwards by `thickness`, at a constant width along
 * every side; `depth` lifts it along the region's normal.
 *
 * UVs follow the surface: the inset faces and the rim around them read their
 * UVs from the mapping of the face they came from at their new positions
 * (`affineUv`), so a texture lies on the inset as it lay on the face.
 */
export function inset(mesh: MeshData, selection: MeshSelection, thickness: number, depth = 0, individual = false): EditResult {
  if (!selection.faces.size) return { mesh, selection }
  const groups: Set<number>[] = individual ? [...selection.faces].map((f) => new Set([f])) : [new Set(selection.faces)]
  let current = mesh
  const selected = new Set<number>()
  for (const group of groups) {
    const extruded = extrude(current, fromFaces(current, group))
    const next = clone(extruded.mesh)
    // the UV mapping of each region face, taken before anything moves
    const maps = new Map<number, (p: Vec3) => UV>()
    for (const f of group) {
      const map = affineUv(next.positions, faceAt(next, f))
      if (map) maps.set(f, map)
    }
    const rimStart = current.faces.length
    const regionNormal = extruded.normal ?? [0, 1, 0]
    // the region's border as it runs now (around the copies)
    const loops = regionBoundary(next, group)
    const moves = new Map<number, Vec3>()
    for (const loop of loops) {
      for (let i = 0; i < loop.length; i++) {
        const prev = vertex(next, loop[(i - 1 + loop.length) % loop.length])
        const here = vertex(next, loop[i])
        const after = vertex(next, loop[(i + 1) % loop.length])
        const n = regionNormal
        const in1 = normalize(cross(n, sub(here, prev)))
        const in2 = normalize(cross(n, sub(after, here)))
        let bisector = normalize(add(in1, in2))
        if (length(bisector) < 1e-9) bisector = in1
        const cos = Math.max(0.2, dot(bisector, in1))
        moves.set(loop[i], add(scale(bisector, thickness / cos), scale(n, depth)))
      }
    }
    // the inner vertices of the region rise with it
    for (const f of group) {
      for (const v of next.faces[f]) {
        if (!moves.has(v)) moves.set(v, scale(regionNormal, depth))
      }
    }
    for (const [v, offset] of moves) {
      next.positions[v * 3] += offset[0]
      next.positions[v * 3 + 1] += offset[1]
      next.positions[v * 3 + 2] += offset[2]
    }
    // UVs where the faces now are, through the mapping of the face each came from
    const runs = new Map<string, number>()
    for (const f of group) {
      const face = next.faces[f]
      for (let i = 0; i < face.length; i++) runs.set(`${face[i]}>${face[(i + 1) % face.length]}`, f)
    }
    const remap = (f: number, map: ((p: Vec3) => UV) | undefined) => {
      if (!map) return
      next.uvs[f] = next.faces[f].flatMap((v) => map(vertex(next, v)))
    }
    for (const f of group) remap(f, maps.get(f))
    for (let f = rimStart; f < next.faces.length; f++) {
      // a rim quad [a, b, b', a'] borders its region face along b' → a', which that face runs a' → b'
      const [, , b2, a2] = next.faces[f]
      const owner = runs.get(`${a2}>${b2}`)
      if (owner !== undefined) remap(f, maps.get(owner))
    }
    for (const f of group) selected.add(f)
    current = next
  }
  return { mesh: current, selection: fromFaces(current, selected) }
}

/**
 * Make a face (or an edge) from what is selected. Selected edges that close a
 * loop give the face their order; otherwise the vertices are taken in turn
 * around their centre, in the plane they best fit.
 */
export function fill(mesh: MeshData, selection: MeshSelection): EditResult {
  const verts = [...selection.verts]
  if (verts.length < 2) return { mesh, selection }
  const out = clone(mesh)
  if (verts.length === 2) {
    const key = edgeKey(verts[0], verts[1])
    if (!allEdges(mesh).some(([a, b]) => edgeKey(a, b) === key)) out.edges.push([verts[0], verts[1]])
    return { mesh: out, selection: fromVerts(out, verts) }
  }
  let order = loopOrder(verts, selection.edges)
  const normals = vertexNormals(mesh)
  let reference: Vec3 = [0, 0, 0]
  for (const v of verts) reference = add(reference, [normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]])
  if (!order) {
    const center = centroid(mesh, verts)
    let n = normalize(reference)
    if (length(n) < 0.5) n = bestFitNormal(mesh, verts, center)
    const u = normalize(Math.abs(n[0]) < 0.9 ? cross(n, [1, 0, 0]) : cross(n, [0, 1, 0]))
    const w = cross(n, u)
    order = [...verts].sort((a, b) => {
      const pa = sub(vertex(mesh, a), center)
      const pb = sub(vertex(mesh, b), center)
      return Math.atan2(dot(pa, w), dot(pa, u)) - Math.atan2(dot(pb, w), dot(pb, u))
    })
  }
  // agree with the faces around it: a shared edge must run the other way
  const byEdge = edgeFaces(mesh)
  let votes = 0
  for (let i = 0; i < order.length; i++) {
    const a = order[i]
    const b = order[(i + 1) % order.length]
    for (const f of byEdge.get(edgeKey(a, b)) ?? []) {
      const face = mesh.faces[f]
      const at = face.indexOf(a)
      votes += face[(at + 1) % face.length] === b ? -1 : 1
    }
  }
  const candidate = { ...out, faces: [order] }
  if (votes < 0 || (votes === 0 && length(reference) > 0.5 && dot(faceNormal(candidate, order), reference) < 0)) order = [...order].reverse()
  // a face made from nothing: its own box UVs, the slot most faces around it use
  pushFace(out, newFace(out.positions, order, slotAround(mesh, order)))
  const orderKeys = new Set(order.map((v, i) => edgeKey(v, order![(i + 1) % order!.length])))
  out.edges = out.edges.filter(([a, b]) => !orderKeys.has(edgeKey(a, b)))
  return { mesh: out, selection: fromFaces(out, [out.faces.length - 1]) }
}

/** The slot the faces around some vertices use most; 0 when none do. */
function slotAround(mesh: MeshData, verts: readonly number[]): number {
  const want = new Set(verts)
  const counts = new Map<number, number>()
  mesh.faces.forEach((face, f) => {
    if (face.some((v) => want.has(v))) counts.set(mesh.faceMaterials[f] ?? 0, (counts.get(mesh.faceMaterials[f] ?? 0) ?? 0) + 1)
  })
  let best = 0
  let most = 0
  for (const [slot, n] of counts) if (n > most || (n === most && slot < best)) [best, most] = [slot, n]
  return best
}

function loopOrder(verts: number[], edges: ReadonlySet<string>): number[] | null {
  if (edges.size !== verts.length) return null
  const next = new Map<number, number[]>()
  for (const key of edges) {
    const [a, b] = parseEdgeKey(key)
    next.set(a, [...(next.get(a) ?? []), b])
    next.set(b, [...(next.get(b) ?? []), a])
  }
  if ([...next.values()].some((list) => list.length !== 2)) return null
  const order = [verts[0]]
  let previous = -1
  let current = verts[0]
  while (order.length < verts.length) {
    const options = next.get(current) ?? []
    const step = options[0] === previous ? options[1] : options[0]
    if (step === undefined || step === verts[0]) return null
    order.push(step)
    previous = current
    current = step
  }
  return (next.get(current) ?? []).includes(verts[0]) ? order : null
}

function bestFitNormal(mesh: MeshData, verts: number[], center: Vec3): Vec3 {
  let best: Vec3 = [0, 1, 0]
  let bestLength = 0
  for (let i = 0; i < verts.length; i++) {
    for (let j = i + 1; j < verts.length; j++) {
      const n = cross(sub(vertex(mesh, verts[i]), center), sub(vertex(mesh, verts[j]), center))
      const l = length(n)
      if (l > bestLength) {
        best = n
        bestLength = l
      }
    }
  }
  return normalize(best)
}

/** Collapse a set of vertices into one, renumbering, dropping what degenerates. */
export function mergeVertices(mesh: MeshData, groups: number[][], positions: Vec3[]): MeshData {
  const target = new Map<number, number>()
  const out = clone(mesh)
  groups.forEach((group, g) => {
    if (group.length === 0) return
    const keep = group[0]
    out.positions[keep * 3] = positions[g][0]
    out.positions[keep * 3 + 1] = positions[g][1]
    out.positions[keep * 3 + 2] = positions[g][2]
    for (const v of group) target.set(v, keep)
  })
  const map = (v: number) => target.get(v) ?? v
  // a corner that collapses onto the one before it goes; the one before takes its outgoing edge's flags
  const kept: Face[] = []
  for (const source of facesOf(out)) {
    const face: Face = { v: [], uv: [], flags: [], mat: source.mat }
    source.v.forEach((v0, i) => {
      const v = map(v0)
      if (face.v.length && face.v[face.v.length - 1] === v) {
        face.flags[face.flags.length - 1] = source.flags[i]
        return
      }
      face.v.push(v)
      face.uv.push(source.uv[i * 2], source.uv[i * 2 + 1])
      face.flags.push(source.flags[i])
    })
    while (face.v.length > 1 && face.v[0] === face.v[face.v.length - 1]) {
      face.v.pop()
      face.uv.length -= 2
      face.flags.pop()
    }
    if (new Set(face.v).size >= 3 && new Set(face.v).size === face.v.length) kept.push(face)
  }
  const faces = kept.map((face) => face.v)
  const faceEdges = new Set(allEdges({ ...out, faces, edges: [] }).map(([a, b]) => edgeKey(a, b)))
  const seen = new Set<string>()
  const edges: [number, number][] = []
  for (const [a0, b0] of out.edges) {
    const a = map(a0)
    const b = map(b0)
    const key = edgeKey(a, b)
    if (a === b || seen.has(key) || faceEdges.has(key)) continue
    seen.add(key)
    edges.push([a, b])
  }
  const merged = meshFrom(out.positions, kept, edges)
  const gone = new Set<number>()
  for (const [v, keep] of target) if (v !== keep) gone.add(v)
  return removeElements(merged, gone)
}

export type MergeAt = 'center' | 'cursor' | 'first' | 'last'

export function mergeSelected(mesh: MeshData, selection: MeshSelection, at: MergeAt, cursor: Vec3 = [0, 0, 0], order: number[] = []): EditResult {
  const verts = [...selection.verts]
  if (verts.length < 2) return { mesh, selection }
  const point = at === 'cursor'
    ? cursor
    : at === 'first' && order.length
      ? vertex(mesh, order[0])
      : at === 'last' && order.length
        ? vertex(mesh, order[order.length - 1])
        : centroid(mesh, verts)
  const kept = Math.min(...verts)
  const merged = mergeVertices(mesh, [[kept, ...verts.filter((v) => v !== kept)]], [point])
  // `kept` is the smallest index of the group, so nothing before it was renumbered
  let removedBefore = 0
  for (const v of verts) if (v < kept) removedBefore++
  return { mesh: merged, selection: fromVerts(merged, [kept - removedBefore]) }
}

/** Weld vertices closer than `distance` to each other. Returns how many went. */
export function mergeByDistance(mesh: MeshData, selection: MeshSelection | null, distance: number): EditResult & { removed: number } {
  const candidates = selection ? [...selection.verts] : Array.from({ length: vertexCount(mesh) }, (_, i) => i)
  const cell = Math.max(distance, 1e-9)
  const buckets = new Map<string, number[]>()
  const groupOf = new Map<number, number[]>()
  const groups: number[][] = []
  for (const v of candidates) {
    const p = vertex(mesh, v)
    const cx = Math.floor(p[0] / cell)
    const cy = Math.floor(p[1] / cell)
    const cz = Math.floor(p[2] / cell)
    let found: number[] | undefined
    for (let dx = -1; dx <= 1 && !found; dx++) {
      for (let dy = -1; dy <= 1 && !found; dy++) {
        for (let dz = -1; dz <= 1 && !found; dz++) {
          for (const other of buckets.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) {
            const q = vertex(mesh, other)
            if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) <= distance) {
              found = groupOf.get(other)
              break
            }
          }
        }
      }
    }
    if (found) found.push(v)
    else {
      found = [v]
      groups.push(found)
    }
    groupOf.set(v, found)
    const key = `${cx},${cy},${cz}`
    buckets.set(key, [...(buckets.get(key) ?? []), v])
  }
  const merging = groups.filter((group) => group.length > 1)
  if (!merging.length) return { mesh, selection: selection ?? fromVerts(mesh, []), removed: 0 }
  const merged = mergeVertices(mesh, merging, merging.map((group) => vertex(mesh, group[0])))
  const removed = vertexCount(mesh) - vertexCount(merged)
  return { mesh: merged, selection: fromVerts(merged, []), removed }
}

/**
 * Subdivide: every selected edge is cut `cuts` times; a face whose sides are
 * all cut becomes a grid (quads), four triangles (triangles), or a fan of
 * quads around its centre (any other n-gon). A face only partly cut keeps its
 * shape and takes the new points into its outline.
 */
export function subdivide(mesh: MeshData, selection: MeshSelection, cuts = 1): EditResult {
  const n = Math.max(1, Math.min(32, Math.round(cuts)))
  if (!selection.edges.size) return { mesh, selection }
  const out = clone(mesh)
  // edge key → new vertices from the smaller index to the larger
  const points = new Map<string, number[]>()
  for (const key of selection.edges) {
    const [a, b] = parseEdgeKey(key)
    const pa = vertex(mesh, a)
    const pb = vertex(mesh, b)
    const list: number[] = []
    for (let k = 1; k <= n; k++) list.push(addVertex(out, lerp(pa, pb, k / (n + 1))))
    points.set(key, list)
  }
  const along = (a: number, b: number): number[] => {
    const list = points.get(edgeKey(a, b))
    if (!list) return []
    return a < b ? list : [...list].reverse()
  }
  const created = new Set<number>()
  const faces: Face[] = []
  mesh.faces.forEach((face, f) => {
    const src = faceAt(mesh, f)
    const corners = face.length
    const sides = face.map((v, i) => along(v, face[(i + 1) % corners]))
    // an n-gon is fanned to its centre only for a single cut
    const allCut = sides.every((side) => side.length === n) && selection.faces.has(f) && (corners <= 4 || n === 1)
    if (!allCut) {
      // the outline takes the new points: their UVs along the side in this face, the side's flags on both halves
      faces.push(withPoints(src, sides))
      return
    }
    const quad = (v: number[], uv: UV[], flags: number[]) => {
      faces.push({ v, uv: uv.flat(), flags, mat: src.mat })
      created.add(faces.length - 1)
    }
    if (corners === 4) {
      // a (n+2) × (n+2) lattice over the quad, bilinear in position and in UV
      const [c0, c1, c2, c3] = face.map((v) => vertex(mesh, v))
      const size = n + 2
      const at: number[][] = Array.from({ length: size }, () => new Array<number>(size).fill(-1))
      for (let i = 0; i < size; i++) {
        for (let j = 0; j < size; j++) {
          if ((i === 0 || i === size - 1) && (j === 0 || j === size - 1)) continue
          if (j === 0) at[i][j] = sides[0][i - 1]
          else if (i === size - 1) at[i][j] = sides[1][j - 1]
          else if (j === size - 1) at[i][j] = sides[2][size - 2 - i]
          else if (i === 0) at[i][j] = sides[3][size - 2 - j]
          else {
            const u = i / (size - 1)
            const w = j / (size - 1)
            const p = add(lerp(c0, c1, u), scale(sub(lerp(c3, c2, u), lerp(c0, c1, u)), w))
            at[i][j] = addVertex(out, p)
          }
        }
      }
      at[0][0] = face[0]
      at[size - 1][0] = face[1]
      at[size - 1][size - 1] = face[2]
      at[0][size - 1] = face[3]
      const uvAt = (i: number, j: number) => bilinearUv(src, i / (size - 1), j / (size - 1))
      for (let i = 0; i < size - 1; i++) {
        for (let j = 0; j < size - 1; j++) {
          quad(
            [at[i][j], at[i + 1][j], at[i + 1][j + 1], at[i][j + 1]],
            [uvAt(i, j), uvAt(i + 1, j), uvAt(i + 1, j + 1), uvAt(i, j + 1)],
            [j === 0 ? src.flags[0] : 0, i + 1 === size - 1 ? src.flags[1] : 0, j + 1 === size - 1 ? src.flags[2] : 0, i === 0 ? src.flags[3] : 0],
          )
        }
      }
      return
    }
    if (corners === 3) {
      // the barycentric lattice: (n+1)² triangles
      const [a, b, c] = face.map((v) => vertex(mesh, v))
      const [ua, ub, uc] = [cornerUv(src, 0), cornerUv(src, 1), cornerUv(src, 2)]
      const size = n + 1
      const key = (i: number, j: number) => `${i},${j}`
      const index = new Map<string, number>()
      index.set(key(0, 0), face[0])
      index.set(key(size, 0), face[1])
      index.set(key(0, size), face[2])
      for (let k = 1; k < size; k++) {
        index.set(key(k, 0), sides[0][k - 1])
        index.set(key(size - k, k), sides[1][k - 1])
        index.set(key(0, size - k), sides[2][k - 1])
      }
      for (let i = 1; i < size; i++) {
        for (let j = 1; i + j < size; j++) {
          index.set(key(i, j), addVertex(out, add(a, add(scale(sub(b, a), i / size), scale(sub(c, a), j / size)))))
        }
      }
      const uvAt = (i: number, j: number): UV => [
        ua[0] + (ub[0] - ua[0]) * (i / size) + (uc[0] - ua[0]) * (j / size),
        ua[1] + (ub[1] - ua[1]) * (i / size) + (uc[1] - ua[1]) * (j / size),
      ]
      for (let i = 0; i < size; i++) {
        for (let j = 0; i + j < size; j++) {
          quad(
            [index.get(key(i, j))!, index.get(key(i + 1, j))!, index.get(key(i, j + 1))!],
            [uvAt(i, j), uvAt(i + 1, j), uvAt(i, j + 1)],
            [j === 0 ? src.flags[0] : 0, i + j + 1 === size ? src.flags[1] : 0, i === 0 ? src.flags[2] : 0],
          )
          if (i + j + 2 <= size) {
            quad([index.get(key(i + 1, j))!, index.get(key(i + 1, j + 1))!, index.get(key(i, j + 1))!], [uvAt(i + 1, j), uvAt(i + 1, j + 1), uvAt(i, j + 1)], [0, 0, 0])
          }
        }
      }
      return
    }
    // any other polygon: a quad per corner, to the centre (one cut per side)
    const center = addVertex(out, centroid(mesh, face))
    const middle = centerUv(src)
    face.forEach((v, i) => {
      const nextSide = sides[i]
      const previous = (i - 1 + corners) % corners
      const prevSide = sides[previous]
      const here = cornerUv(src, i)
      quad(
        [v, nextSide[0], center, prevSide[prevSide.length - 1]],
        [here, lerpUv(here, cornerUv(src, (i + 1) % corners), 0.5), middle, lerpUv(cornerUv(src, previous), here, 0.5)],
        [src.flags[i], 0, 0, src.flags[previous]],
      )
    })
  })
  const result = meshFrom(out.positions, faces, out.edges)
  const selected = created.size ? fromFaces(result, created) : fromVerts(result, [...selection.verts, ...[...points.values()].flat()])
  return { mesh: result, selection: selected }
}

/**
 * A face's outline with points inserted along its sides (`sides[i]`: the new
 * vertices on the edge from corner i to i + 1, in that order, evenly spaced):
 * each point's UV interpolated along its side in this face, both halves of a
 * side keeping its flags.
 */
function withPoints(face: Face, sides: readonly (readonly number[])[], at?: (side: number, k: number, count: number) => number): Face {
  const out: Face = { v: [], uv: [], flags: [], mat: face.mat }
  const corners = face.v.length
  face.v.forEach((v, i) => {
    const a = cornerUv(face, i)
    const b = cornerUv(face, (i + 1) % corners)
    out.v.push(v)
    out.uv.push(a[0], a[1])
    out.flags.push(face.flags[i])
    const side = sides[i] ?? []
    side.forEach((point, k) => {
      const t = at ? at(i, k, side.length) : (k + 1) / (side.length + 1)
      const uv = lerpUv(a, b, t)
      out.v.push(point)
      out.uv.push(uv[0], uv[1])
      out.flags.push(face.flags[i])
    })
  })
  return out
}

/**
 * A loop cut through the ring of quads that crosses `edge`: `cuts` new edge
 * loops, at `factor` along each ring edge for a single cut, evenly spaced for
 * several.
 */
export function loopCut(mesh: MeshData, edge: string, cuts = 1, factor = 0.5): EditResult {
  const n = Math.max(1, Math.min(64, Math.round(cuts)))
  const steps = ringSteps(mesh, edge)
  if (steps.length < 2) return { mesh, selection: fromVerts(mesh, []) }
  const out = clone(mesh)
  const points = new Map<string, number[]>()
  const t = (k: number) => (n === 1 ? Math.min(0.999, Math.max(0.001, factor)) : k / (n + 1))
  for (const [a, b] of steps) {
    const key = edgeKey(a, b)
    if (points.has(key)) continue
    const pa = vertex(mesh, a)
    const pb = vertex(mesh, b)
    const list: number[] = []
    for (let k = 1; k <= n; k++) list.push(addVertex(out, lerp(pa, pb, t(k))))
    // stored from the smaller index to the larger, like subdivide
    points.set(key, a < b ? list : [...list].reverse())
  }
  const along = (a: number, b: number): number[] => {
    const list = points.get(edgeKey(a, b))
    if (!list) return []
    return a < b ? list : [...list].reverse()
  }
  /** Where a new point sits along an edge a → b, 0 at a: its UV in a face is taken there. */
  const fraction = (a: number, b: number, point: number) => {
    const pa = vertex(out, a)
    const d = sub(vertex(out, b), pa)
    const l = dot(d, d)
    return l > 1e-18 ? dot(sub(vertex(out, point), pa), d) / l : 0.5
  }
  const newEdges = new Set<string>()
  const faces: Face[] = []
  mesh.faces.forEach((face, f) => {
    const src = faceAt(mesh, f)
    const cutSides = face.map((v, i) => along(v, face[(i + 1) % face.length]).length > 0)
    const cutCount = cutSides.filter(Boolean).length
    if (face.length === 4 && cutCount === 2 && cutSides[0] === cutSides[2] && cutSides[1] === cutSides[3]) {
      // split across: side s (cut) faces side s+2 (cut); the strips keep the sides' flags, the cuts have none
      const s = cutSides[0] ? 0 : 1
      const corner = (k: number) => (s + k) % 4
      const q = [face[corner(0)], face[corner(1)], face[corner(2)], face[corner(3)]]
      const uq = [cornerUv(src, corner(0)), cornerUv(src, corner(1)), cornerUv(src, corner(2)), cornerUv(src, corner(3))]
      const fq = [src.flags[corner(0)], src.flags[corner(1)], src.flags[corner(2)], src.flags[corner(3)]]
      const top = along(q[0], q[1])
      const bottom = along(q[3], q[2])
      let previous: [number, number] = [q[0], q[3]]
      let previousUv: [UV, UV] = [uq[0], uq[3]]
      for (let k = 0; k < n; k++) {
        const ut = lerpUv(uq[0], uq[1], fraction(q[0], q[1], top[k]))
        const ub = lerpUv(uq[3], uq[2], fraction(q[3], q[2], bottom[k]))
        faces.push({ v: [previous[0], top[k], bottom[k], previous[1]], uv: [...previousUv[0], ...ut, ...ub, ...previousUv[1]], flags: [fq[0], 0, fq[2], k === 0 ? fq[3] : 0], mat: src.mat })
        newEdges.add(edgeKey(top[k], bottom[k]))
        previous = [top[k], bottom[k]]
        previousUv = [ut, ub]
      }
      faces.push({ v: [previous[0], q[1], q[2], previous[1]], uv: [...previousUv[0], ...uq[1], ...uq[2], ...previousUv[1]], flags: [fq[0], fq[1], fq[2], 0], mat: src.mat })
      return
    }
    if (cutCount) {
      const sides = face.map((v, i) => along(v, face[(i + 1) % face.length]))
      faces.push(withPoints(src, sides, (i, k) => fraction(face[i], face[(i + 1) % face.length], sides[i][k])))
      return
    }
    faces.push(src)
  })
  const result = meshFrom(out.positions, faces, out.edges)
  return { mesh: result, selection: fromEdges(result, newEdges) }
}

/** Duplicate what is selected as new, unconnected geometry, selected. */
export function duplicate(mesh: MeshData, selection: MeshSelection): EditResult {
  const out = clone(mesh)
  const copy = new Map<number, number>()
  const copyOf = (v: number) => {
    let c = copy.get(v)
    if (c === undefined) {
      c = addVertex(out, vertex(mesh, v))
      copy.set(v, c)
    }
    return c
  }
  const faces: number[] = []
  for (const f of selection.faces) faces.push(pushFace(out, remapped(faceAt(mesh, f), copyOf)))
  const faceEdges = new Set<string>()
  for (const f of selection.faces) {
    const face = mesh.faces[f]
    for (let i = 0; i < face.length; i++) faceEdges.add(edgeKey(face[i], face[(i + 1) % face.length]))
  }
  for (const key of selection.edges) {
    if (faceEdges.has(key)) continue
    const [a, b] = parseEdgeKey(key)
    out.edges.push([copyOf(a), copyOf(b)])
  }
  for (const v of selection.verts) copyOf(v)
  return { mesh: out, selection: fromVerts(out, copy.values()) }
}

export function flipNormals(mesh: MeshData, faces: Iterable<number>): MeshData {
  const flip = new Set(faces)
  if (!flip.size) return mesh
  return meshFrom(mesh.positions, facesOf(mesh).map((face, f) => (flip.has(f) ? reversed(face) : face)), mesh.edges)
}

/**
 * Point every face outwards: neighbours across an edge must run it in
 * opposite directions, and each connected piece is then turned so its
 * enclosed volume is positive (or negative, `inside`).
 */
export function recalculateNormals(mesh: MeshData, only?: ReadonlySet<number>, inside = false): MeshData {
  const faces = mesh.faces.map((face) => [...face])
  // which faces end up turned over: their attributes turn with them
  const turned = new Set<number>()
  const turn = (f: number) => {
    faces[f] = [...faces[f]].reverse()
    if (turned.has(f)) turned.delete(f)
    else turned.add(f)
  }
  const byEdge = edgeFaces(mesh)
  const visited = new Set<number>()
  const consider = (f: number) => !only || only.has(f)
  for (let seed = 0; seed < faces.length; seed++) {
    if (visited.has(seed) || !consider(seed)) continue
    const component: number[] = []
    const queue = [seed]
    visited.add(seed)
    while (queue.length) {
      const f = queue.pop()!
      component.push(f)
      const face = faces[f]
      for (let i = 0; i < face.length; i++) {
        const a = face[i]
        const b = face[(i + 1) % face.length]
        for (const other of byEdge.get(edgeKey(a, b)) ?? []) {
          if (other === f || visited.has(other) || !consider(other)) continue
          const loop = faces[other]
          const at = loop.indexOf(a)
          // the neighbour runs a → b too: it is the wrong way round
          if (loop[(at + 1) % loop.length] === b) turn(other)
          visited.add(other)
          queue.push(other)
        }
      }
    }
    let volume = 0
    for (const f of component) {
      const face = faces[f]
      const p0 = vertex(mesh, face[0])
      for (let i = 1; i < face.length - 1; i++) volume += dot(p0, cross(vertex(mesh, face[i]), vertex(mesh, face[i + 1])))
    }
    if (Math.abs(volume) < 1e-12) {
      // an open sheet: turn it towards the side most of its normals already face
      let sum: Vec3 = [0, 0, 0]
      const center = centroid(mesh, component.flatMap((f) => faces[f]))
      for (const f of component) {
        const n = faceNormal({ ...mesh, faces }, faces[f])
        sum = add(sum, n)
      }
      volume = dot(sum, add(center, [0, 1e-3, 0])) >= 0 ? 1 : -1
    }
    if (inside ? volume > 0 : volume < 0) for (const f of component) turn(f)
  }
  if (!turned.size) return mesh
  return flipNormals(mesh, turned)
}

/** Split a mesh in two: the selected faces (and wire edges) and the rest. */
export function separate(mesh: MeshData, selection: MeshSelection): { kept: MeshData; separated: MeshData } | null {
  if (!selection.faces.size && !selection.edges.size) return null
  const pickFaces = new Set(selection.faces)
  const separatedSource: MeshData = {
    ...keepFaces(mesh, (f) => pickFaces.has(f)),
    positions: mesh.positions,
    edges: mesh.edges.filter(([a, b]) => selection.edges.has(edgeKey(a, b))),
  }
  const used = new Set<number>()
  for (const face of separatedSource.faces) for (const v of face) used.add(v)
  for (const [a, b] of separatedSource.edges) {
    used.add(a)
    used.add(b)
  }
  const separated = removeElements(separatedSource, new Set(Array.from({ length: vertexCount(mesh) }, (_, i) => i).filter((v) => !used.has(v))))
  const keptSource: MeshData = {
    ...keepFaces(mesh, (f) => !pickFaces.has(f)),
    positions: mesh.positions,
    edges: mesh.edges.filter(([a, b]) => !selection.edges.has(edgeKey(a, b))),
  }
  const kept = removeElements(keptSource, unusedVertices(keptSource, selection.verts))
  return { kept, separated }
}

/**
 * Put meshes together, each moved by its own transform first (a 4×4,
 * column-major). `slots` maps each part's face slots to the joined mesh's
 * (the objects' slot lists are merged by the caller); identity when absent.
 */
export function joinMeshes(parts: { mesh: MeshData; matrix: number[]; slots?: readonly number[] }[]): MeshData {
  const out: MeshData = { positions: [], faces: [], edges: [], uvs: [], faceMaterials: [], edgeFlags: [] }
  for (const { mesh, matrix: m, slots } of parts) {
    const offset = out.positions.length / 3
    const p = mesh.positions
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i]
      const y = p[i + 1]
      const z = p[i + 2]
      out.positions.push(
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
      )
    }
    const mirrored = determinant3(m) < 0
    facesOf(mesh).forEach((face) => {
      const moved = remapped(face, (v) => v + offset)
      moved.mat = slots?.[face.mat] ?? face.mat
      pushFace(out, mirrored ? reversed(moved) : moved)
    })
    for (const [a, b] of mesh.edges) out.edges.push([a + offset, b + offset])
  }
  return out
}

/** Move every vertex by a 4×4 (column-major). */
export function applyMatrix(mesh: MeshData, m: number[]): MeshData {
  return joinMeshes([{ mesh, matrix: m }])
}

function determinant3(m: number[]): number {
  return m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2])
}

/** Smooth vertices towards the average of their neighbours. */
export function smoothVertices(mesh: MeshData, selection: MeshSelection, factor = 0.5, iterations = 1): MeshData {
  let current = mesh
  const neighbours = new Map<number, number[]>()
  for (const [a, b] of allEdges(mesh)) {
    neighbours.set(a, [...(neighbours.get(a) ?? []), b])
    neighbours.set(b, [...(neighbours.get(b) ?? []), a])
  }
  for (let k = 0; k < Math.max(1, Math.round(iterations)); k++) {
    const source = current
    current = transformVertices(source, selection.verts, (point, v) => {
      const around = neighbours.get(v) ?? []
      if (!around.length) return point
      return lerp(point, centroid(source, around), factor)
    })
  }
  return current
}
