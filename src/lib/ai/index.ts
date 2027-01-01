/**
 * The AI seam, as one import.
 *
 * A barrel and nothing else since 21.3: the registry itself moved to
 * [`registry.ts`](./registry.ts) so that modules which need to *resolve a
 * provider* — `availability.ts` is the first — can import it without
 * importing everything this file re-exports, which would be a cycle.
 */
export * from './actions.js'
export * from './strings.js'
export * from './jobModel.js'
export * from './AiBackendProvider.js'
export * from './registry.js'
export * from './cost.js'
export * from './limits.js'
export * from './byok.js'
export * from './consent.js'
export * from './availability.js'
export * from './backendChoice.js'
export * from './localSettings.js'
/* 21.11 — what makes a job answerable after the fact. */
export * from './trace.js'
export * from './redact.js'
export * from './reconcile.js'
export * from './reproKit.js'
export * from './history.js'
export { LocalComfyProvider, localFailureDetail } from './comfy/LocalComfyProvider.js'
export {
  cachedLocalHealth,
  localHealth,
  resetLocalHealth,
  type LocalHealth,
  type LocalHealthState,
} from './comfy/health.js'
export { immediateJob } from './immediateJob.js'
export { pollDelayMs, pollSchedule, RUNNING_REGIME, WAITING_REGIME } from './backoff.js'
export {
  activeAiJobs,
  clearAiJobs,
  forgetAiJob,
  loadAiJobs,
  rememberAiJob,
  updateAiJob,
} from './jobStore.js'
export type { PersistedAiJob } from './jobStore.js'
export { AI_JOBS_STORAGE_BASE, hasPersistedAiJobs } from './persistedJobs.js'
export {
  fetchAiAllowance,
  fetchAiReconciliation,
  reattachRunPodJob,
  resetAiCapabilitiesCache,
  RunPodAiProvider,
} from './RunPodAiProvider.js'
export {
  GeminiSetDesignProvider,
  getSetDesignKey,
  setSetDesignKey,
} from './providers/GeminiSetDesignProvider.js'
export {
  OfflineSetDesignProvider,
  offlineSetTemplate,
} from './providers/OfflineSetDesignProvider.js'
