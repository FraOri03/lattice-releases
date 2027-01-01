import type { GraphEntityKind, GraphRelationshipKind } from '@/lib/graph/graphTypes'

/**
 * The graph's structure, without its words (33.6).
 *
 * `ENTITY_LABEL` and `RELATIONSHIP_LABEL` used to live here as English tables,
 * which is why every graph surface rendered English inside a translated shell.
 * The words are now `t.inspector.graph.entityKinds` /
 * `.relationshipKinds` — indexed by the same keys — and what stays here is the
 * part that is not language: which kinds the filter panel offers, and in what
 * order.
 */

/** Node kinds offered in the filter panel, grouped for readability. */
export const FILTERABLE_ENTITY_KINDS: { group: string; kinds: GraphEntityKind[] }[] = [
  {
    group: 'Knowledge',
    kinds: ['note', 'document', 'spreadsheet', 'presentation', 'code'],
  },
  { group: 'Structure', kinds: ['board', 'project', 'tag'] },
  {
    group: 'Assets',
    kinds: ['asset', 'pdf', 'image', 'video', 'audio', 'model-3d', 'web-embed'],
  },
  { group: 'Creative', kinds: ['creative-document', 'symbol', 'creative-asset'] },
  { group: 'External', kinds: ['github-file'] },
]

/** Relationship kinds offered in the filter panel. */
export const FILTERABLE_RELATIONSHIP_KINDS: GraphRelationshipKind[] = [
  'references',
  'contains',
  'linked-to',
  'imported-from',
  'depends-on',
  'tagged-with',
  'github-source',
  'displayed-on',
]
