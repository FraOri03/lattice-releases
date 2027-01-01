import { useCallback } from 'react'
import { kindMeta } from '@/lib/graph/graphKindMeta'
import type { LatticeGraphNode } from '@/lib/graph/graphTypes'
import { useI18n } from '@/lib/i18n'
import { useGraphFormCopy } from '@/lib/i18n/graphFormMessages'

/**
 * What a node is, in the reader's language.
 *
 * The builder runs in a worker, without the catalogue, and writes the kind in
 * English; it also writes things that are nobody's language — a code file's
 * syntax, a file's extension, a site's address — and those are kept.
 */
export function useNodeCaption(): (node: LatticeGraphNode) => string {
  const kinds = useI18n().inspector.graph.entityKinds
  const t = useGraphFormCopy()
  return useCallback(
    (node) => {
      if (node.metadata?.cardId) return t.card
      if (typeof node.metadata?.cards === 'number') return t.cards(node.metadata.cards)
      const written = node.subtitle && node.subtitle !== kindMeta(node.kind).typeLabel ? node.subtitle : ''
      return written || kinds[node.kind] || node.kind
    },
    [kinds, t],
  )
}
