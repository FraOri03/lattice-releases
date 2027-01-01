import { addStep, patchAtStep, setStepTiming, updateComponent, updateStep } from './edit'
import type { EmphasisEffect, EntranceEffect, PatchMotion, PitchBody, PitchComponent, PitchScene } from './model'
import { sceneStateAt } from './steps'

/**
 * Motion as edits (after 43): pure functions from a body to a new body, like
 * `edit.ts`, for what the timeline's "+ Motion" menu and the inspector's
 * Motion section do. Every movement they make is a patch with its timing on
 * a step, so it is a bar on the timeline: dragged, trimmed and scrubbed like
 * any other.
 */

export type MotionKind = 'enter' | 'emphasis' | 'exit'

const sceneOf = (body: PitchBody, sceneId: string): PitchScene | undefined => body.scenes.find((s) => s.id === sceneId)

/** How a component's change plays at a step: merged into what it had, `undefined` removing a key; `null` removes all of it. */
export function setMotion(body: PitchBody, sceneId: string, step: number, componentId: string, motion: Partial<PatchMotion> | null): PitchBody {
  const scene = sceneOf(body, sceneId)
  const patch = scene?.steps[step]?.patches[componentId]
  if (!scene || step <= 0) return body
  const merged: Record<string, unknown> = motion === null ? {} : { ...patch?.motion, ...motion }
  for (const k of Object.keys(merged)) if (merged[k] === undefined) delete merged[k]
  return patchAtStep(body, sceneId, step, componentId, { motion: Object.keys(merged).length ? (merged as PatchMotion) : undefined })
}

/** Whether a component's state at a step is set by the step: what the inspector's step fields edit. */
export function patchedAt(scene: PitchScene, step: number, componentId: string): boolean {
  return step > 0 && !!scene.steps[step]?.patches[componentId]
}

export interface AddedMotion {
  body: PitchBody
  /** the step the movement is on */
  step: number
}

/**
 * Give components a movement at a step (after 43): an entrance, an emphasis
 * or an exit. At the scene's entry there is nothing to play, so a new step
 * follows it on its own (`after-previous`), as a video editor's clip starts
 * when the sequence does.
 *
 * An entrance hides the component until the step: from the scene's entry,
 * with whatever earlier step showed it no longer doing so. `offsetMs` places
 * the bar where the playhead stands inside the step; several components are
 * staggered by `staggerMs`, in the order given.
 */
export function addMotion(
  body: PitchBody,
  sceneId: string,
  at: number,
  componentIds: string[],
  kind: MotionKind,
  effect: EntranceEffect | EmphasisEffect,
  opts: { offsetMs?: number; staggerMs?: number; label?: string } = {},
): AddedMotion {
  let b = body
  let k = at
  const start = sceneOf(b, sceneId)
  if (!start || !componentIds.length) return { body, step: at }
  if (k <= 0) {
    const added = addStep(b, sceneId, 0)
    b = updateStep(added.body, sceneId, added.index, { trigger: 'after-previous', ...(opts.label ? { label: opts.label } : {}) })
    k = added.index
  }
  const stagger = opts.staggerMs ?? (componentIds.length > 1 ? 120 : 0)
  componentIds.forEach((id, i) => {
    const scene = sceneOf(b, sceneId)
    if (!scene || !scene.components.some((c) => c.id === id)) return
    if (kind === 'enter') {
      // hidden from the entry until this step: earlier reveals of it are dropped
      for (let j = 1; j < k; j++) {
        if (scene.steps[j]?.patches[id]?.hidden !== undefined) b = patchAtStep(b, sceneId, j, id, { hidden: undefined })
      }
      b = updateComponent(b, sceneId, id, { hidden: true } as Partial<PitchComponent>)
      b = patchAtStep(b, sceneId, k, id, { hidden: false })
      b = setMotion(b, sceneId, k, id, { enter: effect as EntranceEffect })
    } else if (kind === 'exit') {
      b = patchAtStep(b, sceneId, k, id, { hidden: true })
      b = setMotion(b, sceneId, k, id, { exit: effect as EntranceEffect })
    } else {
      b = setMotion(b, sceneId, k, id, { emphasis: effect as EmphasisEffect, repeat: 1 })
    }
    const step = sceneOf(b, sceneId)?.steps[k]
    const delayMs = Math.max(0, Math.round((opts.offsetMs ?? 0) + i * stagger))
    // an emphasis reads better a little longer than a move
    const durationMs = kind === 'emphasis' ? Math.max(step?.durationMs ?? 600, 900) : undefined
    if (delayMs || durationMs) b = setStepTiming(b, sceneId, k, id, { delayMs, ...(durationMs ? { durationMs } : {}) })
  })
  return { body: b, step: k }
}

/**
 * Stagger the selected components' bars at a step (after 43): each starts
 * `gapMs` after the one before, in the order given, keeping its length.
 */
export function staggerAt(body: PitchBody, sceneId: string, step: number, componentIds: string[], gapMs: number): PitchBody {
  const scene = sceneOf(body, sceneId)
  const s = scene?.steps[step]
  if (!scene || !s) return body
  let b = body
  componentIds
    .filter((id) => s.patches[id])
    .forEach((id, i) => {
      const own = s.timing?.[id]
      b = setStepTiming(b, sceneId, step, id, { delayMs: i * gapMs, durationMs: own?.durationMs ?? s.durationMs })
    })
  return b
}

/**
 * A slow push across a picture (after 43): from where it stands, a quarter
 * closer and towards `towards`, over the bar — a Ken Burns.
 */
export function kenBurns(body: PitchBody, sceneId: string, at: number, componentId: string, opts: { towards?: { x: number; y: number }; durationMs?: number; label?: string } = {}): AddedMotion {
  let b = body
  let k = at
  if (k <= 0) {
    const added = addStep(b, sceneId, 0)
    b = updateStep(added.body, sceneId, added.index, { trigger: 'after-previous', ...(opts.label ? { label: opts.label } : {}) })
    k = added.index
  }
  const scene = sceneOf(b, sceneId)
  const was = scene && sceneStateAt(scene, k - 1).find((c) => c.id === componentId)
  if (!was || was.type !== 'image') return { body, step: at }
  const zoom = Math.round(((was.zoom ?? 1) * 1.25) * 100) / 100
  const focal = opts.towards ?? { x: 0.62, y: 0.4 }
  b = patchAtStep(b, sceneId, k, componentId, { props: { ...scene!.steps[k]?.patches[componentId]?.props, zoom, focal } })
  b = setMotion(b, sceneId, k, componentId, { easing: 'linear' })
  b = setStepTiming(b, sceneId, k, componentId, { delayMs: 0, durationMs: opts.durationMs ?? 6000 })
  return { body: b, step: k }
}

/**
 * Take a component out of a step (after 43): the step no longer changes it,
 * and its bar there goes. When that step was the entrance that hid it from
 * the scene's entry, and nothing else shows it, it is visible from the entry
 * again — taking the entrance away does not lose the component.
 */
export function removeFromStep(body: PitchBody, sceneId: string, step: number, componentId: string): PitchBody {
  const scene = sceneOf(body, sceneId)
  const patch = scene?.steps[step]?.patches[componentId]
  if (!scene || step <= 0 || !patch) return body
  const cleared = Object.fromEntries(Object.keys(patch).map((k) => [k, undefined]))
  let b = patchAtStep(body, sceneId, step, componentId, cleared)
  const base = scene.components.find((c) => c.id === componentId)
  const shownElsewhere = scene.steps.some((s, j) => j !== step && s.patches[componentId]?.hidden === false)
  if (patch.hidden === false && base?.hidden && !shownElsewhere) b = updateComponent(b, sceneId, componentId, { hidden: undefined } as Partial<PitchComponent>)
  return b
}
