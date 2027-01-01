import { useEffect, useSyncExternalStore } from 'react'
import { sessionClient } from '@/lib/auth/sessionClient'

/**
 * Whether this browser's session says its holder administers the platform
 * (Phase 31.1 / 31.3).
 *
 * ## What this boolean is for, and what it is not
 *
 * It decides whether a menu renders an entry point. It authorises nothing:
 * `/api/admin` re-checks server-side on every request, against the session
 * the request presented rather than against anything the client believes.
 * Flipping it in a debugger produces a menu item that leads to a surface
 * whose every call answers 404 — which is exactly the behaviour 31.3's
 * refusal path exists to handle gracefully.
 *
 * The server sends one boolean and never the allowlist, so this cannot be
 * used to discover who else administers the deployment.
 */
export interface AdminSession {
  readonly isAdmin: boolean
  /** The acting address, real rather than aliased — see {@link useAdminSession}. */
  readonly address: string
}

function subscribe(listener: () => void): () => void {
  return sessionClient.subscribe(listener)
}

function snapshot() {
  return sessionClient.current()
}

/**
 * The session's admin flag and the address behind it.
 *
 * The address is deliberately NOT passed through `displayAddress`: an alias
 * is a label for the people a project is shared with, and an operator about
 * to act on somebody else's project needs to see the value that will be
 * written into the audit trail. Callers that want the friendly form ask for
 * it themselves.
 */
export function useAdminSession(): AdminSession {
  const info = useSyncExternalStore(subscribe, snapshot, snapshot)

  /**
   * A browser that has not asked "who am I" yet has no session info, so the
   * entry point would be missing for an administrator who reloaded the page
   * and has not yet made an API call. `ready()` is idempotent and shares one
   * in-flight probe, so mounting this in several places costs one request.
   */
  useEffect(() => {
    void sessionClient.ready()
  }, [])

  return { isAdmin: !!info?.isAdmin, address: info?.email ?? '' }
}
