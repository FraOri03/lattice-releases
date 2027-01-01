import { authService } from '@/lib/auth/AuthService'
import { sessionClient } from '@/lib/auth/sessionClient'
import { useOnboardingStore } from '@/store/onboardingStore'
import {
  FRESH_ONBOARDING,
  isTourable,
  mergeOnboarding,
  sanitiseOnboarding,
  type ChecklistAnswer,
  type OnboardingRecord,
  type StarterAnswer,
} from '@/types/onboarding'

/**
 * Carrying the onboarding record between devices (23.8 §4).
 *
 * The local record is per browser, which is right for the vault and wrong for
 * this one thing: a person signing in on a second machine has already seen the
 * tour, already answered the starter offer and already decided about the set-up
 * list. Onboarding them again is the standard way this work makes a product
 * worse.
 *
 * ## The rule when there is no server
 *
 * Fall back to local, and **say nothing it cannot know**. A deployment with no
 * database is a supported configuration; the record then means "what this
 * browser has shown you", the settings panel says so in those words, and
 * nothing pretends the account is being followed across devices.
 *
 * ## Monotonic, on both sides
 *
 * `mergeOnboarding` never produces a record less shown than either input, and
 * `/api/onboarding` merges again on the way in. So a stale client cannot
 * un-dismiss anything, and two devices racing cannot lose a lesson between
 * them. The only write that moves the record backwards is {@link resetOnboarding},
 * which is a different action for exactly that reason.
 */

const URL = '/api/onboarding'

/** Whether the server is answering for this account, for the copy that says so. */
let travelling = false

export function onboardingTravels(): boolean {
  return travelling
}

/** The local record, reduced to the fields that belong to the account. */
export function localRecord(): OnboardingRecord {
  const s = useOnboardingStore.getState()
  return sanitiseOnboarding({
    toured: s.toured.filter(isTourable),
    tourDismissed: s.tourDismissed,
    starter: s.starter,
    setup: s.setup,
    setupSkipped: s.setupSkipped,
    landing: s.landing,
    pathVersion: s.pathVersion,
    pathStatus: s.pathStatus,
    pathStep: s.pathStep,
    pathDone: s.pathDone,
    pathGoal: s.pathGoal,
  })
}

/**
 * The record the server last took, as text. Applying an answer is itself a
 * change of the store, and the store's changes are what is pushed: without
 * this, every answer asked the next question, for as long as the app was open.
 */
let settled = ''

const textOf = (r: OnboardingRecord): string =>
  JSON.stringify({
    ...r,
    toured: [...r.toured].sort(),
    setupSkipped: [...r.setupSkipped].sort(),
    pathDone: [...r.pathDone].sort(),
  })

async function save(state: OnboardingRecord): Promise<OnboardingRecord | null> {
  const answer = await call({ action: 'save', state })
  if (answer) settled = textOf(state)
  return answer
}

function applyRecord(record: OnboardingRecord): void {
  useOnboardingStore.setState({
    toured: record.toured,
    tourDismissed: record.tourDismissed,
    starter: record.starter as StarterAnswer,
    setup: record.setup as ChecklistAnswer,
    setupSkipped: record.setupSkipped,
    landing: record.landing,
    pathVersion: record.pathVersion,
    pathStatus: record.pathStatus,
    pathStep: record.pathStep,
    pathDone: record.pathDone,
    pathGoal: record.pathGoal,
  })
}

async function call(body: Record<string, unknown>): Promise<OnboardingRecord | null> {
  try {
    const res = await sessionClient.post(URL, body, () => authService.getAccessToken())
    if (!res.ok) return null
    const payload = (await res.json()) as { state?: unknown }
    return sanitiseOnboarding(payload.state)
  } catch {
    // offline, no session, or a deployment with no database. All three mean the
    // same thing here: this browser's record is the only one there is.
    return null
  }
}

/**
 * Bring the account's record down, merge it in, and push the result back.
 *
 * The push is not optional. Without it, the device that has just learnt what
 * the account already knew would never tell the account what *it* knew, and
 * the two would drift apart in the one direction that matters — the second
 * device would keep re-showing what only the first had seen.
 */
export async function syncOnboarding(): Promise<void> {
  if (!(await sessionClient.ready())) {
    travelling = false
    return
  }
  const remote = await call({ action: 'load' })
  if (!remote) {
    travelling = false
    return
  }
  travelling = true
  const merged = mergeOnboarding(localRecord(), remote)
  applyRecord(merged)
  await save(merged)
}

/** Push the local record, for the writes that happen after the initial sync. */
export async function pushOnboarding(): Promise<void> {
  if (!travelling) return
  const record = localRecord()
  if (textOf(record) === settled) return
  const answer = await save(record)
  // merged, not taken: something may have been dismissed while it travelled
  if (answer) applyRecord(mergeOnboarding(localRecord(), answer))
}

/**
 * "Show onboarding again" (23.8 §5).
 *
 * Local first, so the surfaces come back even when there is no server to tell;
 * then the account's record, because a reset that only worked on this device
 * would be undone by the next sync from the one that still remembered.
 */
export async function resetOnboarding(): Promise<void> {
  useOnboardingStore.getState().resetOnboarding()
  if (!travelling) return
  const fresh = await call({ action: 'reset' })
  if (fresh) settled = textOf(fresh)
  applyRecord(fresh ?? FRESH_ONBOARDING)
}
