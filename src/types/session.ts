import type { IdentityProvider } from './identity.js'

/* ---------------- sessions (Phase 17.2) ---------------- */

/**
 * A Lattice-issued session.
 *
 * The thing the app never had: until 17.2 the browser proved who it was by
 * sending a *Google* access token on every request, so a provider
 * credential was also the application's credential — readable by any
 * script on the page, and impossible to revoke because nothing had issued
 * it.
 *
 * The browser now holds an opaque token in an HttpOnly cookie it cannot
 * read. This record is what that token points at, and only the server ever
 * sees one.
 */
export interface Session {
  id: string
  userId: string
  /**
   * The verified claim the session was minted from, copied here so an
   * endpoint reconstructs exactly the identity the Google path produced —
   * which is why the permission matrix is untouched by this phase.
   */
  provider: IdentityProvider
  providerSubject: string
  email: string
  displayName: string
  avatarUrl: string
  createdAt: number
  lastSeenAt: number
  expiresAt: number
  /** Set rather than deleted, so "signed out everywhere" stays answerable. */
  revokedAt: number | null
  /** Coarse, for the user's own device list. Never parsed for behaviour. */
  userAgent: string
  /**
   * When this session last proved, with a fresh one-time code, that its
   * holder is at the keyboard (Phase 31.6).
   *
   * A session is not a step-up proof: one that has been valid for two weeks
   * on a laptop somebody walked away from is a perfectly good session and a
   * poor authorisation for removing a stranger from a project. This is the
   * separate, short-lived answer to "is this person here right now", and
   * `STEP_UP_TTL_MS` is how short.
   *
   * Null on every session until an administrator proves one, which is every
   * session a normal user will ever hold: nothing outside `/api/admin` reads
   * it, and no ordinary action requires it.
   */
  stepUpAt: number | null
}

/**
 * What the browser is told about its own session.
 *
 * Deliberately not a {@link Session}: no id, no hashes, nothing that could
 * be replayed. The CSRF token is the one secret here, and it is handed over
 * in a response body rather than a cookie so that no script-readable cookie
 * has to exist at all.
 */
export interface SessionInfo {
  userId: string
  email: string
  displayName: string
  avatarUrl: string
  provider: IdentityProvider
  expiresAt: number
  csrfToken: string
  /**
   * Whether this address is on the server's `ADMIN_EMAILS` allowlist
   * (Phase 31.1).
   *
   * One boolean, and never the list — a client that held the allowlist
   * would publish the set of addresses worth phishing. It exists so the
   * shell can decide whether to render a way in, and it authorises exactly
   * nothing: every admin route re-checks server-side against the session it
   * was presented, so flipping this in a debugger changes what a menu shows
   * and no request's answer.
   */
  isAdmin: boolean
  /**
   * Whether this account may spend the deployment's AI budget (40.2).
   *
   * For the AI surfaces, so a button that would be refused is not offered.
   * Like `isAdmin` it authorises nothing. Absent from an answer older than it,
   * which is "not known" and hides nothing.
   */
  hostedAi?: boolean
}

/* ---------------- the wire ---------------- */

/**
 * Shared by the browser and the endpoints, for the same reason the
 * permission matrix is: two copies of a protocol constant are two things
 * that can drift, and a CSRF header the client spells differently from the
 * server is a 403 nobody can explain.
 */
export const SESSION_COOKIE = 'lattice_session'
export const CSRF_HEADER = 'x-lattice-csrf'

/**
 * What a 403 says when the CSRF token is the whole reason for it.
 *
 * A 403 is also what an authorisation refusal looks like — a member who may
 * not do this — and asking again with a newer token would only repeat that.
 * The browser tells the two apart by this sentence, so the endpoints and the
 * client spell it from one place.
 */
export const CSRF_REFUSAL = 'Missing or invalid CSRF token.'

/**
 * The `reason` a step-up refusal carries (Phase 31.6).
 *
 * Shared verbatim with the endpoints for the same reason the two names above
 * are: this is what lets the admin surface tell "you are not an
 * administrator" from "this action needs a fresh confirmation", and a value
 * the two halves spell differently is a prompt that never appears.
 */
export const STEP_UP_REQUIRED = 'step-up-required'

/**
 * How long a step-up proof lasts (Phase 31.6).
 *
 * Minutes rather than hours, and five rather than fifteen. The window has
 * to cover one operator doing one job — read the plan, apply it, check the
 * result — and nothing beyond that: its whole purpose is to bound the
 * damage a stolen session can do, and a proof that outlives the task is a
 * session token with extra steps.
 *
 * It is checked against the SERVER clock. A client-supplied timestamp
 * authorises nothing, here or anywhere else in this app.
 */
export const STEP_UP_TTL_MS = 5 * 60 * 1000

/** How long a fresh session lives. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 days

/**
 * Renew when less than this is left, on any authenticated request.
 *
 * Sliding rather than fixed: a workspace someone opens every day should
 * not sign them out on a schedule, and a session nobody has used for a
 * month should not stay valid forever.
 */
export const SESSION_RENEW_AHEAD_MS = 7 * 24 * 60 * 60 * 1000 // 7 days
