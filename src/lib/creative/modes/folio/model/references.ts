import type { CreativeReference } from '../../../core/document'
import { resolveFrame } from './masters'
import { isFrame, type FolioPayload } from './types'

/** The library files and the documents a publication places, as the envelope records them: what Find Usages reads without opening it. The oldest version placed is the one remembered, so a stale picture shows as stale. */
export function folioLinks(payload: Pick<FolioPayload, 'tree'>): { assets: string[]; references: CreativeReference[] } {
  const placed = new Map<string, number>()
  const documents = new Map<string, number>()
  for (const o of Object.values(payload.tree.objects)) {
    // a page's version of a master's item places what it shows, not the copy it was made with
    const source = isFrame(o) ? resolveFrame(payload.tree, o).domain.image?.source : undefined
    if (source?.kind === 'linked') placed.set(source.assetId, Math.min(placed.get(source.assetId) ?? Infinity, source.version))
    if (source?.kind === 'document') documents.set(source.documentId, Math.min(documents.get(source.documentId) ?? Infinity, source.seenAt))
  }
  const assets = [...placed.keys()].sort()
  const files = assets.map((assetId): CreativeReference => ({ id: `asset:${assetId}`, target: { type: 'asset', assetId }, seenAt: placed.get(assetId)!, mode: 'link' }))
  const live = [...documents].sort(([a], [b]) => (a < b ? -1 : 1)).map(([documentId, seenAt]): CreativeReference => ({ id: `document:${documentId}`, target: { type: 'document', documentId }, seenAt, mode: 'link' }))
  return { assets, references: [...files, ...live] }
}
