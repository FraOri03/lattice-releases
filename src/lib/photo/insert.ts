import { usePhotoStore } from '@/store/photoStore'
import { PHOTO_PRESETS, presetElementProps, type PhotoPreset } from '@/lib/photo/library'
import type { PhotoCustomAsset, PhotoElementType } from '@/types/photo'

/**
 * Putting things on the set. A new object lands at the middle of the room,
 * each next one a little down and to the right so that a run of insertions
 * does not pile into one spot, and is selected.
 */
function nextSpot() {
  const state = usePhotoStore.getState()
  const shot = state.shots.find((s) => s.id === state.activeShotId) ?? state.shots[0]
  const n = shot?.elements.length ?? 0
  const step = (n % 6) * 25
  return { x: step, y: step }
}

export function insertPreset(preset: PhotoPreset, extra: Record<string, unknown> = {}) {
  const { x, y } = nextSpot()
  usePhotoStore.getState().addElement(preset.type, x, y, { ...presetElementProps(preset), ...extra })
}

/** By drawing id ("lighting.octa"); false when the library has no such preset. */
export function insertPresetById(id: string, extra: Record<string, unknown> = {}): boolean {
  const preset = PHOTO_PRESETS.find((p) => p.id === id)
  if (!preset) return false
  insertPreset(preset, extra)
  return true
}

/** A drawing the user imported. */
export function insertCustomAsset(asset: PhotoCustomAsset) {
  const { x, y } = nextSpot()
  usePhotoStore.getState().addElement('prop' satisfies PhotoElementType, x, y, {
    name: asset.name,
    width: asset.width,
    height: asset.height,
    iconUrl: asset.url,
    category: asset.category,
    propType: 'custom',
    color: '#94a3b8',
  })
}
