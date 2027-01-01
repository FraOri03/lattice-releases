import type { MeshData, Vec3 } from '../model'
import { affineUv, faceAt, meshFrom, polygonNormal, type Face, type UV } from './attributes'
import { edgeKey, faceNormal } from './topology'
import { removeElements } from './ops'

/**
 * Bevel (28.16.8, #734): edges and vertices rounded off by `width`, in
 * `segments` steps along a `profile` (0 a straight chamfer, 0.5 round, 1 a
 * square shoulder).
 *
 * **Edges.** Each face beside a bevelled edge pulls its side of the edge
 * inward by the width — where both of a corner's edges are bevelled, to the
 * point at that distance from both; where one is, sliding along the other.
 * A strip of `segments` quads joins the two pulled-back sides along a curve,
 * and where bevelled edges meet at a vertex the curves' ends close a patch
 * (a corner of a cube bevelled all round is a triangle, at one segment). An
 * edge with other than two faces is left as it is.
 *
 * **Vertices.** Each selected vertex is cut off: its edges shortened by the
 * width, each face's corner replaced by a curve between them, and a patch
 * where the vertex was.
 *
 * Attributes follow v3's rules (`attributes.ts`): a face keeps its slot and
 * reads its new corners' UVs through its own mapping (`affineUv`), so the
 * texture does not move on it; a strip takes the slot of the face on its
 * first side and the UV mapping of the face on whichever side each of its
 * quads is nearer; a patch takes the first face's around the vertex. An
 * edge's flags stay on the faces' sides of it and on the strip's borders;
 * edges the bevel makes are unflagged.
 */

export interface BevelOptions {
  width: number
  segments: number
  /** 0 a straight chamfer, 0.5 round, 1 a square shoulder. */
  profile: number
}

interface Corner {
  f: number
  i: number
}

export function bevelEdges(mesh: MeshData, edges: ReadonlySet<string>, options: BevelOptions): MeshData {
  const width = Math.max(0, options.width)
  const n = Math.max(1, Math.min(64, Math.round(options.segments)))
  if (!edges.size || width <= 0) return mesh
  const positions = [...mesh.positions]
  const pos = (v: number): Vec3 => [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]]
  const add = (p: Vec3) => {
    positions.push(p[0], p[1], p[2])
    return positions.length / 3 - 1
  }
  // directed edge a → b → the corner that starts it
  const runs = new Map<string, Corner>()
  mesh.faces.forEach((face, f) => face.forEach((v, i) => runs.set(`${v}>${face[(i + 1) % face.length]}`, { f, i })))
  // only edges with two faces, running opposite ways, are bevelled
  const bevelled = new Set<string>()
  for (const key of edges) {
    const [a, b] = key.split('_').map(Number)
    if (runs.has(`${a}>${b}`) && runs.has(`${b}>${a}`)) bevelled.add(key)
  }
  if (!bevelled.size) return mesh
  const isB = (a: number, b: number) => bevelled.has(edgeKey(a, b))
  const touched = new Set<number>()
  for (const key of bevelled) for (const v of key.split('_').map(Number)) touched.add(v)

  // where the corners go: slides along unbevelled edges (shared by both their faces), offsets inside faces
  const slide = new Map<string, number>()
  const want = (v: number, toward: number, distance: number) => {
    const key = `${v}>${toward}`
    const length = Math.hypot(...sub(pos(toward), pos(v)))
    const d = Math.min(distance, length * 0.49)
    slide.set(key, Math.max(slide.get(key) ?? 0, d))
  }
  const offsetOf = new Map<string, number>()
  mesh.faces.forEach((face, f) => {
    face.forEach((v, i) => {
      if (!touched.has(v)) return
      const prev = face[(i - 1 + face.length) % face.length]
      const next = face[(i + 1) % face.length]
      const inB = isB(prev, v)
      const outB = isB(v, next)
      if (!inB && !outB) return
      const dp = unit(sub(pos(prev), pos(v)))
      const dn = unit(sub(pos(next), pos(v)))
      const sin = Math.max(0.05, Math.hypot(...cross(dp, dn)))
      if (inB && outB) {
        offsetOf.set(`${f}:${i}`, add(addv(pos(v), scale(addv(dp, dn), width / sin))))
      } else if (outB) want(v, prev, width / sin)
      else want(v, next, width / sin)
    })
  })
  const slid = new Map<string, number>()
  for (const [key, distance] of slide) {
    const [v, toward] = key.split('>').map(Number)
    slid.set(key, add(addv(pos(v), scale(unit(sub(pos(toward), pos(v))), distance))))
  }
  const slidOr = (v: number, toward: number) => slid.get(`${v}>${toward}`) ?? v

  // each face's corner, as the points that replace it: [entry, exit], or one point
  const corner = new Map<string, number[]>()
  mesh.faces.forEach((face, f) => {
    face.forEach((v, i) => {
      if (!touched.has(v)) return
      const prev = face[(i - 1 + face.length) % face.length]
      const next = face[(i + 1) % face.length]
      const inB = isB(prev, v)
      const outB = isB(v, next)
      let points: number[]
      if (inB && outB) points = [offsetOf.get(`${f}:${i}`)!]
      else if (outB) points = [slidOr(v, prev)]
      else if (inB) points = [slidOr(v, next)]
      else points = dedupe([slidOr(v, prev), slidOr(v, next)])
      corner.set(`${f}:${i}`, points)
    })
  })
  const pointsAt = (f: number, v: number) => corner.get(`${f}:${mesh.faces[f].indexOf(v)}`) ?? [v]

  // the strips' profiles: at each end of each bevelled edge, from the side of the face running a → b to the other
  const profile = new Map<string, number[]>()
  // one curve per pair of ends round one vertex: two strips meeting end to end (a bevelled loop through a vertex) share it
  const curves = new Map<string, number[]>()
  const curve = (from: number, to: number, at: number): number[] => {
    const known = curves.get(`${to}~${from}@${at}`)
    if (known) return [...known].reverse()
    const p0 = pos(from)
    const p1 = pos(to)
    const mid = scale(addv(p0, p1), 0.5)
    const control = addv(mid, scale(sub(pos(at), mid), 2 * Math.min(1, Math.max(0, options.profile))))
    const out = [from]
    for (let k = 1; k < n; k++) out.push(add(bezier(p0, control, p1, k / n)))
    out.push(to)
    curves.set(`${from}~${to}@${at}`, out)
    return out
  }
  const strips: { f: number; g: number; a: number; b: number; key: string }[] = []
  for (const key of bevelled) {
    const [x, y] = key.split('_').map(Number)
    const fx = runs.get(`${x}>${y}`)!
    const gx = runs.get(`${y}>${x}`)!
    // f runs a → b
    const [a, b, f, g] = [x, y, fx.f, gx.f]
    profile.set(`${key}@${a}`, curve(pointsAt(f, a)[pointsAt(f, a).length - 1], pointsAt(g, a)[0], a))
    profile.set(`${key}@${b}`, curve(pointsAt(f, b)[0], pointsAt(g, b)[pointsAt(g, b).length - 1], b))
    strips.push({ f, g, a, b, key })
  }

  // patches: around each touched vertex, the faces in turn and the strips' ends between them
  const patches: { points: number[]; from: number }[] = []
  for (const v of touched) {
    const fan = fanAround(mesh, runs, v)
    if (!fan.length) continue
    const ring: number[] = []
    fan.forEach(({ f }, k) => {
      ring.push(...pointsAt(f, v))
      const next = mesh.faces[f][(mesh.faces[f].indexOf(v) + 1) % mesh.faces[f].length]
      if (k + 1 < fan.length || fan.closed) {
        if (isB(v, next)) {
          const key = edgeKey(v, next)
          const chain = profile.get(`${key}@${v}`)!
          // a profile runs from the side of the face running a → b to the other; this face runs v → next,
          // so it is that face when v is the strip's a, and the other one when v is its b
          const strip = strips.find((s) => s.key === key)!
          const ordered = strip.a === v ? chain : [...chain].reverse()
          ring.push(...ordered.slice(1, -1))
        }
      }
    })
    const loop = dedupeCyclic(ring)
    if (loop.length < 3) continue
    const reversed = [...loop].reverse()
    // one face of the fan reaching across (entry ≠ exit), and only one: the patch is that face's corner
    const wide = fan.filter(({ f }) => pointsAt(f, v).length > 1)
    if (wide.length === 1) {
      const [entry] = pointsAt(wide[0].f, v)
      const start = reversed.indexOf(entry)
      if (start >= 0) {
        corner.set(`${wide[0].f}:${mesh.faces[wide[0].f].indexOf(v)}`, [...reversed.slice(start), ...reversed.slice(0, start)])
        continue
      }
    }
    patches.push({ points: reversed, from: fan[0].f })
  }

  // the faces, rebuilt: each corner its points, UVs through its own mapping
  const faces: Face[] = []
  const maps = new Map<number, ((p: Vec3) => UV) | null>()
  const mapOf = (f: number) => {
    if (!maps.has(f)) maps.set(f, affineUv(mesh.positions, faceAt(mesh, f)))
    return maps.get(f)!
  }
  const uvAt = (f: number, point: number, fallback: UV): UV => mapOf(f)?.(pos(point)) ?? fallback
  mesh.faces.forEach((face, f) => {
    const src = faceAt(mesh, f)
    const out: Face = { v: [], uv: [], flags: [], mat: src.mat }
    face.forEach((v, i) => {
      const points = corner.get(`${f}:${i}`) ?? [v]
      points.forEach((point, k) => {
        out.v.push(point)
        const uv = point === v ? ([src.uv[i * 2], src.uv[i * 2 + 1]] as UV) : uvAt(f, point, [src.uv[i * 2], src.uv[i * 2 + 1]])
        out.uv.push(uv[0], uv[1])
        // the last point of a corner starts the face's own edge to the next corner: its flags
        out.flags.push(k === points.length - 1 ? src.flags[i] : 0)
      })
    })
    faces.push(out)
  })
  for (const { f, g, a, b, key } of strips) {
    const atA = profile.get(`${key}@${a}`)!
    const atB = profile.get(`${key}@${b}`)!
    const sf = faceAt(mesh, f)
    const flag = sf.flags[sf.v.indexOf(a)]
    for (let k = 0; k < n; k++) {
      const quad = [atB[k], atA[k], atA[k + 1], atB[k + 1]]
      const from = (k + 0.5) < n / 2 ? f : g
      faces.push({
        v: quad,
        uv: quad.flatMap((point) => uvAt(from, point, [0, 0])),
        flags: [k === 0 ? flag : 0, 0, k === n - 1 ? flag : 0, 0],
        mat: sf.mat,
      })
    }
  }
  for (const patch of patches) {
    faces.push({ v: patch.points, uv: patch.points.flatMap((point) => uvAt(patch.from, point, [0, 0])), flags: patch.points.map(() => 0), mat: mesh.faceMaterials[patch.from] ?? 0 })
  }
  const built = meshFrom(positions, faces.filter((face) => new Set(face.v).size >= 3), mesh.edges.filter(([a, b]) => !touched.has(a) && !touched.has(b)))
  return withoutUnused(built)
}

/** Cut off the selected vertices: their edges shortened by the width, each corner a curve, a patch where each was. */
export function bevelVertices(mesh: MeshData, verts: ReadonlySet<number>, options: BevelOptions): MeshData {
  const width = Math.max(0, options.width)
  const n = Math.max(1, Math.min(64, Math.round(options.segments)))
  if (!verts.size || width <= 0) return mesh
  const positions = [...mesh.positions]
  const pos = (v: number): Vec3 => [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]]
  const add = (p: Vec3) => {
    positions.push(p[0], p[1], p[2])
    return positions.length / 3 - 1
  }
  const runs = new Map<string, Corner>()
  mesh.faces.forEach((face, f) => face.forEach((v, i) => runs.set(`${v}>${face[(i + 1) % face.length]}`, { f, i })))
  const slid = new Map<string, number>()
  const slideOf = (v: number, toward: number) => {
    const key = `${v}>${toward}`
    let index = slid.get(key)
    if (index === undefined) {
      const d = sub(pos(toward), pos(v))
      const length = Math.hypot(...d)
      // a vertex being bevelled at the other end too meets this one halfway at most
      const limit = length * (verts.has(toward) ? 0.49 : 0.98)
      index = add(addv(pos(v), scale(unit(d), Math.min(width, limit))))
      slid.set(key, index)
    }
    return index
  }
  const corner = new Map<string, number[]>()
  mesh.faces.forEach((face, f) => {
    face.forEach((v, i) => {
      if (!verts.has(v)) return
      const prev = face[(i - 1 + face.length) % face.length]
      const next = face[(i + 1) % face.length]
      const entry = slideOf(v, prev)
      const exit = slideOf(v, next)
      const p0 = pos(entry)
      const p1 = pos(exit)
      const mid = scale(addv(p0, p1), 0.5)
      const control = addv(mid, scale(sub(pos(v), mid), 2 * Math.min(1, Math.max(0, options.profile))))
      const points = [entry]
      for (let k = 1; k < n; k++) points.push(add(bezier(p0, control, p1, k / n)))
      points.push(exit)
      corner.set(`${f}:${i}`, points)
    })
  })
  const faces: Face[] = []
  mesh.faces.forEach((face, f) => {
    const src = faceAt(mesh, f)
    const map = affineUv(mesh.positions, src)
    const out: Face = { v: [], uv: [], flags: [], mat: src.mat }
    face.forEach((v, i) => {
      const points = corner.get(`${f}:${i}`) ?? [v]
      points.forEach((point, k) => {
        out.v.push(point)
        const uv = point === v || !map ? ([src.uv[i * 2], src.uv[i * 2 + 1]] as UV) : map(pos(point))
        out.uv.push(uv[0], uv[1])
        out.flags.push(k === points.length - 1 ? src.flags[i] : 0)
      })
    })
    faces.push(out)
  })
  for (const v of verts) {
    const fan = fanAround(mesh, runs, v)
    if (!fan.length) continue
    const ring = dedupeCyclic(fan.flatMap(({ f }) => corner.get(`${f}:${mesh.faces[f].indexOf(v)}`) ?? []))
    if (ring.length < 3) continue
    const points = [...ring].reverse()
    const from = fan[0].f
    const map = affineUv(mesh.positions, faceAt(mesh, from))
    faces.push({ v: points, uv: points.flatMap((point) => map?.(pos(point)) ?? [0, 0]), flags: points.map(() => 0), mat: mesh.faceMaterials[from] ?? 0 })
  }
  const built = meshFrom(positions, faces, mesh.edges.filter(([a, b]) => !verts.has(a) && !verts.has(b)))
  return withoutUnused(built)
}

/** The bevel modifier's edges: those whose faces meet at more than `angle` degrees. */
export function edgesAboveAngle(mesh: MeshData, angle: number): Set<string> {
  const normals = mesh.faces.map((face) => faceNormal(mesh, face))
  const runs = new Map<string, number>()
  mesh.faces.forEach((face, f) => face.forEach((v, i) => runs.set(`${v}>${face[(i + 1) % face.length]}`, f)))
  const out = new Set<string>()
  const limit = Math.cos((angle * Math.PI) / 180)
  for (const [key, f] of runs) {
    const [a, b] = key.split('>').map(Number)
    if (a > b) continue
    const g = runs.get(`${b}>${a}`)
    if (g === undefined) continue
    const na = normals[f]
    const nb = normals[g]
    if (na[0] * nb[0] + na[1] * nb[1] + na[2] * nb[2] < limit) out.add(edgeKey(a, b))
  }
  return out
}

/** The bevel modifier: every edge sharper than `angle`, bevelled. */
export function bevelModifier(mesh: MeshData, options: BevelOptions & { angle: number }): MeshData {
  return bevelEdges(mesh, edgesAboveAngle(mesh, options.angle), options)
}

/* ---------------- around a vertex ---------------- */

/**
 * The faces around a vertex, in turn: each next one is across the current
 * face's edge out of the vertex. `closed` when they go all the way round; an
 * open fan starts at the face whose edge into the vertex has no other face.
 */
function fanAround(mesh: MeshData, runs: Map<string, Corner>, v: number): Corner[] & { closed?: boolean } {
  const corners: Corner[] = []
  mesh.faces.forEach((face, f) => {
    const i = face.indexOf(v)
    if (i >= 0) corners.push({ f, i })
  })
  if (!corners.length) return []
  // an open fan starts where no face lies across the edge coming in
  let start = corners[0]
  for (const c of corners) {
    const face = mesh.faces[c.f]
    const prev = face[(c.i - 1 + face.length) % face.length]
    if (!runs.has(`${v}>${prev}`)) {
      start = c
      break
    }
  }
  const out: Corner[] & { closed?: boolean } = []
  const seen = new Set<number>()
  let at: Corner | undefined = start
  while (at && !seen.has(at.f)) {
    seen.add(at.f)
    out.push(at)
    const face: number[] = mesh.faces[at.f]
    const next: number = face[(at.i + 1) % face.length]
    const across: Corner | undefined = runs.get(`${next}>${v}`)
    if (!across) break
    // the corner of v in the face across
    at = { f: across.f, i: (across.i + 1) % mesh.faces[across.f].length }
  }
  out.closed = !!at && at.f === start.f && out.length > 1
  return out
}

/* ---------------- small things ---------------- */

function dedupe(points: number[]): number[] {
  return points.filter((p, k) => k === 0 || p !== points[k - 1])
}

/**
 * A ring of points with repeats taken out: a point the same as the one before
 * it, and a step out and straight back (x, y, x) — where two strips meet end
 * to end, the ring runs along their shared curve and back, and that encloses
 * nothing.
 */
function dedupeCyclic(points: number[]): number[] {
  let out = dedupe(points)
  while (out.length > 1 && out[0] === out[out.length - 1]) out.pop()
  let changed = true
  while (changed && out.length >= 3) {
    changed = false
    for (let k = 0; k < out.length; k++) {
      const before = out[(k - 1 + out.length) % out.length]
      const after = out[(k + 1) % out.length]
      if (before !== after) continue
      // drop the excursion (k) and the return (k + 1)
      const drop = new Set([k, (k + 1) % out.length])
      out = out.filter((_, j) => !drop.has(j))
      changed = true
      break
    }
  }
  return out
}

function withoutUnused(mesh: MeshData): MeshData {
  const used = new Set<number>()
  for (const face of mesh.faces) for (const v of face) used.add(v)
  for (const [a, b] of mesh.edges) {
    used.add(a)
    used.add(b)
  }
  const unused = new Set<number>()
  for (let v = 0; v < mesh.positions.length / 3; v++) if (!used.has(v)) unused.add(v)
  return unused.size ? removeElements(mesh, unused) : mesh
}

function bezier(p0: Vec3, c: Vec3, p1: Vec3, t: number): Vec3 {
  const u = 1 - t
  return [u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1], u * u * p0[2] + 2 * u * t * c[2] + t * t * p1[2]]
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const addv = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a)
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]
}

/** For the tests: a face's normal from its corners. */
export const normalOf = (mesh: MeshData, f: number) => polygonNormal(mesh.positions, mesh.faces[f])
