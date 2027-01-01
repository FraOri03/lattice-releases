/**
 * The module a mark is built on: the one length most of its edges, centres
 * and radii are whole multiples of, and where the grid it makes begins.
 *
 * Every length somebody could have started from is tried, and each is asked
 * how much better than chance it explains the numbers of the mark. A number
 * that falls on a coarse grid says a lot, one that falls on a fine grid says
 * nothing, and one length drawn twice is one number and not two: so a grid
 * that catches everything by being fine never wins, and a mark with no module
 * is found to have none.
 */

export interface Evidence {
  x: Weighed[]
  y: Weighed[]
  /** Lengths, which a module divides wherever its grid begins. */
  radii: Weighed[]
  /** How thick strokes are and how wide gaps. */
  widths: Weighed[]
  box: { l: number; r: number; b: number; t: number }
  /** How well it was drawn, over its diagonal. */
  noise: number
}

export interface Weighed {
  v: number
  w: number
}

export interface Module {
  /** The side of a square of the grid. */
  size: number
  /** A corner of the grid. */
  x: number
  y: number
  /** How much of the mark is on it beyond chance, 0 – 1. */
  confidence: number
  /** Found in the mark, or laid over it because the mark has none. */
  found: boolean
}

/** A number of the mark, and how much it counts: 1 at most, however often it was drawn. */
export interface Told {
  v: number
  w: number
}

/** The even counts people lay a mark out on. */
const COUNTS = [8, 10, 12, 16, 20, 24, 32]
/** How well a mark may have been drawn, over its diagonal: from exactly to by eye. */
const SPREADS = [0.0004, 0.001, 0.0022, 0.0045]
/** How many of its numbers may be on the grid at all. */
const SHARES = [0.95, 0.75, 0.45]
/** The heaviest numbers of each kind are enough to know by, and of the grid's beginnings. */
const MOST = 26
const BEGINNINGS = 9
/** What a module has to explain beyond chance before it is believed. */
const ENOUGH = 4

/** Numbers that are one number drawn several times, as one. */
export function told(list: readonly Weighed[], tol: number, at: number | null): Told[] {
  const out: { v: number; w: number }[] = []
  // about an axis the two sides say the same thing
  for (const e of [...list].sort((a, b) => b.w - a.w)) {
    const v = at === null ? e.v : at + Math.abs(e.v - at)
    const same = out.find((o) => Math.abs(o.v - v) < tol)
    if (!same) out.push({ v, w: e.w })
    else {
      same.v += ((v - same.v) * e.w) / (same.w + e.w)
      same.w += e.w
    }
  }
  return out.map((o) => ({ v: o.v, w: Math.min(1, o.w / 0.12) })).filter((o) => o.w > 0.15).sort((a, b) => b.w - a.w).slice(0, MOST)
}

/** How much better than chance a grid explains some numbers, in nats. */
function explained(list: readonly Told[], size: number, phase: number, spread: number, share: number): number {
  const peak = (share * size) / (spread * 2.5066)
  let s = 0
  for (const e of list) {
    const d = (e.v - phase - Math.round((e.v - phase) / size) * size) / spread
    s += e.w * Math.log(peak * Math.exp(-0.5 * d * d) + 1 - share)
  }
  return s
}

function bestPhase(list: readonly Told[], size: number, spread: number, share: number, held: number | null): { score: number; phase: number } {
  let best = { score: 0, phase: held ?? 0 }
  if (held !== null) {
    for (const phase of [held, held + size / 2]) {
      const score = explained(list, size, phase, spread, share) - 0.4
      if (score > best.score) best = { score, phase }
    }
    return best
  }
  for (const from of list.slice(0, BEGINNINGS)) {
    // the number the grid was made to begin at says nothing for it
    const score = explained(list, size, from.v, spread, share) - from.w * Math.log((share * size) / (spread * 2.5066) + 1 - share)
    if (score > best.score) best = { score, phase: from.v }
  }
  return best
}

/** `at`: where a line of the grid, or the middle of a square, has to be: an axis of symmetry. */
export function findModule(e: Evidence, reach: number, at: { x: number | null; y: number | null }): Module {
  const side = Math.max(e.box.r - e.box.l, e.box.t - e.box.b)
  const sizes = new Set<number>()
  const lengths = [
    e.box.r - e.box.l,
    e.box.t - e.box.b,
    ...[...e.radii].sort((a, b) => b.w - a.w).slice(0, 8).flatMap((r) => [r.v, r.v * 2]),
    ...pairs(e.x),
    ...pairs(e.y),
  ]
  for (const l of lengths) {
    for (let k = 1; k <= 40; k++) {
      const s = l / k
      if (s > side / 1.9 || s < Math.max(side / 33, reach * 1.2)) continue
      sizes.add(Math.round(s * 2e4) / 2e4)
    }
  }
  const same = reach * 0.35
  const [xs, ys, rs] = [told(e.x, same, at.x), told(e.y, same, at.y), told(e.radii, same, null)]
  // a radius that is also how far a side lies from the middle is one number, told twice
  const heard: number[] = []
  for (const [list, from] of [[xs, at.x], [ys, at.y], [rs, 0]] as const) {
    if (from === null) continue
    for (const n of list) {
      if (heard.some((h) => Math.abs(h - Math.abs(n.v - from)) < same)) n.w *= 0.3
      else heard.push(Math.abs(n.v - from))
    }
  }
  const spreads = SPREADS.filter((s) => s > e.noise * 1.4)
  interface Ranked { size: number; x: number; y: number; rank: number }
  const rank = (size: number, by: readonly number[], shares: readonly number[]): Ranked => {
    let best: Ranked = { size, x: 0, y: 0, rank: -Infinity }
    const count = side / size
    const fine = Math.max(0, Math.log2(count / 18)) * 1.5
    const even = COUNTS.some((c) => Math.abs(count - c) < 0.02 * c) ? 0.8 : Math.abs(count - Math.round(count)) < 0.02 * count ? 0.4 : 0
    for (const spread of by) {
      if (spread > size * 0.2) continue
      for (const share of shares) {
        const x = bestPhase(xs, size, spread, share, at.x)
        const y = bestPhase(ys, size, spread, share, at.y)
        // the size was chosen to suit too: one number's worth of what it explains is not its own
        const own = Math.log((share * size) / (spread * 2.5066) + 1 - share)
        const r = x.score + y.score + explained(rs, size, 0, spread, share) - own + even - fine
        if (r > best.rank) best = { size, x: x.phase, y: y.phase, rank: r }
      }
    }
    return best
  }
  const by = spreads.length ? spreads : SPREADS.slice(-1)
  // all of them roughly, then the likely ones with care
  const rough = [...sizes].map((size) => rank(size, by.length > 1 ? [by[0], by[by.length - 1]] : by, [0.75])).sort((a, b) => b.rank - a.rank)
  const best = rough.slice(0, 70).map((r) => rank(r.size, by, SHARES)).sort((a, b) => b.rank - a.rank)[0] ?? { size: 0, x: 0, y: 0, rank: -Infinity }
  if (!(best.rank > ENOUGH)) return gridOver(e.box, 16, at)
  const module = sharpened({ size: best.size, x: best.x, y: best.y, confidence: Math.min(1, 1 - Math.exp(-best.rank / 6)), found: true }, e, reach, at)
  // a mark of four modules is still laid out on a grid one can see
  while (side / module.size < 7.2) module.size /= 2
  return module
}

/** A square grid of `count` squares over the larger side, when the mark has no module of its own or one was asked for. */
export function gridOver(box: Evidence['box'], count: number, at: { x: number | null; y: number | null }): Module {
  const side = Math.max(box.r - box.l, box.t - box.b)
  const size = side / count
  return { size, x: at.x ?? (box.l + box.r) / 2 - side / 2, y: at.y ?? (box.b + box.t) / 2 - side / 2, confidence: 0, found: false }
}

/** The differences between the heaviest positions, each a length the mark may have been laid out with. */
function pairs(list: readonly Weighed[]): number[] {
  const top = [...list].sort((a, b) => b.w - a.w).slice(0, 9)
  const out: number[] = []
  for (let i = 0; i < top.length; i++) for (let j = i + 1; j < top.length; j++) out.push(Math.abs(top[i].v - top[j].v))
  return out.filter((d) => d > 1e-3)
}

/** The module measured on everything that is on it, not on the one length it was guessed from. */
function sharpened(m: Module, e: Evidence, reach: number, at: { x: number | null; y: number | null }): Module {
  let { size, x, y } = m
  for (let round = 0; round < 3; round++) {
    // v = origin + k · size, by least squares, the origins free unless an axis holds them
    const near = Math.min(reach, size * 0.2)
    let num = 0
    let den = 0
    const shift = [0, 0]
    ;([[e.x, x, at.x], [e.y, y, at.y], [e.radii, 0, 0]] as const).forEach(([list, phase, held], axis) => {
      const on = list.map((v) => ({ v: v.v - phase, w: v.w, k: Math.round((v.v - phase) / size) })).filter((v) => Math.abs(v.v - v.k * size) < near)
      const w = on.reduce((s, v) => s + v.w, 0)
      if (!w) return
      const mk = held === null ? on.reduce((s, v) => s + v.w * v.k, 0) / w : 0
      const mv = held === null ? on.reduce((s, v) => s + v.w * v.v, 0) / w : 0
      for (const v of on) {
        num += v.w * (v.k - mk) * (v.v - mv)
        den += v.w * (v.k - mk) * (v.k - mk)
      }
      if (held === null) shift[axis] = mv - mk * size
    })
    if (!(den > 1e-9)) break
    const next = num / den
    if (Math.abs(next - size) > size * 0.05) break
    size = next
    x += shift[0]
    y += shift[1]
  }
  return { ...m, size, x, y }
}

/** Whole squares, and halves of them where a half can be told apart: a mark measured in quarters is not built on its module. */
export function divisionsOf(size: number, finest: number): number[] {
  return [1, 2].filter((k) => k === 1 || size / k >= finest)
}

/** Where on the grid a value could go, the best first: on a whole module rather than a half, if it is not much farther. */
export function placesFor(v: number, origin: number, size: number, divisions: readonly number[], reach: number): number[] {
  const out: { to: number; cost: number }[] = []
  for (const k of divisions) {
    const step = size / k
    const to = origin + Math.round((v - origin) / step) * step
    const off = Math.abs(to - v)
    if (off > reach || out.some((o) => Math.abs(o.to - to) < 1e-9)) continue
    out.push({ to, cost: off / reach + Math.log2(k) * 0.6 })
  }
  return out.sort((a, b) => a.cost - b.cost).map((o) => o.to)
}
