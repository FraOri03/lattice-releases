import type { DragEvent } from 'react'
import { materialPresets } from '@/lib/studio3d/material'
import * as A from '@/lib/studio3d/actions'
import type { StudioStore } from '@/lib/studio3d/editor'

/** A material on its way to an object (28.16.14): one of the scene's, or a preset to make one of. */
export type MaterialPayload = { material: string } | { preset: string }

const TYPE = 'application/x-lattice-studio-material'

export function dragMaterial(event: DragEvent, payload: MaterialPayload): void {
  event.dataTransfer.effectAllowed = 'copy'
  event.dataTransfer.setData(TYPE, JSON.stringify(payload))
}

/** Whether a drag carries a material; accepting it, when it does. */
export function acceptMaterial(event: DragEvent): boolean {
  if (!event.dataTransfer.types.includes(TYPE)) return false
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
  return true
}

export function droppedMaterial(event: DragEvent): MaterialPayload | null {
  try {
    const payload = JSON.parse(event.dataTransfer.getData(TYPE)) as Record<string, unknown>
    if (typeof payload.material === 'string') return { material: payload.material }
    if (typeof payload.preset === 'string') return { preset: payload.preset }
  } catch {
    // some other drag
  }
  return null
}

/** Put a material on objects, making it of its preset first: one undo step. */
export function wear(store: StudioStore, locale: 'en' | 'it', payload: MaterialPayload, objects: readonly string[], slot = 0): boolean {
  if (store.getState().readOnly) return false
  if ('material' in payload) return A.assignMaterial(store, payload.material, objects, slot)
  const preset = materialPresets().find((p) => p.id === payload.preset)
  if (!preset) return false
  A.newMaterialFrom(store, preset.name[locale], preset.graph, objects, slot)
  return true
}
