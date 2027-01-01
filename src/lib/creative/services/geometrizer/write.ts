import type { Pt } from '../construction/geom.js'
import type { VectorPath } from '../construction/items.js'
import { ellipsePath, pathOf } from './emit.js'
import type { Job } from './job.js'
import { DEG, modulo, movedWhole, roundOff } from './member.js'
import { placesFor } from './module.js'
import { boxOf, directionOf, Nearby, outlineOf, type Outline } from './outline.js'
import { applyIso, normalOf, type Prim } from './primitives.js'
import type { Ruled } from './rules.js'
import type { Symmetry } from './symmetry.js'
import { LIMITS, type Figure, type GeometrizeOptions, type GeometrizeResult, type OutlineResult, type Part } from './types.js'
import { layOut } from './work.js'

/** What the rules left, as paths and as the parts they are made of. */

interface Found {
  origin: Pt
  scale: number
  sym: Symmetry
  limits: (typeof LIMITS)['balanced']
  all: GeometrizeOptions
}

export function written({ members, grid, built }: Ruled, outlines: readonly Outline[], sources: readonly Outline[], f: Found): GeometrizeResult {
  const { origin, scale } = f
  const drawn = members.filter((m) => m.outline)
  const out = (p: Pt): Pt => [p[0] * scale + origin[0], p[1] * scale + origin[1]]
  const back = (path: VectorPath): VectorPath => ({ ...path, points: path.points.map((q) => ({ ...q, anchor: out(q.anchor), left: out(q.left), right: out(q.right) })) })
  const degrees = (a: number) => Math.round(modulo(a, Math.PI) / DEG * 1e6) / 1e6 % 180

  const images = new Map<number, number>()
  for (const m of drawn) if (m.image) images.set(m.image.of, (images.get(m.image.of) ?? 1) + 1)
  // an open outline's end stays where the line or arc is nearest to it, or goes to the grid along it
  const end = (p: Pt, prim: Prim): Pt => {
    if (prim.kind === 'arc') {
      const l = Math.hypot(p[0] - prim.cx, p[1] - prim.cy) || 1
      return [prim.cx + ((p[0] - prim.cx) / l) * prim.r, prim.cy + ((p[1] - prim.cy) / l) * prim.r]
    }
    const x = placesFor(p[0], grid.x, grid.size, grid.divisions, f.limits.reach)[0] ?? p[0]
    const y = placesFor(p[1], grid.y, grid.size, grid.divisions, f.limits.reach)[0] ?? p[1]
    const q: Pt = Math.abs(Math.cos(prim.phi)) > Math.abs(Math.sin(prim.phi)) ? [x, p[1]] : [p[0], y]
    // along the line, so that the grid's coordinate is the one that is kept
    const n = normalOf(prim.phi)
    const e = prim.d - (n[0] * q[0] + n[1] * q[1])
    return Math.abs(n[1]) > Math.abs(n[0]) ? [q[0], q[1] + e / n[1]] : [q[0] + e / n[0], q[1]]
  }

  let vary = 0
  let ruled = 0
  let farthestOff = 0
  const results = members.map((m, at): OutlineResult => {
    const keep: OutlineResult = { key: m.path.key, state: 'kept', path: m.path, parts: [], figures: [], anchorsBefore: m.path.points.length, anchorsAfter: m.path.points.length, off: 0 }
    const i = drawn.indexOf(m)
    if (i < 0) return keep
    const source = m.image ? drawn[m.image.of] : m
    const times = (m.image ? 0 : images.get(i) ?? 1)
    const parts: Part[] = []
    const figures: Figure[] = []
    const first = m.image ? members.indexOf(source) + 1 : at + 1
    let path: VectorPath
    if (source.round) {
      const r = source.round
      let shape = r.shape
      let s = r.s
      if (m.image) {
        const [cx, cy] = applyIso(m.image.move, shape.cx, shape.cy)
        shape = { ...shape, cx, cy, rotation: m.image.move.mirror ? m.image.move.angle - shape.rotation : m.image.move.angle + shape.rotation }
        if (r.kind === 'circle') shape.rotation = 0
        s = directionOf(outlines[i])
      }
      path = ellipsePath(m.path.key, shape, s)
      const round = { kind: r.kind, centre: out([shape.cx, shape.cy]), ...(r.kind === 'circle' ? { radius: shape.rx * scale } : { radii: [shape.rx * scale, shape.ry * scale] as [number, number], angle: degrees(shape.rotation) }) }
      figures.push({ of: `${first}.1`, ...round })
      if (!m.image) {
        const need = r.kind === 'circle' ? 3 : 5
        const has = (r.kept.has('decided') ? need : 0) || (r.kept.has('radius') || r.kept.has('equal') ? 1 : 0) + (r.kept.has('centre') ? 2 : 0) + (r.kind === 'ellipse' ? (r.kept.has('radius') ? 1 : 0) + (r.kept.has('angle') ? 1 : 0) : 0)
        vary += need
        ruled += has
        parts.push({
          id: `${at + 1}.1`, ...round,
          kept: [...r.kept], free: has < need, off: roundOff(r, shape, outlines[i]) * scale, times,
        })
      }
    } else {
      const job = source.job
      const whole = job && (m.image ? movedWhole(job.whole(), m.image.move) : job.whole())
      const l = whole && (layOut(whole, end) ?? layOut(whole))
      if (!job || !whole || !l) return keep
      path = pathOf(m.path.key, whole, l)
      const last = whole.prims.length - 1
      whole.prims.forEach((p, j) => {
        const common = { of: `${first}.${whole.base[j] + 1}`, from: out(l.from[j]), to: out(l.to[j]), smooth: (whole.closed || j < last) && !!whole.joints[j]?.smooth }
        figures.push(p.kind === 'line' ? { ...common, kind: 'line', angle: degrees(p.phi) } : { ...common, kind: 'arc', centre: out([p.cx, p.cy]), radius: p.r * scale, sweep: (l.sweep[j] / DEG) * p.s })
      })
      if (!m.image) {
        const freedom = freedomOf(job)
        vary += freedom.vary
        ruled += freedom.ruled
        job.prims.forEach((_, k) => {
          const j = whole.base.indexOf(k)
          const p = whole.prims[j]
          const repeated = whole.base.filter((b) => b === k).length * times
          const common = { id: `${at + 1}.${k + 1}`, from: out(l.from[j]), to: out(l.to[j]), kept: [...job.kept[k]], free: freedom.free[k], off: job.off(k) * scale, times: repeated }
          parts.push(p.kind === 'line' ? { ...common, kind: 'line', angle: degrees(p.phi) } : { ...common, kind: 'arc', centre: out([p.cx, p.cy]), radius: p.r * scale, sweep: (l.sweep[j] / DEG) })
        })
      }
    }
    const off = apart(path, sources[i])
    farthestOff = Math.max(farthestOff, off)
    const rules = (m.image ? [1] : parts.flatMap((p) => p.kept.filter((k) => k !== 'tangent'))).length
    return { key: m.path.key, state: rules ? 'geometrized' : 'rebuilt', path: back(path), parts, figures, anchorsBefore: m.path.points.length, anchorsAfter: path.points.length, off: off * scale }
  })

  const box = boxOf(outlines)
  const line = (v: number, from: number, round: (n: number) => number) => round((v - from) / grid.size)
  const slack = Math.min(0.35, f.limits.away / grid.size)
  const c0 = line(box.l, grid.x, (n) => Math.floor(n + slack))
  const c1 = line(box.r, grid.x, (n) => Math.ceil(n - slack))
  const r0 = line(box.b, grid.y, (n) => Math.floor(n + slack))
  const r1 = line(box.t, grid.y, (n) => Math.ceil(n - slack))
  const [x0, y0] = out([grid.x + c0 * grid.size, grid.y + r0 * grid.size])
  return {
    outlines: results,
    grid: { size: grid.size * scale, origin: [x0, y0], x0, y0, cols: Math.max(1, c1 - c0), rows: Math.max(1, r1 - r0), found: grid.found && f.all.grid === 'auto', confidence: grid.confidence, ...built },
    fidelity: f.all.fidelity,
    symmetry: { turns: f.sym.turns, axes: f.sym.axes.map(degrees), centre: out(f.sym.centre) },
    ruled: vary ? Math.min(1, ruled / vary) : 0,
    off: farthestOff * scale,
    offRelative: farthestOff,
  }
}

/** How many of an outline's numbers are left, and which parts they are of. */
function freedomOf(job: Job): { vary: number; ruled: number; free: boolean[] } {
  const numbers = job.prims.flatMap((p, k) => (p.kind === 'line' ? (['phi', 'd'] as const) : (['cx', 'cy', 'r'] as const)).map((what) => ({ k, what })))
  const rows = job.rules.filter((r) => r.kind !== 'fix')
  const touches = rows.filter((r) => r.kind === 'touch').length
  const left = new Map<number, number>()
  for (const n of numbers) if (!job.fixed(n.k, n.what)) left.set(n.k, (left.get(n.k) ?? 0) + 1)
  // a rule between two parts settles one number of whichever still has one to settle
  const open = rows.map((r) => (r.kind === 'touch' ? [r.a, r.b] : [r.of]))
  let changed = true
  while (changed) {
    changed = false
    for (let i = open.length - 1; i >= 0; i--) {
      const can = open[i].filter((k) => (left.get(k) ?? 0) > 0)
      if (can.length === 1 || (can.length > 1 && !open.some((o) => o.filter((k) => (left.get(k) ?? 0) > 0).length === 1))) {
        const k = can.sort((a, b) => left.get(a)! - left.get(b)!)[0]
        left.set(k, left.get(k)! - 1)
        open.splice(i, 1)
        changed = true
      } else if (!can.length) open.splice(i, 1)
    }
  }
  const remain = [...left.values()].reduce((s, v) => s + v, 0)
  const vary = Math.max(1, numbers.length - touches)
  return { vary, ruled: Math.max(0, vary - remain), free: job.prims.map((_, k) => (left.get(k) ?? 0) > 0) }
}

/** How far a path's curve gets from the outline it was made from, and the outline from it. */
export function apart(path: VectorPath, o: Outline): number {
  const drawn = outlineOf(path, [0, 0], 1, 0.004)
  if (!drawn) return 0
  const cell = 0.05
  const a = new Nearby([o], cell)
  const b = new Nearby([drawn], cell)
  let most = 0
  for (let i = 0; i < drawn.n; i++) most = Math.max(most, a.nearest(drawn.x[i], drawn.y[i])?.distance ?? cell)
  for (let i = 0; i < o.n; i++) most = Math.max(most, b.nearest(o.x[i], o.y[i])?.distance ?? cell)
  return most
}
