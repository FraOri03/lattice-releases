import { isStale, type CreativeReference } from '../core/document'

/**
 * Transitive staleness (25.6): a document that places another is only as current as
 * what that other places. A link whose source was saved before *its* source changed is
 * up to date with a document that is not — so the documents on the way down whose own
 * links are out of date are named, and opening one and updating it there is the cure.
 *
 * Read from the references each document recorded when it was saved; none is opened.
 * A source that is missing is not out of date (it has nothing newer to show).
 */

export interface StalenessFacts {
  document: (id: string) => Promise<{ title: string; modifiedAt: number; references: readonly CreativeReference[] } | undefined>
  /** When the file last got a new version. */
  assetModifiedAt: (id: string) => number | undefined
}

export interface OutdatedDocument {
  id: string
  title: string
}

/** Every document at or below `documentId` that has an out-of-date link of its own, the nearest first. */
export async function outdatedWithin(documentId: string, facts: StalenessFacts): Promise<OutdatedDocument[]> {
  const out: OutdatedDocument[] = []
  const seen = new Set([documentId])
  // a queue that grows as it is walked; `seen` ends a stored loop
  const queue = [documentId]
  for (let i = 0; i < queue.length; i++) {
    const doc = await facts.document(queue[i])
    if (!doc) continue
    let stale = false
    for (const ref of doc.references) {
      if (ref.mode !== 'link') continue
      const t = ref.target
      if (t.type === 'asset') {
        const at = facts.assetModifiedAt(t.assetId)
        if (at !== undefined && isStale(ref, at)) stale = true
      } else if (t.type === 'document') {
        const source = await facts.document(t.documentId)
        if (!source) continue
        if (isStale(ref, source.modifiedAt)) stale = true
        if (!seen.has(t.documentId)) {
          seen.add(t.documentId)
          queue.push(t.documentId)
        }
      }
    }
    if (stale) out.push({ id: queue[i], title: doc.title })
  }
  return out
}
