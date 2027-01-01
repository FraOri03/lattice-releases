/**
 * The document dependency graph (25.6).
 *
 * Which document uses which, which asset, and where. It is what "Find usages"
 * answers, what staleness propagates along, and what refuses a cycle before a
 * render stack-overflows.
 *
 * ## Cycle detection is mandatory, not defensive
 *
 * #142 states the case exactly: a page placed in a drawing placed back in that
 * page must be **refused with a clear message**, not a stack overflow. And the
 * refusal has to happen at the moment of placement, because by the time it is
 * a render it is already a document somebody saved.
 *
 * ## Staleness is transitive
 *
 * If A places B and B places C, editing C makes B stale and *therefore* makes
 * A stale. Anything less means a page that shows a drawing that shows an
 * out-of-date photograph reports itself as up to date, which is the one
 * question the Links panel exists to answer.
 */

/**
 * What an edge points at. A symbol (26.9) is placed like a document is —
 * its definition can place other symbols, so it can be in a cycle — and an
 * asset is always a leaf.
 */
export type NodeKind = 'document' | 'asset' | 'symbol'

export interface DependencyEdge {
  /** The document doing the placing. */
  from: string
  /** What it places. */
  to: string
  toKind: NodeKind
  /** The object inside `from` that holds the placement. */
  objectId: string
  /** The reference id, so one of several placements can be addressed. */
  referenceId: string
  /** How many placements this edge stands for, when one edge counts several (26.9's instances). */
  count?: number
}

export class CycleRefused extends Error {
  constructor(readonly path: readonly string[]) {
    super(`placing this would create a cycle: ${path.join(' -> ')}`)
    this.name = 'CycleRefused'
  }
}

export class DependencyGraph {
  private readonly edges: DependencyEdge[] = []

  reset(): void {
    this.edges.length = 0
  }

  all(): readonly DependencyEdge[] {
    return this.edges
  }

  /** What `documentId` places. */
  outgoing(documentId: string): DependencyEdge[] {
    return this.edges.filter((e) => e.from === documentId)
  }

  /** What places `id` — a document or an asset. */
  incoming(id: string): DependencyEdge[] {
    return this.edges.filter((e) => e.to === id)
  }

  /**
   * The path that would be created by placing `to` inside `from`, or `null`
   * when there is none. Returned rather than thrown so a UI can show the chain
   * it refused: "this page is already inside that drawing" is actionable, and
   * "cycle detected" is not.
   */
  cyclePath(from: string, to: string): string[] | null {
    if (from === to) return [from, to]
    const seen = new Set<string>()
    const walk = (at: string, path: string[]): string[] | null => {
      if (at === from) return [...path, from]
      if (seen.has(at)) return null
      seen.add(at)
      for (const edge of this.outgoing(at)) {
        if (edge.toKind === 'asset') continue
        const found = walk(edge.to, [...path, at])
        if (found) return found
      }
      return null
    }
    return walk(to, [from])
  }

  /** Add an edge, refusing one that would close a loop. */
  link(edge: DependencyEdge): void {
    if (edge.toKind !== 'asset') {
      const cycle = this.cyclePath(edge.from, edge.to)
      if (cycle) throw new CycleRefused(cycle)
    }
    const existing = this.edges.findIndex((e) => e.referenceId === edge.referenceId)
    if (existing === -1) this.edges.push(edge)
    else this.edges[existing] = edge
  }

  unlink(referenceId: string): void {
    const i = this.edges.findIndex((e) => e.referenceId === referenceId)
    if (i !== -1) this.edges.splice(i, 1)
  }

  /** Forget a document entirely — both what it places and what places it. */
  forget(documentId: string): void {
    for (let i = this.edges.length - 1; i >= 0; i--) {
      if (this.edges[i].from === documentId || this.edges[i].to === documentId) {
        this.edges.splice(i, 1)
      }
    }
  }

  /**
   * Every document that has to be re-checked when `id` changes, transitively.
   * Breadth-first, so the nearest dependent is reported first — which is the
   * order a "3 documents are now out of date" notice should list them in.
   */
  dependentsOf(id: string): string[] {
    const out: string[] = []
    const seen = new Set<string>([id])
    let frontier = [id]
    while (frontier.length) {
      const next: string[] = []
      for (const at of frontier) {
        for (const edge of this.incoming(at)) {
          if (seen.has(edge.from)) continue
          seen.add(edge.from)
          out.push(edge.from)
          next.push(edge.from)
        }
      }
      frontier = next
    }
    return out
  }

  /** Where a document or asset is used — the Find Usages answer. */
  usages(id: string): DependencyEdge[] {
    return this.incoming(id)
  }
}

export const creativeDependencies = new DependencyGraph()
