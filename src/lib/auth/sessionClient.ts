import type { SessionInfo } from '@/types/session'
import { CSRF_HEADER, CSRF_REFUSAL } from '@/types/session'

/**
 * The browser half of the Lattice session (Phase 17.2, #85).
 *
 * The app used to authenticate every API call by putting its Google OAuth
 * access token in the request body. That made a Google credential the
 * application's credential: it sat in `localStorage` where any script could
 * read it, it travelled on every realtime call, and no one could end a
 * session because nothing had ever issued one.
 *
 * Now the server issues a session and puts it in an HttpOnly cookie. This
 * module never sees that cookie — it cannot, which is the point. What it
 * holds is the CSRF token, in memory only, for the life of the tab.
 *
 * ## Session first, Google token second
 *
 * {@link SessionClient.post} tries the session and falls back to the old
 * body-token path. That fallback is not decoration: a deployment with no
 * database configured, or a browser that has not exchanged its token yet,
 * has to keep working. 17.3 is where the fallback goes away.
 */

const SESSION_URL = '/api/session'

/**
 * How many more times one call may find its CSRF token replaced under it,
 * after the renewal every refusal already gets.
 *
 * The server rotates the token on every "who am I" (api/session.ts), and
 * every tab of a browser shares the one session cookie, so a tab that probes
 * invalidates the token every other tab is holding. A call that is refused for
 * it renews once, straight away. If that renewal lands on the far side of
 * another tab's probe the retry is refused too, and two tabs doing this at
 * once would keep invalidating each other in step: so the further renewals
 * wait a random moment, which is what stops them landing together.
 */
const MAX_TOKEN_RENEWALS = 2
const RENEWAL_PAUSE_MS = { min: 60, spread: 300 }

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Whether a refusal is about the CSRF token and nothing else.
 *
 * Read from a clone, so the caller that receives this response can still read
 * its body. A 403 is also what an authorisation refusal looks like, and asking
 * again with a newer token would only repeat that.
 */
async function refusedForCsrf(res: Response): Promise<boolean> {
  if (res.status !== 403) return false
  try {
    const body = (await res.clone().json()) as { error?: unknown } | null
    return body?.error === CSRF_REFUSAL
  } catch {
    return false
  }
}

/** Thrown when neither a session nor a Google token can authenticate a call. */
export class NotAuthenticatedError extends Error {}

/**
 * Why this browser has no server session.
 *
 * Until this existed, {@link SessionClient.establish} answered `null` to four
 * completely different situations, and its docblock justified the silence
 * with only one of them — a deployment with no database, which is a
 * supported configuration and must not look like a failed sign-in.
 *
 * The other three are not that. A server that cannot check a Google
 * audience, a token Google refuses, and a network that did not answer are
 * all states where the person IS signed in as far as the interface is
 * concerned and the server has never agreed — and, before 31, the only cost
 * was a fallback path nobody could see. Now an entire surface depends on
 * that session, so the difference has to be a value rather than a shrug.
 */
export type SessionProblem =
  /** A live session, or nothing has been attempted yet. */
  | 'none'
  /** 501 — this deployment has no database. Legitimate, and stays silent. */
  | 'no-database'
  /** The exchange was refused. `detail` carries the server's own sentence. */
  | 'refused'
  /** The request never arrived. Offline, DNS, a blocked origin. */
  | 'unreachable'

export interface SessionState {
  readonly problem: SessionProblem
  /**
   * The server's own words, when it had any.
   *
   * Handed to the operator rather than translated: the 503 for a missing
   * `GOOGLE_CLIENT_ID` names the variable to set, and a paraphrase of it
   * would be a sentence that sounds better and helps less.
   */
  readonly detail: string
}

const HEALTHY: SessionState = { problem: 'none', detail: '' }

/**
 * Tabs of this browser share one session cookie, and therefore one CSRF
 * token — which the server rotates on every "who am I" (#756). A tab that
 * renewed used to keep the new token to itself, so every other tab's next
 * call was refused and renewed in turn, rotating the first tab's token away:
 * with a few tabs open the renewals chased each other and an invitation
 * failed with "Missing or invalid CSRF token." The token a probe returns is
 * now told to the other tabs, which adopt it instead of probing again.
 *
 * Not scoped per account: the cookie is per browser, and a token is only
 * adopted by a tab whose session belongs to the same user.
 */
const TOKEN_CHANNEL = 'lattice-session-csrf'

interface TokenNews {
  userId: string
  csrfToken: string
}

class SessionClient {
  private info: SessionInfo | null = null
  private tokenChannel: BroadcastChannel | null = null
  /** The in-flight "who am I", so a burst of calls makes one request. */
  private probe: Promise<SessionInfo | null> | null = null
  /**
   * False once the server has said it has no database. Sticky on purpose:
   * re-asking on every call would put a doomed round-trip in front of every
   * realtime message.
   */
  private supported = true
  /**
   * True once a probe came back 401. A browser with no session stays
   * without one until something establishes it, and every path that could
   * (`establish`, `signInWithEmailCode`, `reset`) clears this.
   */
  private probed = false
  private listeners = new Set<() => void>()
  /**
   * Why there is no session, when there is none.
   *
   * Held beside {@link info} rather than derived from it, because "no
   * session" and "no session, and here is why" are different facts and only
   * the second one can be shown to anybody.
   */
  private state: SessionState = HEALTHY

  current(): SessionInfo | null {
    return this.info
  }

  /** The last reason an exchange did not produce a session. */
  problem(): SessionState {
    return this.state
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * Record why, and tell the subscribers.
   *
   * Reference-stable while nothing changes, so `useSyncExternalStore` does
   * not re-render on every probe of a healthy session.
   */
  private note(problem: SessionProblem, detail: string): void {
    if (this.state.problem === problem && this.state.detail === detail) return
    this.state = problem === 'none' ? HEALTHY : { problem, detail }
    this.notify()
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch {
        // a broken listener must never break authentication
      }
    }
  }

  /** True when a live server session backs this browser. */
  async ready(): Promise<boolean> {
    return (await this.ensure()) !== null
  }

  /** What we know, asking the server once if we do not know yet. */
  private async ensure(): Promise<SessionInfo | null> {
    if (this.info) return this.info
    if (!this.supported || this.probed) return null
    if (this.probe) return this.probe
    this.probe = this.whoAmI().finally(() => {
      this.probe = null
    })
    return this.probe
  }

  private async whoAmI(): Promise<SessionInfo | null> {
    try {
      const res = await fetch(SESSION_URL, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      })
      if (res.status === 501) {
        // no database on this deployment: stop asking
        this.supported = false
        return null
      }
      /**
       * 401 is "this browser has no session", which does not change on its
       * own — so remembering it is the difference between one probe and one
       * per call. Anything that WOULD change it (`establish`, an OTP
       * sign-in, `reset`) clears the flag, so a real sign-in still works
       * immediately.
       *
       * Without this, a browser signed in with the local demo account
       * re-asked on every request that went through `post`, which 18.x made
       * frequent enough to fill a console.
       */
      if (res.status === 401) {
        this.probed = true
        return null
      }
      if (!res.ok) return null
      const info = (await res.json()) as SessionInfo
      this.info = info
      this.notify()
      this.shareToken(info)
      return info
    } catch {
      // offline, or the endpoint does not exist yet: the caller falls back
      return null
    }
  }

  /** The channel the tabs share their token on, opened on first use. */
  private channel(): BroadcastChannel | null {
    if (this.tokenChannel || typeof BroadcastChannel === 'undefined') return this.tokenChannel
    try {
      const channel = new BroadcastChannel(TOKEN_CHANNEL)
      channel.onmessage = (e: MessageEvent<TokenNews>) => this.adoptToken(e.data)
      // never what keeps a test runner (or a worker) alive
      ;(channel as { unref?: () => void }).unref?.()
      this.tokenChannel = channel
    } catch {
      this.tokenChannel = null
    }
    return this.tokenChannel
  }

  /** Tell the other tabs the token this tab was just handed. */
  private shareToken(info: SessionInfo): void {
    try {
      this.channel()?.postMessage({ userId: info.userId, csrfToken: info.csrfToken } satisfies TokenNews)
    } catch {
      // a closed channel costs the other tabs a renewal, nothing more
    }
  }

  /** Another tab rotated the shared token: hold the current one. */
  private adoptToken(news: TokenNews | null): void {
    const info = this.info
    if (!news || typeof news.csrfToken !== 'string' || !info) return
    if (news.userId !== info.userId || news.csrfToken === info.csrfToken) return
    this.info = { ...info, csrfToken: news.csrfToken }
  }

  /**
   * Exchange a verified Google token for a session. Called once, right
   * after sign-in — from then on the Google token is a Drive credential
   * and nothing else.
   *
   * Returns null when the deployment has no database, which is a valid
   * configuration and not an error.
   */
  async establish(googleToken: string): Promise<SessionInfo | null> {
    try {
      const res = await fetch(SESSION_URL, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create', googleToken }),
      })
      if (res.status === 501) {
        // the one silent outcome: a deployment with no database is a
        // supported configuration, not a failed sign-in
        this.supported = false
        this.note('no-database', '')
        return null
      }
      if (!res.ok) {
        /**
         * 503 — the server has no `GOOGLE_CLIENT_ID` and therefore cannot
         * check what the token was minted for (22.13). 401 — Google refused
         * it, which on a working deployment means the audience does not
         * match. Both used to be indistinguishable from the line above, and
         * both name exactly the thing an operator has to change.
         */
        const payload = (await res.json().catch(() => null)) as { error?: string } | null
        this.note('refused', payload?.error ?? `The server answered ${res.status}.`)
        return null
      }
      const info = (await res.json()) as SessionInfo
      this.info = info
      this.shareToken(info)
      this.supported = true
      this.probed = false
      this.note('none', '')
      this.notify()
      return info
    } catch {
      this.note('unreachable', '')
      return null
    }
  }

  /**
   * Make sure a signed-in browser actually has a session, once per load.
   *
   * ## Why this is not the same as {@link establish}
   *
   * `establish` runs inside an interactive sign-in and nowhere else, so a
   * browser whose exchange failed — or whose cookie expired after its thirty
   * days, or which signed in before this deployment had a database — never
   * tried again. `whoAmI` answers 401, `probed` latches, and the account sits
   * there for the rest of its life with the server never having agreed.
   *
   * That was survivable while the only cost was `post()` falling back to the
   * Google token. It is not survivable now: `requireAdmin` refuses that
   * fallback by design, so an administrator in this state is locked out of
   * the admin surface with nothing on screen to explain it.
   *
   * Silent when there is nothing to do and when there is no database — the
   * cost of a healthy load is the probe that was already happening.
   */
  async ensureEstablished(
    googleToken: () => Promise<string | null>,
  ): Promise<SessionInfo | null> {
    if (await this.ready()) return this.info
    if (!this.supported) return null

    const token = await googleToken()
    // No token is not a problem to report: an e-mail sign-in has none, and
    // neither has a local account. Only the Google path can repair itself.
    if (!token) return null

    // the probe latched on the 401 above; this is the retry it was blocking
    this.probed = false
    return this.establish(token)
  }

  /* ---------------- e-mail one-time codes (17.3, #86) ---------------- */

  /**
   * Ask for a sign-in code.
   *
   * `'sent'` does NOT mean an account exists, or even that delivery
   * succeeded — the server answers identically either way, on purpose, so
   * that this call cannot be used to discover who has an account. The only
   * distinguishable outcome is `'unavailable'`, which is about the SERVER
   * having no mail transport and says nothing about the address.
   */
  async requestEmailCode(
    email: string,
    locale?: string,
  ): Promise<'sent' | 'unavailable' | 'error'> {
    try {
      const res = await fetch(SESSION_URL, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        // the language the message is written in, and nothing else: it is
        // never used to decide anything, so a wrong one costs a translation
        body: JSON.stringify({ action: 'otp-request', email, locale }),
      })
      if (res.status === 501) return 'unavailable'
      return res.ok ? 'sent' : 'error'
    } catch {
      return 'error'
    }
  }

  /**
   * Exchange an address and its code for a session.
   *
   * Null on every failure, because the server distinguishes none of them:
   * no code, expired, wrong digits and out of attempts all answer the same.
   */
  async signInWithEmailCode(email: string, code: string): Promise<SessionInfo | null> {
    try {
      const res = await fetch(SESSION_URL, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'otp-verify', email, code }),
      })
      if (!res.ok) return null
      const info = (await res.json()) as SessionInfo
      this.info = info
      this.shareToken(info)
      this.supported = true
      this.probed = false
      this.notify()
      return info
    } catch {
      return null
    }
  }

  /** Sign out this device. */
  async logout(): Promise<void> {
    await this.revoke('logout')
  }

  /**
   * End a session no one in this browser is signed in to (#257).
   *
   * The cookie is HttpOnly, so the only local evidence of a session is the
   * stored account — and the two can come apart. {@link revoke} swallows
   * every network failure, so a sign-out performed offline clears the account
   * and leaves the session alive; clearing site data by hand does the same.
   * What is left is a browser that shows the login screen while `/api/shared`
   * and `/api/invitations` still answer for the departed user: their shared
   * projects, the addresses their invitations were sent to, and the ability
   * to accept those invitations on their behalf.
   *
   * Nothing in Lattice restores an account FROM the cookie, so a session with
   * no account is unusable as well as unsafe. It is ended, not adopted.
   */
  async discardOrphanSession(): Promise<void> {
    await this.revoke('logout')
  }

  /**
   * Sign out everywhere. Returns how many sessions ended, so the UI can
   * report what happened instead of guessing.
   */
  async logoutEverywhere(): Promise<number> {
    return this.revoke('logout-all')
  }

  private async revoke(action: 'logout' | 'logout-all'): Promise<number> {
    const info = await this.ensure()
    // forget locally first: a failed round-trip must not leave a UI that
    // believes it is still signed in
    this.info = null
    this.notify()
    if (!info) return 0
    try {
      const res = await fetch(SESSION_URL, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          [CSRF_HEADER]: info.csrfToken,
        },
        body: JSON.stringify({ action }),
      })
      if (!res.ok) return 0
      const body = (await res.json()) as { revoked?: number }
      return body.revoked ?? 0
    } catch {
      return 0
    }
  }

  /**
   * POST to an API endpoint, authenticated.
   *
   * The session is tried first and the body carries no credential at all.
   * When there is no session, `fallbackToken` supplies the Google token the
   * endpoint still accepts — each caller passes its own, because each has
   * its own way of explaining a missing one.
   *
   * ## When the token is the problem
   *
   * The CSRF token is rotated by every "who am I", so a call can be refused
   * for a token that was fine when it was read: another tab probed, or another
   * call of this tab found out first. The first refusal renews the token and
   * asks again, as it always did; the renewal itself is shared, so that calls
   * refused together — or one refused late — take the token somebody has
   * already fetched instead of fetching another and rotating that one away.
   * A retry that is refused for the token again renews after a random pause,
   * up to {@link MAX_TOKEN_RENEWALS} times; and if the session still will not
   * take it, the Google token is offered, which the endpoints accept over the
   * cookie when the cookie cannot prove its CSRF token.
   */
  async post(
    url: string,
    body: Record<string, unknown>,
    fallbackToken: () => Promise<string | null>,
    /**
     * Caller abort (21.8).
     *
     * Added for the streamed language endpoint, where the response is read
     * for as long as the model keeps talking: without a signal, cancelling
     * such a job would close the UI and leave the socket — and the vendor's
     * meter — running. Optional, so every existing caller is unchanged.
     */
    init: { readonly signal?: AbortSignal } = {},
  ): Promise<Response> {
    let info = await this.ensure()
    if (info) {
      let res = await this.postWithSession(url, body, info, init)
      if (res.status !== 401 && res.status !== 403) return res
      // 401/403 means the session died under us (revoked elsewhere, expired,
      // or a rotated CSRF token). Re-probe once before giving up on it.
      const fresh = await this.renew(info, false)
      if (fresh) {
        info = fresh
        res = await this.postWithSession(url, body, info, init)
        for (let n = 0; n < MAX_TOKEN_RENEWALS && (await refusedForCsrf(res)); n++) {
          const next = await this.renew(info, true)
          if (!next) break
          info = next
          res = await this.postWithSession(url, body, info, init)
        }
        if (!(await refusedForCsrf(res))) return res
        // The session will not take its token: let the Google token, if there
        // is one, say who is calling. Without it the refusal stands.
        const vouching = await fallbackToken()
        return vouching ? this.postWithToken(url, body, vouching, init) : res
      }
    }

    const googleToken = await fallbackToken()
    if (!googleToken) {
      throw new NotAuthenticatedError('Not signed in.')
    }
    return this.postWithToken(url, body, googleToken, init)
  }

  /**
   * Replace a CSRF token the server has stopped honouring — once, however
   * many calls found out about it.
   *
   * `used` is the token the refused request carried. If the one we hold now is
   * not it, somebody has renewed already and theirs is newer than what this
   * call sent: take it rather than probing again, because a second probe
   * rotates away the token the first one's callers are retrying with right now.
   * `afterAnother` is for a renewal that follows a refused retry: it waits a
   * random moment first (and looks again afterwards), so that two tabs which
   * keep invalidating each other stop doing it in step.
   */
  private async renew(used: SessionInfo, afterAnother: boolean): Promise<SessionInfo | null> {
    if (this.info && this.info !== used) return this.info
    if (afterAnother) {
      await pause(RENEWAL_PAUSE_MS.min + Math.random() * RENEWAL_PAUSE_MS.spread)
      if (this.info && this.info !== used) return this.info
    }
    if (this.info === used) this.info = null
    return this.ensure()
  }

  private postWithToken(
    url: string,
    body: Record<string, unknown>,
    googleToken: string,
    init: { readonly signal?: AbortSignal } = {},
  ): Promise<Response> {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, googleToken }),
      signal: init.signal,
    })
  }

  private postWithSession(
    url: string,
    body: Record<string, unknown>,
    info: SessionInfo,
    init: { readonly signal?: AbortSignal } = {},
  ): Promise<Response> {
    return fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        [CSRF_HEADER]: info.csrfToken,
      },
      body: JSON.stringify(body),
      signal: init.signal,
    })
  }

  /** Drop everything we believe — tests, and sign-out. */
  reset(): void {
    this.info = null
    this.probe = null
    this.supported = true
    this.probed = false
    // a stale reason outliving the state it described would be worse than
    // no reason at all: it would explain a session that no longer exists
    this.state = HEALTHY
    this.notify()
  }
}

export const sessionClient = new SessionClient()
