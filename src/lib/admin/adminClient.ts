import { sessionClient } from '@/lib/auth/sessionClient'
import { noteAdminReply } from './adminActivity'

/**
 * The browser half of `/api/admin` (Phase 31.3).
 *
 * Every call goes through the session — there is no Google-token fallback
 * and no `googleToken` in any body here, because `requireAdmin` accepts
 * neither. `sessionClient.post` needs a fallback function all the same, and
 * this one returns null: no session means the call fails before it leaves
 * the browser, which is the right answer for a surface that only an
 * administrator can be standing on.
 *
 * ## Three outcomes, not two
 *
 * `refused` is separated from `failed` because the surface reacts
 * differently to each. A refusal is the server saying this route does not
 * exist for you — a revoked allowlist entry, an expired session — and 31.3
 * requires the surface to say so and LEAVE rather than render an empty
 * frame. A failure is a request that went wrong, and staying put with an
 * error is the right response to that.
 *
 * The two are indistinguishable by design at the boundary: `requireAdmin`
 * answers 404 to a non-admin, an anonymous caller and a deployment with no
 * database alike. So this cannot report which, and does not try.
 */

const ADMIN_URL = '/api/admin'

/**
 * The reason code 31.6's guard sends with its 403.
 *
 * Spelled once, in the shared types, for the same reason `CSRF_HEADER` is:
 * a protocol constant the client and the server spell differently is a
 * refusal nobody can explain.
 */
export { STEP_UP_REQUIRED } from '@/types/session'
import { STEP_UP_REQUIRED } from '@/types/session'

export type AdminReply<T> =
  | { readonly ok: true; readonly data: T }
  /** 404 — this route does not exist for this caller. Leave the surface. */
  | { readonly ok: false; readonly refused: true }
  /**
   * Anything else. Stay, and say what happened.
   *
   * `needsStepUp` is the one failure worth branching on: 31.6 answers 403
   * with a machine-readable reason when a destructive action needs a fresh
   * confirmation, precisely so the UI can prompt for the code and retry the
   * SAME request rather than making the operator start again.
   */
  | {
      readonly ok: false
      readonly refused: false
      readonly needsStepUp: boolean
      readonly error: string
      /** The HTTP status (39.3): the incident pane's evidence for a read that did not complete. */
      readonly status?: number
    }

export async function askAdmin<T>(body: Record<string, unknown>): Promise<AdminReply<T>> {
  const action = typeof body.action === 'string' ? body.action : ''
  try {
    const res = await sessionClient.post(ADMIN_URL, body, async () => null)
    if (res.status === 404) {
      noteAdminReply({ action, at: Date.now(), ok: false, status: 404 })
      return { ok: false, refused: true }
    }
    if (!res.ok) {
      const payload = (await res.json().catch(() => null)) as
        | { error?: string; reason?: string }
        | null
      const error = payload?.error ?? `Request failed (${res.status})`
      // a step-up prompt is the route working as designed, not an incident
      if (payload?.reason !== STEP_UP_REQUIRED) noteAdminReply({ action, at: Date.now(), ok: false, status: res.status, error })
      return {
        ok: false,
        refused: false,
        needsStepUp: payload?.reason === STEP_UP_REQUIRED,
        error,
        status: res.status,
      }
    }
    const data = (await res.json()) as T
    noteAdminReply({ action, at: Date.now(), ok: true, status: res.status })
    return { ok: true, data }
  } catch (error) {
    /**
     * `NotAuthenticatedError` lands here, and so does an offline fetch.
     * Both are "there is no usable session", which is the same fact the
     * server's 404 carries — so the surface leaves, rather than showing an
     * operator an error beside a frame they can no longer use.
     */
    void error
    return { ok: false, refused: true }
  }
}
