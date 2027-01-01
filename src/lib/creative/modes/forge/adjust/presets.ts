import { ProjectRecords } from '../../../services/projectPalette'
import { checkAdjustment, type Adjustment, type AdjustmentKind } from './types'

/**
 * Adjustment presets (28.8): a project's saved adjustments, by kind, kept as
 * a project record — the suite's shared preset mechanism (brush presets,
 * graphic styles, export presets are the same thing) — so they reach whoever
 * shares the project. What is read is checked: a record can come from
 * another machine or an older build.
 */

export interface AdjustmentPreset {
  id: string
  name: string
  kind: AdjustmentKind
  adjustment: Adjustment
}

function isPresetList(v: unknown): v is AdjustmentPreset[] {
  return Array.isArray(v) && v.every((p) => !!p && typeof p === 'object' && typeof (p as AdjustmentPreset).id === 'string' && typeof (p as AdjustmentPreset).name === 'string' && !!(p as AdjustmentPreset).adjustment)
}

export const projectAdjustmentPresets = new ProjectRecords<AdjustmentPreset[]>('creative:forge:adjustments:', [], isPresetList, undefined, 'lattice.creative.forge.adjustments')

let serial = 0

export function saveAdjustmentPreset(projectId: string, name: string, adjustment: Adjustment): AdjustmentPreset {
  const preset: AdjustmentPreset = { id: `adj-${Date.now().toString(36)}-${(++serial).toString(36)}`, name: name.trim() || adjustment.kind, kind: adjustment.kind, adjustment: structuredClone(adjustment) }
  projectAdjustmentPresets.update(projectId, (list) => [...list, preset])
  return preset
}

export function deleteAdjustmentPreset(projectId: string, id: string): void {
  projectAdjustmentPresets.update(projectId, (list) => list.filter((p) => p.id !== id))
}

/** A preset's adjustment, checked, as a new object (adjustments are never shared between layers). */
export function presetAdjustment(preset: AdjustmentPreset): Adjustment {
  return checkAdjustment(structuredClone(preset.adjustment))
}
