import type { DependencyGraph } from './dependencyGraph'

/**
 * Find Usages (25.6): "where is this used?", answered across every environment
 * and every document in the project.
 *
 * Reachable from the object, from the asset and from the graph, which is why
 * it is a function over the dependency graph rather than a panel's private
 * query — three entry points and one implementation.
 *
 * ## Permission is applied here, not at the render
 *
 * A usage inside a document the current user cannot read is **counted and not
 * described**. Hiding it entirely would make the count wrong and would make
 * "this swatch is unused, delete it" a lie; naming it would leak the existence
 * and title of a document to somebody who has not been given it. Counting it
 * and saying so is the only answer that is both honest and safe.
 */

export interface UsageRow {
  documentId: string
  objectId: string
  referenceId: string
  /** `null` when the user may not read the document this usage is in. */
  documentTitle: string | null
  /** The environment that owns the containing document, for the icon. */
  modeId: string | null
  readable: boolean
  /** How many placements the row stands for — a document's instances of a symbol (26.9). */
  count: number
}

export interface UsageLookup {
  title(documentId: string): string | undefined
  modeId(documentId: string): string | undefined
  readable(documentId: string): boolean
}

export interface UsageReport {
  /** Everything, including what the user cannot see: rows, each counted as many times as it places. */
  total: number
  /** How many of those are in documents the user cannot read. */
  hidden: number
  rows: UsageRow[]
}

export function findUsages(
  graph: DependencyGraph,
  targetId: string,
  lookup: UsageLookup,
): UsageReport {
  const edges = graph.usages(targetId)
  const rows: UsageRow[] = []
  let hidden = 0
  let total = 0
  for (const edge of edges) {
    const readable = lookup.readable(edge.from)
    const count = edge.count ?? 1
    total += count
    if (!readable) hidden += count
    rows.push({
      documentId: edge.from,
      objectId: edge.objectId,
      referenceId: edge.referenceId,
      documentTitle: readable ? (lookup.title(edge.from) ?? null) : null,
      modeId: readable ? (lookup.modeId(edge.from) ?? null) : null,
      readable,
      count,
    })
  }
  return { total, hidden, rows }
}

/**
 * Usages of anything a document places — the reverse question, for "what will
 * break if I delete this document". Transitive, because a document two hops
 * away breaks just as thoroughly as one directly placed.
 */
export function impactOfDeleting(graph: DependencyGraph, documentId: string): string[] {
  return graph.dependentsOf(documentId)
}
