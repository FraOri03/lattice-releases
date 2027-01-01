import type { CreativeReference } from '../../../core/document'
import type { TracePayload } from './types'

/**
 * The library files a drawing links to, as the envelope records them — what
 * the project graph and Find Usages read without opening the drawing. The
 * reference remembers the oldest version placed, so a stale placement shows
 * as stale from the envelope alone.
 */
export function assetReferences(payload: Pick<TracePayload, 'tree'>): { assets: string[]; references: CreativeReference[] } {
  const placed = new Map<string, number>()
  for (const o of Object.values(payload.tree.objects)) {
    if (o.domain.type !== 'trace.image' || o.domain.source.kind !== 'linked') continue
    const { assetId, version } = o.domain.source
    placed.set(assetId, Math.min(placed.get(assetId) ?? Infinity, version))
  }
  const assets = [...placed.keys()].sort()
  return { assets, references: assets.map((assetId) => ({ id: `asset:${assetId}`, target: { type: 'asset', assetId }, seenAt: placed.get(assetId)!, mode: 'link' })) }
}
