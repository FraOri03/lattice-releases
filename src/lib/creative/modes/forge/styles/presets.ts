import { nid } from '@/lib/id'
import { ProjectRecords } from '../../../services/projectPalette'
import { checkStyles } from './stack'
import type { LayerStyles } from './registry'

/**
 * Layer style presets (28.3): a project's saved stacks of effects, kept as a
 * project record — the suite's shared preset mechanism, as brush and adjustment
 * presets are — so they reach whoever shares the project. A preset is the whole
 * stack; applying one replaces the layer's styles with fresh copies of it. What
 * is read is checked, since a record can come from another machine or an older
 * build.
 */

export interface StylePreset {
  id: string
  name: string
  styles: LayerStyles
}

function isPresetList(v: unknown): v is StylePreset[] {
  return Array.isArray(v) && v.every((p) => !!p && typeof p === 'object' && typeof (p as StylePreset).id === 'string' && typeof (p as StylePreset).name === 'string' && !!(p as StylePreset).styles && typeof (p as StylePreset).styles === 'object')
}

export const projectStylePresets = new ProjectRecords<StylePreset[]>('creative:forge:styles:', [], isPresetList, undefined, 'lattice.creative.forge.styles')

/** Save a stack of effects under a name. */
export function saveStylePreset(projectId: string, name: string, styles: LayerStyles): StylePreset {
  const preset: StylePreset = { id: nid('style'), name: name.trim() || 'Style', styles: structuredClone(styles) as LayerStyles }
  projectStylePresets.update(projectId, (list) => [...list, preset])
  return preset
}

export function deleteStylePreset(projectId: string, id: string): void {
  projectStylePresets.update(projectId, (list) => list.filter((p) => p.id !== id))
}

/** A preset's styles, checked, as a new object: styles are never shared between layers. */
export function presetStyles(preset: StylePreset): LayerStyles {
  return checkStyles(structuredClone(preset.styles)) ?? { effects: [], maskHidesEffects: false }
}
