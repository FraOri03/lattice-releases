import type { Pt } from '../construction/geom.js'
import { gridOver, told, type Evidence, type Module, type Told } from './module.js'
import { normalOf, type Prim } from './primitives.js'
import { layOut, type Whole } from './work.js'

/**
 * The module as the system a mark is built with, not a grid laid over it.
 *
 * A module is the unit of everything: how thick a stroke is, how wide the gap
 * beside it, a radius, how far one side is from another. So it is chosen by
 * how much of the mark it can build in whole modules without changing what
 * the mark is, and measured the same way on what comes out. A fine grid builds
 * anything and says little, which counts against it.
 */

/** Squares over the larger side of a mark laid out in modules: fewer is no system, more cannot be counted. */
const FEWEST = 7.2
const LARGEST = 32
/** How much of what a module would catch by chance is held against it. */
const CHANCE = 0.4
const BEGINNINGS = 10

/** How much of a grid's system is in some numbers: one for a whole module, half for a half. */
function built(list: readonly Told[], size: number, phase: number, reach: number): number {
  let s = 0
  for (const e of list) {
    const q = (e.v - phase) / size
    const whole = Math.abs(q - Math.round(q)) * size
    const half = Math.abs(q * 2 - Math.round(q * 2)) * (size / 2)
    if (whole <= reach) s += e.w * (1 - 0.25 * (whole / reach))
    else if (half <= reach) s += e.w * (0.5 - 0.125 * (half / reach))
  }
  return s
}

function bestBeginning(list: readonly Told[], size: number, reach: number, held: number | null): { at: number; score: number } {
  let best = { at: held ?? list[0]?.v ?? 0, score: -1 }
  for (const at of held !== null ? [held, held + size / 2] : list.slice(0, BEGINNINGS).map((n) => n.v)) {
    const score = built(list, size, at, reach)
    if (score > best.score + 1e-9) best = { at, score }
  }
  return best
}

/** How far a size is from saying anything: what share of any numbers it would catch. */
export const chanceOf = (size: number, reach: number): number => CHANCE * Math.min(1, (2 * reach) / size)

/** The modules that could build the most of a mark, the best first. */
export function systemsFor(e: Evidence, reach: number, at: { x: number | null; y: number | null }, most: number): Module[] {
  const [w, h] = [e.box.r - e.box.l, e.box.t - e.box.b]
  const side = Math.max(w, h)
  // a long mark is counted along its height too
  const count = LARGEST * Math.max(1, Math.sqrt(side / Math.max(1e-6, Math.min(w, h)) / 1.5))
  const same = reach * 0.35
  const [xs, ys, rs, ws] = [told(e.x, same, at.x), told(e.y, same, at.y), told(e.radii, same, null), told(e.widths, same, null)]
  const all = [...xs, ...ys, ...rs, ...ws].reduce((s, n) => s + n.w, 0)
  if (!(all > 0)) return []
  const sizes = new Set<number>()
  const try_ = (length: number, upTo: number) => {
    for (let k = 1; k <= upTo; k++) {
      const s = length / k
      if (s <= side / FEWEST && s >= Math.max(side / count, reach * 2)) sizes.add(Math.round(s * 1e4) / 1e4)
    }
  }
  for (const n of ws.slice(0, 10)) try_(n.v, 6)
  for (const n of rs.slice(0, 8)) try_(n.v, 24)
  try_(w, 64)
  try_(h, 64)
  const ranked = [...sizes].map((size) => {
    const x = bestBeginning(xs, size, reach, at.x)
    const y = bestBeginning(ys, size, reach, at.y)
    const score = (Math.max(0, x.score) + Math.max(0, y.score) + built(rs, size, 0, reach) + built(ws, size, 0, reach)) / all - chanceOf(size, reach)
    return { size, x: x.at, y: y.at, score }
  }).sort((a, b) => b.score - a.score || b.size - a.size)
  const out: Module[] = []
  for (const r of ranked) {
    if (out.length >= most) break
    if (out.some((o) => Math.abs(o.size / r.size - 1) < 0.02)) continue
    out.push({ size: r.size, x: r.x, y: r.y, confidence: 0, found: false })
  }
  return out.length ? out : [gridOver(e.box, 16, at)]
}

/* ------------------------------------------------------------------ */
/* Strokes and gaps                                                    */
/* ------------------------------------------------------------------ */

/** One line or arc of a mark: which outline's, and which of its parts, images counted. */
export interface Place {
  i: number
  j: number
}

/** Two that run beside each other: the sides of a stroke, or of a gap. */
export interface Beside {
  a: Place
  b: Place
  kind: 'line' | 'arc'
  /** How far apart. */
  v: number
  /** How long they do. */
  w: number
}

interface Side extends Place {
  n: Pt
  d: number
  from: number
  to: number
}

/** From each side to the nearest that runs beside it, and between arcs round one centre. */
export function besidesOf(wholes: readonly (Whole | null)[], circles: readonly { i: number; at: Pt; r: number; w: number }[], tol: number): Beside[] {
  const sides: Side[] = []
  const rounds: (Place & { at: Pt; r: number; w: number })[] = circles.map((c) => ({ ...c, j: 0 }))
  wholes.forEach((w, i) => {
    const l = w && layOut(w)
    if (!w || !l) return
    w.prims.forEach((p, j) => {
      if (p.kind === 'arc') {
        if (p.r < 1 && l.sweep[j] > 0.3) rounds.push({ i, j, at: [p.cx, p.cy], r: p.r, w: l.sweep[j] * p.r })
        return
      }
      const turned = Math.sin(p.phi) < -1e-9 || (Math.abs(Math.sin(p.phi)) < 1e-9 && Math.cos(p.phi) < 0)
      const phi = turned ? p.phi + Math.PI : p.phi
      const along = (q: Pt) => Math.cos(phi) * q[0] + Math.sin(phi) * q[1]
      const ends = [along(l.from[j]), along(l.to[j])]
      sides.push({ i, j, n: normalOf(phi), d: turned ? -p.d : p.d, from: Math.min(...ends), to: Math.max(...ends) })
    })
  })
  const out: Beside[] = []
  const long = sides.sort((a, b) => b.to - b.from - (a.to - a.from)).slice(0, 160)
  for (const a of long) {
    let near: Side | null = null
    let v = Infinity
    let w = 0
    for (const b of long) {
      const beside = Math.min(a.to, b.to) - Math.max(a.from, b.from)
      const d = Math.abs(a.d - b.d)
      if (b === a || d < tol || d >= v || beside < Math.min(a.to - a.from, b.to - b.from) * 0.3 || Math.abs(a.n[0] * b.n[0] + a.n[1] * b.n[1]) < 0.9998) continue
      near = b
      v = d
      w = beside
    }
    if (near) out.push({ a, b: near, kind: 'line', v, w: w / 2 })
  }
  const big = rounds.sort((a, b) => b.w - a.w).slice(0, 120)
  for (const a of big) {
    // a centre read off an arc is as sure as the arc is long
    const loose = (b: { r: number; w: number }) => tol * (1 + Math.max(0, 2 - Math.min(a.w / a.r, b.w / b.r)))
    const near = big.filter((b) => Math.abs(a.r - b.r) > tol && Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]) < loose(b)).sort((b, c) => Math.abs(a.r - b.r) - Math.abs(a.r - c.r))[0]
    if (near) out.push({ a, b: near, kind: 'arc', v: Math.abs(a.r - near.r), w: Math.min(a.w, near.w) / 2 })
  }
  return out
}

/* ------------------------------------------------------------------ */
/* How much of a result is built on it                                 */
/* ------------------------------------------------------------------ */

/** Shares of the outlines, by length, that whole modules measure, and that halves do. */
export interface Built {
  whole: number
  half: number
}

const EXACT = 1e-6

/** 1 for a whole number of modules, 2 for halves, 4 for neither. */
function stepOf(v: number, size: number): number {
  const q = v / size
  if (Math.abs(q - Math.round(q)) < EXACT) return 1
  return Math.abs(q * 2 - Math.round(q * 2)) < EXACT * 2 ? 2 : 4
}

/**
 * Of every line where it lies and of every arc its radius and its centre. A
 * slanted line is on the module when it goes through a node at one of its
 * ends, or when it is so far from the one beside it.
 */
export function builtOn(wholes: readonly (Whole | null)[], circles: readonly { at: Pt; radii: number[]; w: number }[], m: Pick<Module, 'size' | 'x' | 'y'>, spaced: (outline: number, piece: number) => number | null): Built {
  const sums = [0, 0, 0]
  const add = (step: number, w: number) => (sums[step === 1 ? 0 : step === 2 ? 1 : 2] += w)
  const node = (p: Pt) => Math.max(stepOf(p[0] - m.x, m.size), stepOf(p[1] - m.y, m.size))
  wholes.forEach((w, i) => {
    const l = w && layOut(w)
    if (!w || !l) return
    w.prims.forEach((p: Prim, k) => {
      if (p.kind === 'arc') {
        const length = l.sweep[k] * p.r
        add(stepOf(p.r, m.size), length / 2)
        // where the centre of a long shallow arc is says nothing
        if (p.r < 1) add(node([p.cx, p.cy]), length / 2)
        return
      }
      const length = Math.hypot(l.to[k][0] - l.from[k][0], l.to[k][1] - l.from[k][1])
      const n = normalOf(p.phi)
      if (Math.abs(n[1]) < 1e-9) add(stepOf(l.from[k][0] - m.x, m.size), length)
      else if (Math.abs(n[0]) < 1e-9) add(stepOf(l.from[k][1] - m.y, m.size), length)
      else add(Math.min(node(l.from[k]), node(l.to[k]), spaced(i, w.base[k]) ?? 4), length)
    })
  })
  for (const c of circles) {
    for (const r of c.radii) add(stepOf(r, m.size), c.w / 2 / c.radii.length)
    add(node(c.at), c.w / 2)
  }
  const all = sums[0] + sums[1] + sums[2]
  return all ? { whole: sums[0] / all, half: sums[1] / all } : { whole: 0, half: 0 }
}

/** What a module is worth for what it built. `moved`: how far that took the mark from itself, of what it may. */
export const worthOf = (b: Built, m: Module, reach: number, moved: number): number => b.whole + b.half * 0.5 - chanceOf(m.size, reach) - 0.2 * moved + (m.found ? 0.3 * m.confidence * b.whole * b.whole : 0)
