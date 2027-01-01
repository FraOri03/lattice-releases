import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { ViewMode } from '@/types/model'
import { storeInVault } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'
import {
  PATH_STEPS,
  PATH_VERSION,
  type PathGoalAnswer,
  type PathStatus,
  type PathStep,
} from '@/types/onboarding'

/**
 * The single record of what this account has already been shown (23.7, 23.8).
 *
 * **One record, not five flags.** Every other issue in phase 23 adds something
 * to the first session — a tour, a checklist, a starter project, an adoption
 * notice, a set of teaching empty states — and the standard way onboarding work
 * makes a product worse is that each of them grows an independent flag with an
 * independent lifetime, and all five are still on screen in week three. So the
 * exit conditions live here, next to each other, where they can be read as a
 * set and where "is onboarding over?" is one question with one answer.
 *
 * The end conditions, stated rather than implied:
 *
 *  - the **tour** ends when a surface has been used, or when it is dismissed;
 *  - the **set-up list** ends when it is complete or declined;
 *  - the **starter project** ends when it is created and then deleted, and is
 *    never recreated;
 *  - the **adoption notice** is shown once — that one is `guestVault`'s, because
 *    it has to cross the sign-in reload, and it is listed here so the set is
 *    complete rather than nearly complete.
 *
 * ## Scope
 *
 * Vault-scoped, like everything else about an account on this machine: a second
 * account on the same browser has its own record and is onboarded properly.
 * 23.8 adds the other half — the record travelling with the account through the
 * server session, so a second *device* is not onboarded again — and falls back
 * to this when there is no session, saying nothing it cannot know.
 */

/** Where a returning session lands. A first session always lands on Home. */
export type LandingChoice = 'home' | 'last-project'

export type StarterState = 'pending' | 'created' | 'declined' | 'deleted'
export type ChecklistState = 'pending' | 'done' | 'dismissed'

/**
 * The local counters (23.10). Not analytics: nothing here leaves the device,
 * and the event list is fixed and exhaustive — see `docs/privacy.md`.
 */
export interface OnboardingCounters {
  portalSeen: number
  signedIn: number
  starterCreated: number
  starterDeleted: number
  tourFinished: number
  setupFinished: number
  sessions: number
}

export type CounterName = keyof OnboardingCounters

export const EMPTY_COUNTERS: OnboardingCounters = {
  portalSeen: 0,
  signedIn: 0,
  starterCreated: 0,
  starterDeleted: 0,
  tourFinished: 0,
  setupFinished: 0,
  sessions: 0,
}

export interface OnboardingState {
  /** Surfaces whose first-look note has been shown or whose surface was used. */
  toured: ViewMode[]
  /** All first-look notes off, permanently, in one action. */
  tourDismissed: boolean
  starter: StarterState
  /** The project the offer created, so deleting it can be noticed. */
  starterProjectId: string | null
  setup: ChecklistState
  /** Connections the user has said are not for them (23.7). */
  setupSkipped: string[]
  landing: LandingChoice
  /** 23.10: whether the local counters below are kept at all. */
  counting: boolean
  counters: OnboardingCounters

  /**
   * The guided path (phase 42). It is one more element of the first run, with
   * the same rule as the others: it ends. `skipped` keeps the point and leaves
   * it unfinished; only the last screen makes it `done`.
   */
  pathVersion: number
  pathStatus: PathStatus
  pathStep: PathStep
  pathDone: PathStep[]
  pathGoal: PathGoalAnswer

  markToured: (mode: ViewMode) => void
  dismissTour: () => void
  setStarter: (state: StarterState, projectId?: string | null) => void
  setSetup: (state: ChecklistState) => void
  toggleSetupSkip: (id: string) => void
  setLanding: (landing: LandingChoice) => void
  count: (name: CounterName) => void
  setCounting: (counting: boolean) => void
  clearCounters: () => void
  /** Moving to a screen records it as the point to resume from. */
  setPathStep: (step: PathStep) => void
  /** The screen's action was taken, or its understanding was confirmed. */
  completePathStep: (step: PathStep) => void
  setPathGoal: (goal: PathGoalAnswer) => void
  /** "Skip for now": the point is kept and the path stays unfinished. */
  skipPath: () => void
  finishPath: () => void
  /** "Show onboarding again" — everything back, as if this account were new. */
  resetOnboarding: () => void
}

const FRESH = {
  toured: [] as ViewMode[],
  tourDismissed: false,
  starter: 'pending' as StarterState,
  starterProjectId: null as string | null,
  setup: 'pending' as ChecklistState,
  setupSkipped: [] as string[],
  pathVersion: PATH_VERSION,
  pathStatus: 'pending' as PathStatus,
  pathStep: 'welcome' as PathStep,
  pathDone: [] as PathStep[],
  pathGoal: 'none' as PathGoalAnswer,
}

export const useOnboardingStore = create<OnboardingState>()(
  persist(
    (set, get) => ({
      ...FRESH,
      landing: 'home',
      counting: true,
      counters: { ...EMPTY_COUNTERS },

      markToured: (mode) =>
        set((s) => (s.toured.includes(mode) ? {} : { toured: [...s.toured, mode] })),

      dismissTour: () => set({ tourDismissed: true }),

      setStarter: (starter, projectId) =>
        set((s) => ({
          starter,
          starterProjectId: projectId === undefined ? s.starterProjectId : projectId,
        })),

      setSetup: (setup) => set({ setup }),

      toggleSetupSkip: (id) =>
        set((s) => ({
          setupSkipped: s.setupSkipped.includes(id)
            ? s.setupSkipped.filter((x) => x !== id)
            : [...s.setupSkipped, id],
        })),

      setLanding: (landing) => set({ landing }),

      /**
       * Counting is a choice, and turning it off has to actually stop it —
       * not hide a number that is still being kept.
       */
      count: (name) =>
        set((s) =>
          s.counting
            ? { counters: { ...s.counters, [name]: (s.counters[name] ?? 0) + 1 } }
            : {},
        ),

      setCounting: (counting) => set({ counting }),

      clearCounters: () => set({ counters: { ...EMPTY_COUNTERS } }),

      setPathStep: (pathStep) => set({ pathStep }),

      completePathStep: (step) =>
        set((s) =>
          s.pathDone.includes(step)
            ? {}
            : { pathDone: PATH_STEPS.filter((x) => x === step || s.pathDone.includes(x)) },
        ),

      setPathGoal: (pathGoal) => set({ pathGoal }),

      // never moves a finished path backwards: skipping after finishing is a
      // second device's stale click, not an answer
      skipPath: () => set((s) => (s.pathStatus === 'done' ? {} : { pathStatus: 'skipped' })),

      finishPath: () => set({ pathStatus: 'done', pathStep: 'finish' }),

      /**
       * The reset (23.8 §5). It restores the first-run experience — including
       * the starter-project offer — and deliberately leaves the counters and
       * the landing preference alone: those are not things the user was shown.
       *
       * `starterProjectId` is cleared with the rest, because a reset that
       * remembered the old project would refuse to offer a new one on the
       * grounds that the old one still exists.
       */
      resetOnboarding: () => set({ ...FRESH, counters: get().counters }),
    }),
    {
      // per account, like the vault itself: a second account on this browser is
      // a different person and gets onboarded properly
      name: vaultKey('lattice-onboarding-v1'),
      storage: createJSONStorage(storeInVault),
      version: 1,
      partialize: (s) => ({
        toured: s.toured,
        tourDismissed: s.tourDismissed,
        starter: s.starter,
        starterProjectId: s.starterProjectId,
        setup: s.setup,
        setupSkipped: s.setupSkipped,
        landing: s.landing,
        counting: s.counting,
        counters: s.counters,
        pathVersion: s.pathVersion,
        pathStatus: s.pathStatus,
        pathStep: s.pathStep,
        pathDone: s.pathDone,
        pathGoal: s.pathGoal,
      }),
    },
  ),
)

/** Non-hook access, for services and for tests. */
export const onboarding = {
  getState: useOnboardingStore.getState,
  setState: useOnboardingStore.setState,
}

/**
 * Has every first-run element finished?
 *
 * The question 23.8 exists to be able to answer, and the reason it is a
 * function over the whole record rather than a boolean somebody maintains.
 */
export function onboardingComplete(s: OnboardingState): boolean {
  const tourOver = s.tourDismissed || s.toured.length >= TOURED_SURFACES.length
  const starterOver = s.starter !== 'pending'
  const setupOver = s.setup !== 'pending'
  return tourOver && starterOver && setupOver
}

/** The six surfaces the tour teaches, in the order the top bar offers them. */
export const TOURED_SURFACES: readonly ViewMode[] = [
  'doc',
  'board',
  'sheet',
  'code',
  'presentation',
  'graph',
]
