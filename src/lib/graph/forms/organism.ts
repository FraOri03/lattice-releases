import { fbm, hashSeed, random } from './seed'
import type { FormInput, FormLayout, FormMark, Vec3 } from './types'

/**
 * Organism: the project as one body.
 *
 * After Variable's "data core" for GSK: spheres of influence around control
 * points move and colour the beads of a surface. Here a control point is an
 * item. Items of one territory settle on one region of the sphere, linked
 * items pull towards each other along the surface, and each opens a crater as
 * wide as its links are many. The grey matter between craters is texture and
 * stands for nothing, which the legend says.
 */

const GOLDEN = Math.PI * (3 - Math.sqrt(5))
export const ORGANISM_RADIUS = 100

function fibonacci(i: number, n: number): [number, number, number] {
  const y = n === 1 ? 0.35 : 1 - ((i + 0.5) / n) * 2
  const r = Math.sqrt(Math.max(0, 1 - y * y))
  return [Math.cos(i * GOLDEN) * r, y, Math.sin(i * GOLDEN) * r]
}

function normalize(p: [number, number, number]): void {
  const l = Math.hypot(p[0], p[1], p[2]) || 1
  p[0] /= l
  p[1] /= l
  p[2] /= l
}

/** How far a crater reaches, in radians on the unit sphere. */
export function craterReach(degree: number, count: number): number {
  const room = Math.min(0.34, 1.5 / Math.sqrt(Math.max(1, count)))
  return room * (0.6 + 0.4 * Math.min(1, Math.log2(1 + degree) / 4))
}

export function organismLayout(input: FormInput): FormLayout {
  const { nodes, edges, seed, groupOf } = input
  const rng = random(hashSeed(seed))
  const groups = new Map<string, number[]>()
  nodes.forEach((n, i) => {
    const g = groupOf(n)
    const list = groups.get(g)
    if (list) list.push(i)
    else groups.set(g, [i])
  })
  // largest first, then by name: the order is the data's, not insertion's
  const ordered = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))
  const p: [number, number, number][] = nodes.map(() => [0, 0, 1])
  const home: [number, number, number][] = nodes.map(() => [0, 0, 1])
  ordered.forEach(([, members], gi) => {
    const centre = fibonacci(gi, ordered.length)
    const spread = 1.5 * Math.sqrt(members.length / nodes.length)
    for (const i of members) {
      home[i] = centre
      p[i] = [centre[0] + (rng() - 0.5) * spread, centre[1] + (rng() - 0.5) * spread, centre[2] + (rng() - 0.5) * spread]
      normalize(p[i])
    }
  })

  const index = new Map(nodes.map((n, i) => [n.id, i]))
  const links = edges.flatMap((e) => {
    const a = index.get(e.source)
    const b = index.get(e.target)
    return a === undefined || b === undefined || a === b ? [] : [[a, b] as const]
  })
  const n = nodes.length
  const iterations = n < 2 ? 0 : Math.round(Math.min(160, Math.max(12, 4e7 / (n * n))))
  const apart = 3.4 / Math.sqrt(n)
  const push: [number, number, number][] = nodes.map(() => [0, 0, 0])
  for (let step = 0; step < iterations; step++) {
    const heat = 1 - step / iterations
    for (const f of push) f[0] = f[1] = f[2] = 0
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = p[i][0] - p[j][0]
        const dy = p[i][1] - p[j][1]
        const dz = p[i][2] - p[j][2]
        const d = Math.hypot(dx, dy, dz)
        if (d > apart) continue
        if (d < 1e-6) dx = 1e-3 * (i - j)
        const k = ((apart - d) / Math.max(d, 1e-3)) * 0.5
        push[i][0] += dx * k
        push[i][1] += dy * k
        push[i][2] += dz * k
        push[j][0] -= dx * k
        push[j][1] -= dy * k
        push[j][2] -= dz * k
      }
    }
    for (const [a, b] of links) {
      for (let c = 0; c < 3; c++) {
        const pull = (p[b][c] - p[a][c]) * 0.02 * heat
        push[a][c] += pull
        push[b][c] -= pull
      }
    }
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) p[i][c] += push[i][c] * 0.6 + (home[i][c] - p[i][c]) * 0.008 * heat
      normalize(p[i])
    }
  }

  const shape = organismShape(seed)
  const positions = new Map<string, Vec3>()
  nodes.forEach((node, i) => {
    const r = shape(p[i][0], p[i][1], p[i][2]) + 3
    positions.set(node.id, [p[i][0] * r, p[i][1] * r, p[i][2] * r])
  })
  const marks: FormMark[] = ordered.map(([id, members]) => {
    const c: [number, number, number] = [0, 0, 0]
    for (const i of members) for (let k = 0; k < 3; k++) c[k] += p[i][k]
    normalize(c)
    return { id, at: [c[0] * 132, c[1] * 132, c[2] * 132] }
  })
  return { positions, marks, radius: 138 }
}

/** The body's radius in a direction: a sphere folded by the seed's own noise. */
export function organismShape(seed: string): (x: number, y: number, z: number) => number {
  const s = hashSeed(seed)
  return (x, y, z) => {
    const broad = fbm(x * 1.3 + 5, y * 1.3 + 5, z * 1.3 + 5, s)
    const folds = Math.abs(fbm(x * 3.4 + 9, y * 3.4 + 9, z * 3.4 + 9, s + 5) - 0.5)
    return ORGANISM_RADIUS * (0.8 + broad * 0.34 - Math.max(0, 0.06 - folds) * 1.5)
  }
}

/** Fine grain while each bead has few craters to be measured against, coarser as they crowd. */
export const nodesBudget = (nodes: number): number => Math.round(Math.max(26_000, Math.min(52_000, 60_000 - nodes * 40)))

export interface Beads {
  readonly count: number
  /** xyz per bead */
  readonly position: Float32Array
  /** Index of the item whose crater the bead is in, or -1 for bare matter. */
  readonly owner: Int32Array
  /** 0 at a crater's edge, 1 at its centre; 0 on bare matter. */
  readonly pull: Float32Array
  readonly size: Float32Array
  /** 0–1: how deep in a fold the bead sits, for its shade. */
  readonly depth: Float32Array
}

/**
 * The beads of the surface, each given to the item whose crater holds it.
 *
 * Where a crater's rim is, beads stand up and grow; inside, they sink towards
 * the item. Bare matter thins out in the noise's low places, so the body opens
 * and the glow inside shows.
 */
export function organismBeads(input: FormInput, layout: FormLayout, count = nodesBudget(input.nodes.length)): Beads {
  const { nodes, seed } = input
  const s = hashSeed(seed)
  const rng = random(s ^ 0x9e3779b9)
  const shape = organismShape(seed)
  const centres = nodes.map((n) => {
    const p = layout.positions.get(n.id) ?? [0, 0, 1]
    const l = Math.hypot(p[0], p[1], p[2]) || 1
    return [p[0] / l, p[1] / l, p[2] / l, craterReach(n.degree ?? 0, nodes.length)] as const
  })
  const position = new Float32Array(count * 3)
  const owner = new Int32Array(count)
  const pull = new Float32Array(count)
  const size = new Float32Array(count)
  const depth = new Float32Array(count)
  const grain = Math.sqrt(30_000 / count)
  let kept = 0
  for (let i = 0; i < count; i++) {
    const d = fibonacci(i, count)
    d[0] += (rng() - 0.5) * 0.012
    d[1] += (rng() - 0.5) * 0.012
    d[2] += (rng() - 0.5) * 0.012
    normalize(d)
    let best = -1
    let near = 0
    for (let c = 0; c < centres.length; c++) {
      const [cx, cy, cz, reach] = centres[c]
      const dot = d[0] * cx + d[1] * cy + d[2] * cz
      if (dot < 1 - reach) continue
      // the edge wanders with the noise, so a crater is grown rather than stamped
      const wobble = 1 + (fbm(d[0] * 7, d[1] * 7, d[2] * 7, s + 99) - 0.5) * 0.7
      const t = 1 - Math.acos(Math.min(1, dot)) / (reach * wobble)
      if (t > near) {
        near = t
        best = c
      }
    }
    const hole = fbm(d[0] * 2.6 + 3, d[1] * 2.6 + 3, d[2] * 2.6 + 3, s + 211)
    if (best < 0 && hole < 0.4) continue
    const rim = best < 0 ? 0 : Math.exp(-(((near - 0.12) / 0.12) ** 2))
    const bowl = best < 0 ? 0 : near * near
    const r = shape(d[0], d[1], d[2]) + rim * 5 - bowl * 7 + (best < 0 ? (rng() - 0.5) * 3 : 0)
    position[kept * 3] = d[0] * r
    position[kept * 3 + 1] = d[1] * r
    position[kept * 3 + 2] = d[2] * r
    owner[kept] = best
    pull[kept] = near
    // the finer the grain, the smaller each one; now and then a pearl, as in anything grown
    const pearl = rng() > 0.988 ? 0.95 : 0
    size[kept] = (best < 0 ? 0.72 + rng() * 0.5 + pearl : 0.62 + rim * 0.95 + rng() * 0.25) * grain
    // a crater is never lost in a fold: it is what the reader came to see
    depth[kept] = Math.max(best < 0 ? 0 : 0.62, Math.min(1, (hole - 0.36) * 3.2)) * (1 - bowl * 0.3)
    kept++
  }
  return {
    count: kept,
    position: position.slice(0, kept * 3),
    owner: owner.slice(0, kept),
    pull: pull.slice(0, kept),
    size: size.slice(0, kept),
    depth: depth.slice(0, kept),
  }
}
