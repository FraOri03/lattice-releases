import type { MeshData } from '../model'
import { faceAt, meshFrom, type Face } from './attributes'
import { edgeKey } from './topology'

/**
 * The knife (28.16.8, #734): a cut drawn point by point across the mesh.
 *
 * A point is a vertex, or a place on an edge (`t` from `a` to `b`; the tool
 * snaps to the middle). Points on edges become vertices, inserted into every
 * face that has the edge — so the faces on both sides stay joined — each
 * with the UV interpolated along that edge *in that face*, and both halves of
 * the edge keeping its flags. Then each step of the cut between two points
 * on one face splits that face in two along a new, unflagged edge; the halves
 * keep the face's slot and its corners' UVs, so a texture runs on across the
 * cut unbroken. A step between points that share no face cuts nothing — the
 * person adds a point on each edge the cut crosses — and is counted.
 */

export type KnifePoint = { v: number } | { a: number; b: number; t: number }

export interface KnifeResult {
  mesh: MeshData
  /** The cut's vertices, in order: what the selection becomes. */
  verts: number[]
  /** Steps that found no face to cut. */
  skipped: number
}

export function knifeCut(mesh: MeshData, points: readonly KnifePoint[]): KnifeResult {
  if (points.length < 2) return { mesh, verts: [], skipped: 0 }
  const positions = [...mesh.positions]
  // the new vertices on each edge, by edge key, with where they sit from the smaller index
  const onEdge = new Map<string, { t: number; v: number }[]>()
  const verts: number[] = points.map((point) => {
    if ('v' in point) return point.v
    // at an end of its edge, a point is that vertex
    if (point.t <= 1e-6) return point.a
    if (point.t >= 1 - 1e-6) return point.b
    const t = point.t
    const key = edgeKey(point.a, point.b)
    // stored from the smaller index, so both faces read it the same way
    const along = point.a < point.b ? t : 1 - t
    const list = onEdge.get(key) ?? []
    const known = list.find((entry) => Math.abs(entry.t - along) < 1e-6)
    if (known) return known.v
    const v = positions.length / 3
    for (let k = 0; k < 3; k++) positions.push(mesh.positions[point.a * 3 + k] + (mesh.positions[point.b * 3 + k] - mesh.positions[point.a * 3 + k]) * t)
    list.push({ t: along, v })
    list.sort((x, y) => x.t - y.t)
    onEdge.set(key, list)
    return v
  })
  // every face takes the new points on its edges
  let faces: Face[] = mesh.faces.map((face, f) => {
    const src = faceAt(mesh, f)
    const out: Face = { v: [], uv: [], flags: [], mat: src.mat }
    face.forEach((a, i) => {
      const b = face[(i + 1) % face.length]
      out.v.push(a)
      out.uv.push(src.uv[i * 2], src.uv[i * 2 + 1])
      out.flags.push(src.flags[i])
      const list = onEdge.get(edgeKey(a, b))
      if (!list) return
      const ordered = a < b ? list : [...list].reverse()
      const ua = [src.uv[i * 2], src.uv[i * 2 + 1]]
      const j = (i + 1) % face.length
      const ub = [src.uv[j * 2], src.uv[j * 2 + 1]]
      for (const entry of ordered) {
        const t = a < b ? entry.t : 1 - entry.t
        out.v.push(entry.v)
        out.uv.push(ua[0] + (ub[0] - ua[0]) * t, ua[1] + (ub[1] - ua[1]) * t)
        out.flags.push(src.flags[i])
      }
    })
    return out
  })
  // each step splits the face both its ends are on
  let skipped = 0
  for (let k = 0; k + 1 < verts.length; k++) {
    const u = verts[k]
    const w = verts[k + 1]
    if (u === w) continue
    const at = faces.findIndex((face) => {
      const i = face.v.indexOf(u)
      const j = face.v.indexOf(w)
      if (i < 0 || j < 0) return false
      const n = face.v.length
      // already an edge of the face: nothing to cut
      return (i + 1) % n !== j && (j + 1) % n !== i
    })
    if (at < 0) {
      skipped++
      continue
    }
    const [first, second] = split(faces[at], faces[at].v.indexOf(u), faces[at].v.indexOf(w))
    faces = [...faces.slice(0, at), first, second, ...faces.slice(at + 1)]
  }
  return { mesh: meshFrom(positions, faces, [...mesh.edges]), verts, skipped }
}

/** A face split along the chord from corner i to corner j: two faces, the chord unflagged in both. */
function split(face: Face, i: number, j: number): [Face, Face] {
  const n = face.v.length
  const take = (from: number, to: number): Face => {
    const out: Face = { v: [], uv: [], flags: [], mat: face.mat }
    for (let k = from; ; k = (k + 1) % n) {
      out.v.push(face.v[k])
      out.uv.push(face.uv[k * 2], face.uv[k * 2 + 1])
      // the last corner's edge is the chord, back to the first
      out.flags.push(k === to ? 0 : face.flags[k])
      if (k === to) break
    }
    return out
  }
  return [take(i, j), take(j, i)]
}
