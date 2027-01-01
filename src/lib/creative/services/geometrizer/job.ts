import type { Pt } from '../construction/geom.js'
import { farthest } from './fit.js'
import { Nearby, type Outline } from './outline.js'
import { angleBetween, applyIso, crossing, directionAt, movePrim, normalOf, type Iso, type Prim } from './primitives.js'
import { solve, type Rule, type Spans } from './solver.js'
import type { Kept, Limits } from './types.js'
import { layOut, wholeOf, type Layout, type Whole, type Work } from './work.js'

/**
 * One outline and the rules it keeps so far.
 *
 * A rule goes in only if the outline can still be drawn with it and stays as
 * near to its source as was asked; otherwise it is left out and everything
 * before it stands. Rules are offered the surest first, many at once, and
 * halved until the one in the way is found.
 */
export interface Offer {
  rules: Rule[]
  /** What to say of the parts they are about. */
  says: [number, Kept][]
  /** How much of the outline it is about: the larger go first. */
  weight: number
  /** Tried in turn when this one cannot be kept. */
  instead?: Offer[]
}

export class Job {
  prims: Prim[]
  rules: Rule[] = []
  readonly kept: Set<Kept>[]
  readonly spans: Spans
  /** How far each part may end up from its points. */
  away: number[]
  private sweeps: number[] | null = null
  /** How far each corner may end up from where it was: the tip of a narrow one runs away when its sides barely move. */
  private patience: number[] = []
  private readonly tip: number
  /** Once it slid: how far from its own side each answering side is, seen from there. */
  private others: Pt[] = []

  private constructor(
    public work: Work,
    limits: Limits,
    size: number,
    thickness: number[],
  ) {
    this.prims = work.pieces.map((p) => p.prim)
    this.kept = work.pieces.map(() => new Set<Kept>())
    this.spans = { outline: work.outline, from: work.pieces.map((p) => p.from), to: work.pieces.map((p) => p.to) }
    // a small detail, or a thin stroke, has less room than the whole drawing has
    this.away = thickness.map((t) => Math.max(limits.follow, Math.min(limits.away, size * 0.1, t * 0.3)))
    this.tip = limits.away * 1.15
  }

  /**
   * An outline ready for rules: its parts joined, each pair that meets without
   * a corner touching exactly. Null when lines and arcs cannot draw it.
   */
  static of(work: Work, limits: Limits, all: Nearby): Job | null {
    const o = work.outline
    let l = Infinity
    let r = -Infinity
    let b = Infinity
    let t = -Infinity
    for (const p of wholePoints(work)) {
      l = Math.min(l, p[0])
      r = Math.max(r, p[0])
      b = Math.min(b, p[1])
      t = Math.max(t, p[1])
    }
    const job = new Job(work, limits, Math.hypot(r - l, t - b), work.pieces.map((p) => thicknessOf(o, p.from, p.to, all, limits.away * 4)))
    if (!job.join()) return null
    // joining may have asked for more than the rules are given: they begin from where it left the parts
    job.away = job.away.map((a, k) => Math.max(a, job.off(k) * 1.15))
    job.patience = job.wander(job.prims).map((d) => Math.max(job.tip, d * 1.05))
    return job
  }

  /** As it stands now, to go on from in another way. */
  copy(): Job {
    const to: Job = Object.assign(Object.create(Job.prototype), this)
    Object.assign(to, { rules: [...this.rules], kept: this.kept.map((k) => new Set(k)), away: [...this.away] })
    return to
  }

  private structure(): Rule[] {
    const { work: w } = this
    const rules: Rule[] = []
    w.pieces.forEach((p, k) => {
      const axis = p.over === 'start' ? w.axes.start : p.over === 'end' ? w.axes.end : undefined
      if (axis === undefined) return
      const n = normalOf(axis)
      if (p.prim.kind === 'arc') {
        rules.push({ kind: 'centred', of: k, n, d: n[0] * w.centre[0] + n[1] * w.centre[1] })
        this.kept[k].add('symmetric')
      } else {
        // square to the axis, the way it runs
        const up = axis + Math.PI / 2
        const same = Math.cos(up) * Math.cos(p.prim.phi) + Math.sin(up) * Math.sin(p.prim.phi) > 0
        rules.push({ kind: 'fix', of: k, what: 'phi', to: same ? up : up - Math.PI })
        this.kept[k].add('symmetric')
      }
    })
    w.joints.forEach((j, k) => j.smooth && rules.push({ kind: 'touch', a: k, b: k + 1 }))
    if (w.wrap?.joint.smooth) rules.push({ kind: 'touch', a: w.pieces.length - 1, b: 0, move: w.wrap.move })
    return rules
  }

  /** Solve with the joints alone, giving up the ones that cannot be. */
  private join(): boolean {
    const { work: w } = this
    for (let tries = 0; tries <= w.joints.length + 1; tries++) {
      for (const k of this.kept) k.clear()
      const rules = this.structure()
      const prims = solve(this.prims, this.spans, rules) ?? null
      if (prims && this.fits(prims, 1.6)) {
        this.prims = prims
        this.rules = rules
        this.sweeps = this.layout(prims)!.sweep
        for (const r of rules) {
          if (r.kind !== 'touch') continue
          this.kept[r.a].add('tangent')
          this.kept[r.b].add('tangent')
        }
        return true
      }
      // the joint that asks for the most becomes a corner
      const all = [...w.joints.map((j, k) => ({ j, a: w.pieces[k].prim, b: w.pieces[k + 1].prim })), ...(w.wrap ? [{ j: w.wrap.joint, a: w.pieces[w.pieces.length - 1].prim, b: w.pieces[0].prim }] : [])]
      const smooth = all.filter((x) => x.j.smooth)
      if (!smooth.length) break
      const turn = (x: (typeof all)[number]) => angleBetween(directionAt(x.a, x.j.at[0], x.j.at[1]), directionAt(x.b, x.j.at[0], x.j.at[1]))
      smooth.sort((x, y) => turn(y) - turn(x))[0].j.smooth = false
    }
    // corners alone, each held where it was: the parts of a shape drawn like nothing else still meet
    for (const k of this.kept) k.clear()
    const rules: Rule[] = []
    w.joints.forEach((j, k) => {
      if (!crossing(w.pieces[k].prim, w.pieces[k + 1].prim, j.at)) rules.push({ kind: 'through', of: k, at: j.at }, { kind: 'through', of: k + 1, at: j.at })
    })
    const all = [...this.structure(), ...rules]
    const prims = solve(this.prims, this.spans, all)
    if (!prims || !this.fits(prims, 2)) return false
    this.prims = prims
    this.rules = all
    this.sweeps = this.layout(prims)!.sweep
    return true
  }

  whole(prims: readonly Prim[] = this.prims): Whole {
    return wholeOf(this.work, prims)
  }

  private layout(prims: readonly Prim[]): Layout | null {
    return layOut(this.whole(prims))
  }

  /** How far each corner is from where it was. */
  private wander(prims: readonly Prim[]): number[] {
    const whole = this.whole(prims)
    const l = layOut(whole)
    return whole.joints.map((j, k) => (l && !j.smooth ? Math.hypot(l.to[k][0] - j.at[0], l.to[k][1] - j.at[1]) : 0))
  }

  private fits(prims: readonly Prim[], ease = 1): boolean {
    const w = this.work
    for (let k = 0; k < prims.length; k++) {
      if (farthest(w.outline, prims[k], this.spans.from[k], this.spans.to[k]) > this.away[k] * ease) return false
      for (const [tx, ty] of this.others) if (farthest(w.outline, movePrim({ mirror: false, angle: 0, tx, ty }, prims[k]), this.spans.from[k], this.spans.to[k]) > this.away[k] * ease) return false
    }
    const whole = this.whole(prims)
    const l = layOut(whole)
    if (!l) return false
    for (let k = 0; k < whole.joints.length; k++) {
      const j = whole.joints[k]
      if (!j.smooth && Math.hypot(l.to[k][0] - j.at[0], l.to[k][1] - j.at[1]) > (this.patience[k] ?? this.tip) * ease) return false
    }
    for (let k = 0; k < whole.prims.length; k++) {
      const p = whole.prims[k]
      if (p.kind !== 'arc') continue
      // an arc that would have to go the long way round is not the arc it was
      const piece = w.pieces[whole.base[k]]
      const was = this.sweeps?.[k] ?? ((w.outline.at[piece.to] - w.outline.at[piece.from]) * (piece.over ? 2 : 1)) / p.r
      if (Math.abs(l.sweep[k] - was) > 1.1) return false
    }
    return true
  }

  /** Put these in if the outline can keep them. `ease`: how much farther than usual it may go. */
  private accept(offers: readonly Offer[], ease: number): boolean {
    const rules = [...this.rules, ...offers.flatMap((o) => o.rules)]
    const prims = solve(this.prims, this.spans, rules)
    if (!prims || !this.fits(prims, ease)) return false
    this.prims = prims
    this.rules = rules
    for (const o of offers) for (const [k, what] of o.says) this.kept[k].add(what)
    return true
  }

  /**
   * Its middle somewhere else, for one that is symmetric by itself: the side
   * that is solved and the one that answers it are then both where they can be
   * measured. What it was given goes along. False, and nothing moved, when that
   * takes it too far.
   */
  slide(dx: number, dy: number): boolean {
    const { work: was, prims: before, rules } = this
    const moved = (g: Iso): Iso => {
      const [tx, ty] = applyIso(g, -dx, -dy)
      return { ...g, tx: tx + dx, ty: ty + dy }
    }
    const others = this.others
    const seen = new Map<string, Pt>()
    for (const g of was.copies) {
      const [x, y] = applyIso({ ...g, tx: 0, ty: 0 }, 1, 0)
      const [u, v] = applyIso({ ...g, tx: 0, ty: 0 }, 0, 1)
      const by: Pt = [x * dx + y * dy - dx, u * dx + v * dy - dy]
      if (Math.hypot(...by) > 1e-9) seen.set(by.map((n) => n.toFixed(9)).join(), by)
    }
    this.others = others.length ? others : [...seen.values()]
    this.work = { ...was, centre: [was.centre[0] + dx, was.centre[1] + dy], copies: was.copies.map(moved), wrap: was.wrap && { ...was.wrap, move: moved(was.wrap.move) } }
    const held = rules.map((r): Rule => {
      if (r.kind === 'touch') return r.move ? { ...r, move: moved(r.move) } : r
      if (r.kind === 'through') return { ...r, at: [r.at[0] + dx, r.at[1] + dy] }
      if (r.kind === 'centred') return { ...r, d: r.d + r.n[0] * dx + r.n[1] * dy }
      const p = before[r.of]
      const n = p.kind === 'line' ? normalOf(p.phi) : null
      return { ...r, to: r.to + (r.what === 'cx' ? dx : r.what === 'cy' ? dy : r.what === 'd' && n ? n[0] * dx + n[1] * dy : 0) }
    })
    const prims = solve(before.map((p) => movePrim({ mirror: false, angle: 0, tx: dx, ty: dy }, p)), this.spans, held)
    if (prims && this.fits(prims)) {
      this.prims = prims
      this.rules = held
      return true
    }
    this.work = was
    this.others = others
    return false
  }

  /** What somebody decided moved parts from their points: the rules after it have the room they would have had. */
  settle(): void {
    this.away = this.away.map((a, k) => a + this.off(k))
  }

  offer(list: readonly Offer[], ease = 1): void {
    const sorted = [...list].sort((a, b) => b.weight - a.weight)
    const put = (some: readonly Offer[]): void => {
      if (!some.length || this.accept(some, ease)) return
      if (some.length > 1) {
        const half = some.length >> 1
        put(some.slice(0, half))
        put(some.slice(half))
        return
      }
      for (const other of some[0].instead ?? []) if (this.accept([other], ease)) return
    }
    put(sorted)
  }

  /** Whether a number of a part is already decided: moving it would break a rule. */
  fixed(k: number, what: 'phi' | 'd' | 'cx' | 'cy' | 'r'): boolean {
    return this.rules.some((r) => r.kind === 'fix' && r.of === k && r.what === what)
  }

  length(k: number): number {
    return this.work.outline.at[this.spans.to[k]] - this.work.outline.at[this.spans.from[k]]
  }

  off(k: number): number {
    return farthest(this.work.outline, this.prims[k], this.spans.from[k], this.spans.to[k])
  }
}

function wholePoints(w: Work): Pt[] {
  const o = w.outline
  const out: Pt[] = []
  for (const g of w.copies) {
    const c = Math.cos(g.angle)
    const s = Math.sin(g.angle)
    for (let i = 0; i < o.n; i++) out.push([(g.mirror ? c * o.x[i] + s * o.y[i] : c * o.x[i] - s * o.y[i]) + g.tx, (g.mirror ? s * o.x[i] - c * o.y[i] : s * o.x[i] + c * o.y[i]) + g.ty])
  }
  return out
}

/** How near the other side of the stroke is, where it is near. */
function thicknessOf(o: Outline, from: number, to: number, all: Nearby, upTo: number): number {
  let least = upTo
  for (let i = from + 1; i < to; i++) {
    const [dx, dy] = [o.outX[i], o.outY[i]]
    const d = all.nearest(o.x[i], o.y[i], undefined, (x, y) => x * dx + y * dy < -0.9 * Math.hypot(x, y))
    // the two sides of a sharp corner are near each other without being a stroke
    if (d && d.distance > 1e-4 && d.distance < least && Math.min(o.at[i] - o.at[from], o.at[to] - o.at[i]) > d.distance * 6) least = d.distance
  }
  return least
}
