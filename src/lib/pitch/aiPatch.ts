import type { PitchBody, PitchComponent, PitchScene } from './model'

/**
 * AI authoring on one component, with review (43.15).
 *
 * The model sees one component — its own fields, and its timing and changes
 * in each step of its scene — as a flat list of paths and values, and
 * answers with a patch over those paths. Everything here is pure:
 *
 *  - `componentView` flattens what the model may change;
 *  - `parsePatch` refuses a path the component does not have, a value of
 *    another type, or a number out of range — before the proposal is shown;
 *  - `reviewProposal` sets the proposal against the component as it is now:
 *    a field a collaborator changed since the request is a conflict, settled
 *    field by field (keep current / use proposal);
 *  - `applyProposal` writes only what was chosen, into the deck as it is now.
 */

export type PatchValue = string | number | boolean | null | unknown[]

/** A component's editable fields, by path. */
export type ComponentView = Record<string, PatchValue>

/** Fields the model never touches: identity, provenance and wiring. */
const FIXED = new Set(['id', 'type', 'origin', 'bind', 'fallback', 'imageAssetId', 'heightAssetId', 'worldPoster', 'worldLive', 'world', 'layers', 'assetId', 'posterAssetId', 'src', 'html', 'css', 'js', 'network', 'original', 'steps'])

/** Optional base fields a proposal may set even when the component has none yet. */
const OPTIONAL: Record<string, 'number' | 'boolean' | 'string'> = { rotation: 'number', opacity: 'number', hidden: 'boolean', name: 'string' }

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function flattenInto(out: ComponentView, prefix: string, value: unknown) {
  if (isPlain(value)) {
    for (const [k, v] of Object.entries(value)) flattenInto(out, prefix ? `${prefix}.${k}` : k, v)
    return
  }
  if (value === undefined) return
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null || Array.isArray(value)) {
    out[prefix] = value as PatchValue
  }
}

/**
 * What the model may change on `componentId`, as paths:
 * `c.<field>` for the component, `step.<stepId>.timing.delayMs|durationMs`
 * and `step.<stepId>.patch.<field>` for what each step does to it.
 */
export function componentView(scene: PitchScene, componentId: string): ComponentView | null {
  const c = scene.components.find((x) => x.id === componentId)
  if (!c) return null
  const out: ComponentView = {}
  for (const [k, v] of Object.entries(c)) if (!FIXED.has(k)) flattenInto(out, `c.${k}`, v)
  for (const s of scene.steps) {
    const t = s.timing?.[componentId]
    if (t?.delayMs !== undefined) out[`step.${s.id}.timing.delayMs`] = t.delayMs
    if (t?.durationMs !== undefined) out[`step.${s.id}.timing.durationMs`] = t.durationMs
    const p = s.patches[componentId]
    if (p) flattenInto(out, `step.${s.id}.patch`, p)
  }
  return out
}

/** Paths a proposal may add that the view does not list yet. */
function optionalKind(scene: PitchScene, path: string): 'number' | 'boolean' | 'string' | null {
  if (path.startsWith('c.') && OPTIONAL[path.slice(2)]) return OPTIONAL[path.slice(2)]
  const m = /^step\.([^.]+)\.timing\.(delayMs|durationMs)$/.exec(path)
  if (m && scene.steps.some((s) => s.id === m[1])) return 'number'
  return null
}

/** The text sent as the document: what the component is and the fields it has. */
export function componentContext(scene: PitchScene, sceneNumber: number, componentId: string): string {
  const c = scene.components.find((x) => x.id === componentId)
  const view = componentView(scene, componentId)
  if (!c || !view) return ''
  const steps = scene.steps.map((s, i) => `- ${s.id}: step ${i + 1} "${s.label}", ${s.durationMs} ms`)
  const fields = Object.entries(view).map(([k, v]) => `${k} = ${JSON.stringify(v).slice(0, 600)}`)
  return [
    `Scene ${sceneNumber}: "${scene.title}"`,
    `Component: ${c.type}${c.name ? ` "${c.name}"` : ''}, ${c.w}×${c.h} at ${c.x},${c.y} on a stage measured in px`,
    'Times are in milliseconds; opacity is 0..1.',
    'Steps of this scene:',
    ...(steps.length ? steps : ['- none']),
    'Fields (path = current value):',
    ...fields,
    `Fields that may be added: c.rotation, c.opacity, c.hidden, c.name${scene.steps.length ? ', step.<id>.timing.delayMs, step.<id>.timing.durationMs' : ''}.`,
  ].join('\n')
}

export type PatchProblem = { path: string; problem: 'unknown' | 'wrong-type' | 'out-of-range' } | { path: ''; problem: 'not-json' | 'empty' }

const RANGES: [RegExp, number, number][] = [
  [/^c\.opacity$|\.opacity$/, 0, 1],
  [/timing\.(delayMs|durationMs)$|durationMs$|delayMs$/, 0, 120_000],
  [/^c\.(x|y)$/, -20_000, 20_000],
  [/^c\.(w|h)$/, 1, 20_000],
  [/^c\.rotation$/, -360, 360],
]

function kindOf(v: unknown): string {
  return v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v
}

/** The asset ids a list's items point at. */
const assetIdsIn = (items: unknown[]) =>
  new Set(items.flatMap((x) => (isPlain(x) ? Object.entries(x).filter(([k, v]) => /assetId$/i.test(k) && typeof v === 'string').map(([, v]) => v as string) : [])))

/**
 * Same shape: an array's items keep the first current item's keys and value
 * types, and point only at pictures the list already points at — a model
 * cannot invent a file.
 */
function sameArrayShape(current: unknown[], next: unknown[]): boolean {
  if (next.length > 500) return false
  const known = assetIdsIn(current)
  if ([...assetIdsIn(next)].some((id) => !known.has(id))) return false
  const sample = current[0]
  if (sample === undefined) return next.every((x) => typeof x !== 'object' || x === null || isPlain(x))
  return next.every((x) => {
    if (isPlain(sample)) {
      if (!isPlain(x)) return false
      return Object.entries(sample).every(([k, v]) => (k in x ? kindOf(x[k]) === kindOf(v) : true)) && Object.keys(x).every((k) => k in sample)
    }
    return kindOf(x) === kindOf(sample)
  })
}

export interface ParsedPatch {
  changes: Record<string, PatchValue>
  problems: PatchProblem[]
}

/** Read the model's patch against the component as it was when it was asked. */
export function parsePatch(raw: string, scene: PitchScene, view: ComponentView): ParsedPatch {
  let value: unknown
  try {
    value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))
  } catch {
    return { changes: {}, problems: [{ path: '', problem: 'not-json' }] }
  }
  if (!isPlain(value)) return { changes: {}, problems: [{ path: '', problem: 'not-json' }] }
  const changes: Record<string, PatchValue> = {}
  const problems: PatchProblem[] = []
  for (const [path, next] of Object.entries(value)) {
    const has = Object.hasOwn(view, path)
    const kind = has ? kindOf(view[path]) : optionalKind(scene, path)
    if (!kind) {
      problems.push({ path, problem: 'unknown' })
      continue
    }
    const ok =
      kind === 'array'
        ? Array.isArray(next) && sameArrayShape(view[path] as unknown[], next)
        : kind === 'null'
          ? next === null || typeof next === 'string'
          : kindOf(next) === kind || (has && next === null && path.endsWith('color'))
    if (!ok || (typeof next === 'number' && !Number.isFinite(next)) || (typeof next === 'string' && next.length > 5000)) {
      problems.push({ path, problem: 'wrong-type' })
      continue
    }
    const range = typeof next === 'number' ? RANGES.find(([re]) => re.test(path)) : undefined
    if (range && ((next as number) < range[1] || (next as number) > range[2])) {
      problems.push({ path, problem: 'out-of-range' })
      continue
    }
    if (has && JSON.stringify(view[path]) === JSON.stringify(next)) continue
    changes[path] = next as PatchValue
  }
  if (!Object.keys(changes).length && !problems.length) problems.push({ path: '', problem: 'empty' })
  return { changes, problems }
}

/** One field of a proposal, against the request's copy and the copy now. */
export interface ReviewedChange {
  path: string
  /** the value when the request was made */
  base: PatchValue | undefined
  /** the value now */
  current: PatchValue | undefined
  proposed: PatchValue
  /** a collaborator changed this field since the request, to something else */
  conflict: boolean
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Set a proposal against the component as it is now. A field that already
 * has the proposed value is dropped; one that someone changed meanwhile is
 * a conflict. `null` when the component is gone.
 */
export function reviewProposal(base: ComponentView, now: ComponentView | null, changes: Record<string, PatchValue>): ReviewedChange[] | null {
  if (!now) return null
  return Object.entries(changes)
    .map(([path, proposed]) => ({ path, base: base[path], current: now[path], proposed, conflict: !same(base[path], now[path]) && !same(now[path], proposed) }))
    .filter((c) => !same(c.current, c.proposed))
}

export type Choice = 'current' | 'proposal'

/** Every conflict has a choice. */
export const resolved = (changes: ReviewedChange[], choices: Record<string, Choice>) => changes.every((c) => !c.conflict || !!choices[c.path])

/** What applying would write: the clean changes and the conflicts settled for the proposal. */
export const toApply = (changes: ReviewedChange[], choices: Record<string, Choice>) =>
  changes.filter((c) => !c.conflict || choices[c.path] === 'proposal')

function setIn(target: Record<string, unknown>, keys: string[], value: unknown): Record<string, unknown> {
  const [k, ...rest] = keys
  if (!rest.length) return { ...target, [k]: value }
  const inner = isPlain(target[k]) ? (target[k] as Record<string, unknown>) : {}
  return { ...target, [k]: setIn(inner, rest, value) }
}

/** Write the chosen changes into the deck as it is now. Unchanged when the component is gone. */
export function applyProposal(body: PitchBody, sceneId: string, componentId: string, changes: ReviewedChange[]): PitchBody {
  const scene = body.scenes.find((s) => s.id === sceneId)
  if (!scene || !scene.components.some((c) => c.id === componentId)) return body
  let next: PitchScene = scene
  for (const ch of changes) {
    const parts = ch.path.split('.')
    if (parts[0] === 'c') {
      next = { ...next, components: next.components.map((c) => (c.id === componentId ? (setIn(c as unknown as Record<string, unknown>, parts.slice(1), ch.proposed) as unknown as PitchComponent) : c)) }
    } else if (parts[0] === 'step') {
      const [, stepId, area, ...rest] = parts
      next = {
        ...next,
        steps: next.steps.map((s) => {
          if (s.id !== stepId) return s
          if (area === 'timing') return { ...s, timing: { ...s.timing, [componentId]: { ...s.timing?.[componentId], [rest[0]]: ch.proposed as number } } }
          if (area === 'patch') return { ...s, patches: { ...s.patches, [componentId]: setIn((s.patches[componentId] ?? {}) as Record<string, unknown>, rest, ch.proposed) } }
          return s
        }),
      }
    }
  }
  return { ...body, scenes: body.scenes.map((s) => (s.id === sceneId ? next : s)) }
}
