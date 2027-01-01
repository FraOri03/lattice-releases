import type { StudioStore } from './editor'
import type { SceneDoc } from './model'

/**
 * The scenes open in this browser tab (28.16.2): each one's editor store — and
 * with it its undo history — and the scene as last written.
 *
 * Kept while the scene's tab is, so going to another tab and back finds the
 * same history; the viewport, of which there is one, is rebuilt on the scene
 * shown. Anything that changes an open scene from outside the studio (the
 * Photo Studio sending a set) goes through its store, as one undo step: a
 * write behind the store's back would be overwritten by its next save.
 */

export interface LiveScene {
  store: StudioStore
  saved: SceneDoc
  /** The scene as it was when it was last in step with everybody else's (45.1). */
  shared?: SceneDoc
}

const live = new Map<string, LiveScene>()
/** At most this many hidden scenes keep their history; the oldest gives it up first. */
export const KEPT_SCENES = 12

export function liveScene(id: string): LiveScene | undefined {
  return live.get(id)
}

/** Keep a scene; the most recently kept is the last to be let go. */
export function keepLiveScene(id: string, scene: LiveScene): void {
  live.delete(id)
  live.set(id, scene)
  while (live.size > KEPT_SCENES) live.delete(live.keys().next().value as string)
}

/** Let go of the scenes whose tabs are closed. */
export function keepOpenScenes(open: ReadonlySet<string>): void {
  for (const id of [...live.keys()]) if (!open.has(id)) live.delete(id)
}

/** For tests: forget every kept scene. */
export function forgetOpenScenes(): void {
  live.clear()
}
