import { useEffect } from 'react'
import { hasHostedAiBackend } from '@/lib/env'
import { hasRunPodCredential } from './byok.js'
import { hasPersistedAiJobs } from './persistedJobs.js'
import { detached } from '@/lib/async/detached'

/**
 * Pick up a generation the last page load left running — without loading the
 * AI seam to find out there was none.
 *
 * Mounted in the app shell, above the surface switch, for the same reason
 * the history binding is: a refresh in the middle of a job must not orphan
 * work that is already being paid for, and that has to happen whether the
 * user goes to the dashboard, a project or the AI panel. Reattaching only
 * when the panel opens would mean a job that finished in the meantime is
 * collected minutes late, or not at all.
 *
 * The two guards are the whole design. `hasHostedAiBackend` is a build-time
 * constant, so a deployment with no AI compiles this to a no-op;
 * `hasPersistedAiJobs` is one `localStorage` read in a leaf module. Only if
 * both say yes does the dynamic import pull the seam in — which keeps the
 * lazy chunk lazy on every page load that has nothing to restore, and that
 * is nearly all of them.
 *
 * `hasRunPodCredential` joins the first guard rather than replacing it: a
 * user running on their own RunPod account has jobs worth reattaching too,
 * and on a deployment where the build flag is off theirs are the only ones.
 * It is a second `localStorage` read in a leaf module, and it is short-
 * circuited by the build flag whenever that is on.
 */
export function useAiJobRestore(): void {
  useEffect(() => {
    if (!hasHostedAiBackend && !hasRunPodCredential()) return
    if (!hasPersistedAiJobs()) return
    void import('./jobsStore.js').then((m) => m.useAiJobs.getState().restore()).catch(detached('jobsStore.js'))
  }, [])
}
