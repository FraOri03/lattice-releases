import { useSyncExternalStore } from 'react'
import { sessionClient, type SessionState } from './sessionClient'

/**
 * Why this browser has no server session, if it has none.
 *
 * The state it reports was always there and was never expressible: before
 * this, a failed exchange and a deployment with no database both produced
 * `null` and the interface showed a happily signed-in account either way.
 *
 * Read by the account panel, which is the one screen already about "with
 * which identity did you sign in" — and therefore the honest place to say
 * that the answer is *not the one the server would give*.
 */
export function useSessionProblem(): SessionState {
  return useSyncExternalStore(
    (listener) => sessionClient.subscribe(listener),
    () => sessionClient.problem(),
    () => sessionClient.problem(),
  )
}
