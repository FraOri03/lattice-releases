import { stepLength, timingOf, type ComponentPatch, type PatchMotion, type PitchComponent, type PitchScene } from './model'

/**
 * What the step timeline and the state graph draw (43.7): a track per
 * component the scene's steps change, a bar per step that changes it, and a
 * word for each change.
 */

export type ChangeKind = 'shown' | 'hidden' | 'moved' | 'resized' | 'faded' | 'rotated' | 'camera' | 'emphasis' | 'changed'

export interface TimelineBar {
  step: number
  delayMs: number
  durationMs: number
  changes: ChangeKind[]
  /** a map's camera stop this step flies to */
  stop?: number
  /** how the change plays: its entrance, exit, emphasis, curve and path (after 43) */
  motion?: PatchMotion
}

export interface TimelineTrack {
  component: PitchComponent
  bars: TimelineBar[]
}

/** The words for one patch, in a steady order. */
export function describePatch(patch: ComponentPatch): ChangeKind[] {
  const out: ChangeKind[] = []
  if (patch.hidden === false) out.push('shown')
  if (patch.hidden === true) out.push('hidden')
  if (patch.x !== undefined || patch.y !== undefined) out.push('moved')
  if (patch.w !== undefined || patch.h !== undefined || patch.scale !== undefined) out.push('resized')
  if (patch.opacity !== undefined) out.push('faded')
  if (patch.rotation !== undefined) out.push('rotated')
  // a map's camera stop and its markers (43.10)
  const props = patch.props ?? {}
  if ('stop' in props) out.push('camera')
  if ('revealed' in props && !out.includes('shown')) out.push('shown')
  if (patch.motion?.emphasis) out.push('emphasis')
  const known = new Set(['hidden', 'x', 'y', 'w', 'h', 'scale', 'opacity', 'rotation', 'props', 'motion'])
  const otherProps = Object.keys(props).some((k) => k !== 'stop' && k !== 'revealed')
  if (otherProps || Object.keys(patch).some((k) => !known.has(k))) out.push('changed')
  return out
}

/** Every component some step changes, in stacking order from the top, with its bars. */
export function timelineTracks(scene: PitchScene): TimelineTrack[] {
  const ordered = [...scene.components].sort((a, b) => b.z - a.z)
  const tracks: TimelineTrack[] = []
  for (const component of ordered) {
    const bars: TimelineBar[] = []
    scene.steps.forEach((step, i) => {
      const patch = step.patches[component.id]
      if (!patch) return
      const stop = patch.props?.stop
      bars.push({
        step: i,
        ...timingOf(step, component.id),
        changes: describePatch(patch),
        ...(typeof stop === 'number' ? { stop } : {}),
        ...(patch.motion ? { motion: patch.motion } : {}),
      })
    })
    if (bars.length) tracks.push({ component, bars })
  }
  return tracks
}

/** The length of each step's column, at least `min` ms so an instant step is still a target. */
export function columnLengths(scene: PitchScene, min = 600): number[] {
  return scene.steps.map((s) => Math.max(min, stepLength(s)))
}

/* ---------------- the scene's clock (after 43) ---------------- */

/**
 * Where a step sits on the scene's clock, as the player runs it with every
 * click made the moment it is asked for: a step that follows starts when the
 * one before ends (after its own delay), one that goes with it starts with
 * it. `waits` marks a step the presentation holds for a click.
 */
export interface StepSpan {
  step: number
  start: number
  length: number
  waits: boolean
}

/**
 * The scene as one run of time, as a video editor lays out a sequence (after
 * 43): the timeline draws it against a single ruler. `min` keeps an instant
 * step wide enough to see and to pick.
 */
export function sceneClock(scene: PitchScene, min = 400): { spans: StepSpan[]; total: number } {
  const spans: StepSpan[] = []
  let end = 0
  let lastStart = 0
  scene.steps.forEach((s, i) => {
    const length = Math.max(min, stepLength(s))
    const start = i === 0 ? 0 : s.trigger === 'with-previous' ? lastStart : end + (s.delayMs ?? 0)
    spans.push({ step: i, start, length, waits: i > 0 && s.trigger === 'click' })
    lastStart = start
    end = Math.max(end, start + length)
  })
  return { spans, total: end }
}

/** The step on screen at a moment of the clock: the latest that has started. */
export function stepAt(spans: StepSpan[], ms: number): number {
  let found = 0
  for (const s of spans) if (s.start <= ms + 0.5) found = s.step
  return found
}

/**
 * When each component is on the slide, as spans of the clock: from the step
 * that shows it to the step that hides it. What a video editor draws as the
 * length of a layer.
 */
export function presence(scene: PitchScene, spans: StepSpan[], total: number, hiddenAt: (step: number) => Set<string>): Map<string, [number, number][]> {
  const out = new Map<string, [number, number][]>()
  for (const c of scene.components) out.set(c.id, [])
  spans.forEach((span, k) => {
    const hidden = hiddenAt(k)
    const until = k + 1 < spans.length ? spans[k + 1].start : total
    if (until <= span.start) return
    for (const c of scene.components) {
      if (hidden.has(c.id)) continue
      const list = out.get(c.id)!
      const last = list.at(-1)
      if (last && last[1] >= span.start) last[1] = Math.max(last[1], until)
      else list.push([span.start, until])
    }
  })
  return out
}

/** Every component of the scene, topmost first, with the bars of the steps that change it. */
export function sceneTracks(scene: PitchScene): TimelineTrack[] {
  const changed = new Map(timelineTracks(scene).map((t) => [t.component.id, t]))
  return [...scene.components].sort((a, b) => b.z - a.z).map((component) => changed.get(component.id) ?? { component, bars: [] })
}
