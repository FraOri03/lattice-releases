import type { ComponentPatch, EmphasisEffect, EntranceEffect, PatchMotion, PitchBody, PitchScene, StepTiming } from '@/lib/pitch/model'
import { patchAtStep, setStepTiming } from '@/lib/pitch/edit'
import { addMotion, kenBurns, removeFromStep, setMotion, type MotionKind } from '@/lib/pitch/motionEdit'
import { sceneClock } from '@/lib/pitch/timeline'
import type { PitchPatch } from './usePitchDeck'

/**
 * The inspector's Motion section and the timeline's "+ Motion" menu, wired
 * to the deck (after 43). Every action is one undo step and lands on a
 * step's patch, so what it makes is a bar the timeline draws, drags and
 * scrubs. A movement added at the scene's entry goes on a new step after
 * it, and the editor moves there, so the bar just made is the one on screen.
 */
export interface MotionActions {
  onMotion: (id: string, motion: Partial<PatchMotion> | null) => void
  onAddMotion: (kind: MotionKind, effect: EntranceEffect | EmphasisEffect, ids?: string[]) => void
  onKenBurns: (id: string) => void
  onTimingAt: (id: string, timing: StepTiming) => void
  onRemoveFromStep: (id: string) => void
  onPatchAt: (step: number, id: string, patch: ComponentPatch) => void
}

export function motionActions({
  scene,
  at,
  selected,
  playheadMs,
  label,
  apply,
  setStep,
}: {
  scene: PitchScene
  at: number
  /** in the order they were picked: the order a stagger follows */
  selected: string[]
  /** the timeline's playhead on the scene clock, when it stands between steps */
  playheadMs: number | null
  label: string
  apply: (patch: PitchPatch) => void
  setStep: (k: number) => void
}): MotionActions {
  const sid = scene.id
  // a new step goes right after the entry: addStep(…, 0) puts it at 1
  const landing = at > 0 ? at : 1
  const offset = () => {
    if (playheadMs === null || at <= 0) return 0
    const span = sceneClock(scene).spans[at]
    return span ? Math.max(0, Math.min(span.length, playheadMs - span.start)) : 0
  }
  return {
    onMotion: (id, motion) => apply((b: PitchBody) => setMotion(b, sid, at, id, motion)),
    onAddMotion: (kind, effect, ids = selected) => {
      if (!ids.length) return
      const offsetMs = offset()
      apply((b) => addMotion(b, sid, at, ids, kind, effect, { offsetMs, label }).body)
      setStep(landing)
    },
    onKenBurns: (id) => {
      apply((b) => kenBurns(b, sid, at, id, { label }).body)
      setStep(landing)
    },
    onTimingAt: (id, timing) => apply((b) => setStepTiming(b, sid, at, id, timing)),
    onRemoveFromStep: (id) => apply((b) => removeFromStep(b, sid, at, id)),
    onPatchAt: (step, id, patch) => apply((b) => patchAtStep(b, sid, step, id, patch)),
  }
}
