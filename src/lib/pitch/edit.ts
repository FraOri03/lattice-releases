import { nid } from '@/lib/id'
import {
  createScene,
  createStep,
  type ComponentPatch,
  type PitchBody,
  type PitchComponent,
  type PitchScene,
  type PitchStep,
  type StepTiming,
} from './model'

/**
 * Edits to a deck (43.6): pure functions from a body to a new body.
 *
 * The editor never mutates a deck. Every change goes through one of these, so
 * undo is a stack of bodies, a collaborator's edit and an AI proposal (43.15)
 * are the same kind of thing, and each operation is tested without a screen.
 * A function that would change nothing returns the body it was given, so the
 * history can tell a no-op from an edit by identity.
 */

const withScene = (body: PitchBody, sceneId: string, fn: (s: PitchScene) => PitchScene): PitchBody => {
  const i = body.scenes.findIndex((s) => s.id === sceneId)
  if (i < 0) return body
  const next = fn(body.scenes[i])
  if (next === body.scenes[i]) return body
  const scenes = body.scenes.slice()
  scenes[i] = next
  return { ...body, scenes }
}

/* ---------------- scenes ---------------- */

export function addScene(body: PitchBody, afterId?: string, title = ''): { body: PitchBody; sceneId: string } {
  const after = afterId ? body.scenes.findIndex((s) => s.id === afterId) : body.scenes.length - 1
  const prev = body.scenes[after]
  const scene = createScene(title, { sectionId: prev?.sectionId })
  const scenes = body.scenes.slice()
  scenes.splice(after + 1, 0, scene)
  return { body: { ...body, scenes }, sceneId: scene.id }
}

/** A copy with fresh ids for the scene, its components and its steps, patches remapped. */
export function duplicateScene(body: PitchBody, sceneId: string): { body: PitchBody; sceneId: string } {
  const i = body.scenes.findIndex((s) => s.id === sceneId)
  if (i < 0) return { body, sceneId }
  const src = body.scenes[i]
  const ids = new Map(src.components.map((c) => [c.id, nid('c')]))
  const copy: PitchScene = {
    ...structuredClone(src),
    id: nid('scene'),
    components: src.components.map((c) => ({ ...structuredClone(c), id: ids.get(c.id)! })),
    steps: src.steps.map((st) => ({
      ...structuredClone(st),
      id: nid('step'),
      patches: Object.fromEntries(Object.entries(st.patches).map(([k, v]) => [ids.get(k) ?? k, structuredClone(v)])),
    })),
  }
  const scenes = body.scenes.slice()
  scenes.splice(i + 1, 0, copy)
  return { body: { ...body, scenes }, sceneId: copy.id }
}

export function removeScene(body: PitchBody, sceneId: string): PitchBody {
  // a deck always has a scene to show
  if (body.scenes.length <= 1 || !body.scenes.some((s) => s.id === sceneId)) return body
  return { ...body, scenes: body.scenes.filter((s) => s.id !== sceneId) }
}

export function moveScene(body: PitchBody, sceneId: string, toIndex: number): PitchBody {
  const from = body.scenes.findIndex((s) => s.id === sceneId)
  const to = Math.max(0, Math.min(body.scenes.length - 1, toIndex))
  if (from < 0 || from === to) return body
  const scenes = body.scenes.slice()
  const [scene] = scenes.splice(from, 1)
  scenes.splice(to, 0, scene)
  return { ...body, scenes }
}

export function updateScene(body: PitchBody, sceneId: string, patch: Partial<Omit<PitchScene, 'id' | 'components' | 'steps'>>): PitchBody {
  return withScene(body, sceneId, (s) => {
    const keys = Object.keys(patch) as (keyof typeof patch)[]
    if (keys.every((k) => s[k] === patch[k])) return s
    return { ...s, ...patch }
  })
}

/* ---------------- steps ---------------- */

export function addStep(body: PitchBody, sceneId: string, afterIndex?: number): { body: PitchBody; index: number } {
  let index = -1
  const next = withScene(body, sceneId, (s) => {
    const at = Math.min(s.steps.length, (afterIndex ?? s.steps.length - 1) + 1)
    index = at
    const steps = s.steps.slice()
    steps.splice(at, 0, createStep({ label: `Step ${at + 1}` }))
    return { ...s, steps }
  })
  return { body: next, index }
}

/** Add steps after the scene's last one: what a motion entry plays (43.9). */
export function appendSteps(body: PitchBody, sceneId: string, steps: PitchStep[]): PitchBody {
  if (!steps.length) return body
  return withScene(body, sceneId, (s) => ({ ...s, steps: [...s.steps, ...steps] }))
}

export function removeStep(body: PitchBody, sceneId: string, index: number): PitchBody {
  return withScene(body, sceneId, (s) => {
    // step 0 is the scene as it opens; it can be emptied, not removed
    if (index <= 0 || index >= s.steps.length) return s
    return { ...s, steps: s.steps.filter((_, i) => i !== index) }
  })
}

export function updateStep(body: PitchBody, sceneId: string, index: number, patch: Partial<Omit<PitchStep, 'id' | 'patches'>>): PitchBody {
  return withScene(body, sceneId, (s) => {
    const step = s.steps[index]
    if (!step) return s
    const steps = s.steps.slice()
    steps[index] = { ...step, ...patch }
    return { ...s, steps }
  })
}

/**
 * Record what a step does to a component. `undefined` in the patch removes
 * that key; an emptied patch removes the component from the step.
 */
export function patchAtStep(body: PitchBody, sceneId: string, index: number, componentId: string, patch: ComponentPatch): PitchBody {
  return withScene(body, sceneId, (s) => {
    const step = s.steps[index]
    if (!step) return s
    const merged: Record<string, unknown> = { ...step.patches[componentId], ...patch }
    for (const k of Object.keys(merged)) if (merged[k] === undefined) delete merged[k]
    const patches = { ...step.patches }
    let timing = step.timing
    if (Object.keys(merged).length) patches[componentId] = merged as ComponentPatch
    else {
      delete patches[componentId]
      // a component the step no longer changes has no time in it
      if (timing?.[componentId]) {
        const { [componentId]: _gone, ...rest } = timing
        timing = Object.keys(rest).length ? rest : undefined
      }
    }
    const steps = s.steps.slice()
    steps[index] = { ...step, patches, timing }
    return { ...s, steps }
  })
}

/**
 * When a component's change runs inside a step (43.7). Values are rounded to
 * 10 ms; a timing equal to the step's own (no delay, the step's duration)
 * is dropped, so the deck only stores what differs.
 */
export function setStepTiming(body: PitchBody, sceneId: string, index: number, componentId: string, timing: StepTiming | undefined): PitchBody {
  return withScene(body, sceneId, (s) => {
    const step = s.steps[index]
    if (!step || !(componentId in step.patches)) return s
    const next = { ...step.timing }
    const delayMs = timing?.delayMs !== undefined ? Math.max(0, Math.round(timing.delayMs / 10) * 10) : undefined
    const durationMs = timing?.durationMs !== undefined ? Math.max(0, Math.round(timing.durationMs / 10) * 10) : undefined
    const t: StepTiming = {}
    if (delayMs) t.delayMs = delayMs
    if (durationMs !== undefined && durationMs !== step.durationMs) t.durationMs = durationMs
    if (Object.keys(t).length) next[componentId] = t
    else delete next[componentId]
    const same = JSON.stringify(next) === JSON.stringify(step.timing ?? {})
    if (same) return s
    const steps = s.steps.slice()
    steps[index] = { ...step, timing: Object.keys(next).length ? next : undefined }
    return { ...s, steps }
  })
}

/* ---------------- components ---------------- */

export function addComponents(body: PitchBody, sceneId: string, components: PitchComponent[]): PitchBody {
  if (!components.length) return body
  return withScene(body, sceneId, (s) => {
    let z = s.components.reduce((m, c) => Math.max(m, c.z), 0)
    return { ...s, components: [...s.components, ...components.map((c) => ({ ...c, z: ++z }))] }
  })
}

export function updateComponent(body: PitchBody, sceneId: string, componentId: string, patch: Partial<PitchComponent>): PitchBody {
  return withScene(body, sceneId, (s) => {
    const i = s.components.findIndex((c) => c.id === componentId)
    if (i < 0) return s
    const c = s.components[i]
    const keys = Object.keys(patch) as (keyof PitchComponent)[]
    if (keys.every((k) => c[k] === patch[k])) return s
    const components = s.components.slice()
    components[i] = { ...c, ...patch } as PitchComponent
    return { ...s, components }
  })
}

/** Move several components by the same amount — a drag of a selection. */
export function moveComponents(body: PitchBody, sceneId: string, ids: string[], dx: number, dy: number): PitchBody {
  if (!ids.length || (!dx && !dy)) return body
  const set = new Set(ids)
  return withScene(body, sceneId, (s) => ({
    ...s,
    components: s.components.map((c) => (set.has(c.id) && !c.locked ? { ...c, x: Math.round(c.x + dx), y: Math.round(c.y + dy) } : c)),
  }))
}

/** Remove components and every step patch that pointed at them. */
export function removeComponents(body: PitchBody, sceneId: string, ids: string[]): PitchBody {
  const set = new Set(ids)
  return withScene(body, sceneId, (s) => {
    if (!s.components.some((c) => set.has(c.id))) return s
    return {
      ...s,
      components: s.components.filter((c) => !set.has(c.id)),
      steps: s.steps.map((st) => ({
        ...st,
        patches: Object.fromEntries(Object.entries(st.patches).filter(([k]) => !set.has(k))),
      })),
    }
  })
}

export function duplicateComponents(body: PitchBody, sceneId: string, ids: string[], offset = 24): { body: PitchBody; ids: string[] } {
  const scene = body.scenes.find((s) => s.id === sceneId)
  if (!scene) return { body, ids: [] }
  const copies = scene.components
    .filter((c) => ids.includes(c.id))
    .map((c) => ({ ...structuredClone(c), id: nid('c'), x: c.x + offset, y: c.y + offset, locked: false }))
  return { body: addComponents(body, sceneId, copies), ids: copies.map((c) => c.id) }
}

/** Paint order: to the front or back of the scene, or one place either way. */
export function reorderComponents(body: PitchBody, sceneId: string, ids: string[], how: 'front' | 'back' | 'forward' | 'backward'): PitchBody {
  const set = new Set(ids)
  return withScene(body, sceneId, (s) => {
    const sorted = [...s.components].sort((a, b) => a.z - b.z)
    const picked = sorted.filter((c) => set.has(c.id))
    if (!picked.length) return s
    let order: PitchComponent[]
    if (how === 'front') order = [...sorted.filter((c) => !set.has(c.id)), ...picked]
    else if (how === 'back') order = [...picked, ...sorted.filter((c) => !set.has(c.id))]
    else {
      order = sorted.slice()
      const step = how === 'forward' ? 1 : -1
      const idx = order.map((c, i) => (set.has(c.id) ? i : -1)).filter((i) => i >= 0)
      for (const i of step > 0 ? idx.reverse() : idx) {
        const j = i + step
        if (j < 0 || j >= order.length || set.has(order[j].id)) continue
        ;[order[i], order[j]] = [order[j], order[i]]
      }
    }
    const z = new Map(order.map((c, i) => [c.id, i + 1]))
    return { ...s, components: s.components.map((c) => ({ ...c, z: z.get(c.id)! })) }
  })
}

/* ---------------- deck ---------------- */

export function updateDeck(body: PitchBody, patch: Partial<Pick<PitchBody, 'theme' | 'settings'>>): PitchBody {
  return {
    ...body,
    ...(patch.theme ? { theme: { ...body.theme, ...patch.theme } } : {}),
    ...(patch.settings ? { settings: { ...body.settings, ...patch.settings } } : {}),
  }
}

/** The plain text of a scene — what search, AI and the board card read. */
export function sceneText(scene: PitchScene): string {
  return scene.components
    .map((c) => (c.type === 'text' ? c.text : c.type === 'metric' ? `${c.label} ${c.value}` : c.type === 'table' ? c.cells.flat().join(' ') : ''))
    .filter(Boolean)
    .join('\n')
}
