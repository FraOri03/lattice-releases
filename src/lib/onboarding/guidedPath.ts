import type { ViewMode } from '@/types/model'
import { PATH_STEPS, type PathGoal, type PathStep } from '@/types/onboarding'

/**
 * The guided path and the guide centre, as data (phase 42).
 *
 * Pure on purpose: what the path is, when it opens by itself and which guides
 * exist are decisions, and decisions are asserted without a browser. The
 * components only draw what this says.
 */

/** The screens the person sees, in order. */
export const PATH_ORDER: readonly PathStep[] = PATH_STEPS

/**
 * The design counts five stages over six screens: the map and the first action
 * are both "04 / 05" because they are one stage — orientation — in two parts.
 */
export const STAGE_TOTAL = 5

const STAGE: Record<PathStep, number> = {
  welcome: 1,
  goals: 2,
  project: 3,
  map: 4,
  focus: 4,
  finish: 5,
}

export function stageOf(step: PathStep): number {
  return STAGE[step]
}

/**
 * The three things the finish screen counts. "Completed" is honest arithmetic:
 * a screen is done when its action was taken or its understanding confirmed,
 * and a person who clicked straight through has done none of them.
 */
export const PATH_MILESTONES: readonly PathStep[] = ['project', 'map', 'focus']

export function milestonesDone(done: readonly PathStep[]): number {
  return PATH_MILESTONES.filter((m) => done.includes(m)).length
}

export function nextStep(step: PathStep): PathStep | null {
  const i = PATH_ORDER.indexOf(step)
  return PATH_ORDER[i + 1] ?? null
}

export function previousStep(step: PathStep): PathStep | null {
  const i = PATH_ORDER.indexOf(step)
  return i > 0 ? PATH_ORDER[i - 1] : null
}

/* ---------------- the guide centre ---------------- */

export const FAMILY_IDS = [
  'start',
  'board',
  'graph',
  'writing',
  'sheets',
  'code',
  'trace',
  'forge',
  'folio',
  'folioForge',
  'flux',
  'presentation',
  'system',
  'ai',
  'admin',
] as const
export type FamilyId = (typeof FAMILY_IDS)[number]

/**
 * Which environments each starting point leads to. `first-lap` has none: it is
 * the path itself, not a place in the centre.
 */
export const GOAL_FAMILIES: Record<Exclude<PathGoal, 'first-lap'>, readonly FamilyId[]> = {
  content: ['board', 'graph', 'writing', 'sheets', 'code'],
  visual: ['trace', 'forge', 'folio', 'folioForge'],
  // the one with a guide first, so the path starts on something that is there
  motion: ['presentation', 'flux'],
}

/**
 * The creative environment a family opens. A family with no guide yet still has
 * a tool behind it, and the centre offers the tool rather than only an apology.
 */
export const FAMILY_ENVIRONMENT: Partial<Record<FamilyId, 'trace' | 'forge' | 'folio' | 'flux'>> = {
  trace: 'trace',
  forge: 'forge',
  folio: 'folio',
  flux: 'flux',
}

export type GuideId = 'basics' | 'board' | 'graph' | 'doc' | 'sheet' | 'code' | 'present'

export interface GuideDef {
  id: GuideId
  family: FamilyId
  /** The surface it opens, when it is about one. `basics` is about the path. */
  mode?: ViewMode
}

/**
 * The guides that exist. An environment with none is listed as coming soon and
 * says so — Trace, Forge, Folio and Flux have no guide yet, and a card that
 * looked finished and led nowhere would be the over-promise this phase's own
 * documentation exists to avoid.
 */
export const GUIDES: readonly GuideDef[] = [
  { id: 'basics', family: 'start' },
  { id: 'board', family: 'board', mode: 'board' },
  { id: 'graph', family: 'graph', mode: 'graph' },
  { id: 'doc', family: 'writing', mode: 'doc' },
  { id: 'sheet', family: 'sheets', mode: 'sheet' },
  { id: 'code', family: 'code', mode: 'code' },
  { id: 'present', family: 'presentation', mode: 'presentation' },
]

export function guidesOf(family: FamilyId): GuideDef[] {
  return GUIDES.filter((g) => g.family === family)
}

export function isPlanned(family: FamilyId): boolean {
  return guidesOf(family).length === 0
}

/** The families a person may see. Administration is for the roles that hold it. */
export function visibleFamilies(isAdmin: boolean): FamilyId[] {
  return FAMILY_IDS.filter((f) => f !== 'admin' || isAdmin)
}

export function familyOfGoal(goal: string): FamilyId | null {
  if (goal === 'content' || goal === 'visual' || goal === 'motion') {
    return GOAL_FAMILIES[goal][0]
  }
  return null
}

/**
 * The family of what is on screen: the guide centre opened from a document is
 * asked about documents. Home, and a surface with no family, start at the start.
 */
export function familyOfView(mode: ViewMode, creativeModeId: string | null): FamilyId {
  if (mode === 'creative') return isFamilyId(creativeModeId) ? creativeModeId : 'start'
  if (mode === 'comfy') return 'ai'
  if (mode === 'storage') return 'system'
  return GUIDES.find((g) => g.mode === mode)?.family ?? 'start'
}

export function isFamilyId(x: unknown): x is FamilyId {
  return typeof x === 'string' && (FAMILY_IDS as readonly string[]).includes(x)
}
