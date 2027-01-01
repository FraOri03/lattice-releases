import type { StudioStore } from '@/lib/studio3d/editor'
import type { StudioEngine } from './engine'

/**
 * Development-only diagnostics for the 3D Studio's viewport, on
 * `window.__studio3d` — the counterpart of `window.__forge`, for what a unit
 * test cannot reach because it needs a real GPU:
 *
 *  - `engine`, `store` and `run(operatorId)`, to build a scene from the
 *    console the way the menus would;
 *  - `bench(frames)` draws that many frames back to back while the view
 *    orbits, waits for the GPU to finish them, and returns the milliseconds a
 *    frame took — the number 28.16.10 compares across renderers;
 *  - `compileCatalogue()` compiles every node of the material catalogue, with
 *    each of its options, on this GPU, and returns those it refused (28.16.12);
 *  - `backend()` says which GPU interface the viewport draws with.
 *
 * A production build strips all of it behind `DEV`.
 */

const DEV = typeof import.meta !== 'undefined' && !!import.meta.env?.DEV

export interface Studio3dDevHandle {
  engine: StudioEngine
  store: StudioStore
  run(operatorId: string): boolean
}

export function installStudio3dDevHooks(handle: Studio3dDevHandle): () => void {
  if (!DEV || typeof window === 'undefined') return () => {}
  const api = {
    ...handle,
    backend: () => handle.engine.backend,
    async compileCatalogue(): Promise<{ tried: number; refused: string[] }> {
      const { catalogueGraphs } = await import('./catalogueCheck')
      const refused: string[] = []
      let tried = 0
      for (const { name, graph } of catalogueGraphs()) {
        tried++
        const problem = await handle.engine.materials.tryCompile(graph)
        if (problem) refused.push(`${name}: ${problem}`)
      }
      return { tried, refused }
    },
    async bench(frames = 200): Promise<{ msPerFrame: number; frames: number; backend: string | null }> {
      const { engine } = handle
      await engine.ready
      for (let i = 0; i < 10; i++) engine.renderNow()
      await engine.gpuIdle()
      const start = performance.now()
      for (let i = 0; i < frames; i++) {
        engine.navigator.orbit(3, 0)
        engine.renderNow()
      }
      await engine.gpuIdle()
      const msPerFrame = (performance.now() - start) / frames
      return { msPerFrame: Math.round(msPerFrame * 1000) / 1000, frames, backend: engine.backend }
    },
  }
  ;(window as unknown as { __studio3d?: typeof api }).__studio3d = api
  return () => {
    const w = window as unknown as { __studio3d?: typeof api }
    if (w.__studio3d === api) delete w.__studio3d
  }
}
