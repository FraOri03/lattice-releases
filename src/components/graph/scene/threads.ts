import type { LatticeGraphEdge } from '@/lib/graph/graphTypes'
import type { Vec3 } from '@/lib/graph/forms/types'
import { hashSeed, random } from '@/lib/graph/forms/seed'

/** The path one link takes through a form, sampled. Shared by drawing and by hit testing. */
export type ThreadPath = (a: Vec3, b: Vec3, t: number) => [number, number, number]

/** Over the surface: along the great circle, lifted in the middle by how far it goes. */
export const surfacePath: ThreadPath = (a, b, t) => {
  const la = Math.hypot(...a) || 1
  const lb = Math.hypot(...b) || 1
  const ua = [a[0] / la, a[1] / la, a[2] / la]
  let ub = [b[0] / lb, b[1] / lb, b[2] / lb]
  let dot = Math.max(-1, Math.min(1, ua[0] * ub[0] + ua[1] * ub[1] + ua[2] * ub[2]))
  if (dot < -0.995) {
    // opposite points have no one great circle: lean the far end to choose it
    ub = [ub[0] + 0.12, ub[1] + 0.09, ub[2] - 0.1]
    const l = Math.hypot(ub[0], ub[1], ub[2])
    ub = ub.map((c) => c / l)
    dot = Math.max(-1, Math.min(1, ua[0] * ub[0] + ua[1] * ub[1] + ua[2] * ub[2]))
  }
  const angle = Math.acos(dot)
  const s = Math.sin(angle)
  const wa = s < 1e-4 ? 1 - t : Math.sin((1 - t) * angle) / s
  const wb = s < 1e-4 ? t : Math.sin(t * angle) / s
  const r = la + (lb - la) * t + Math.sin(Math.PI * t) * (6 + 13 * (angle / Math.PI))
  return [(ua[0] * wa + ub[0] * wb) * r, (ua[1] * wa + ub[1] * wb) * r, (ua[2] * wa + ub[2] * wb) * r]
}

const arc =
  (lift: number, base: number): ThreadPath =>
  (a, b, t) => {
    const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
    const up = 4 * t * (1 - t) * (base + d * lift)
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + up, a[2] + (b[2] - a[2]) * t]
  }

export const spacePath = arc(0.12, 0)
export const archPath = arc(0.22, 5)

export interface ThreadGeometry {
  position: Float32Array
  tangent: Float32Array
  side: Float32Array
  along: Float32Array
  phase: Float32Array
  /** Which edge (by index) each vertex belongs to. */
  edge: Int32Array
  index: Uint32Array
}

/** How many strands a link is spun from: fewer as links crowd. */
export const strandsFor = (edges: number): number => (edges <= 160 ? 6 : edges <= 500 ? 4 : edges <= 1500 ? 2 : 1)

export function threadGeometry(
  edges: readonly LatticeGraphEdge[],
  positions: ReadonlyMap<string, Vec3>,
  path: ThreadPath,
  opts: { strands: number; loose: number; segments?: number },
): ThreadGeometry {
  const segments = opts.segments ?? 26
  const drawn = edges
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.source !== e.target && positions.has(e.source) && positions.has(e.target))
  const perStrand = (segments + 1) * 2
  const total = drawn.length * opts.strands * perStrand
  const position = new Float32Array(total * 3)
  const tangent = new Float32Array(total * 3)
  const side = new Float32Array(total)
  const along = new Float32Array(total)
  const phase = new Float32Array(total)
  const edge = new Int32Array(total)
  const index = new Uint32Array(drawn.length * opts.strands * segments * 6)
  let v = 0
  let k = 0
  for (const { e, i } of drawn) {
    const a = positions.get(e.source)!
    const b = positions.get(e.target)!
    const rng = random(hashSeed(e.id))
    const start = rng()
    for (let s = 0; s < opts.strands; s++) {
      const off = [rng() - 0.5, rng() - 0.5, rng() - 0.5].map((c) => c * 2 * opts.loose)
      const sway = rng() * Math.PI * 2
      const at = (t: number): [number, number, number] => {
        const p = path(a, b, t)
        const env = Math.sin(Math.PI * t) * (0.7 + 0.3 * Math.sin(t * 7 + sway))
        return [p[0] + off[0] * env, p[1] + off[1] * env, p[2] + off[2] * env]
      }
      const base = v
      for (let j = 0; j <= segments; j++) {
        const t = j / segments
        const p = at(t)
        const before = at(Math.max(0, t - 0.01))
        const after = at(Math.min(1, t + 0.01))
        for (const sign of [-1, 1]) {
          position.set(p, v * 3)
          tangent.set([after[0] - before[0], after[1] - before[1], after[2] - before[2]], v * 3)
          side[v] = sign
          along[v] = t
          phase[v] = start + s * 0.07
          edge[v] = i
          v++
        }
        if (j < segments) {
          const o = base + j * 2
          index.set([o, o + 1, o + 2, o + 1, o + 3, o + 2], k)
          k += 6
        }
      }
    }
  }
  return { position, tangent, side, along, phase, edge, index }
}
