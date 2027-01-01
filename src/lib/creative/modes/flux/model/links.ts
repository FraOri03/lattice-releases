import type { CreativeReference } from '../../../core/document.js'
import { mediaOf, twinsOf } from './document.js'
import type { FluxPayload } from './types.js'

/**
 * What a film is made of, as its envelope records it (30.4, 30.13): the library's
 * files and the documents its twins were taken from. The project graph and Find
 * Usages read this without opening the film. Of several twins of one mother the
 * oldest is remembered, so one left behind shows.
 */
export function fluxLinks({ tree }: Pick<FluxPayload, 'tree'>): { assets: string[]; references: CreativeReference[] } {
  const assets = [...new Set(mediaOf(tree).map((m) => m.domain.assetId).filter(Boolean))].sort()
  const mothers = new Map<string, number>()
  for (const { domain: d } of twinsOf(tree)) if (d.documentId) mothers.set(d.documentId, Math.min(mothers.get(d.documentId) ?? Infinity, d.seenAt))
  return {
    assets,
    references: [
      // a film is known by its bytes: a file that has changed is another file, and a first version is the only one
      ...assets.map((assetId): CreativeReference => ({ id: `asset:${assetId}`, target: { type: 'asset', assetId }, seenAt: 1, mode: 'link' })),
      ...[...mothers].sort(([a], [b]) => (a < b ? -1 : 1)).map(([documentId, seenAt]): CreativeReference => ({ id: `document:${documentId}`, target: { type: 'document', documentId }, seenAt, mode: 'link' })),
    ],
  }
}
