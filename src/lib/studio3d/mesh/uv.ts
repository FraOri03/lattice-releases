import type { MeshData, Vec3 } from '../model'
import { SEAM, type UV } from './attributes'
import { edgeKey, faceNormal, triangulateFace } from './topology'

/**
 * UV unwrapping and UV editing (28.16.7, #733): where an image lies on a
 * surface. Pure, over v3's per-corner UVs.
 *
 * - **Islands** are faces whose UVs are continuous: two faces are one island
 *   when they share an edge that is not a seam and whose two ends have the
 *   same UV in both faces.
 * - **Smart UV project** groups faces by the direction they face (within an
 *   angle), projects each group flat along that direction, splits what is not
 *   connected, and packs the pieces into the unit square, each at the scale
 *   of its surface.
 * - **Unwrap** cuts the selected faces along their seams (and where they stop)
 *   and flattens each piece by least-squares conformal maps (LSCM): the
 *   angles of the surface are kept as well as a flattening can, so a texture
 *   does not shear. Then it packs them.
 * - **Pack** lays islands out in the unit square without overlap, a margin
 *   between them, their relative scale kept.
 */

const EPS = 1e-7

/* ---------------- islands ---------------- */

/** The selected faces grouped into islands (connected in UV space and across non-seam edges). */
export function uvIslands(mesh: MeshData, faces?: Iterable<number>): number[][] {
  return components(mesh, faces, (f, i, g, j) => {
    const fa = mesh.faces[f]
    const ga = mesh.faces[g]
    if ((mesh.edgeFlags[f]?.[i] ?? 0) & SEAM || (mesh.edgeFlags[g]?.[j] ?? 0) & SEAM) return false
    // f runs a → b from corner i; g runs b → a from corner j
    const a = i
    const b = (i + 1) % fa.length
    const gb = j
    const ga2 = (j + 1) % ga.length
    return sameUv(mesh.uvs[f], a, mesh.uvs[g], ga2) && sameUv(mesh.uvs[f], b, mesh.uvs[g], gb)
  })
}

/** The selected faces grouped by topology alone, cut at seams: what Unwrap flattens one by one. */
export function seamIslands(mesh: MeshData, faces?: Iterable<number>): number[][] {
  return components(mesh, faces, (f, i, g, j) => !(((mesh.edgeFlags[f]?.[i] ?? 0) | (mesh.edgeFlags[g]?.[j] ?? 0)) & SEAM))
}

function sameUv(a: number[] | undefined, i: number, b: number[] | undefined, j: number): boolean {
  if (!a || !b) return false
  return Math.abs(a[i * 2] - b[j * 2]) < 1e-6 && Math.abs(a[i * 2 + 1] - b[j * 2 + 1]) < 1e-6
}

/** Connected components of faces across edges two faces run opposite ways, where `joins` allows. */
function components(mesh: MeshData, faces: Iterable<number> | undefined, joins: (f: number, i: number, g: number, j: number) => boolean): number[][] {
  const within = new Set(faces ?? mesh.faces.map((_, f) => f))
  const starts = new Map<string, { f: number; i: number }>()
  for (const f of within) {
    const face = mesh.faces[f]
    for (let i = 0; i < face.length; i++) starts.set(`${face[i]}>${face[(i + 1) % face.length]}`, { f, i })
  }
  const seen = new Set<number>()
  const out: number[][] = []
  for (const start of within) {
    if (seen.has(start)) continue
    const island: number[] = []
    const stack = [start]
    seen.add(start)
    while (stack.length) {
      const f = stack.pop()!
      island.push(f)
      const face = mesh.faces[f]
      for (let i = 0; i < face.length; i++) {
        const other = starts.get(`${face[(i + 1) % face.length]}>${face[i]}`)
        if (!other || seen.has(other.f) || !joins(f, i, other.f, other.i)) continue
        seen.add(other.f)
        stack.push(other.f)
      }
    }
    out.push(island.sort((a, b) => a - b))
  }
  return out
}

/* ---------------- editing ---------------- */

/** The UVs of some faces' corners moved through a function. */
export function transformUvs(mesh: MeshData, faces: Iterable<number>, map: (uv: UV) => UV): MeshData {
  const uvs = [...mesh.uvs]
  let changed = false
  for (const f of new Set(faces)) {
    const source = mesh.uvs[f]
    if (!source) continue
    const next = [...source]
    for (let i = 0; i < next.length; i += 2) {
      const [u, v] = map([next[i], next[i + 1]])
      next[i] = u
      next[i + 1] = v
    }
    uvs[f] = next
    changed = true
  }
  return changed ? { ...mesh, uvs } : mesh
}

/** The bounds of some faces' UVs. */
export function uvBounds(mesh: MeshData, faces: Iterable<number>): { min: UV; max: UV } | null {
  let minU = Infinity
  let minV = Infinity
  let maxU = -Infinity
  let maxV = -Infinity
  for (const f of faces) {
    const uv = mesh.uvs[f]
    if (!uv) continue
    for (let i = 0; i < uv.length; i += 2) {
      minU = Math.min(minU, uv[i])
      maxU = Math.max(maxU, uv[i])
      minV = Math.min(minV, uv[i + 1])
      maxV = Math.max(maxV, uv[i + 1])
    }
  }
  return Number.isFinite(minU) ? { min: [minU, minV], max: [maxU, maxV] } : null
}

/** Move, turn (degrees) and scale some faces' UVs about their centre. */
export function moveUvs(mesh: MeshData, faces: Iterable<number>, { offset = [0, 0], rotation = 0, scale = [1, 1] }: { offset?: UV; rotation?: number; scale?: UV }): MeshData {
  const list = [...faces]
  const box = uvBounds(mesh, list)
  if (!box) return mesh
  const cu = (box.min[0] + box.max[0]) / 2
  const cv = (box.min[1] + box.max[1]) / 2
  const cos = Math.cos((rotation * Math.PI) / 180)
  const sin = Math.sin((rotation * Math.PI) / 180)
  return transformUvs(mesh, list, ([u, v]) => {
    const x = (u - cu) * scale[0]
    const y = (v - cv) * scale[1]
    return [cu + x * cos - y * sin + offset[0], cv + x * sin + y * cos + offset[1]]
  })
}

/** Fit some faces' UVs into the unit square, keeping their proportions. */
export function fitUvs(mesh: MeshData, faces: Iterable<number>, margin = 0): MeshData {
  const list = [...faces]
  const box = uvBounds(mesh, list)
  if (!box) return mesh
  const w = box.max[0] - box.min[0]
  const h = box.max[1] - box.min[1]
  const size = Math.max(w, h)
  if (size < EPS) return mesh
  const s = (1 - 2 * margin) / size
  const ou = margin + ((1 - 2 * margin) - w * s) / 2
  const ov = margin + ((1 - 2 * margin) - h * s) / 2
  return transformUvs(mesh, list, ([u, v]) => [ou + (u - box.min[0]) * s, ov + (v - box.min[1]) * s])
}

/* ---------------- packing ---------------- */

/**
 * Lay islands out in the unit square: each keeps its shape and its scale
 * relative to the others, a margin around it; shelves of decreasing height.
 */
export function packIslands(mesh: MeshData, islands: number[][], margin = 0.01): MeshData {
  const boxes = islands.map((faces) => ({ faces, box: uvBounds(mesh, faces) })).filter((b): b is { faces: number[]; box: { min: UV; max: UV } } => !!b.box)
  if (!boxes.length) return mesh
  const items = boxes.map(({ faces, box }) => ({ faces, box, w: Math.max(EPS, box.max[0] - box.min[0]), h: Math.max(EPS, box.max[1] - box.min[1]) }))
  // the side a square of all their areas would have, a little over: one shelf pass usually fits
  const area = items.reduce((sum, item) => sum + (item.w + margin) * (item.h + margin), 0)
  let side = Math.max(Math.sqrt(area) * 1.05, ...items.map((item) => item.w + margin), ...items.map((item) => item.h + margin))
  const order = [...items].sort((a, b) => b.h - a.h)
  let placed: { item: (typeof items)[number]; x: number; y: number }[] = []
  for (let attempt = 0; attempt < 40; attempt++) {
    placed = []
    let x = margin
    let y = margin
    let shelf = 0
    let fits = true
    for (const item of order) {
      if (x + item.w + margin > side + 1e-12) {
        x = margin
        y += shelf + margin
        shelf = 0
      }
      if (y + item.h + margin > side + 1e-12) {
        fits = false
        break
      }
      placed.push({ item, x, y })
      x += item.w + margin
      shelf = Math.max(shelf, item.h)
    }
    if (fits) break
    side *= 1.08
  }
  const s = 1 / side
  let out = mesh
  for (const { item, x, y } of placed) {
    out = transformUvs(out, item.faces, ([u, v]) => [(x + (u - item.box.min[0])) * s, (y + (v - item.box.min[1])) * s])
  }
  return out
}

/* ---------------- smart UV project ---------------- */

/**
 * Smart UV project: faces grouped by direction — the widest face not yet
 * placed sets a direction, every face within `angleLimit` of it joins —, each
 * group projected along its direction at true scale, split into connected
 * pieces, and the pieces packed. Seams are marked along every island's
 * border, so a later Unwrap cuts where this did.
 */
export function smartProject(mesh: MeshData, faces?: Iterable<number>, angleLimit = 66, margin = 0.01): MeshData {
  const list = [...new Set(faces ?? mesh.faces.map((_, f) => f))]
  if (!list.length) return mesh
  const cosLimit = Math.cos((angleLimit * Math.PI) / 180)
  const normals = new Map(list.map((f) => [f, faceNormal(mesh, mesh.faces[f])]))
  const areas = new Map(list.map((f) => [f, polygonArea(mesh, mesh.faces[f])]))
  const remaining = new Set(list)
  const groups: { axis: Vec3; faces: number[] }[] = []
  while (remaining.size) {
    let seed = -1
    for (const f of remaining) if (seed < 0 || areas.get(f)! > areas.get(seed)!) seed = f
    const axis = normals.get(seed)!
    const faces: number[] = []
    for (const f of remaining) {
      const n = normals.get(f)!
      if (n[0] * axis[0] + n[1] * axis[1] + n[2] * axis[2] >= cosLimit) faces.push(f)
    }
    if (!faces.includes(seed)) faces.push(seed)
    for (const f of faces) remaining.delete(f)
    groups.push({ axis, faces })
  }
  let out: MeshData = { ...mesh, uvs: [...mesh.uvs] }
  for (const group of groups) {
    const [t, b] = basis(group.axis)
    for (const f of group.faces) {
      out.uvs[f] = mesh.faces[f].flatMap((v) => {
        const p: Vec3 = [mesh.positions[v * 3], mesh.positions[v * 3 + 1], mesh.positions[v * 3 + 2]]
        return [dot(p, t), dot(p, b)]
      })
    }
  }
  // pieces: connected faces of one group (their UVs agree along shared edges, as one projection gives them)
  const islands = groups.flatMap((group) => uvIslandsIgnoringSeams(out, group.faces))
  out = markIslandBorders(out, islands)
  return packIslands(out, islands, margin)
}

/** Islands by UV continuity alone: a projection's pieces, before their borders are seams. */
function uvIslandsIgnoringSeams(mesh: MeshData, faces: number[]): number[][] {
  return components(mesh, faces, (f, i, g, j) => {
    const fa = mesh.faces[f]
    const ga = mesh.faces[g]
    return sameUv(mesh.uvs[f], i, mesh.uvs[g], (j + 1) % ga.length) && sameUv(mesh.uvs[f], (i + 1) % fa.length, mesh.uvs[g], j)
  })
}

/** Mark as seams the edges where two of these islands meet. */
export function markIslandBorders(mesh: MeshData, islands: number[][]): MeshData {
  const islandOf = new Map<number, number>()
  islands.forEach((faces, k) => faces.forEach((f) => islandOf.set(f, k)))
  const owner = new Map<string, number>()
  for (const [f, k] of islandOf) {
    const face = mesh.faces[f]
    for (let i = 0; i < face.length; i++) {
      const key = edgeKey(face[i], face[(i + 1) % face.length])
      const other = owner.get(key)
      if (other === undefined) owner.set(key, k)
      else if (other !== k) owner.set(key, -1)
    }
  }
  const edgeFlags = mesh.edgeFlags.map((flags, f) => {
    if (!islandOf.has(f)) return flags
    const face = mesh.faces[f]
    let next = flags
    for (let i = 0; i < face.length; i++) {
      if (owner.get(edgeKey(face[i], face[(i + 1) % face.length])) !== -1 || flags[i] & SEAM) continue
      if (next === flags) next = [...flags]
      next[i] |= SEAM
    }
    return next
  })
  return { ...mesh, edgeFlags }
}

/* ---------------- unwrap (LSCM) ---------------- */

/**
 * Unwrap the selected faces: cut along seams, flatten each piece by LSCM,
 * scale each to its true surface area, pack them. A piece LSCM cannot solve
 * (a single degenerate face) falls back to its own projection.
 */
export function unwrapSeams(mesh: MeshData, faces?: Iterable<number>, margin = 0.01): MeshData {
  const islands = seamIslands(mesh, faces)
  let out: MeshData = { ...mesh, uvs: [...mesh.uvs] }
  for (const island of islands) {
    const flat = lscm(mesh, island)
    for (const f of island) out.uvs[f] = flat.get(f) ?? mesh.faces[f].flatMap(() => [0, 0])
  }
  out = markIslandBorders(out, islands)
  return packIslands(out, islands, margin)
}

/**
 * Least-squares conformal map of one piece (Lévy et al. 2002): each triangle
 * asks that the map be a similarity on it; two points far apart are pinned;
 * the rest come from the normal equations, solved by conjugate gradients.
 *
 * The unknowns are *UV vertices*, not mesh vertices: the corners around a
 * vertex are one UV vertex only where no seam separates them, so a piece cut
 * along a seam of its own opens up flat. Returns each face's corner UVs,
 * scaled so the piece's UV area equals its surface area.
 */
export function lscm(mesh: MeshData, faces: number[]): Map<number, number[]> {
  const { cornerBase, groupOf, groups } = uvVertices(mesh, faces)
  const position = new Map<number, Vec3>()
  faces.forEach((f, k) => {
    mesh.faces[f].forEach((v, i) => {
      const g = groupOf[cornerBase[k] + i]
      if (!position.has(g)) position.set(g, [mesh.positions[v * 3], mesh.positions[v * 3 + 1], mesh.positions[v * 3 + 2]])
    })
  })
  // the triangles, over UV vertices
  const triangles: number[][] = []
  faces.forEach((f, k) => {
    const face = mesh.faces[f]
    const tris = triangulateFace(mesh, face)
    for (let t = 0; t + 2 < tris.length; t += 3) triangles.push([0, 1, 2].map((j) => groupOf[cornerBase[k] + face.indexOf(tris[t + j])]))
  })
  const n = groups
  const result = new Map<number, number[]>()
  const fill = (uv: (g: number) => UV) => faces.forEach((f, k) => result.set(f, mesh.faces[f].flatMap((_, i) => uv(groupOf[cornerBase[k] + i]))))
  if (n < 3 || !triangles.length) {
    fill(() => [0, 0])
    return result
  }
  const pos = (g: number): Vec3 => position.get(g)!
  // the two pins: the points farthest apart (approximately: farthest from the first, then from it)
  const far = (from: number) => {
    let best = from
    let bestD = -1
    for (let g = 0; g < n; g++) {
      const d = dist2(pos(g), pos(from))
      if (d > bestD) {
        best = g
        bestD = d
      }
    }
    return best
  }
  const pinA = far(0)
  const pinB = far(pinA)
  if (pinA === pinB) {
    fill(() => [0, 0])
    return result
  }
  // each triangle's coefficients: W_j = (z_{j+2} − z_{j+1}) / sqrt(2 area), in its own plane
  const rows: { cols: number[]; wr: number[]; wi: number[] }[] = []
  for (const [a, b, c] of triangles) {
    const pa = pos(a)
    const e1 = sub(pos(b), pa)
    const e2 = sub(pos(c), pa)
    const normal = cross(e1, e2)
    const area2 = Math.hypot(...normal)
    if (area2 < 1e-14) continue
    const x = scale(e1, 1 / Math.hypot(...e1))
    const y = cross(scale(normal, 1 / area2), x)
    const z: UV[] = [[0, 0], [dot(e1, x), dot(e1, y)], [dot(e2, x), dot(e2, y)]]
    const s = 1 / Math.sqrt(area2)
    const wr: number[] = []
    const wi: number[] = []
    for (let j = 0; j < 3; j++) {
      const p = z[(j + 1) % 3]
      const q = z[(j + 2) % 3]
      wr.push((q[0] - p[0]) * s)
      wi.push((q[1] - p[1]) * s)
    }
    rows.push({ cols: [a, b, c], wr, wi })
  }
  // unknowns: u, v of every UV vertex but the pins; the pins sit at (0, 0) and (1, 0)
  const pinned = new Map<number, UV>([[pinA, [0, 0]], [pinB, [1, 0]]])
  const free = new Int32Array(n).fill(-1)
  let m = 0
  for (let i = 0; i < n; i++) if (!pinned.has(i)) free[i] = m++
  // A x = rhs, two equations per triangle: Σ (wr u − wi v) = 0 and Σ (wi u + wr v) = 0
  const rhs = new Float64Array(rows.length * 2)
  rows.forEach((row, r) => {
    for (let j = 0; j < 3; j++) {
      const pin = pinned.get(row.cols[j])
      if (!pin) continue
      rhs[r * 2] -= row.wr[j] * pin[0] - row.wi[j] * pin[1]
      rhs[r * 2 + 1] -= row.wi[j] * pin[0] + row.wr[j] * pin[1]
    }
  })
  const apply = (x: Float64Array, out: Float64Array) => {
    out.fill(0)
    rows.forEach((row, r) => {
      let re = 0
      let im = 0
      for (let j = 0; j < 3; j++) {
        const k = free[row.cols[j]]
        if (k < 0) continue
        const u = x[k * 2]
        const v = x[k * 2 + 1]
        re += row.wr[j] * u - row.wi[j] * v
        im += row.wi[j] * u + row.wr[j] * v
      }
      out[r * 2] = re
      out[r * 2 + 1] = im
    })
  }
  const applyT = (y: Float64Array, out: Float64Array) => {
    out.fill(0)
    rows.forEach((row, r) => {
      const re = y[r * 2]
      const im = y[r * 2 + 1]
      for (let j = 0; j < 3; j++) {
        const k = free[row.cols[j]]
        if (k < 0) continue
        out[k * 2] += row.wr[j] * re + row.wi[j] * im
        out[k * 2 + 1] += -row.wi[j] * re + row.wr[j] * im
      }
    })
  }
  // conjugate gradients on Aᵀ A x = Aᵀ rhs
  const size = m * 2
  const x = new Float64Array(size)
  const r = new Float64Array(size)
  applyT(rhs, r)
  const p = Float64Array.from(r)
  const ap = new Float64Array(size)
  const tmp = new Float64Array(rows.length * 2)
  let rr = r.reduce((sum, value) => sum + value * value, 0)
  const tolerance = Math.max(1e-28, rr * 1e-24)
  for (let iteration = 0; iteration < Math.max(400, size * 4) && rr > tolerance; iteration++) {
    apply(p, tmp)
    applyT(tmp, ap)
    let pap = 0
    for (let i = 0; i < size; i++) pap += p[i] * ap[i]
    if (pap <= 0) break
    const alpha = rr / pap
    let next = 0
    for (let i = 0; i < size; i++) {
      x[i] += alpha * p[i]
      r[i] -= alpha * ap[i]
      next += r[i] * r[i]
    }
    const beta = next / rr
    rr = next
    for (let i = 0; i < size; i++) p[i] = r[i] + beta * p[i]
  }
  const uv = (g: number): UV => pinned.get(g) ?? [x[free[g] * 2], x[free[g] * 2 + 1]]
  // to the piece's true scale: UV area equal to surface area
  let surface = 0
  let flat = 0
  for (const [a, b, c] of triangles) {
    surface += Math.hypot(...cross(sub(pos(b), pos(a)), sub(pos(c), pos(a)))) / 2
    const [ua, ub, uc] = [uv(a), uv(b), uv(c)]
    flat += Math.abs((ub[0] - ua[0]) * (uc[1] - ua[1]) - (uc[0] - ua[0]) * (ub[1] - ua[1])) / 2
  }
  const k = flat > EPS ? Math.sqrt(surface / flat) : 1
  fill((g) => {
    const [u, v] = uv(g)
    return [u * k, v * k]
  })
  return result
}

/**
 * The UV vertices of a piece: its faces' corners, joined across each edge two
 * of its faces share unless the edge is a seam. Corner ids are face-major in
 * the order `faces` lists them.
 */
function uvVertices(mesh: MeshData, faces: number[]): { cornerBase: Int32Array; groupOf: Int32Array; groups: number } {
  const cornerBase = new Int32Array(faces.length)
  let total = 0
  faces.forEach((f, k) => {
    cornerBase[k] = total
    total += mesh.faces[f].length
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
  const starts = new Map<string, number>()
  faces.forEach((f, k) => {
    const face = mesh.faces[f]
    for (let i = 0; i < face.length; i++) starts.set(`${face[i]}>${face[(i + 1) % face.length]}`, cornerBase[k] + i)
  })
  const faceOf = (corner: number) => {
    let lo = 0
    let hi = cornerBase.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (cornerBase[mid] <= corner) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  faces.forEach((f, k) => {
    const face = mesh.faces[f]
    for (let i = 0; i < face.length; i++) {
      const a = face[i]
      const next = (i + 1) % face.length
      const b = face[next]
      if (a > b) continue
      const other = starts.get(`${b}>${a}`)
      if (other === undefined) continue
      const g = faceOf(other)
      const j = other - cornerBase[g]
      if (((mesh.edgeFlags[f]?.[i] ?? 0) | (mesh.edgeFlags[faces[g]]?.[j] ?? 0)) & SEAM) continue
      const gl = mesh.faces[faces[g]].length
      union(cornerBase[k] + i, cornerBase[g] + ((j + 1) % gl))
      union(cornerBase[k] + next, other)
    }
  })
  const groupOf = new Int32Array(total)
  const ids = new Map<number, number>()
  for (let c = 0; c < total; c++) {
    const root = find(c)
    let id = ids.get(root)
    if (id === undefined) {
      id = ids.size
      ids.set(root, id)
    }
    groupOf[c] = id
  }
  return { cornerBase, groupOf, groups: ids.size }
}

/* ---------------- maths ---------------- */

function polygonArea(mesh: MeshData, face: number[]): number {
  let total = 0
  const tris = triangulateFace(mesh, face)
  for (let t = 0; t + 2 < tris.length; t += 3) {
    const a: Vec3 = [mesh.positions[tris[t] * 3], mesh.positions[tris[t] * 3 + 1], mesh.positions[tris[t] * 3 + 2]]
    const b: Vec3 = [mesh.positions[tris[t + 1] * 3], mesh.positions[tris[t + 1] * 3 + 1], mesh.positions[tris[t + 1] * 3 + 2]]
    const c: Vec3 = [mesh.positions[tris[t + 2] * 3], mesh.positions[tris[t + 2] * 3 + 1], mesh.positions[tris[t + 2] * 3 + 2]]
    total += Math.hypot(...cross(sub(b, a), sub(c, a))) / 2
  }
  return total
}

/** Two unit vectors spanning the plane across an axis, right-handed with it (so a face seen from outside is not mirrored). */
function basis(axis: Vec3): [Vec3, Vec3] {
  const helper: Vec3 = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [0, 0, -1]
  const t = normalize(cross(helper, axis))
  const b = cross(axis, t)
  return [t, b]
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
const dist2 = (a: Vec3, b: Vec3) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
const normalize = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a)
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [1, 0, 0]
}
