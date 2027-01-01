import { creativeDocuments, type CreativeDocumentStore } from '../../../core/persistence'
import { findUsages, type UsageReport } from '../../../interop/findUsages'
import { graphFromMetas, usageLookupFor } from '../../../interop/projectGraph'
import type { LinkTarget } from '../editor/linkedObjects'

/**
 * What the project knows about how its documents place each other (28.14, 25.6),
 * asked of Forge's side: before a picture is linked into another, and from the
 * picture that is linked. Both read the references every document's envelope
 * recorded when it was saved, without opening any of them.
 */

type Store = Pick<CreativeDocumentStore, 'listProject'>

/**
 * Would placing `target` in the document `selfId` make a loop? The chain it would
 * make, as the documents' titles from this one round to this one — or null. A
 * picture that contains itself, or contains one that contains it, is refused when it
 * is placed: by the time it is a render it is a document somebody has saved.
 *
 * A file of the project's library is a leaf and cannot close a loop. A document that
 * has not been saved yet has no id and is placed by nothing.
 */
export async function placementCycle(projectId: string, selfId: string | null, target: LinkTarget, store: Store = creativeDocuments): Promise<string[] | null> {
  if (target.type !== 'document' || !selfId) return null
  const metas = await store.listProject(projectId)
  const { graph } = graphFromMetas(metas)
  const path = graph.cyclePath(selfId, target.documentId)
  if (!path) return null
  const lookup = usageLookupFor(metas)
  return path.map((id) => lookup.title(id) ?? id)
}

/**
 * Where a document or a file of the project's library is placed: every document that
 * links it, with how many times each, the environment that made it, and the number that
 * are not the reader's to see (never named, always counted — a count that left them
 * out would say "unused" of something a document the reader cannot open still shows).
 */
export async function usagesOf(projectId: string, id: string, store: Store = creativeDocuments): Promise<UsageReport> {
  const metas = await store.listProject(projectId)
  const { graph } = graphFromMetas(metas)
  const report = findUsages(graph, id, usageLookupFor(metas))
  // one row a document: a document that places the same picture twice is one entry, twice
  const rows = new Map<string, UsageReport['rows'][number]>()
  for (const row of report.rows) {
    const known = rows.get(row.documentId)
    if (known) known.count += row.count
    else rows.set(row.documentId, { ...row })
  }
  return { ...report, rows: [...rows.values()] }
}
