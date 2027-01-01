import { useEffect, useSyncExternalStore } from 'react'
import { RunPodAiProvider, cachedHostedAnswer } from '@/lib/ai/RunPodAiProvider'
import { REGISTRY_SEED, revisionRef, revisionsNeededBy } from '@/lib/ai/registrySeed'
import type { AiActionId } from '@/lib/ai/actions'
import type { ModelRevision } from '@/lib/infra/modelRegistry'

/**
 * The model revisions this deployment's worker actually runs: the Models
 * page's rows.
 *
 * `REGISTRY_SEED` is what a registry starts from and what the worker image
 * bakes in, not proof that a worker exists. A deployment with no GPU endpoint
 * holds the seed and runs none of it, and a page that listed the seed there
 * showed seven approved revisions nobody could use. So a revision is listed
 * only when the deployment's own answer (`/api/ai/capabilities`, through the
 * hosted provider and its cache) names it for an action the worker offers.
 * An offered action the answer gives no list for reads as the revisions its
 * manifest pins, as placement reads it (`registry.ts`). No endpoint, the
 * operator's kill switch, or a build with no hosted backend and no key of the
 * user's own is no revision at all. A browser that could not ask is a state
 * of its own, not an empty registry.
 */
export type WorkerModels =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly revisions: readonly ModelRevision[] }
  | { readonly state: 'offline' }

const LOADING: WorkerModels = { state: 'loading' }
let current: WorkerModels = LOADING
let inFlight: Promise<void> | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The seeded revisions a worker offering `actions` runs, by the answer's lists. Exported for the tests. */
export function revisionsRunFor(
  actions: readonly AiActionId[],
  listed: Readonly<Partial<Record<AiActionId, readonly string[]>>>,
): readonly ModelRevision[] {
  const run = new Set<string>()
  for (const action of actions) {
    for (const ref of listed[action] ?? revisionsNeededBy(action).map(revisionRef)) run.add(ref)
  }
  return REGISTRY_SEED.filter((r) => run.has(revisionRef(r)))
}

/** Ask (or ask again) what the worker runs. */
export function readWorkerModels(): Promise<void> {
  inFlight ??= RunPodAiProvider.capabilities()
    .then((answer) => {
      current =
        answer.reason === 'network-lost'
          ? { state: 'offline' }
          : { state: 'ready', revisions: revisionsRunFor(answer.actions, cachedHostedAnswer()?.models ?? {}) }
    })
    .finally(() => {
      inFlight = null
      emit()
    })
  return inFlight
}

/** Forget the answer — for the tests. */
export function resetWorkerModels(): void {
  current = LOADING
  emit()
}

/**
 * What the worker runs, asked again each time a page showing it mounts — the
 * provider keeps its answer for minutes, so asking again costs nothing — with
 * the last answer shown meanwhile.
 */
export function useWorkerModels(): { models: WorkerModels; refresh: () => Promise<void> } {
  const models = useSyncExternalStore(subscribe, () => current, () => LOADING)
  useEffect(() => {
    void readWorkerModels()
  }, [])
  return { models, refresh: readWorkerModels }
}
