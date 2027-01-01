import type { CreativeReference } from '../../../core/document'
import type { ForgePayload } from './types'

/**
 * What a Forge document points at (28.3): the links of its smart objects, so the
 * Core's envelope records them (25.5) and Find Usages, the project graph and the
 * link panel see them without opening the document. A smart object embedded in
 * another's content is found too: the reference is the document's, wherever in it
 * the link sits.
 */
export function forgeLinks(payload: ForgePayload): { assets: string[]; references: CreativeReference[] } {
  const references: CreativeReference[] = []
  const assets = new Set<string>()
  const seen = new Set<string>()
  const visit = (p: ForgePayload) => {
    for (const layer of Object.values(p.tree.objects)) {
      const d = layer.domain
      if (d.type !== 'forge.smart') continue
      const source = d.smart.source
      if (source.kind === 'embedded') {
        visit(source.content)
        continue
      }
      if (seen.has(source.ref.id)) continue
      seen.add(source.ref.id)
      references.push(source.ref)
      if (source.ref.target.type === 'asset') assets.add(source.ref.target.assetId)
    }
  }
  visit(payload)
  return { assets: [...assets], references }
}
