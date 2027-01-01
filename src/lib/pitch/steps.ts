import { STEP_FIELDS } from './kinds'
import { plainDoc, type ComponentPatch, type PitchComponent, type PitchScene, type PitchStep } from './model'

/**
 * Step semantics (43.1).
 *
 * The state of a scene at step n is its base components with the patches of
 * steps 0..n applied in order. Nothing else decides it: the editor's preview,
 * the presenter going back, the runtime and the PDF capture all call
 * `sceneStateAt`, so they cannot disagree about what a step looks like.
 */

/** A component as it stands at some step, with the transform the step adds. */
export type ResolvedComponent = PitchComponent & {
  /** uniform scale from patches; 1 when none */
  scale: number
  /** type-specific fields a step patched, merged over the component's own */
  stepProps: Record<string, unknown>
}

function applyPatch(c: ResolvedComponent, patch: ComponentPatch): ResolvedComponent {
  const next: ResolvedComponent = { ...c }
  if (patch.hidden !== undefined) next.hidden = patch.hidden
  if (patch.opacity !== undefined) next.opacity = patch.opacity
  if (patch.x !== undefined) next.x = patch.x
  if (patch.y !== undefined) next.y = patch.y
  if (patch.w !== undefined) next.w = patch.w
  if (patch.h !== undefined) next.h = patch.h
  if (patch.rotation !== undefined) next.rotation = patch.rotation
  if (patch.scale !== undefined) next.scale = patch.scale
  if (patch.props) {
    next.stepProps = { ...c.stepProps, ...patch.props }
    // the fields a step may set take its value as their own (after 43); a
    // patch's `motion` is how it plays, never part of the state
    const own = next as unknown as Record<string, unknown>
    for (const key of STEP_FIELDS[c.type] ?? []) if (patch.props[key] !== undefined) own[key] = patch.props[key]
  }
  return next
}

/**
 * Where a field of a component stands at `step` comes from (after 43): the
 * latest step up to it whose `props` set it, or -1 for the component's own.
 * The inspector edits that one, so what it shows is what it changes.
 */
export function fieldSource(scene: PitchScene, step: number, componentId: string, key: string): number {
  for (let i = clampStep(scene, step); i >= 0; i--) {
    if (scene.steps[i]?.patches[componentId]?.props?.[key] !== undefined) return i
  }
  return -1
}

/** Clamp a step index into the scene's range. */
export const clampStep = (scene: PitchScene, step: number): number =>
  Math.max(0, Math.min(scene.steps.length - 1, Number.isFinite(step) ? Math.floor(step) : 0))

/** Scene parameters a viewer has set with a control, by name (43.9). */
export type SceneParams = Record<string, string>

/** Fields a binding may never change: identity, paint order and the binding itself. */
const FIXED = new Set(['id', 'type', 'z', 'bind', 'locked', 'origin'])

/**
 * The scene's components at `step`, in paint order. A patch naming a component
 * that does not exist is ignored: a deleted component must not break a step.
 *
 * Controls (43.9) then set their parameters, a viewer's choice in `params`
 * over the control's own value, and every bound component takes the case for
 * its parameter's value. With no `params` it is the deck as saved: what the
 * editor, PDF, print and PowerPoint show.
 */
export function sceneStateAt(scene: PitchScene, step: number, params?: SceneParams): ResolvedComponent[] {
  const last = clampStep(scene, step)
  const byId = new Map<string, ResolvedComponent>()
  for (const c of scene.components) byId.set(c.id, { ...c, scale: 1, stepProps: {} })
  for (let i = 0; i <= last; i++) {
    const patches = scene.steps[i]?.patches ?? {}
    for (const [id, patch] of Object.entries(patches)) {
      const current = byId.get(id)
      if (current) byId.set(id, applyPatch(current, patch))
    }
  }
  const values = paramsOf([...byId.values()], params)
  for (const [id, c] of byId) {
    const bound = bindCase(c, values)
    if (bound) byId.set(id, bound)
  }
  return [...byId.values()].sort((a, b) => a.z - b.z)
}

/** Each parameter's value: a viewer's choice, else the control's own. */
export function paramsOf(components: PitchComponent[], params?: SceneParams): SceneParams {
  const out: SceneParams = {}
  for (const c of components) {
    if (c.type !== 'control' || !c.param) continue
    const chosen = params?.[c.param]
    out[c.param] = chosen !== undefined && c.options.some((o) => o.value === chosen) ? chosen : c.value
  }
  return out
}

function bindCase<T extends ResolvedComponent>(c: T, values: SceneParams): T | null {
  if (c.type === 'control') {
    const v = values[c.param]
    return v !== undefined && v !== c.value ? { ...c, value: v } : null
  }
  if (!c.bind) return null
  const value = values[c.bind.param]
  const k = value === undefined ? undefined : c.bind.cases[value]
  if (!k) return null
  const next: Record<string, unknown> = { ...c }
  for (const [key, v] of Object.entries(k.fields ?? {})) if (!FIXED.has(key)) next[key] = v
  // a bound text changes its words: its structure follows
  if (c.type === 'text' && typeof k.fields?.text === 'string') next.doc = plainDoc(k.fields.text)
  if (k.hidden !== undefined) next.hidden = k.hidden
  return next as T
}

/** Component ids that become visible when `step` plays (hidden before, shown after). */
export function revealedAt(scene: PitchScene, step: number): string[] {
  const s = clampStep(scene, step)
  if (s === 0) return scene.components.filter((c) => !c.hidden).map((c) => c.id)
  const before = new Map(sceneStateAt(scene, s - 1).map((c) => [c.id, c.hidden === true]))
  return sceneStateAt(scene, s)
    .filter((c) => !c.hidden && before.get(c.id) === true)
    .map((c) => c.id)
}

/**
 * Steps that play together. A `with-previous` step joins the click before it
 * and an `after-previous` one follows it on its own; both are reached without
 * a click, so the presenter's position counts only `click` steps.
 */
export function clickStops(scene: PitchScene): number[] {
  const stops: number[] = [0]
  scene.steps.forEach((s, i) => {
    if (i > 0 && s.trigger === 'click') stops.push(i)
  })
  return stops
}

/**
 * The last step reached from a click stop without another click: the chain of
 * `with-previous`/`after-previous` steps that follow it.
 */
export function settledStep(scene: PitchScene, stop: number): number {
  let i = clampStep(scene, stop)
  while (i + 1 < scene.steps.length && scene.steps[i + 1].trigger !== 'click') i++
  return i
}

/** Total time the steps from `from` to `to` take to play, ms. */
export function playTime(steps: PitchStep[], from: number, to: number): number {
  let end = 0
  let lastStart = 0
  for (let i = from; i <= to && i < steps.length; i++) {
    const s = steps[i]
    // a with-previous step starts when the one before it started
    const start = s.trigger === 'with-previous' && i > from ? lastStart : end + (s.delayMs ?? 0)
    end = Math.max(end, start + s.durationMs)
    lastStart = start
  }
  return end
}
