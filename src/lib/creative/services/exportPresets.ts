import { storage as defaultStorage, type StorageProvider } from '@/lib/storage/StorageProvider'
import { ProjectRecords } from './projectPalette'

/**
 * Export presets (26.12): a format, its options, which targets and how files
 * are named — saved once, used again, and shared by everyone in the project,
 * because they live in the project's records rather than one person's
 * browser.
 */

export interface ExportPreset {
  id: string
  /** User-authored. */
  name: string
  modeId: string
  formatId: string
  options: Record<string, unknown>
  /** Every target, or the active one. */
  targets: 'all' | 'active'
  naming: string
  /** Other formats the export makes too, each with its options (28.13). */
  also?: readonly { formatId: string; options: Record<string, unknown> }[]
}

const isPresetList = (v: unknown): v is ExportPreset[] =>
  Array.isArray(v) &&
  v.every((p) => !!p && typeof p === 'object' && typeof (p as ExportPreset).id === 'string' && typeof (p as ExportPreset).formatId === 'string' && typeof (p as ExportPreset).name === 'string')

export class ExportPresets extends ProjectRecords<ExportPreset[]> {
  constructor(storage: StorageProvider = defaultStorage, channelName: string | null = 'lattice.creative.exportPresets') {
    super('creative.exportPresets.', [], isPresetList, storage, channelName)
  }

  save(projectId: string, preset: ExportPreset): void {
    this.update(projectId, (list) => [...list.filter((p) => p.id !== preset.id), preset])
  }

  remove(projectId: string, id: string): void {
    this.update(projectId, (list) => list.filter((p) => p.id !== id))
  }
}

export const exportPresets = new ExportPresets()
