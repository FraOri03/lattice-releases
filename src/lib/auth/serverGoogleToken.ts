import { sessionClient } from './sessionClient'

/**
 * The Google access token the server can mint without a popup (22.1, #287).
 *
 * GIS's implicit flow cannot help here and never will: every request goes
 * through `window.open`, so it always needs transient user activation, and
 * a page load has none. That is why a deploy — which forces a page load —
 * ended with the app asking to reconnect Drive by hand.
 *
 * `/api/auth/google` holds the refresh token instead and exchanges the
 * caller's Lattice session for a short-lived access token. No popup, no
 * gesture, no GIS. This module is the browser side of that, and it is
 * deliberately small: it knows how to ask, and how to tell "ask again
 * later" apart from "the user has to act".
 */

const URL = '/api/auth/google'

/** A token, or the reason there is not one. */
export type ServerTokenResult =
  | { kind: 'token'; accessToken: string; expiresAt: number; scope: string }
  /** No session, no database, or no grant: fall back to the GIS path. */
  | { kind: 'unavailable'; reason: string }
  /** Google says the grant is gone. Only this may put "Reconnect" on screen. */
  | { kind: 'revoked'; reason: string }
  /** Transient — a network blip, a 5xx. Worth retrying, not worth reporting. */
  | { kind: 'error'; reason: string }

interface TokenBody {
  accessToken?: string
  expiresIn?: number
  scope?: string
  error?: string
}

/**
 * Ask the server for an access token.
 *
 * Every failure is classified, because the whole defect was a caller that
 * could not tell "not yet" from "never again" and chose the second.
 */
export async function fetchServerGoogleToken(): Promise<ServerTokenResult> {
  let res: Response
  try {
    res = await sessionClient.post(URL, { action: 'token' }, async () => null)
  } catch {
    // No session at all: `sessionClient.post` throws rather than sending an
    // unauthenticated request. Not an error — just not this path.
    return { kind: 'unavailable', reason: 'no Lattice session in this browser' }
  }
  const body = (await res.json().catch(() => null)) as TokenBody | null

  if (res.ok && body?.accessToken) {
    return {
      kind: 'token',
      accessToken: body.accessToken,
      // A margin off Google's own number, so a token is never handed out
      // with a second left on it.
      expiresAt: Date.now() + Math.max(0, (body.expiresIn ?? 3600) - 60) * 1000,
      scope: body.scope ?? '',
    }
  }
  // 501 no database · 404 no grant · 401 no session — all "use GIS instead"
  if (res.status === 501 || res.status === 404 || res.status === 401) {
    return { kind: 'unavailable', reason: body?.error ?? `HTTP ${res.status}` }
  }
  if (res.status === 410) {
    return { kind: 'revoked', reason: body?.error ?? 'the Google grant was revoked' }
  }
  return { kind: 'error', reason: body?.error ?? `HTTP ${res.status}` }
}

/**
 * Trade an authorization code for a durable grant.
 *
 * Called once, from the consent the user already gives. What comes back is
 * an access token like any other; the refresh token stays on the server and
 * has no client-side representation at all.
 */
export async function exchangeGoogleCode(
  code: string,
  redirectUri = 'postmessage',
): Promise<ServerTokenResult> {
  let res: Response
  try {
    res = await sessionClient.post(
      URL,
      { action: 'exchange', code, redirectUri },
      async () => null,
    )
  } catch {
    return { kind: 'unavailable', reason: 'no Lattice session in this browser' }
  }
  const body = (await res.json().catch(() => null)) as TokenBody | null
  if (res.ok && body?.accessToken) {
    return {
      kind: 'token',
      accessToken: body.accessToken,
      expiresAt: Date.now() + Math.max(0, (body.expiresIn ?? 3600) - 60) * 1000,
      scope: body.scope ?? '',
    }
  }
  /**
   * 409 means Google handed back an access token and no refresh token,
   * which happens when this client already has a grant and the request did
   * not say `prompt=consent`. The access token is real and usable — it just
   * cannot be resumed from — so it is returned rather than discarded.
   */
  if (res.status === 409 && body?.accessToken) {
    return {
      kind: 'token',
      accessToken: body.accessToken,
      expiresAt: Date.now() + Math.max(0, (body.expiresIn ?? 3600) - 60) * 1000,
      scope: body.scope ?? '',
    }
  }
  if (res.status === 501 || res.status === 401) {
    return { kind: 'unavailable', reason: body?.error ?? `HTTP ${res.status}` }
  }
  return { kind: 'error', reason: body?.error ?? `HTTP ${res.status}` }
}

/** Tell Google and the server to forget the grant. */
export async function revokeServerGoogleGrant(): Promise<boolean> {
  try {
    const res = await sessionClient.post(URL, { action: 'revoke' }, async () => null)
    return res.ok
  } catch {
    return false
  }
}
