import type { Pt } from '../construction/geom.js'
import type { Outline } from './outline.js'
import { applyIso, movePrim, normalOf, wrap, type ArcPrim, type Iso, type Prim } from './primitives.js'

/**
 * Lines and arcs brought as near to the outline they were read from as some
 * rules allow, and the rules kept exactly.
 *
 * Each primitive has a few numbers: a line its angle and its distance from
 * the origin, an arc its centre and its radius. The distance of the
 * outline's points from them is made least, by Gauss–Newton, among the
 * numbers that satisfy every rule: two primitives touch, one has this radius
 * or this angle, one passes through this point. A rule is an equation that
 * holds to the last digit, never a pull towards something.
 *
 * Every primitive's own points say where it wants to be independently of the
 * others, so the large matrix falls apart into small blocks and what is left
 * to solve has one row per rule.
 */
export type Rule =
  /** `a` passes into `b` without a corner; `move`: into `b`'s image. */
  | { kind: 'touch'; a: number; b: number; move?: Iso }
  /** One number of a primitive is this. */
  | { kind: 'fix'; of: number; what: 'phi' | 'd' | 'cx' | 'cy' | 'r'; to: number }
  /** An arc's centre is on the line `n·p = d`. */
  | { kind: 'centred'; of: number; n: Pt; d: number }
  /** A primitive passes through this point. */
  | { kind: 'through'; of: number; at: Pt }

const SLOT = { phi: 0, d: 1, cx: 0, cy: 1, r: 2 } as const

interface Row {
  /** `primitive * 3 + slot` and its coefficient. */
  at: number[]
  k: number[]
  /** What the rule is off by. */
  miss: number
}

function rowOf(rule: Exclude<Rule, { kind: 'fix' }>, prims: readonly Prim[]): Row | null {
  if (rule.kind === 'centred') {
    const p = prims[rule.of] as ArcPrim
    return { at: [rule.of * 3, rule.of * 3 + 1], k: [rule.n[0], rule.n[1]], miss: rule.n[0] * p.cx + rule.n[1] * p.cy - rule.d }
  }
  if (rule.kind === 'through') {
    const p = prims[rule.of]
    const [x, y] = rule.at
    if (p.kind === 'line') return { at: [rule.of * 3, rule.of * 3 + 1], k: [-(Math.cos(p.phi) * x + Math.sin(p.phi) * y), -1], miss: -Math.sin(p.phi) * x + Math.cos(p.phi) * y - p.d }
    const l = Math.hypot(x - p.cx, y - p.cy)
    if (l < 1e-9) return null
    return { at: [rule.of * 3, rule.of * 3 + 1, rule.of * 3 + 2], k: [(p.cx - x) / l, (p.cy - y) / l, -1], miss: l - p.r }
  }
  const a = prims[rule.a]
  const b = rule.move ? movePrim(rule.move, prims[rule.b]) : prims[rule.b]
  // a change of `b` as it is, from a change of its image
  const pull = (gx: number, gy: number): Pt => {
    if (!rule.move) return [gx, gy]
    const o = applyIso(rule.move, 0, 0)
    const ex = applyIso(rule.move, 1, 0)
    const ey = applyIso(rule.move, 0, 1)
    return [gx * (ex[0] - o[0]) + gy * (ex[1] - o[1]), gx * (ey[0] - o[0]) + gy * (ey[1] - o[1])]
  }
  if (a.kind === 'line' && b.kind === 'line') return null
  if (a.kind === 'arc' && b.kind === 'arc') {
    const dx = a.cx - b.cx
    const dy = a.cy - b.cy
    const l = Math.hypot(dx, dy)
    const reach = a.s * a.r - b.s * b.r
    if (l < 1e-9 || Math.abs(reach) < 1e-9) return null
    const sign = reach > 0 ? 1 : -1
    const [gx, gy] = pull(-dx / l, -dy / l)
    return { at: [rule.a * 3, rule.a * 3 + 1, rule.a * 3 + 2, rule.b * 3, rule.b * 3 + 1, rule.b * 3 + 2], k: [dx / l, dy / l, -sign * a.s, gx, gy, sign * b.s], miss: l - Math.abs(reach) }
  }
  const lineFirst = a.kind === 'line'
  const line = (lineFirst ? a : b) as Extract<Prim, { kind: 'line' }>
  const arc = (lineFirst ? b : a) as ArcPrim
  const n = normalOf(line.phi)
  const miss = n[0] * arc.cx + n[1] * arc.cy - line.d - arc.r * arc.s
  let phi = -(Math.cos(line.phi) * arc.cx + Math.sin(line.phi) * arc.cy)
  let centre: Pt = [n[0], n[1]]
  if (rule.move) {
    if (lineFirst) centre = pull(n[0], n[1])
    else {
      // the image's distance changes with its angle where the move shifts it
      phi += Math.cos(line.phi) * rule.move.tx + Math.sin(line.phi) * rule.move.ty
      if (rule.move.mirror) phi = -phi
    }
  }
  const li = (lineFirst ? rule.a : rule.b) * 3
  const ai = (lineFirst ? rule.b : rule.a) * 3
  return { at: [li, li + 1, ai, ai + 1, ai + 2], k: [phi, -1, centre[0], centre[1], -arc.s], miss }
}

/** What a rule is off by, where the primitives are. */
export function missOf(rule: Rule, prims: readonly Prim[]): number {
  if (rule.kind !== 'fix') return Math.abs(rowOf(rule, prims)?.miss ?? Infinity)
  const v = (prims[rule.of] as unknown as Record<string, number>)[rule.what]
  return Math.abs(rule.what === 'phi' ? wrap(v - rule.to) : v - rule.to)
}

export interface Spans {
  outline: Outline
  /** The first and the last point of each primitive. */
  from: number[]
  to: number[]
}

const DONE = 1e-11

/** The primitives nearest to their points that keep every rule; null when the rules cannot all be kept. */
export function solve(start: readonly Prim[], spans: Spans, rules: readonly Rule[]): Prim[] | null {
  const prims = start.map((p) => ({ ...p }))
  const n = prims.length
  const fixed = new Float64Array(n * 3).fill(NaN)
  const rows: Exclude<Rule, { kind: 'fix' }>[] = []
  for (const r of rules) {
    if (r.kind !== 'fix') {
      rows.push(r)
      continue
    }
    const i = r.of * 3 + SLOT[r.what]
    if (!Number.isNaN(fixed[i]) && Math.abs(r.what === 'phi' ? wrap(fixed[i] - r.to) : fixed[i] - r.to) > 1e-9) return null
    if (Number.isNaN(fixed[i])) fixed[i] = r.to
  }
  const m = rows.length
  const { outline: o } = spans
  const H = new Float64Array(n * 9)
  const inv = new Float64Array(n * 9)
  const g = new Float64Array(n * 3)
  for (let round = 0; round < 40; round++) {
    H.fill(0)
    inv.fill(0)
    g.fill(0)
    const step = new Float64Array(n * 3)
    for (let k = 0; k < n; k++) {
      const p = prims[k]
      const h = k * 9
      const size = p.kind === 'line' ? 2 : 3
      for (let i = spans.from[k]; i <= spans.to[k]; i++) {
        const w = o.w[i] + 1e-6
        let e: number
        let j0: number
        let j1: number
        if (p.kind === 'line') {
          const c = Math.cos(p.phi)
          const s = Math.sin(p.phi)
          e = -s * o.x[i] + c * o.y[i] - p.d
          j0 = -(c * o.x[i] + s * o.y[i])
          j1 = -1
        } else {
          const dx = o.x[i] - p.cx
          const dy = o.y[i] - p.cy
          const l = Math.hypot(dx, dy) || 1e-9
          e = l - p.r
          j0 = -dx / l
          j1 = -dy / l
          H[h + 2] -= w * j0
          H[h + 5] -= w * j1
          H[h + 8] += w
          g[k * 3 + 2] -= w * e
        }
        H[h] += w * j0 * j0
        H[h + 1] += w * j0 * j1
        H[h + 4] += w * j1 * j1
        g[k * 3] += w * e * j0
        g[k * 3 + 1] += w * e * j1
      }
      const damp = 1e-9 + 1e-7 * (H[h] + H[h + 4] + H[h + 8])
      H[h] += damp
      H[h + 4] += damp
      H[h + 8] += damp
      H[h + 3] = H[h + 1]
      H[h + 6] = H[h + 2]
      H[h + 7] = H[h + 5]
      // a fixed number goes where it has to at once, and the others answer to that
      const free: number[] = []
      for (let s = 0; s < size; s++) {
        const to = fixed[k * 3 + s]
        if (Number.isNaN(to)) free.push(s)
        else {
          const now = p.kind === 'line' ? (s === 0 ? p.phi : p.d) : s === 0 ? p.cx : s === 1 ? p.cy : p.r
          step[k * 3 + s] = p.kind === 'line' && s === 0 ? wrap(to - now) : to - now
        }
      }
      for (const s of free) for (let t = 0; t < size; t++) if (!free.includes(t)) g[k * 3 + s] += H[h + s * 3 + t] * step[k * 3 + t]
      invertBlock(H, inv, h, free)
    }

    let worst = 0
    let lambda: Float64Array | null = null
    const A: Row[] = []
    if (m) {
      for (const r of rows) {
        const row = rowOf(r, prims)
        if (!row) return null
        A.push(row)
        if (Math.abs(row.miss) > worst) worst = Math.abs(row.miss)
      }
      // per row: the inverse block times its coefficients, over the free numbers only
      const HA = A.map((row) => {
        const out = new Map<number, number>()
        row.at.forEach((v, q) => {
          const k = Math.floor(v / 3)
          const s = v % 3
          for (let t = 0; t < 3; t++) {
            const add = inv[k * 9 + t * 3 + s] * row.k[q]
            if (add) out.set(k * 3 + t, (out.get(k * 3 + t) ?? 0) + add)
          }
        })
        return out
      })
      const S = Array.from({ length: m }, () => new Float64Array(m))
      const b = new Float64Array(m)
      for (let r = 0; r < m; r++) {
        let sum = A[r].miss
        A[r].at.forEach((v, q) => {
          sum += A[r].k[q] * step[v]
          const k = Math.floor(v / 3)
          for (let t = 0; t < 3; t++) sum -= A[r].k[q] * inv[k * 9 + (v % 3) * 3 + t] * g[k * 3 + t]
        })
        b[r] = sum
        for (let c = 0; c <= r; c++) {
          let d = 0
          A[r].at.forEach((v, q) => {
            d += A[r].k[q] * (HA[c].get(v) ?? 0)
          })
          S[r][c] = d
        }
      }
      lambda = solveRows(S, b)
      A.forEach((row, r) => {
        void row
        for (const [v, k] of HA[r]) step[v] -= k * lambda![r]
      })
    }
    let moved = 0
    for (let k = 0; k < n; k++) {
      for (let s = 0; s < 3; s++) {
        if (Number.isNaN(fixed[k * 3 + s])) for (let t = 0; t < 3; t++) step[k * 3 + s] -= inv[k * 9 + s * 3 + t] * g[k * 3 + t]
        if (Math.abs(step[k * 3 + s]) > moved) moved = Math.abs(step[k * 3 + s])
      }
    }
    if (!Number.isFinite(moved)) return null
    const ease = moved > 0.25 ? 0.25 / moved : 1
    for (let k = 0; k < n; k++) {
      const p = prims[k]
      if (p.kind === 'line') {
        p.phi = wrap(p.phi + step[k * 3] * ease)
        p.d += step[k * 3 + 1] * ease
      } else {
        p.cx += step[k * 3] * ease
        p.cy += step[k * 3 + 1] * ease
        p.r += step[k * 3 + 2] * ease
        if (!(p.r > 1e-6)) return null
      }
    }
    if (ease === 1 && moved < DONE) break
    // the rules hold and what is left is which of many equal answers: near enough
    if (ease === 1 && round > 8 && worst < DONE && moved < 1e-7) break
  }
  for (const r of rules) if (missOf(r, prims) > 1e-8) return null
  // the last digit, where a fixed number is what it was asked to be
  for (const r of rules) if (r.kind === 'fix') (prims[r.of] as unknown as Record<string, number>)[r.what] = r.what === 'phi' ? wrap(r.to) : r.to
  return prims
}

function invertBlock(H: Float64Array, out: Float64Array, h: number, free: readonly number[]): void {
  const n = free.length
  if (n === 1) out[h + free[0] * 4] = 1 / H[h + free[0] * 4]
  else if (n === 2) {
    const [a, b] = free
    const p = H[h + a * 4]
    const q = H[h + a * 3 + b]
    const r = H[h + b * 4]
    const det = p * r - q * q
    out[h + a * 4] = r / det
    out[h + b * 4] = p / det
    out[h + a * 3 + b] = out[h + b * 3 + a] = -q / det
  } else if (n === 3) {
    const [a, b, c, , e, f] = H.subarray(h, h + 9)
    const i = H[h + 8]
    const A = e * i - f * f
    const B = c * f - b * i
    const C = b * f - c * e
    const det = a * A + b * B + c * C
    out[h] = A / det
    out[h + 1] = out[h + 3] = B / det
    out[h + 2] = out[h + 6] = C / det
    out[h + 4] = (a * i - c * c) / det
    out[h + 5] = out[h + 7] = (b * c - a * f) / det
    out[h + 8] = (a * e - b * b) / det
  }
}

/**
 * `S λ = b` by Cholesky, a row that says what the others already do left out:
 * rules often agree with each other, and agreeing is not an error. Rules that
 * contradict each other leave something unsatisfied, which is found at the end.
 */
function solveRows(S: Float64Array[], b: Float64Array): Float64Array {
  const n = b.length
  const L = S
  const gone = new Uint8Array(n)
  const y = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const was = S[i][i]
    for (let j = 0; j <= i; j++) {
      if (gone[j]) {
        L[i][j] = 0
        continue
      }
      let s = S[i][j]
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k]
      if (i === j) {
        if (!(s > was * 1e-10) || !(s > 1e-20)) {
          gone[i] = 1
          L[i][i] = 1
        } else L[i][i] = Math.sqrt(s)
      } else L[i][j] = s / L[j][j]
    }
    if (gone[i]) continue
    let s = b[i]
    for (let k = 0; k < i; k++) s -= L[i][k] * y[k]
    y[i] = s / L[i][i]
  }
  const x = new Float64Array(n)
  for (let i = n - 1; i >= 0; i--) {
    if (gone[i]) continue
    let s = y[i]
    for (let k = i + 1; k < n; k++) if (!gone[k]) s -= L[k][i] * x[k]
    x[i] = s / L[i][i]
  }
  return x
}
