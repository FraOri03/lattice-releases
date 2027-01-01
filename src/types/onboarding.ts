/**
 * What an account has already been shown, as a value that can travel (23.8).
 *
 * The local record lives in `store/onboardingStore`; this is the subset that
 * belongs to the **account** rather than to the machine, and it is deliberately
 * smaller than the local one:
 *
 *  - the **counters** stay local. 23.10 settles that nothing about how somebody
 *    uses Lattice leaves their device, and a table on the server counting
 *    sessions would contradict the sentence the portal prints two screens
 *    earlier.
 *  - the **starter project's id** stays local. It names a project on one
 *    device; the fact that matters elsewhere is only whether the offer has been
 *    answered.
 *
 * Shared between `src/` and `api/`, so every import of it is written with the
 * `.js` extension the serverless loader needs.
 */

/** The six surfaces the tour teaches. A closed vocabulary, so the column can be. */
export const TOURABLE = ['doc', 'board', 'sheet', 'code', 'presentation', 'graph'] as const
export type TourableSurface = (typeof TOURABLE)[number]

export type StarterAnswer = 'pending' | 'created' | 'declined' | 'deleted'
export type ChecklistAnswer = 'pending' | 'done' | 'dismissed'
export type LandingAnswer = 'home' | 'last-project'

/**
 * The guided path (phase 42): six screens in five stages, then the guide centre.
 *
 * Closed vocabularies, like everything else in this record, so each can be a
 * column that holds nothing but a choice.
 */
export const PATH_STEPS = ['welcome', 'goals', 'project', 'map', 'focus', 'finish'] as const
export type PathStep = (typeof PATH_STEPS)[number]

/** What the person said they came to do. `none` is "not asked yet". */
export const PATH_GOALS = ['first-lap', 'content', 'visual', 'motion'] as const
export type PathGoal = (typeof PATH_GOALS)[number]
export type PathGoalAnswer = PathGoal | 'none'

/**
 * `pending` — never answered; `skipped` — "Skip for now", which keeps the point
 * and leaves the path unfinished; `done` — the last screen was reached.
 */
export type PathStatus = 'pending' | 'skipped' | 'done'

/** Bumped when the path changes enough that finishing the old one should not count. */
export const PATH_VERSION = 1

export interface OnboardingRecord {
  toured: TourableSurface[]
  tourDismissed: boolean
  starter: StarterAnswer
  setup: ChecklistAnswer
  setupSkipped: string[]
  landing: LandingAnswer
  pathVersion: number
  pathStatus: PathStatus
  /** The last screen reached, so a resumed path opens where it was left. */
  pathStep: PathStep
  /** Screens whose action was taken or whose understanding was confirmed. */
  pathDone: PathStep[]
  pathGoal: PathGoalAnswer
}

export const FRESH_ONBOARDING: OnboardingRecord = {
  toured: [],
  tourDismissed: false,
  starter: 'pending',
  setup: 'pending',
  setupSkipped: [],
  landing: 'home',
  pathVersion: PATH_VERSION,
  pathStatus: 'pending',
  pathStep: 'welcome',
  pathDone: [],
  pathGoal: 'none',
}

export function isPathStep(x: unknown): x is PathStep {
  return typeof x === 'string' && (PATH_STEPS as readonly string[]).includes(x)
}

export function isTourable(x: unknown): x is TourableSurface {
  return typeof x === 'string' && (TOURABLE as readonly string[]).includes(x)
}

/**
 * Merge what this device knows with what the account knows.
 *
 * **Having been shown something is monotonic.** A second device must not be
 * able to un-show a lesson, un-answer the starter offer or un-dismiss the
 * checklist, because the person on the other end of it has already seen all of
 * those and being onboarded twice is the failure this whole issue exists to
 * prevent. So every field takes the more advanced of the two, and none of them
 * can go backwards.
 *
 * `landing` is the exception, and it is an exception because it is not a record
 * of something that happened — it is a preference, the user's most recent
 * answer wins, and `local` is by definition the more recent one when this runs.
 *
 * The reset in Settings is the one thing that moves the record backwards, and
 * it does it by *writing* a fresh record rather than by merging one — which is
 * why this function does not need an escape hatch.
 */
export function mergeOnboarding(
  local: OnboardingRecord,
  remote: OnboardingRecord,
): OnboardingRecord {
  const answered = <T extends string>(a: T, b: T, fresh: T): T =>
    a !== fresh ? a : b !== fresh ? b : fresh
  return {
    toured: [...new Set([...local.toured, ...remote.toured])],
    tourDismissed: local.tourDismissed || remote.tourDismissed,
    starter: answered(local.starter, remote.starter, 'pending'),
    setup: answered(local.setup, remote.setup, 'pending'),
    setupSkipped: [...new Set([...local.setupSkipped, ...remote.setupSkipped])],
    landing: local.landing,
    pathVersion: Math.max(local.pathVersion, remote.pathVersion),
    // done > skipped > pending: finishing on one device is not undone by
    // another device that only ever skipped
    pathStatus: PATH_STATUS_RANK[local.pathStatus] >= PATH_STATUS_RANK[remote.pathStatus]
      ? local.pathStatus
      : remote.pathStatus,
    pathStep:
      PATH_STEPS.indexOf(local.pathStep) >= PATH_STEPS.indexOf(remote.pathStep)
        ? local.pathStep
        : remote.pathStep,
    pathDone: PATH_STEPS.filter((x) => local.pathDone.includes(x) || remote.pathDone.includes(x)),
    // a choice, not a fact that happened: this device's answer wins if it has one
    pathGoal: local.pathGoal !== 'none' ? local.pathGoal : remote.pathGoal,
  }
}

const PATH_STATUS_RANK: Record<PathStatus, number> = { pending: 0, skipped: 1, done: 2 }

/** Whatever the caller sent, reduced to a record this app would have written. */
export function sanitiseOnboarding(raw: unknown): OnboardingRecord {
  const r = (raw ?? {}) as Partial<Record<keyof OnboardingRecord, unknown>>
  const one = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
    typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback
  return {
    toured: Array.isArray(r.toured) ? r.toured.filter(isTourable) : [],
    tourDismissed: r.tourDismissed === true,
    starter: one(r.starter, ['pending', 'created', 'declined', 'deleted'] as const, 'pending'),
    setup: one(r.setup, ['pending', 'done', 'dismissed'] as const, 'pending'),
    setupSkipped: Array.isArray(r.setupSkipped)
      ? r.setupSkipped.filter((x): x is string => typeof x === 'string').slice(0, 20)
      : [],
    landing: one(r.landing, ['home', 'last-project'] as const, 'home'),
    pathVersion:
      typeof r.pathVersion === 'number' && Number.isInteger(r.pathVersion) && r.pathVersion > 0
        ? Math.min(r.pathVersion, 1000)
        : PATH_VERSION,
    pathStatus: one(r.pathStatus, ['pending', 'skipped', 'done'] as const, 'pending'),
    pathStep: one(r.pathStep, PATH_STEPS, 'welcome'),
    pathDone: PATH_STEPS.filter((x) => Array.isArray(r.pathDone) && r.pathDone.includes(x)),
    pathGoal: one(r.pathGoal, [...PATH_GOALS, 'none'] as const, 'none'),
  }
}
