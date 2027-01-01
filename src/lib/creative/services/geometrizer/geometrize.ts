import type { Pt } from '../construction/geom.js'
import type { VectorPath } from '../construction/items.js'
import { crossings } from './crossings.js'
import { pathOf } from './emit.js'
import { ellipseOffset, wholeCircle, wholeEllipse } from './fit.js'
import { Job } from './job.js'
import { tiltOf } from './level.js'
import { DEG, halfTurn, roundsOf, wholeAt, type Member } from './member.js'
import { findModule, gridOver, type Evidence, type Module, type Weighed } from './module.js'
import { boxOf, directionOf, Nearby, outlineOf, turnedBy, type Outline } from './outline.js'
import { offsetFrom, type Iso } from './primitives.js'
import { ruledOn, type Turn } from './rules.js'
import { imagesUnder, movesOf, symmetryOf, type Symmetry } from './symmetry.js'
import { besidesOf, systemsFor, worthOf, type Beside } from './system.js'
import { DEFAULT_OPTIONS, LIMITS, type Fidelity, type GeometrizeOptions, type GeometrizeResult, type Limits } from './types.js'
import { layOut, workOf, type Whole } from './work.js'
import { apart, written } from './write.js'

/**
 * The geometrizer: any outline, rebuilt from lines and arcs that follow rules.
 *
 *  1. **Read** each outline as points along it, whatever it was drawn with.
 *     A drawing that stands a little crooked is put level.
 *  2. **Symmetry**, of the whole drawing and of each outline: one part is
 *     solved and the rest is its images.
 *  3. **Parts**: the fewest lines and arcs that draw it, by dynamic programming.
 *  4. **Joints**: what passed without a corner touches exactly.
 *  5. **The module** the mark is built with, or a grid asked for. A few are tried,
 *     and the one that measures the most of it, strokes and gaps too, is its own.
 *  6. **Rules**, the surest first: angles, equal radii, radii, positions,
 *     centres, widths of slanted strokes, corners on nodes. Each is kept to the last digit or left out.
 *  7. **Write** the outline again, with an anchor only where one means something.
 *
 * It never fails: an outline no rule suits is rebuilt without any, and one
 * lines and arcs cannot draw stays as it was. Pure, and shared with the
 * server: an agent works with the very engine the panel does.
 *
 * Coordinates are the construction engine's, y up, in any unit.
 */

/** A drawing crooked by less than this is level: the angles' own rules see to the rest. */
const LEVEL = 0.03 * DEG

const NONE: Symmetry = { centre: [0, 0], turns: 1, axes: [], miss: 0 }

export function geometrize(paths: readonly VectorPath[], asked: Partial<GeometrizeOptions> = {}): GeometrizeResult {
  const options = { ...DEFAULT_OPTIONS, ...asked }
  const before = crossings(paths).size
  let result = attempt(paths, options)
  // outlines that did not cross do not begin to: less is asked of them until they no longer do
  const less: Fidelity[] = options.fidelity === 'geometric' ? ['balanced', 'conservative'] : options.fidelity === 'balanced' ? ['conservative'] : []
  let crossed = crossings(result.outlines.map((o) => o.path))
  for (const fidelity of less) {
    if (crossed.size <= before) return result
    result = attempt(paths, { ...options, fidelity })
    crossed = crossings(result.outlines.map((o) => o.path))
  }
  if (crossed.size <= before) return result
  const wrong = new Set([...crossed].flatMap((pair) => pair.split(' ').map(Number)))
  return { ...result, outlines: result.outlines.map((o, i) => (wrong.has(i) ? { ...o, state: 'kept', path: paths[i], parts: [], figures: [], anchorsAfter: o.anchorsBefore, off: 0 } : o)) }
}

function attempt(paths: readonly VectorPath[], options: GeometrizeOptions): GeometrizeResult {
  const limits = LIMITS[options.fidelity]
  const { origin, scale } = frameOf(paths)
  const members: Member[] = paths.map((path) => ({ path, outline: outlineOf(path, origin, scale, Math.min(0.006, limits.follow * 1.3)), image: null, job: null, round: null }))
  const drawn = members.filter((m) => m.outline)
  // a small outline in a large drawing keeps its own shape: what it may do is measured on itself too
  const sizes = drawn.map((m) => sizeOf(m.outline!))
  const roomOf = (i: number) => Math.min(1, sizes[i] * 2.4)
  const own = drawn.map((_, i): Limits => ({ ...limits, follow: Math.max(limits.follow * roomOf(i), 0.0008), reach: limits.reach * roomOf(i), away: limits.away * roomOf(i) }))
  const sources = drawn.map((m) => m.outline!)
  if (!sources.length) return nothing(paths, origin, scale, options.fidelity)

  /* ---- symmetry ---- */

  const seen: Symmetry = options.symmetry ? symmetryOf(sources, limits.reach) : NONE
  // what is only recognised stays where it stands
  const tilt = options.rules === false ? 0 : tiltOf(sources, seen, Math.min(limits.degrees * DEG, limits.away * 1.6))
  const outlines = Math.abs(tilt) > LEVEL ? sources.map((o) => turnedBy(o, -tilt)) : sources
  let sym = options.symmetry && outlines !== sources ? symmetryOf(outlines, limits.reach) : seen
  drawn.forEach((m, i) => (m.outline = outlines[i]))
  const stays: Iso[][] = drawn.map(() => [])
  let moves = movesOf(sym).slice(1)
  if (moves.length && drawn.length > 1) {
    let images = moves.map((g) => imagesUnder(outlines, g, own.map((l) => l.reach)))
    // a drawing whose details do not come back is not symmetric for being so from afar
    const total = outlines.reduce((s, o) => s + o.length, 0)
    const back = (to: readonly number[]) => to.reduce((s, j, i) => s + (j >= 0 ? outlines[i].length : 0), 0) / total
    if (images.some((to) => back(to) < 0.85)) {
      sym = NONE
      moves = []
      images = []
    }
    // the one that stands straightest is the one solved: the grid has something to say of it
    const order = outlines.map((o, i) => ({ i, straight: straightness(o, sym.centre, limits.reach) })).sort((a, b) => b.straight - a.straight || a.i - b.i)
    const rank = new Map(order.map(({ i }, r) => [i, r]))
    order.forEach(({ i }) => {
      if (drawn[i].image) return
      images.forEach((to, k) => {
        const j = to[i]
        if (j === i) stays[i].push(moves[k])
        else if (j >= 0 && rank.get(j)! > rank.get(i)! && !drawn[j].image) drawn[j].image = { of: i, move: moves[k] }
      })
    })
  } else stays[0].push(...moves)

  /* ---- parts and joints ---- */

  const near = new Nearby(outlines, Math.max(0.03, limits.away * 4))
  drawn.forEach((m, i) => {
    if (m.image) return
    const o = outlines[i]
    const mine = own[i]
    const circle = wholeCircle(o, mine.follow * 1.6)
    const ellipse = circle ? null : wholeEllipse(o, mine.follow)
    const size = o.length / 4
    if (circle || ellipse) {
      const shape = circle ? { cx: circle.cx, cy: circle.cy, rx: circle.r, ry: circle.r, rotation: 0 } : ellipse!
      m.round = { kind: circle ? 'circle' : 'ellipse', shape, s: directionOf(o), limit: Math.min(mine.away, size * 0.1), kept: new Set() }
      return
    }
    // what the drawing does as a whole counts first, then what this outline does alone
    const alone = options.symmetry ? ownSymmetry(o, sym, stays[i], mine.reach) : NONE
    // what cannot be joined, or joined is not the outline any more, is taken apart again, without its symmetry, then more loosely, then more closely
    const ways: [Symmetry, number][] = [[alone, 1], [NONE, 1], [NONE, 1.7], [NONE, 0.5]]
    let least = Infinity
    for (const [symmetry, follow] of ways) {
      if (symmetry === NONE && follow === 1 && alone === NONE) continue
      const job = Job.of(workOf(o, mine.follow * follow, symmetry), { ...mine, follow: mine.follow * Math.max(1, follow) }, near)
      const whole = job?.whole()
      const l = whole && layOut(whole)
      const off = whole && l ? apart(pathOf(m.path.key, whole, l), o) : Infinity
      if (off >= least) continue
      least = off
      m.job = job
      if (off <= mine.away * 1.2) break
    }
  })

  /* ---- the grid ---- */

  const wholes = drawn.map((_, i) => wholeAt(drawn, i))
  const besides = besidesOf(wholes, roundsOf(drawn).filter((r) => r.shape.rx === r.shape.ry).map(({ i, shape, w }) => ({ i, at: [shape.cx, shape.cy], r: shape.rx, w })), 0.004)
  const evidence = evidenceOf(drawn, outlines, wholes, besides, sym)
  const upright = sym.axes.some((a) => Math.abs(Math.cos(a)) < 1e-6)
  const level = sym.axes.some((a) => Math.abs(Math.sin(a)) < 1e-6)
  const held = { x: upright || sym.turns > 1 ? sym.centre[0] : null, y: level || sym.turns > 1 ? sym.centre[1] : null }
  const middle = origin.map((v) => v / scale) as Pt
  const unit = options.unit ? options.unit / scale : 0
  const modules = (options.grid === 'auto' ? modulesOf(evidence, limits.reach, held) : [{ ...gridOver(evidence.box, options.grid, { x: null, y: null }), found: true, confidence: 1 }])
    .map((m) => (options.grid === 'auto' && unit ? onUnits(rounded(m, unit, evidence, limits.reach), unit, middle, held) : m))
  const turn: Turn = { angle: outlines === sources ? 0 : tilt, origin, scale }
  const all = { outlines, besides, sym, limits, options, noise: evidence.noise, turn }
  if (modules.length === 1) return written(ruledOn(members, modules[0], all), outlines, sources, { origin, scale, sym, limits, all: options })
  // each is tried on the mark as it is, before what somebody decided: a decision does not change the module it is measured in
  const tried = modules.map((m) => ruledOn(members, m, { ...all, options: { ...options, decisions: undefined, keep: undefined, force: undefined } }))
  const best = tried.sort((a, b) => worthOf(b.built, b.grid, limits.reach, b.moved) - worthOf(a.built, a.grid, limits.reach, a.moved))[0]
  const told = Object.keys(options.decisions ?? {}).length || options.keep?.length || options.force?.length
  return written(told ? ruledOn(members, best.module, all) : best, outlines, sources, { origin, scale, sym, limits, all: options })
}

/** The modules worth trying on a mark: its own, if it has one, and those that could build the most of it. */
function modulesOf(e: Evidence, reach: number, held: { x: number | null; y: number | null }): Module[] {
  const own = findModule(e, reach * 0.75, held)
  const others = systemsFor(e, reach, held, 4).filter((m) => !own.found || Math.abs(m.size / own.size - 1) > 0.02)
  return own.found ? [own, ...others.slice(0, 3)] : others
}

function frameOf(paths: readonly VectorPath[]): { origin: Pt; scale: number } {
  let l = Infinity
  let r = -Infinity
  let b = Infinity
  let t = -Infinity
  for (const p of paths) {
    for (const q of p.points) {
      l = Math.min(l, q.anchor[0])
      r = Math.max(r, q.anchor[0])
      b = Math.min(b, q.anchor[1])
      t = Math.max(t, q.anchor[1])
    }
  }
  if (!Number.isFinite(l)) return { origin: [0, 0], scale: 1 }
  return { origin: [(l + r) / 2, (b + t) / 2], scale: Math.hypot(r - l, t - b) || 1 }
}

function nothing(paths: readonly VectorPath[], origin: Pt, scale: number, fidelity: Fidelity): GeometrizeResult {
  return {
    outlines: paths.map((path) => ({ key: path.key, state: 'kept', path, parts: [], figures: [], anchorsBefore: path.points.length, anchorsAfter: path.points.length, off: 0 })),
    grid: { size: scale / 16, origin, x0: origin[0], y0: origin[1], cols: 16, rows: 16, found: false, confidence: 0, whole: 0, half: 0 },
    symmetry: { turns: 1, axes: [], centre: origin },
    fidelity,
    ruled: 0,
    off: 0,
    offRelative: 0,
  }
}

function sizeOf(o: Outline): number {
  const b = boxOf([o])
  return Math.hypot(b.r - b.l, b.t - b.b)
}

/** How much of an outline is level, upright, or right above, below or beside the middle of the drawing. */
function straightness(o: Outline, centre: Pt, tol: number): number {
  let along = 0
  let x = 0
  let y = 0
  for (let i = 0; i < o.n; i++) {
    if (Math.min(Math.abs(o.outX[i]), Math.abs(o.outY[i])) < 0.02) along += o.w[i]
    x += o.x[i] * o.w[i]
    y += o.y[i] * o.w[i]
  }
  const beside = Math.min(Math.abs(x / o.length - centre[0]), Math.abs(y / o.length - centre[1])) < tol
  return Math.round((along / o.length) * 20) / 20 + (beside ? 1 : 0)
}

function ownSymmetry(o: Outline, sym: Symmetry, stays: readonly Iso[], tol: number): Symmetry {
  const alone = symmetryOf([o], tol)
  const order = (s: Symmetry) => s.turns * (s.axes.length ? 2 : 1)
  const turns = stays.filter((g) => !g.mirror).length + 1
  const axes = stays.filter((g) => g.mirror).map((g) => g.angle / 2)
  const together: Symmetry = { centre: sym.centre, turns, axes, miss: sym.miss }
  // its own only when it says more, and agrees with the drawing's about where the middle is
  return order(alone) > order(together) && (order(together) === 1 || Math.hypot(alone.centre[0] - sym.centre[0], alone.centre[1] - sym.centre[1]) < tol * 0.5) ? { ...alone, centre: order(together) === 1 ? alone.centre : sym.centre } : together
}

function evidenceOf(drawn: readonly Member[], outlines: readonly Outline[], wholes: readonly (Whole | null)[], besides: readonly Beside[], sym: Symmetry): Evidence {
  const e: Evidence = { x: [], y: [], radii: [], widths: besides.map(({ v, w }) => ({ v, w })), box: boxOf(outlines), noise: Math.max(noiseOf(drawn), sym.miss * 0.8) }
  drawn.forEach((m, i) => {
    const source = m
    // an image says again what its source said
    if (m.image) return
    if (source.round) {
      const r = source.round.shape
      e.x.push({ v: r.cx, w: r.rx * 2 })
      e.y.push({ v: r.cy, w: r.ry * 2 })
      if (Math.abs(Math.sin(r.rotation * 2)) < 0.02) e.radii.push({ v: r.rx, w: r.rx * 2 }, ...(source.round.kind === 'ellipse' ? [{ v: r.ry, w: r.ry * 2 }] : []))
      return
    }
    const w = wholes[i]
    const l = w && layOut(w)
    if (!w || !l) return
    w.prims.forEach((p, k) => {
      if (p.kind === 'line') {
        const length = Math.hypot(l.to[k][0] - l.from[k][0], l.to[k][1] - l.from[k][1])
        if (Math.abs(Math.cos(p.phi)) < 0.045) e.x.push({ v: (l.from[k][0] + l.to[k][0]) / 2, w: length })
        else if (Math.abs(Math.sin(p.phi)) < 0.045) e.y.push({ v: (l.from[k][1] + l.to[k][1]) / 2, w: length })
        return
      }
      const weight = Math.min(l.sweep[k] * p.r, p.r * 1.5) * 0.6
      if (p.r > 1 || l.sweep[k] < 0.5) return
      e.x.push({ v: p.cx, w: weight })
      e.y.push({ v: p.cy, w: weight })
      e.radii.push({ v: p.r, w: weight })
    })
    w.joints.forEach((j, k) => {
      if (j.smooth) return
      e.x.push({ v: l.to[k][0], w: 0.09 })
      e.y.push({ v: l.to[k][1], w: 0.09 })
    })
  })
  const edge = (list: Weighed[], ...vs: number[]) => vs.forEach((v) => list.push({ v, w: 0.1 }))
  const ends = (w: Whole | null) => w?.ends?.forEach(([x, y]) => {
    e.x.push({ v: x, w: 0.1 })
    e.y.push({ v: y, w: 0.1 })
  })
  wholes.forEach((w, i) => !drawn[i].image && ends(w))
  // where a drawing of five turns ends, left and right, is nobody's choice
  if (sym.turns === 1 || sym.turns === 2 || sym.turns === 4) {
    edge(e.x, e.box.l, e.box.r)
    edge(e.y, e.box.b, e.box.t)
  }
  return e
}

/** How closely the drawing keeps to its own lines and arcs, before any rule: how well it was drawn. */
function noiseOf(drawn: readonly Member[]): number {
  let sum = 0
  let length = 0
  let slant = 0
  let lines = 0
  const add = (o: Outline, i: number, off: number) => {
    sum += off * off * o.w[i]
    length += o.w[i]
  }
  for (const m of drawn) {
    const o = m.outline!
    if (m.round?.kind === 'circle') {
      const r = m.round.shape
      for (let i = 0; i < o.n; i++) add(o, i, Math.hypot(o.x[i] - r.cx, o.y[i] - r.cy) - r.rx)
    } else if (m.round) for (let i = 0; i < o.n; i++) add(o, i, ellipseOffset(m.round.shape, o.x[i], o.y[i]))
    else if (m.job) m.job.prims.forEach((p, k) => {
      const part = m.job!.work.outline
      for (let i = m.job!.spans.from[k]; i <= m.job!.spans.to[k]; i++) add(part, i, offsetFrom(p, part.x[i], part.y[i]))
      if (p.kind !== 'line') return
      // a line a little off level was meant level, and says how steady the hand was
      const off = Math.abs(halfTurn(p.phi, 15 * DEG))
      if (off > 1.5 * DEG) return
      const w = m.job!.length(k)
      slant += ((w * off) / 3) * w
      lines += w
    })
  }
  return Math.max(length ? Math.sqrt(sum / length) : 0, lines ? slant / lines : 0)
}

/** A module a hair from a whole number of the drawing's units, or a half, is that. */
function rounded(m: Module, unit: number, e: Evidence, reach: number): Module {
  const side = Math.max(e.box.r - e.box.l, e.box.t - e.box.b)
  for (const step of [10, 5, 1, 0.5]) {
    const size = Math.max(1, Math.round(m.size / (unit * step))) * unit * step
    if ((Math.abs(size - m.size) * side) / m.size / 2 > reach * 0.45) continue
    // about the middle, so that what it moves it moves evenly both ways
    const about = (phase: number, mid: number) => {
      const k = Math.round((mid - phase) / m.size)
      return phase + k * m.size - k * size
    }
    return { ...m, size, x: about(m.x, (e.box.l + e.box.r) / 2), y: about(m.y, (e.box.b + e.box.t) / 2) }
  }
  return m
}

/** A grid of whole units begins on a whole unit of the document too, where no axis of symmetry holds it. */
function onUnits(m: Module, unit: number, origin: Pt, held: { x: number | null; y: number | null }): Module {
  if (Math.abs(m.size / unit - Math.round(m.size / unit)) > 1e-6) return m
  const near = (v: number, o: number) => Math.round((v + o) / unit) * unit - o
  return { ...m, x: held.x === null ? near(m.x, origin[0]) : m.x, y: held.y === null ? near(m.y, origin[1]) : m.y }
}
