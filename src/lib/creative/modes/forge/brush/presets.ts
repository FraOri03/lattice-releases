import { ProjectRecords } from '../../../services/projectPalette'
import { BUILT_IN_PRESETS, checkBrush, type BrushPreset, type BrushSettings } from './brush'

/**
 * The project's brushes (28.5): presets saved from one image for every image
 * of the project, kept as a project record — so they travel with the project
 * and reach whoever shares it, as Trace's graphic styles do (26.6). The
 * built-in presets are not stored: they are part of Forge, and a project
 * lists them beside its own.
 */

function isPreset(v: unknown): v is BrushPreset {
  if (!v || typeof v !== 'object') return false
  const p = v as Partial<BrushPreset>
  return typeof p.id === 'string' && typeof p.name === 'string' && !!p.settings && typeof p.settings === 'object'
}

function isPresetList(v: unknown): v is BrushPreset[] {
  return Array.isArray(v) && v.every(isPreset)
}

export const projectBrushes = new ProjectRecords<BrushPreset[]>('creative:forge:brushes:', [], isPresetList, undefined, 'lattice.creative.forge.brushes')

export type BrushCollection = 'all' | 'builtIn' | 'saved'

/** A collection's presets: the built-in ones, the project's, or both (built-in first). */
export function presetsIn(collection: BrushCollection, saved: readonly BrushPreset[]): BrushPreset[] {
  if (collection === 'builtIn') return [...BUILT_IN_PRESETS]
  if (collection === 'saved') return [...saved]
  return [...BUILT_IN_PRESETS, ...saved]
}

export function findPreset(id: string, saved: readonly BrushPreset[]): BrushPreset | undefined {
  return BUILT_IN_PRESETS.find((p) => p.id === id) ?? saved.find((p) => p.id === id)
}

/** A preset's settings, checked: a record can come from another machine or an older build. */
export function presetSettings(preset: BrushPreset): BrushSettings {
  return checkBrush(preset.settings)
}

let serial = 0

function newId(taken: ReadonlySet<string>): string {
  for (;;) {
    const id = `brush-${Date.now().toString(36)}-${(++serial).toString(36)}`
    if (!taken.has(id)) return id
  }
}

/** Save settings as a new preset of the project. */
export function savePreset(projectId: string, name: string, settings: BrushSettings, group = 'saved'): BrushPreset {
  const list = projectBrushes.get(projectId)
  const preset: BrushPreset = { id: newId(new Set([...list.map((p) => p.id), ...BUILT_IN_PRESETS.map((p) => p.id)])), name: name.trim() || 'Brush', group, settings: structuredClone(settings) }
  projectBrushes.update(projectId, (current) => [...current, preset])
  return preset
}

export function renamePreset(projectId: string, id: string, name: string): void {
  const clean = name.trim()
  if (!clean) return
  projectBrushes.update(projectId, (list) => list.map((p) => (p.id === id ? { ...p, name: clean } : p)))
}

export function deletePreset(projectId: string, id: string): void {
  projectBrushes.update(projectId, (list) => list.filter((p) => p.id !== id))
}

/** Presets read from a file, added to the project; an id already taken gets a new one. Returns how many. */
export function importPresets(projectId: string, presets: readonly BrushPreset[]): number {
  if (!presets.length) return 0
  projectBrushes.update(projectId, (list) => {
    const taken = new Set([...list.map((p) => p.id), ...BUILT_IN_PRESETS.map((p) => p.id)])
    const added = presets.map((p) => {
      const id = taken.has(p.id) ? newId(taken) : p.id
      taken.add(id)
      return { id, name: p.name, group: p.group, settings: checkBrush(p.settings) }
    })
    return [...list, ...added]
  })
  return presets.length
}
