import { hashSeed, random } from './seed'
import type { FormInput, FormLayout, FormMark, Vec3 } from './types'

/**
 * Galaxy: every item a star, linked items close together, in three dimensions.
 *
 * A force layout with the third axis the map does not have, so clusters that
 * overlap on paper come apart. Territories only nudge: what decides where a
 * star sits is what it is linked to.
 */
export function galaxyLayout(input: FormInput): FormLayout {
  const { nodes, edges, seed, groupOf } = input
  const n = nodes.length
  const rng = random(hashSeed(seed))
  const groups = [...new Set(nodes.map(groupOf))].sort()
  const homes = new Map(
    groups.map((g, i) => {
      const a = (i / Math.max(1, groups.length)) * Math.PI * 2
      return [g, [Math.cos(a) * 60, (i % 2 ? 1 : -1) * 14, Math.sin(a) * 60] as const]
    }),
  )
  const p = nodes.map((node) => {
    const h = homes.get(groupOf(node))!
    return [h[0] + (rng() - 0.5) * 60, h[1] + (rng() - 0.5) * 50, h[2] + (rng() - 0.5) * 60] as [number, number, number]
  })
  const index = new Map(nodes.map((node, i) => [node.id, i]))
  const links = edges.flatMap((e) => {
    const a = index.get(e.source)
    const b = index.get(e.target)
    return a === undefined || b === undefined || a === b ? [] : [[a, b] as const]
  })
  const k = 150 / Math.cbrt(Math.max(1, n))
  const iterations = n < 2 ? 0 : Math.round(Math.min(220, Math.max(14, 5e7 / (n * n))))
  const v = nodes.map(() => [0, 0, 0] as [number, number, number])
  for (let step = 0; step < iterations; step++) {
    const limit = 14 * (1 - step / iterations) + 0.2
    for (const f of v) f[0] = f[1] = f[2] = 0
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dx = p[i][0] - p[j][0]
        const dy = p[i][1] - p[j][1]
        const dz = p[i][2] - p[j][2]
        const d2 = dx * dx + dy * dy + dz * dz + 0.5
        const f = Math.min(4, (k * k) / d2)
        v[i][0] += dx * f * 0.25
        v[i][1] += dy * f * 0.25
        v[i][2] += dz * f * 0.25
        v[j][0] -= dx * f * 0.25
        v[j][1] -= dy * f * 0.25
        v[j][2] -= dz * f * 0.25
      }
    }
    for (const [a, b] of links) {
      const d = Math.hypot(p[a][0] - p[b][0], p[a][1] - p[b][1], p[a][2] - p[b][2])
      const f = Math.min(1, d / (k * 6)) * 0.35
      for (let c = 0; c < 3; c++) {
        const pull = (p[b][c] - p[a][c]) * f
        v[a][c] += pull
        v[b][c] -= pull
      }
    }
    for (let i = 0; i < n; i++) {
      const h = homes.get(groupOf(nodes[i]))!
      for (let c = 0; c < 3; c++) {
        // towards home, and the plane pulls harder: a disc, not a ball
        v[i][c] += (h[c] * 0.4 - p[i][c]) * (c === 1 ? 0.07 : 0.03)
      }
      const l = Math.hypot(v[i][0], v[i][1], v[i][2]) || 1
      const m = Math.min(l, limit) / l
      for (let c = 0; c < 3; c++) p[i][c] += v[i][c] * m
    }
  }
  // centred on its middle and scaled to one size, whatever the count
  const mid = [0, 0, 0]
  for (const q of p) for (let c = 0; c < 3; c++) mid[c] += q[c] / Math.max(1, n)
  for (const q of p) for (let c = 0; c < 3; c++) q[c] -= mid[c]
  // items with no links drift far out: they are drawn in, or they would decide
  // the size of the picture and leave everything linked a knot in its middle
  const reach = p.map((q) => Math.hypot(q[0], q[1], q[2]))
  const edge = [...reach].sort((a, b) => a - b)[Math.floor(n * 0.8)] ?? 1
  let far = 1
  p.forEach((q, i) => {
    const r = reach[i] > edge ? edge + (reach[i] - edge) * 0.3 : reach[i]
    if (reach[i] > 0) for (let c = 0; c < 3; c++) q[c] *= r / reach[i]
    far = Math.max(far, r)
  })
  const scale = n < 2 ? 1 : 120 / far
  const positions = new Map<string, Vec3>(nodes.map((node, i) => [node.id, [p[i][0] * scale, p[i][1] * scale, p[i][2] * scale]]))
  const marks: FormMark[] = groups.map((id) => {
    const members = nodes.filter((node) => groupOf(node) === id)
    const c = [0, 0, 0]
    let top = -Infinity
    for (const m of members) {
      const q = positions.get(m.id)!
      for (let i = 0; i < 3; i++) c[i] += q[i] / members.length
      top = Math.max(top, q[1])
    }
    return { id, at: [c[0], top + 14, c[2]] }
  })
  return { positions, marks, radius: 132 }
}
