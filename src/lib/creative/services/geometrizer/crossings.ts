import type { VectorPath } from '../construction/items.js'
import { bezier } from './outline.js'

/**
 * Which outlines cross which, themselves included, as `a b` pairs of their
 * places in the list. A counter that leaves its letter, or a stroke whose two
 * sides change places, shows here and nowhere else.
 */
export function crossings(paths: readonly VectorPath[]): Set<string> {
  const segs: [number, number, number, number, number, number][] = []
  let l = Infinity
  let r = -Infinity
  let b = Infinity
  let t = -Infinity
  paths.forEach((p, which) => {
    const n = p.points.length
    let order = 0
    for (let i = 0; i < (p.closed ? n : n - 1); i++) {
      const a = p.points[i]
      const c = p.points[(i + 1) % n]
      const straight = a.right[0] === a.anchor[0] && a.right[1] === a.anchor[1] && c.left[0] === c.anchor[0] && c.left[1] === c.anchor[1]
      const k = straight ? 1 : 10
      let from = a.anchor
      for (let j = 1; j <= k; j++) {
        const to = j === k ? c.anchor : bezier(a.anchor, a.right, c.left, c.anchor, j / k)
        if (to[0] !== from[0] || to[1] !== from[1]) segs.push([from[0], from[1], to[0], to[1], which, order++])
        l = Math.min(l, from[0])
        r = Math.max(r, from[0])
        b = Math.min(b, from[1])
        t = Math.max(t, from[1])
        from = to
      }
    }
  })
  const out = new Set<string>()
  const cell = Math.max(r - l, t - b) / 48
  if (!(cell > 0)) return out
  const cells = new Map<number, number[]>()
  segs.forEach((s, id) => {
    const at = (v: number, from: number) => Math.floor((v - from) / cell)
    for (let x = at(Math.min(s[0], s[2]), l); x <= at(Math.max(s[0], s[2]), l); x++) {
      for (let y = at(Math.min(s[1], s[3]), b); y <= at(Math.max(s[1], s[3]), b); y++) {
        const key = x * 64 + y
        const list = cells.get(key)
        if (!list) {
          cells.set(key, [id])
          continue
        }
        for (const other of list) {
          const o = segs[other]
          const pair = `${Math.min(o[4], s[4])} ${Math.max(o[4], s[4])}`
          // steps next to each other share an end and do not cross
          if (out.has(pair) || (o[4] === s[4] && Math.abs(o[5] - s[5]) <= 1)) continue
          if (meet(s, o)) out.add(pair)
        }
        list.push(id)
      }
    }
  })
  return out
}

/** Whether two steps pass through each other; touching at an end is not passing through. */
function meet(a: readonly number[], b: readonly number[]): boolean {
  const side = (px: number, py: number, s: readonly number[]) => (s[2] - s[0]) * (py - s[1]) - (s[3] - s[1]) * (px - s[0])
  const hair = 1e-6 * (Math.hypot(a[2] - a[0], a[3] - a[1]) * Math.hypot(b[2] - b[0], b[3] - b[1]))
  const [p, q] = [side(a[0], a[1], b), side(a[2], a[3], b)]
  const [u, v] = [side(b[0], b[1], a), side(b[2], b[3], a)]
  return Math.min(Math.abs(p), Math.abs(q), Math.abs(u), Math.abs(v)) > hair && p > 0 !== q > 0 && u > 0 !== v > 0
}
