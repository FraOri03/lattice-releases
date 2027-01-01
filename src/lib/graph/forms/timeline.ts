import type { LatticeGraphNode } from '../graphTypes'
import type { FormInput, FormLayout, FormMark, Vec3 } from './types'

/**
 * Time: when each item was last changed.
 *
 * After Variable's grids of instanced marks by year. Left to right is time,
 * each lane is a territory, and items that fall in the same slot stack, so the
 * height of a pile is a count. Items with no date — a tag has none — are left
 * off, and the view says how many.
 */

export const TIMELINE_WIDTH = 220
const DAY = 86_400_000

export interface TimelineLane {
  readonly id: string
  readonly z: number
}
export interface TimelineTick {
  readonly at: number
  readonly x: number
}
export interface TimelineLayout extends FormLayout {
  readonly lanes: readonly TimelineLane[]
  readonly ticks: readonly TimelineTick[]
  readonly undated: number
  /** The slot's width in days, for the legend. */
  readonly slotDays: number
  readonly depth: number
}

const dateOf = (n: LatticeGraphNode): number | null => {
  const t = n.updatedAt ? Date.parse(n.updatedAt) : NaN
  return Number.isFinite(t) && t > 0 ? t : null
}

export function timelineLayout(input: FormInput): TimelineLayout {
  const dated = input.nodes.flatMap((node) => {
    const t = dateOf(node)
    return t === null ? [] : [{ node, t }]
  })
  const undated = input.nodes.length - dated.length
  const groups = [...new Set(dated.map((d) => input.groupOf(d.node)))].sort(
    (a, b) =>
      dated.filter((d) => input.groupOf(d.node) === b).length - dated.filter((d) => input.groupOf(d.node) === a).length || (a < b ? -1 : 1),
  )
  const gap = groups.length > 1 ? Math.min(20, 130 / (groups.length - 1)) : 0
  const depth = gap * (groups.length - 1)
  // the longest pile at the back, so it hides nothing in front of it
  const lanes = groups.map((id, i) => ({ id, z: -depth / 2 + i * gap }))
  const laneZ = new Map(lanes.map((l) => [l.id, l.z]))

  let first = Infinity
  let last = -Infinity
  for (const { t } of dated) {
    first = Math.min(first, t)
    last = Math.max(last, t)
  }
  if (!dated.length) first = last = 0
  // a project made in one afternoon still gets a day either side of it
  if (last - first < DAY) {
    first -= DAY / 2
    last += DAY / 2
  }
  const span = last - first
  const slots = 44
  const x = (t: number) => -TIMELINE_WIDTH / 2 + ((t - first) / span) * TIMELINE_WIDTH
  const step = 5
  const pile = new Map<string, number>()
  const positions = new Map<string, Vec3>()
  let top = 0
  for (const { node, t } of [...dated].sort((a, b) => a.t - b.t || (a.node.id < b.node.id ? -1 : 1))) {
    const slot = Math.min(slots - 1, Math.floor(((t - first) / span) * slots))
    const g = input.groupOf(node)
    const key = `${g}\u0000${slot}`
    const height = pile.get(key) ?? 0
    pile.set(key, height + 1)
    const y = 3 + height * step
    top = Math.max(top, y)
    positions.set(node.id, [-TIMELINE_WIDTH / 2 + ((slot + 0.5) / slots) * TIMELINE_WIDTH, y, laneZ.get(g)!])
  }
  // a very tall pile is squeezed rather than running off the top
  if (top > 90) for (const [id, p] of positions) positions.set(id, [p[0], (p[1] / top) * 90, p[2]])

  const ticks: TimelineTick[] = dated.length
    ? [0, 1, 2, 3, 4].map((i) => ({
        at: first + (span * i) / 4,
        x: x(first + (span * i) / 4),
      }))
    : []
  const marks: FormMark[] = lanes.map((l) => ({
    id: l.id,
    at: [-TIMELINE_WIDTH / 2 - 14, 2, l.z],
  }))
  return {
    positions,
    marks,
    radius: 128,
    lanes,
    ticks,
    undated,
    slotDays: span / slots / DAY,
    depth,
  }
}
