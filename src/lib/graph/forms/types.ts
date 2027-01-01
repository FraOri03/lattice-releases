import type { LatticeGraphEdge, LatticeGraphNode } from '../graphTypes'

export type Vec3 = readonly [number, number, number]

export interface FormInput {
  readonly nodes: readonly LatticeGraphNode[]
  readonly edges: readonly LatticeGraphEdge[]
  /** The project's or the workspace's id: the same data always takes the same shape. */
  readonly seed: string
  /** Which territory a node belongs to: its family, or its project across a workspace. */
  readonly groupOf: (node: LatticeGraphNode) => string
}

/** A word that belongs to the form rather than to one item: a territory, a lane, a date. */
export interface FormMark {
  readonly id: string
  readonly at: Vec3
}

export interface FormLayout {
  readonly positions: ReadonlyMap<string, Vec3>
  readonly marks: readonly FormMark[]
  /** The radius the camera has to frame. */
  readonly radius: number
}

/**
 * The most items a form draws. Past it the most connected are kept, and the
 * view says how many were left out: a surface with ten thousand craters has none.
 */
export const FORM_NODE_CAP = 1500

export function capForForm(
  nodes: readonly LatticeGraphNode[],
  edges: readonly LatticeGraphEdge[],
  cap = FORM_NODE_CAP,
): { nodes: LatticeGraphNode[]; edges: LatticeGraphEdge[]; hidden: number } {
  if (nodes.length <= cap) return { nodes: [...nodes], edges: [...edges], hidden: 0 }
  const kept = [...nodes].sort((a, b) => (b.degree ?? 0) - (a.degree ?? 0) || (a.id < b.id ? -1 : 1)).slice(0, cap)
  const ids = new Set(kept.map((n) => n.id))
  return {
    nodes: kept,
    edges: edges.filter((e) => ids.has(e.source) && ids.has(e.target)),
    hidden: nodes.length - cap,
  }
}

const RECENT_MS = 30 * 86_400_000

/** How many items changed in the thirty days before `now`. */
export const recentlyChanged = (nodes: readonly LatticeGraphNode[], now: number): number =>
  nodes.filter((n) => n.updatedAt && now - Date.parse(n.updatedAt) < RECENT_MS).length
