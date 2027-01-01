import type { SelectionSummary } from '@/lib/creative/modes/trace/editor/editor'
import type { TraceCatalog } from '@/lib/creative/modes/trace/i18n/messages'

/**
 * The selection in words (26.2): the sentence a screen reader hears when it
 * changes, and the short badge the context bar shows. Both say the *level* —
 * an object, a group, anchor points — because "3 selected" does not tell a
 * person whether dragging will move three shapes or three points.
 */
export function describeSelection(s: SelectionSummary, tt: TraceCatalog): string {
  const sentence = (() => {
    switch (s.level) {
      case 'none':
        return tt.select.nothing
      case 'object':
        return s.objects === 1 && s.name ? tt.select.object(s.name) : tt.select.objects(s.objects)
      case 'group':
        return s.objects === 1 && s.name ? tt.select.group(s.name) : tt.select.groups(s.objects)
      case 'instance':
        return s.objects === 1 && s.name ? tt.select.instance(s.name) : tt.select.instances(s.objects)
      case 'layer':
        return s.objects === 1 && s.name ? tt.select.layer(s.name) : tt.select.objects(s.objects)
      case 'part':
        return s.partPaths === 1 && s.name ? tt.select.parts(s.parts, s.name) : tt.select.partsMany(s.parts, s.partPaths)
      case 'mixed':
        return tt.select.mixed(s.objects, s.parts)
    }
  })()
  return s.scopeName ? `${sentence}. ${tt.select.inside(s.scopeName)}` : sentence
}

export function selectionBadge(s: SelectionSummary, tt: TraceCatalog): string | null {
  switch (s.level) {
    case 'none':
      return null
    case 'object':
      return s.objects === 1 ? tt.select.badgeObject : tt.select.badgeObjects(s.objects)
    case 'group':
      return s.objects === 1 ? tt.select.badgeGroup : tt.select.badgeObjects(s.objects)
    case 'instance':
      return s.objects === 1 ? tt.select.badgeInstance : tt.select.badgeObjects(s.objects)
    case 'layer':
      return tt.select.badgeLayer
    case 'part':
      return tt.select.badgeParts(s.parts)
    case 'mixed':
      return tt.select.badgeMixed
  }
}
