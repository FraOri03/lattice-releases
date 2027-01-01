import type { Pt } from '../construction/geom.js'
import type { Job, Offer } from './job.js'
import { clusters, DEG, HALF, halfTurn, modulo, roundOff, roundsOf, tryRound, wholeAt, type Member, type Round } from './member.js'
import { divisionsOf, placesFor, type Module } from './module.js'
import { boxOf, type Outline } from './outline.js'
import { applyIso, crossing, normalOf, wrap, type ArcPrim, type Prim } from './primitives.js'
import type { Symmetry } from './symmetry.js'
import { builtOn, type Beside, type Built } from './system.js'
import type { Decision, GeometrizeOptions, Kept, Limits } from './types.js'
import { layOut } from './work.js'

/**
 * The rules a mark keeps on a module: what somebody decided, then angles,
 * radii, where lines and centres are, how thick the strokes that run aslant
 * are, and the corners. Each is offered where the module measures it and kept
 * if the outline can still be drawn near enough to its source.
 */

const GOLDEN = (1 + Math.sqrt(5)) / 2

export interface Turn {
  angle: number
  origin: Pt
  scale: number
}

interface Around {
  outlines: readonly Outline[]
  besides: readonly Beside[]
  sym: Symmetry
  limits: Limits
  options: GeometrizeOptions
  noise: number
  turn: Turn
}

export interface Ruled {
  members: Member[]
  module: Module
  grid: Module & { divisions: number[] }
  built: Built
  /** How far the rules took the outlines, of what they may. */
  moved: number
}

/** The rules a mark can keep on a module. What it is given is left as it was, so that another can be tried. */
export function ruledOn(from: readonly Member[], module: Module, { outlines, besides, sym, limits, options, noise, turn }: Around): Ruled {
  const members = from.map((m): Member => ({ ...m, job: m.job?.copy() ?? null, round: m.round && { ...m.round, shape: { ...m.round.shape }, kept: new Set(m.round.kept) } }))
  const drawn = members.filter((m) => m.outline)
  const { origin, scale } = turn
  const grid = { ...module, divisions: divisionsOf(module.size, Math.min(limits.reach * 0.9, Math.max(0.004, noise * 6))) }
  const places = (v: number, from: number, reach = limits.reach) => placesFor(v, from, grid.size, grid.divisions, reach)
  /** From the middle of something symmetric: half a module is a whole one across it. */
  const halves = (v: number, from: number) => placesFor(v, from, grid.size / 2, [1], limits.reach)

  /* ---- the middle of what is symmetric by itself ---- */

  if (options.rules !== false) {
    const ends: { at: number; w: number; job: Job; axis: 0 | 1 }[] = []
    for (const m of drawn) {
      const { job } = m
      if (!job || Math.hypot(job.work.centre[0] - sym.centre[0], job.work.centre[1] - sym.centre[1]) < 1e-9) continue
      const b = boxOf([m.outline!])
      // both its ends answer each other, left and right or above and below
      const answers = ([0, 1] as const).filter((axis) => {
        // where a slanted stroke happens to end, left and right, is no measure of it
        if (job.work.axes.start === undefined && !job.prims.some((p) => p.kind === 'arc' || Math.abs(normalOf(p.phi)[axis]) > 0.999)) return false
        return job.work.copies.some((g) => applyIso({ ...g, tx: 0, ty: 0 }, axis ? 0 : 1, axis ? 1 : 0)[axis] < -1 + 1e-6)
      })
      for (const axis of answers) for (const at of axis ? [b.b, b.t] : [b.l, b.r]) ends.push({ at, w: job.work.outline.length, job, axis })
    }
    const slides = new Map<Job, Pt>()
    for (const axis of [0, 1] as const) {
      const put = new Map<Job, number[]>()
      // what begins or ends at one place goes on doing so
      for (const family of clusters(ends.filter((e) => e.axis === axis), limits.reach * 0.6)) {
        const to = places(family.at, axis ? grid.y : grid.x)[0]
        for (const e of family.members) put.set(e.job, [...(put.get(e.job) ?? []), to ?? NaN])
      }
      for (const [job, [a, b]] of put) {
        const by = (a + b) / 2 - job.work.centre[axis]
        if (a === b || !(Math.abs(by) <= limits.reach)) continue
        const all = slides.get(job) ?? [0, 0]
        all[axis] = by
        slides.set(job, all)
      }
    }
    for (const [job, [dx, dy]] of slides) if (!job.slide(dx, dy) && dx && dy) void (job.slide(dx, 0) || job.slide(0, dy))
  }

  /* ---- what somebody decided ---- */

  const free = new Set<string>()
  const idOf = (i: number, k: number) => `${members.indexOf(drawn[i]) + 1}.${k + 1}`
  const jobs = drawn.flatMap((m, i) => (m.job ? [{ job: m.job, i }] : []))
  const rounds = drawn.flatMap((m, i) => (m.round ? [{ round: m.round, i }] : []))
  const [cosine, sine] = [Math.cos(turn.angle), Math.sin(turn.angle)]
  const into = (p: Pt): Pt => {
    const [x, y] = [(p[0] - origin[0]) / scale, (p[1] - origin[1]) / scale]
    return [x * cosine + y * sine, y * cosine - x * sine]
  }
  const close = Math.max(limits.follow, 0.004)
  const passes = (list: readonly Pt[] | undefined, p: Pt) => (list ?? []).map(into).some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < close)
  for (const { job, i } of jobs) {
    let told = false
    job.prims.forEach((_, k) => {
      const d = options.decisions?.[idOf(i, k)]
      const o = job.work.outline
      if (d?.free || passes(options.keep, [o.x[job.spans.from[k]], o.y[job.spans.from[k]]]) || passes(options.keep, [o.x[job.spans.to[k]], o.y[job.spans.to[k]]])) free.add(idOf(i, k))
      const says = d ? decided(job, k, d, grid) : []
      if (!says.length) return
      job.offer(says, 5)
      told = true
    })
    if (told) job.settle()
  }
  for (const { round, i } of rounds) {
    const d = options.decisions?.[idOf(i, 0)]
    if (d?.free) free.add(idOf(i, 0))
    if (d && !d.free) decideRound(round, d, grid)
  }
  const open = (i: number, k: number) => options.rules !== false && !free.has(idOf(i, k))

  /* ---- how thick strokes are, and how wide gaps ---- */

  const before = from.filter((m) => m.outline)
  const source = (i: number) => before[i].image?.of ?? i
  interface Edge { key: string; still: boolean; v: number }
  /** A side by the part it is or is an image of; `still`: it is that part, and not an image. */
  const edgeOf = ({ i, j }: Beside['a'], kind: Beside['kind']): Edge => {
    const of = source(i)
    const w = before[of].job ? wholeAt(before, i) : null
    if (!w) return { key: `${of} 0`, still: of === i, v: before[of].round?.shape.rx ?? 0 }
    const k = w.base[j]
    const [p, own] = [w.prims[j], before[of].job!.prims[k]]
    if (kind === 'arc') return { key: `${of} ${k}`, still: of === i, v: (own as ArcPrim).r }
    const [a, b] = [p, own] as Extract<Prim, { kind: 'line' }>[]
    return { key: `${of} ${k}`, still: of === i && Math.abs(a.d - b.d) < 1e-9 && Math.abs(wrap(a.phi - b.phi)) < 1e-9, v: b.d * facing(b.phi) }
  }
  /** For a side, the ones beside it and how far from each it is to be: one width for all that were one width. */
  const beside = new Map<string, { key: string; to: number; v: number }[]>()
  for (const family of clusters(besides.map((b) => ({ ...b, at: b.v })), (at) => Math.min(limits.reach * 0.7, at * 0.12))) {
    const width = places(family.at, 0, Math.min(limits.reach * 1.3, family.at * 0.35))[0] ?? family.at
    for (const b of family.members) {
      const [p, q] = [edgeOf(b.a, b.kind), edgeOf(b.b, b.kind)]
      if (p.key === q.key || (b.kind === 'line' && !(p.still && q.still))) continue
      const way = Math.sign(p.v - q.v)
      beside.set(p.key, [...(beside.get(p.key) ?? []), { key: q.key, to: way * width, v: b.v }])
      beside.set(q.key, [...(beside.get(q.key) ?? []), { key: p.key, to: -way * width, v: b.v }])
    }
  }
  /** Where each side is meant to go, once that is known. */
  const meant = new Map<string, number>()
  /** Where some sides that are one could go together: on the grid, and as far from those beside them as they should be. */
  const together = (at: number, from: number, members: readonly { i: number; k: number | null }[], reach: number): number[] => {
    const near = members.flatMap((m) => (beside.get(`${m.i} ${m.k ?? 0}`) ?? []).flatMap((b) => (meant.has(b.key) ? [{ ...b, at: meant.get(b.key)! }] : [])))
    const on = places(at, from, reach)
    if (!near.length) return on
    const spots = [...on, ...near.map((b) => b.at + b.to).filter((to) => Math.abs(to - at) <= reach * 1.15 && !on.some((o) => Math.abs(o - to) < 1e-9))]
    const cost = (to: number) => {
      const q = Math.abs((to - from) / grid.size)
      const step = Math.abs(q - Math.round(q)) < 1e-6 ? 0 : Math.abs(q * 2 - Math.round(q * 2)) < 1e-6 ? 0.6 : 1.1
      return Math.abs(to - at) / reach + step + near.reduce((s, b) => s + Math.min(3, (Math.abs(to - b.at - b.to) / b.v) * 7), 0) / near.length
    }
    return spots.map((to) => ({ to, c: cost(to) })).sort((a, b) => a.c - b.c).map((s) => s.to)
  }
  const mean = (members: readonly { i: number; k: number | null }[], to: number | undefined) => to !== undefined && members.forEach((m) => meant.set(`${m.i} ${m.k ?? 0}`, to))

  /* ---- angles ---- */

  const slants: { i: number; k: number; at: number; w: number }[] = []
  for (const { job, i } of jobs) {
    const offers: Offer[] = []
    job.prims.forEach((p, k) => {
      if (p.kind !== 'line' || job.fixed(k, 'phi') || !open(i, k)) return
      const length = job.length(k)
      const to = niceAngle(p.phi, length, limits.degrees * DEG, limits.reach)
      if (to !== null) offers.push({ rules: [{ kind: 'fix', of: k, what: 'phi', to }], says: [[k, 'angle']], weight: length })
      else slants.push({ i, k, at: modulo(p.phi, HALF), w: length })
    })
    job.offer(offers)
  }
  // lines that run almost alike, or square to each other, run exactly so
  for (const family of clusters(slants, limits.degrees * DEG * 0.5, HALF)) {
    if (family.members.length < 2) continue
    for (const s of family.members) {
      const p = drawn[s.i].job!.prims[s.k] as Extract<Prim, { kind: 'line' }>
      drawn[s.i].job!.offer([{ rules: [{ kind: 'fix', of: s.k, what: 'phi', to: p.phi + halfTurn(family.at - modulo(p.phi, HALF), HALF) }], says: [[s.k, 'parallel']], weight: s.w }])
    }
  }

  /* ---- radii ---- */

  interface Radius { at: number; w: number; i: number; k: number | null }
  const radii: Radius[] = []
  for (const { job, i } of jobs) job.prims.forEach((p, k) => p.kind === 'arc' && !job.fixed(k, 'r') && open(i, k) && radii.push({ at: p.r, w: job.length(k), i, k }))
  for (const { round, i } of rounds) if (round.kind === 'circle' && open(i, 0) && !round.kept.has('decided')) radii.push({ at: round.shape.rx, w: round.shape.rx * 6, i, k: null })
  const largest = Math.max(...radii.map((r) => r.at).filter((r) => r < 1), 0)
  const first = largest ? (places(largest, 0)[0] ?? largest) : 0
  const offers = new Map<Job, Offer[]>()
  const add = (job: Job, o: Offer) => offers.set(job, [...(offers.get(job) ?? []), o])
  const flush = () => {
    for (const [job, list] of offers) job.offer(list)
    offers.clear()
  }
  for (const family of clusters(radii, (at) => Math.min(limits.reach * 0.8, at * 0.06))) {
    const reach = Math.min(limits.reach, family.at * 0.13)
    const golden = first ? first * GOLDEN ** Math.round(Math.log(family.at / first) / Math.log(GOLDEN)) : 0
    const tos = options.radii === 'golden' ? (Math.abs(golden - family.at) <= reach * 1.6 ? [golden] : []) : together(family.at, 0, family.members, reach)
    mean(family.members, tos[0] ?? family.at)
    const shared = family.members.length > 1
    const ways = [...tos.map((to) => ({ to, says: 'radius' as Kept })), ...(shared ? [{ to: family.at, says: 'equal' as Kept }] : [])].filter((w) => w.to > 1e-6)
    for (const r of family.members) {
      if (r.k === null) {
        const round = drawn[r.i].round!
        for (const w of ways) if (tryRound(round, outlines[r.i], { rx: w.to, ry: w.to }, [w.says, ...(shared ? (['equal'] as const) : [])])) break
        continue
      }
      const all = ways.map((w): Offer => ({ rules: [{ kind: 'fix', of: r.k!, what: 'r', to: w.to }], says: [[r.k!, w.says], ...(shared ? [[r.k!, 'equal'] as [number, Kept]] : [])], weight: r.w }))
      if (all.length) add(drawn[r.i].job!, { ...all[0], instead: all.slice(1) })
    }
  }
  flush()
  for (const { round, i } of rounds) {
    if (round.kind !== 'ellipse' || !open(i, 0) || round.kept.has('decided')) continue
    const nice = Math.round(round.shape.rotation / (15 * DEG)) * 15 * DEG
    if (Math.abs(nice - round.shape.rotation) < limits.degrees * DEG) tryRound(round, outlines[i], { rotation: nice }, ['angle'])
    for (const what of ['rx', 'ry'] as const) for (const to of places(round.shape[what], 0)) if (tryRound(round, outlines[i], { [what]: to }, ['radius'])) break
  }

  /* ---- positions: lines that are upright or level, and centres ---- */

  interface Place { at: number; w: number; i: number; k: number | null; what: 'd' | 'cx' | 'cy'; sign: number }
  const across: Place[] = []
  const upward: Place[] = []
  for (const { job, i } of jobs) {
    job.prims.forEach((p, k) => {
      if (!open(i, k)) return
      if (p.kind === 'line') {
        if (job.fixed(k, 'd') || !job.fixed(k, 'phi')) return
        const n = normalOf(p.phi)
        if (Math.abs(n[1]) < 1e-9) across.push({ at: p.d * Math.sign(n[0]), w: job.length(k), i, k, what: 'd', sign: Math.sign(n[0]) })
        else if (Math.abs(n[0]) < 1e-9) upward.push({ at: p.d * Math.sign(n[1]), w: job.length(k), i, k, what: 'd', sign: Math.sign(n[1]) })
        return
      }
      // a long shallow arc's centre is far away, and says little about the mark
      const w = Math.min(job.length(k), p.r) * 0.6
      if (!job.fixed(k, 'cx')) across.push({ at: p.cx, w, i, k, what: 'cx', sign: 1 })
      if (!job.fixed(k, 'cy')) upward.push({ at: p.cy, w, i, k, what: 'cy', sign: 1 })
    })
  }
  for (const { round, i } of rounds) {
    if (!open(i, 0) || round.kept.has('decided')) continue
    across.push({ at: round.shape.cx, w: round.shape.rx * 3, i, k: null, what: 'cx', sign: 1 })
    upward.push({ at: round.shape.cy, w: round.shape.rx * 3, i, k: null, what: 'cy', sign: 1 })
  }
  meant.clear()
  for (const lines of [true, false]) {
    for (const [list, from] of [[across, grid.x], [upward, grid.y]] as const) {
      for (const family of clusters(list.filter((p) => (p.what === 'd') === lines), limits.reach * 0.6)) {
        const ways = lines ? together(family.at, from, family.members, limits.reach) : places(family.at, from)
        if (lines) mean(family.members, ways[0] ?? family.at)
        // what the grid does not reach still lines up with itself
        if (family.members.length > 1) ways.push(family.at)
        for (const p of family.members) {
          const says: Kept = lines ? 'position' : 'centre'
          if (p.k === null) {
            for (const to of ways) if (tryRound(drawn[p.i].round!, outlines[p.i], { [p.what]: to }, [says])) break
            continue
          }
          const all = ways.map((to): Offer => ({ rules: [{ kind: 'fix', of: p.k!, what: p.what, to: to * p.sign }], says: [[p.k!, says]], weight: p.w }))
          if (all.length) add(drawn[p.i].job!, { ...all[0], instead: all.slice(1) })
        }
      }
    }
    flush()
  }

  /* ---- strokes and gaps that run aslant ---- */

  const spacing = new Map<string, number>()
  /** Where a side ends, and whether what it meets there is already where it will be: that corner is the side's own measure. */
  const endsOf = (job: Job, k: number): { at: Pt; sure: boolean }[] => {
    const whole = job.whole()
    const l = layOut(whole)
    const j = whole.base.indexOf(k)
    const n = whole.prims.length
    const sure = (to: number) => (whole.closed || (to >= 0 && to < n)) && job.fixed(whole.base[(to + n) % n], 'd')
    return l ? [{ at: l.from[j], sure: sure(j - 1) }, { at: l.to[j], sure: sure(j + 1) }] : []
  }
  /** Whether a slanted side ends on a node as it was drawn: it is measured by that, and its width comes after. */
  const ends = (job: Job, k: number): boolean => {
    const near = (v: number, from: number) => Math.abs((v - from) / grid.size - Math.round((v - from) / grid.size)) * grid.size
    return endsOf(job, k).some(({ at, sure }) => Math.hypot(near(at[0], grid.x), near(at[1], grid.y)) < limits.reach * (sure ? 0.3 : 0.15))
  }
  const aslant = (fortyFive: boolean, last: boolean) => {
    meant.clear()
    interface Slant { i: number; k: number; at: number; w: number; phi: number; sign: number }
    const lines: Slant[] = []
    for (const { job, i } of jobs) {
      job.prims.forEach((p, k) => {
        if (p.kind !== 'line' || !job.fixed(k, 'phi')) return
        const n = normalOf(p.phi)
        if (Math.min(Math.abs(n[0]), Math.abs(n[1])) < 1e-9 || Math.abs(Math.abs(n[0]) - Math.abs(n[1])) < 1e-9 !== fortyFive || (!last && ends(job, k))) return
        const sign = facing(p.phi)
        lines.push({ i, k, at: p.d * sign, w: job.length(k), phi: sign > 0 ? p.phi : p.phi + Math.PI, sign })
      })
    }
    for (const family of clusters(lines.map((s) => ({ ...s, place: s.at, at: s.phi })), 1e-7, Math.PI)) {
      const list = family.members
      const settled = (s: (typeof list)[number]) => drawn[s.i].job!.fixed(s.k, 'd') || drawn[s.i].job!.kept[s.k].has('node')
      const placed = list.filter(settled)
      const now = (s: (typeof list)[number]) => (drawn[s.i].job!.prims[s.k] as Extract<Prim, { kind: 'line' }>).d * s.sign
      placed.forEach((s) => mean([s], now(s)))
      const n = normalOf(list[0].phi)
      // where something turns half round, a stroke's other side is its image
      const middleOf = (s: (typeof list)[number]) => {
        const { copies, centre } = drawn[s.i].job!.work
        const c = copies.some((g) => !g.mirror && Math.abs(Math.cos(g.angle) + 1) < 1e-6) ? centre : sym.turns % 2 === 0 ? sym.centre : null
        return c && n[0] * c[0] + n[1] * c[1]
      }
      const middle = middleOf(list[0])
      let side: number | null = null
      let base = placed.length ? Math.max(...placed.map((s) => s.w)) : 0
      let anchor = middle ?? placed.find((s) => s.w === base)?.place ?? null
      if (anchor === null && list.length > 1) {
        // the longest goes through a node near one of its ends, and the others are so many modules from it
        const first = list[0]
        if (!open(first.i, first.k)) continue
        const job = drawn[first.i].job!
        const spots = endsOf(job, first.k)
          .flatMap(({ at: [x, y], sure }) => places(x, grid.x).flatMap((gx) => places(y, grid.y).map((gy) => ({ d: n[0] * gx + n[1] * gy, sure }))))
          .map(({ d, sure }) => ({ d, off: Math.abs(d - first.place), cost: Math.abs(d - first.place) + (sure ? 0 : limits.reach * 0.35) }))
          .filter((c) => c.off <= limits.reach)
          .sort((p, q) => p.cost - q.cost)
          .map((c) => c.d)
        const put = [...spots, first.place].map((to, s, { length }): Offer => ({ rules: [{ kind: 'fix', of: first.k, what: 'd', to: to * first.sign }], says: s < length - 1 ? [[first.k, 'node']] : [], weight: first.w }))
        job.offer([{ ...put[0], instead: put.slice(1) }])
        anchor = now(first)
        mean([first], anchor)
        base = first.w
      }
      if (anchor === null) continue
      for (const s of list) {
        const job = drawn[s.i].job!
        if (settled(s) || !open(s.i, s.k)) continue
        const was = middleOf(s)
        let own = was
        // one that stands by itself goes where the gap beside it is a number of modules too
        const across = sym.turns % 2 === 0 ? n[0] * sym.centre[0] + n[1] * sym.centre[1] : null
        const from = side ?? across
        if (own !== null && from !== null && job.work.centre !== sym.centre && !job.kept[s.k].has('node')) {
          // from the middle of the mark to half the gap, its image being as far on the other side
          const step = side === null ? grid.size / 2 : grid.size
          const low = own - Math.max(1, Math.round((Math.abs(s.place - own) * 2) / grid.size)) * grid.size / 2
          const by = from + Math.round((low - from) / step) * step - low
          // along its level sides, or its upright ones, which stay where they are
          const along = job.prims.find((p, k) => p.kind === 'line' && k !== s.k && job.fixed(k, 'd'))
          const dir: Pt = along?.kind === 'line' ? [Math.cos(along.phi), Math.sin(along.phi)] : n
          const over = by / (dir[0] * n[0] + dir[1] * n[1])
          const stays = job.prims.every((p, k) => (p.kind === 'line' ? !job.fixed(k, 'd') || Math.abs(Math.cos(p.phi) * dir[1] - Math.sin(p.phi) * dir[0]) < 1e-9 : !job.fixed(k, 'cx') && !job.fixed(k, 'cy')))
          if (stays && Math.abs(by) > 1e-9 && Math.abs(over) <= limits.reach && job.slide(dir[0] * over, dir[1] * over)) own += by
        }
        const all = (own === null ? together(s.place, anchor, [s], limits.reach) : halves(own + s.place - was!, own)).map((to): Offer => ({ rules: [{ kind: 'fix', of: s.k, what: 'd', to: to * s.sign }], says: [[s.k, 'width']], weight: s.w }))
        if (all.length) job.offer([{ ...all[0], instead: all.slice(1) }])
        if (!job.kept[s.k].has('width')) continue
        mean([s], now(s))
        side ??= now(s)
        const q = own === null ? (now(s) - anchor) / grid.size : ((now(s) - own) / grid.size) * 2
        spacing.set(`${s.i} ${s.k}`, Math.abs(q - Math.round(q)) < 1e-6 ? 1 : 2)
      }
    }
  }
  aslant(false, false)

  /* ---- corners on the grid's nodes ---- */

  for (const { job, i } of jobs) {
    for (const c of cornersOf(job)) {
      const forced = passes(options.force, c.source)
      const sides = c.sides.filter((k) => open(i, k) || forced)
      if (!sides.length) continue
      const reach = forced ? grid.size * 0.75 : limits.reach
      const spots = places(c.at[0], grid.x, reach).slice(0, 3).flatMap((x) => places(c.at[1], grid.y, reach).slice(0, 3).map((y): Pt => [x, y]))
      spots.push(...c.along(reach, grid))
      const ways = spots
        .filter((p) => Math.hypot(p[0] - c.at[0], p[1] - c.at[1]) <= reach * 1.2 && c.allows(p))
        .sort((a, b) => Math.hypot(a[0] - c.at[0], a[1] - c.at[1]) - Math.hypot(b[0] - c.at[0], b[1] - c.at[1]))
        .map((at): Offer => ({ rules: sides.map((of) => ({ kind: 'through' as const, of, at })), says: sides.map((k) => [k, 'node'] as [number, Kept]), weight: sides.reduce((s, k) => s + job.length(k), 0) }))
      if (ways.length) job.offer([{ ...ways[0], instead: ways.slice(1) }], forced ? 3 : 1)
    }
  }

  aslant(true, true)
  aslant(false, true)

  const wholes = drawn.map((_, i) => wholeAt(drawn, i))
  const circles = roundsOf(drawn).map(({ shape, w }) => ({ at: [shape.cx, shape.cy] as Pt, radii: shape.rx === shape.ry ? [shape.rx] : [shape.rx, shape.ry], w }))
  let moved = 0
  let length = 0
  for (const { job } of jobs) job.prims.forEach((_, k) => {
    moved += Math.min(1, job.off(k) / limits.away) * job.length(k)
    length += job.length(k)
  })
  for (const { round, i } of rounds) {
    moved += Math.min(1, roundOff(round, round.shape, outlines[i]) / limits.away) * outlines[i].length
    length += outlines[i].length
  }
  return { members, module, moved: length ? moved / length : 0, grid, built: builtOn(wholes, circles, grid, (i, k) => spacing.get(`${source(i)} ${k}`) ?? null) }
}

/** Which way a line's distance is counted, so that all that run alike count alike: to the right for steep ones, upward for the others. */
function facing(phi: number): 1 | -1 {
  const n = normalOf(phi)
  return (Math.abs(n[0]) > Math.abs(n[1]) * 1.3 ? n[0] : n[1]) < 0 ? -1 : 1
}

/** The angle a line was meant to have, if it is near one of those people draw with. */
function niceAngle(phi: number, length: number, most: number, reach: number): number | null {
  let best: number | null = null
  let least = 1
  for (let k = -12; k <= 12; k++) {
    const a = k * 15 * DEG
    const off = Math.abs(wrap(a - phi))
    if (off > most || (Math.sin(off) * length) / 2 > reach) continue
    const cost = off / most + (k % 6 === 0 ? 0 : k % 3 === 0 ? 0.12 : k % 2 === 0 ? 0.25 : 0.55)
    if (cost < least) {
      least = cost
      best = a
    }
  }
  return best
}

/** Corners whose place is not yet decided, and where a node may be: on its axis, for one that lies on one. */
function cornersOf(job: Job): { at: Pt; source: Pt; sides: number[]; allows: (p: Pt) => boolean; along: (reach: number, grid: Module & { divisions: number[] }) => Pt[] }[] {
  const { work: w, prims } = job
  const out: ReturnType<typeof cornersOf> = []
  const last = prims.length - 1
  const pinned = (k: number) => job.fixed(k, 'phi') && job.fixed(k, 'd')
  w.joints.forEach((j, k) => {
    if (j.smooth) return
    const at = crossing(prims[k], prims[k + 1], j.at)
    const sides = [k, k + 1].filter((s) => !pinned(s))
    if (!at || !sides.length) return
    // a side already decided says where along it the corner can be
    const held = [k, k + 1].filter(pinned).map((s) => prims[s])
    out.push({ at, source: j.at, sides, allows: (p) => held.every((h) => h.kind === 'line' && Math.abs(-Math.sin(h.phi) * p[0] + Math.cos(h.phi) * p[1] - h.d) < 1e-9), along: () => [] })
  })
  const onAxis = (k: number, axis: number, source: Pt) => {
    if (pinned(k)) return
    const n = normalOf(axis)
    const d = n[0] * w.centre[0] + n[1] * w.centre[1]
    const at = crossing(prims[k], { kind: 'line', phi: axis, d }, source)
    if (!at) return
    // one of its images may be on a node where this one cannot: a whole number of squares from the middle is enough
    const far = Math.hypot(at[0] - w.centre[0], at[1] - w.centre[1])
    const dir: Pt = far > 1e-9 ? [(at[0] - w.centre[0]) / far, (at[1] - w.centre[1]) / far] : [0, 0]
    const along = (reach: number, grid: Module & { divisions: number[] }) => (far > 1e-9 && w.copies.length > 2 ? placesFor(far, 0, grid.size, grid.divisions, reach).map((t): Pt => [w.centre[0] + dir[0] * t, w.centre[1] + dir[1] * t]) : [])
    out.push({ at, source, sides: [k], allows: (p) => Math.abs(n[0] * p[0] + n[1] * p[1] - d) < 1e-9, along })
  }
  const o = w.outline
  if (w.axes.start !== undefined && w.pieces[0].over !== 'start') onAxis(0, w.axes.start, [o.x[0], o.y[0]])
  if (w.axes.end !== undefined && w.pieces[last].over !== 'end') onAxis(last, w.axes.end, [o.x[o.n - 1], o.y[o.n - 1]])
  return out
}

export function decided(job: Job, k: number, d: Decision, grid: Module): Offer[] {
  const p = job.prims[k]
  const out: Offer[] = []
  const say = (rule: Offer['rules'][number]) => out.push({ rules: [rule], says: [[k, 'decided']], weight: 1 })
  if (p.kind === 'line') {
    let phi = p.phi
    if (d.angle !== undefined) {
      const to = d.angle * DEG
      phi = p.phi + halfTurn(to - p.phi, Math.PI)
      say({ kind: 'fix', of: k, what: 'phi', to: phi })
    }
    const n = normalOf(phi)
    if (d.x !== undefined && Math.abs(n[1]) < 0.1) say({ kind: 'fix', of: k, what: 'd', to: Math.sign(n[0]) * (grid.x + d.x * grid.size) })
    if (d.y !== undefined && Math.abs(n[0]) < 0.1) say({ kind: 'fix', of: k, what: 'd', to: Math.sign(n[1]) * (grid.y + d.y * grid.size) })
    return out
  }
  if (d.radius !== undefined) say({ kind: 'fix', of: k, what: 'r', to: d.radius * grid.size })
  if (d.x !== undefined) say({ kind: 'fix', of: k, what: 'cx', to: grid.x + d.x * grid.size })
  if (d.y !== undefined) say({ kind: 'fix', of: k, what: 'cy', to: grid.y + d.y * grid.size })
  return out
}

function decideRound(r: Round, d: Decision, grid: Module): void {
  if (d.radius !== undefined && d.radius > 0) {
    r.shape.ry *= (d.radius * grid.size) / r.shape.rx
    r.shape.rx = d.radius * grid.size
  }
  if (d.x !== undefined) r.shape.cx = grid.x + d.x * grid.size
  if (d.y !== undefined) r.shape.cy = grid.y + d.y * grid.size
  if (d.angle !== undefined) r.shape.rotation = d.angle * DEG
  if (d.radius !== undefined || d.x !== undefined || d.y !== undefined || d.angle !== undefined) r.kept.add('decided')
}
