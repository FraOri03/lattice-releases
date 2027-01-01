import { createContext, useContext } from 'react'
import { useStore as useZustand } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import type { Params, StudioState, StudioStore } from '@/lib/studio3d/editor'
import type { OperatorContext } from './operators'
import type { StudioWords } from './words'
import type { NavigationPreset } from './viewport/interaction'

/**
 * What every part of the open studio shares: its store, its words, and the
 * one way to run a command. Created by `Studio3D`, read with `useStudio`.
 */
export interface StudioApi {
  projectId: string
  /** The scene open in this studio (28.16.2): its document id. */
  sceneId: string
  store: StudioStore
  words: StudioWords
  /** Filled in as the viewport starts: the engine and the interaction live there. */
  context: OperatorContext
  run(id: string, params?: Params): boolean
  navigation: NavigationPreset
  setNavigation(preset: NavigationPreset): void
  /** Open the material node editor (28.16.13), on a material when one is named. */
  openMaterials(materialId?: string): void
}

export const StudioContext = createContext<StudioApi | null>(null)

export function useStudio(): StudioApi {
  const api = useContext(StudioContext)
  if (!api) throw new Error('useStudio outside the 3D Studio')
  return api
}

/** A slice of the editor state; re-renders when it changes. */
export function useStudioState<T>(selector: (state: StudioState) => T): T {
  return useZustand(useStudio().store, selector)
}

/** A slice made of several values (an object or an array), compared shallowly. */
export function useStudioShallow<T extends object>(selector: (state: StudioState) => T): T {
  return useZustand(useStudio().store, useShallow(selector))
}
