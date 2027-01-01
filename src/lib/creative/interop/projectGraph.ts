import type { CreativeDocumentMeta } from '../core/document'
import { CycleRefused, DependencyGraph } from './dependencyGraph'
import type { UsageLookup } from './findUsages'

/**
 * The project's dependency graph, from what every document's envelope says it points
 * at (25.5, 25.6): the references each document recorded when it was saved, read
 * without opening one. It is what a placement asks before it is made — *would this make
 * a loop?* — and what Find Usages answers from — *what places this?*
 *
 * Only **live links** are edges. A flattened placement has forgotten its source and
 * depends on nothing; a symbol belongs to the document that draws it. A reference is
 * scoped by the document it is in (`<document>:<reference>`): a duplicated document
 * copies its references, ids and all, and two edges that share an id are one edge to
 * the graph.
 *
 * A stored loop — made by something that did not ask first — is not thrown at the
 * person who opens the project: the edge that closes it is left out of the graph and
 * reported, so the graph stays one that can be walked.
 */

export interface ProjectGraph {
  graph: DependencyGraph
  /** The edges left out because they closed a loop, each with the chain it would have made. */
  refused: CycleRefused[]
}

export function graphFromMetas(metas: readonly CreativeDocumentMeta[]): ProjectGraph {
  const graph = new DependencyGraph()
  const refused: CycleRefused[] = []
  for (const meta of metas) {
    for (const ref of meta.references) {
      if (ref.mode !== 'link') continue
      const t = ref.target
      if (t.type === 'symbol') continue
      const to = t.type === 'asset' ? t.assetId : t.documentId
      try {
        graph.link({ from: meta.id, to, toKind: t.type === 'asset' ? 'asset' : 'document', objectId: '', referenceId: `${meta.id}:${ref.id}` })
      } catch (error) {
        if (error instanceof CycleRefused) refused.push(error)
        else throw error
      }
    }
  }
  return { graph, refused }
}

/** What Find Usages needs to describe a document: its title and the environment that made it. Every document of a project is the person's own to read. */
export function usageLookupFor(metas: readonly CreativeDocumentMeta[]): UsageLookup {
  const byId = new Map(metas.map((m) => [m.id, m]))
  return {
    title: (id) => byId.get(id)?.title,
    modeId: (id) => byId.get(id)?.authoredIn,
    readable: (id) => byId.has(id),
  }
}
