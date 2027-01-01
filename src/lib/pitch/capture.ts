import { presentableScenes, type PitchBody, type PitchScene } from './model'
import { clampStep, clickStops, settledStep } from './steps'

/**
 * Which step a static page shows (43.3).
 *
 * A static format has no clicks, so every scene is captured at a step:
 * `final` — every build shown, the default and what a handout wants;
 * `entry` — as the scene opens; `declared` — the scene's own `printStep`,
 * else final; `every` — one page per click stop, a flip-book of the builds.
 */
export type CaptureMode = 'final' | 'entry' | 'declared' | 'every'

export const CAPTURE_MODES: CaptureMode[] = ['final', 'declared', 'entry', 'every']

const finalStep = (scene: PitchScene): number => settledStep(scene, clickStops(scene).pop() ?? 0)

export function captureSteps(scene: PitchScene, mode: CaptureMode): number[] {
  switch (mode) {
    case 'entry':
      return [settledStep(scene, 0)]
    case 'every':
      return clickStops(scene).map((s) => settledStep(scene, s))
    case 'declared':
      return [scene.printStep !== undefined ? clampStep(scene, scene.printStep) : finalStep(scene)]
    default:
      return [finalStep(scene)]
  }
}

export interface CapturePage {
  scene: PitchScene
  sceneIndex: number
  step: number
}

/** Every page a static export draws, in order. */
export function capturePages(body: PitchBody, mode: CaptureMode): CapturePage[] {
  return presentableScenes(body).flatMap((scene, sceneIndex) =>
    captureSteps(scene, mode).map((step) => ({ scene, sceneIndex, step })),
  )
}
