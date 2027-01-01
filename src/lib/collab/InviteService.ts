import { nid } from '@/lib/id'
import type { CollabRole, InviteStatus, ProjectInvite } from '@/types/collab'
import type { MailDelivery } from '@/types/mail'
import { useStore } from '@/store/useStore'
import { authService } from '@/lib/auth/AuthService'
import { realAddress } from '@/lib/auth/addressAlias'
import { siteOrigin } from '@/lib/env'
import { APP_PATH } from '@/lib/nav/landing'
import { NotAuthenticatedError, sessionClient } from '@/lib/auth/sessionClient'
import { useCollabStore } from './collabStore'
import { currentIdentity } from './CollaborationProvider'
import { membersService } from './MembersService'
import { activityLog } from './ActivityLogService'
import { collabHub } from './hub'
import { INVITE_TTL_MS, effectiveStatus, isLive } from './invitations'
import { CSRF_REFUSAL } from '@/types/session'
import { notices } from '@/lib/i18n/notices'

/**
 * What a person can do about a refusal, in place of the server's own words
 * when those words are a protocol detail (#756). "Missing or invalid CSRF
 * token." names a mechanism; what it means to the sender is that this page
 * could not prove its session, and a reload is what fixes that.
 */
function readableRefusal(error: string): string {
  return error === CSRF_REFUSAL
    ? notices().inviteStatus.reload
    : error
}

/**
 * InviteService — invite people to a project by e-mail address.
 *
 * ## Where the invitation lives (18.1, #88)
 *
 * It used to live here. The token was generated in this file and looked up
 * in `collabStore`, which works precisely as long as the invitation never
 * leaves the device that made it — and the recipient of a mailed invitation
 * is, by definition, on another one. So the record moved to the server
 * (`/api/invitations`), which mints the token, stores its digest, owns the
 * deadline and answers `resolve` for a link opened anywhere.
 *
 * The local path did not go away, because it is not a fallback for a broken
 * deployment: it is the Phase 7 tier. A Lattice with no database still
 * collaborates over a shared browser or a shared Drive, and invitations
 * there keep working exactly as before. `serverAvailable` goes false on the
 * first 501 and this file stops asking.
 *
 * ## The token, and the one copy of it that survives
 *
 * The server returns the raw token exactly once — the reply to `create` and
 * `resend` — because that is the only moment a link can be built. That copy
 * is kept HERE, on the inviter's own device, so "copy link" still works
 * after a reload. Everywhere else the invitation carries only its digest, so
 * a list of invitations is not a list of credentials.
 *
 * An invitation loaded from the server on a device that did not create it
 * therefore has no link to offer, and {@link InviteService.linkFor} says so
 * by returning null rather than producing a URL that opens nothing.
 *
 * ## What this file still does NOT do
 *
 * Verify who is accepting. {@link InviteService.accept} adds the CURRENT
 * identity as a member without checking that it owns the invited address,
 * which is the hole 18.3 (#90) exists to close. 18.1 deliberately does not
 * make that reachable from a link opened on another device: a server-resolved
 * invitation reports `source: 'server'`, and the caller is expected to refuse
 * to accept it locally.
 */

const INVITATIONS_URL = '/api/invitations'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * What the server said, or null when there is no server to ask.
 *
 * `unknownProject` is the server answering 404: it exists, it has a
 * database, and it holds no membership for this project. That is a
 * different fact from "there is no server", and collapsing the two is how
 * `create` came to mint browser-local invitations against a live backend —
 * see {@link InviteResult.unknownProject}.
 */
type Reply<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; unknownProject?: boolean }
  | null

export interface InviteResult {
  ok: boolean
  invite?: ProjectInvite
  /** The server's own words when it refused; absent for a local rejection. */
  error?: string
  /**
   * Refused because the server holds no membership for this project — the
   * one refusal with a fix the sender can carry out themselves, so the UI
   * says what it is instead of quoting the endpoint.
   *
   * It is a refusal at all only since this became reachable: a 404 used to
   * fall back to a browser-local invitation, reported as success, with a
   * link nobody else could open and no message sent.
   */
  unknownProject?: boolean
  /**
   * What became of the message (18.2). Absent on the local tier, where no
   * message was ever attempted — which is a different thing from one that
   * could not be sent, and the UI says so differently.
   */
  delivery?: MailDelivery
  /**
   * Why delivery failed, in the provider's own words (or Lattice's, when it
   * could not compose the message). Shown to the sender because they are the
   * only person who can act on it — "verify your sending domain" is an
   * afternoon of guessing otherwise.
   */
  deliveryError?: string
  /**
   * Why the realtime ACL did not reserve the slot, in the server's words.
   *
   * An invitation is two grants, and only one of them is this record: the
   * other is a reservation in the project's room metadata, which is what
   * the endpoints actually enforce. That call used to be fired and
   * forgotten, so its commonest refusal — 404, because the project has no
   * rooms until somebody opens it with realtime connected — reached a
   * `console.warn` and nobody else. The recipient found out instead, as a
   * red "No access" lock, days later.
   *
   * Absent when the reservation succeeded or when this build has no
   * realtime backend to reserve anything in.
   */
  reservationError?: string
}

/**
 * Where an invitation was found.
 *
 * `local` means this browser holds the invitation itself; `server` means only
 * the record does, and the person opening the link is somewhere the store
 * cannot see — which is exactly the case acceptance is not yet safe for.
 */
export interface InviteLookup {
  invite: ProjectInvite
  source: 'local' | 'server'
}

/**
 * What became of following an invitation link.
 *
 * It used to be `InviteLookup | null`, and the null carried eight different
 * stories: a token that never existed, one that was revoked, one that
 * expired, one already accepted, an endpoint that 500'd, a database that was
 * down, a browser that was offline. The screen told the recipient all eight
 * were "revoked, expired or already used" — advice that is wrong for six of
 * them and unactionable for the other two, and the reason a broken
 * deployment could look for weeks like a user error.
 *
 * `error: null` is reserved for the one case where nothing at all was
 * learned: the request never got an answer. It is NOT a settled outcome, so
 * the caller keeps the token in the URL and lets the link be opened again.
 */
export type InviteResolution =
  | ({ found: true } & InviteLookup)
  | { found: false; error: string | null }

/**
 * What came of accepting (18.3).
 *
 * `address` is present whenever the refusal is about WHO is accepting, so
 * the UI can name the mailbox that was invited — the only fact that lets
 * somebody act on the refusal. It is safe to show: whoever holds the link
 * was mailed at that address.
 */
/**
 * What came of withdrawing an offer.
 *
 * It used to come of nothing: `revoke` returned `void`, and the one branch
 * that mattered — the server said no — fell off the end of the function
 * without a word. The row stayed on screen, the invitation stayed live, and
 * the only trace of the refusal was a reply nobody read. A × that answers
 * silence is indistinguishable from a × that is not wired up, which is
 * exactly what it was reported as.
 *
 * So the refusal is carried back to the person who clicked, in the server's
 * own words — "a viewer cannot manage invitations" and "not a member of this
 * project" are two different afternoons.
 */
export interface RevokeResult {
  ok: boolean
  /** The server's own words when it refused. */
  error?: string
  /**
   * The record is withdrawn but the ACL still reserves the role — the half
   * of a revocation that leaves an address holding access off-screen.
   * `mirrorToServer` has already raised it as an event; this lets a caller
   * standing in front of the row say so inline too.
   */
  reservationError?: string
}

export interface AcceptOutcome {
  ok: boolean
  invite?: ProjectInvite
  address?: string
  /** The server's own words, when it refused. */
  error?: string
}

/**
 * Why a link that DID resolve is not open — one sentence per outcome,
 * because "revoked or expired or already used" is three pieces of advice
 * and at most one of them applies.
 */
function closedMessage(status: InviteStatus): string {
  const words = notices().inviteStatus
  switch (status) {
    case 'accepted':
    case 'declined':
    case 'revoked':
    case 'expired':
      return words[status]
    default:
      return words.other
  }
}

/** Addresses compare case-insensitively, or the check has a trivial bypass. */
function sameAddress(a: string, b: string): boolean {
  return !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase()
}

class InviteService {
  /** False once the server has said it has no database. Sticky, like sessionClient. */
  private serverAvailable = true

  /* ---------------- talking to the server ---------------- */

  /** An action only a member may perform, authenticated by the session. */
  private async ask<T>(body: Record<string, unknown>): Promise<Reply<T>> {
    if (!this.serverAvailable) return null
    try {
      const res = await sessionClient.post(INVITATIONS_URL, body, () =>
        authService.getAccessToken(),
      )
      if (res.status === 501) {
        this.serverAvailable = false
        return null
      }
      /**
       * 404 means the SERVER does not know this project — it has no ACL to
       * check anyone against, which is true of every project that was never
       * shared. That is the local tier's case for everything that EDITS an
       * invitation the local tier made, so the callers below still fall back
       * to it.
       *
       * It is reported rather than returned as `null` because it is not the
       * same fact as "there is no server", and `create` has to tell them
       * apart: minting a local invitation against a live backend produces a
       * token that exists in one browser, a link that resolves nowhere else,
       * and no e-mail at all — presented to the sender as success.
       *
       * Not sticky: the endpoint is there, and the next project may well be
       * one it knows.
       */
      if (res.status === 404) {
        const payload = (await res.json().catch(() => null)) as { error?: string } | null
        return {
          ok: false,
          unknownProject: true,
          error:
            payload?.error ?? notices().inviteStatus.noRecord,
        }
      }
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as { error?: string } | null
        return {
          ok: false,
          error: readableRefusal(payload?.error ?? notices().inviteStatus.failed(res.status)),
        }
      }
      return { ok: true, data: (await res.json()) as T }
    } catch (err) {
      if (err instanceof NotAuthenticatedError) return null
      console.warn('[collab/invite] server call failed:', err)
      return null
    }
  }

  /**
   * An action the TOKEN authenticates, for someone who may not be signed in.
   *
   * A plain fetch, deliberately: the recipient of a link has no session yet
   * and no Google token to fall back on, and `sessionClient.post` would throw
   * before the request left the browser.
   */
  private async askWithToken<T>(body: Record<string, unknown>): Promise<Reply<T>> {
    if (!this.serverAvailable) return null
    try {
      const res = await fetch(INVITATIONS_URL, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (res.status === 501) {
        this.serverAvailable = false
        return null
      }
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as { error?: string } | null
        return { ok: false, error: payload?.error ?? notices().inviteStatus.failed(res.status) }
      }
      return { ok: true, data: (await res.json()) as T }
    } catch {
      return null
    }
  }

  /* ---------------- reading ---------------- */

  /**
   * This project's invitations, with the clock already applied — an offer
   * whose deadline passed reads as `expired` here rather than waiting for a
   * server round-trip to admit it.
   */
  invitesOf(projectId: string): ProjectInvite[] {
    const now = Date.now()
    const stored = useCollabStore.getState().invites[projectId] ?? []
    return stored.map((invite) => {
      const status = effectiveStatus(invite, now)
      return status === invite.status ? invite : { ...invite, status }
    })
  }

  /**
   * Pull the server's list into the store.
   *
   * The server is the authority on everything except the raw token, which it
   * cannot return and this device may still hold — so a local token is
   * carried over onto the record that replaces it, and "copy link" survives
   * a refresh.
   */
  async refresh(projectId: string): Promise<void> {
    const reply = await this.ask<{ invites: ProjectInvite[] }>({
      action: 'list',
      projectId,
    })
    if (!reply?.ok) return
    const tokens = new Map(
      this.invitesOf(projectId)
        .filter((i) => i.token)
        .map((i) => [i.id, i.token as string]),
    )
    const merged = reply.data.invites.map((invite) => {
      const token = tokens.get(invite.id)
      return token ? { ...invite, token } : invite
    })
    useCollabStore.getState().setInvites(projectId, merged)
    collabHub.broadcastState(projectId)
  }

  /**
   * The invitation a link points at: this browser first, the server second.
   *
   * The second half is the whole point of 18.1 — before it, a link opened
   * anywhere but the inviter's own browser found nothing at all.
   */
  async findByToken(token: string): Promise<InviteResolution> {
    const now = Date.now()
    for (const list of Object.values(useCollabStore.getState().invites)) {
      const hit = list.find((i) => i.token === token)
      if (!hit) continue
      return isLive(hit, now)
        ? { found: true, invite: hit, source: 'local' }
        : { found: false, error: closedMessage(effectiveStatus(hit, now)) }
    }
    const reply = await this.askWithToken<{ invite: ProjectInvite }>({
      action: 'resolve',
      token,
    })
    // no answer at all: nothing has been learned about this token, and in
    // particular nothing that justifies throwing it away
    if (!reply) return { found: false, error: null }
    if (!reply.ok) return { found: false, error: reply.error }
    const invite = reply.data.invite
    return isLive(invite, now)
      ? { found: true, invite, source: 'server' }
      : { found: false, error: closedMessage(effectiveStatus(invite, now)) }
  }

  /**
   * The URL for an invitation, or null when this device does not hold its
   * token — a record loaded from the server, or one whose token was rotated
   * by a resend somewhere else. Null is the honest answer: the alternative
   * is a link that resolves to nothing.
   */
  linkFor(invite: ProjectInvite): string | null {
    if (!invite.token) return null
    return `${siteOrigin()}${APP_PATH}#invite=${invite.token}`
  }

  /* ---------------- writing ---------------- */

  async create(
    projectId: string,
    email: string,
    role: CollabRole,
  ): Promise<InviteResult> {
    /**
     * A display alias is a label, not a mailbox (`lib/auth/addressAlias`).
     * Somebody who copies one out of the members list and pastes it here
     * means the person it stands for, and inviting the label itself would
     * open a slot no address can ever claim — so it is resolved back before
     * anything is minted. A build with no aliases changes nothing.
     */
    const clean = realAddress(email).toLowerCase()
    if (!EMAIL.test(clean)) return { ok: false }

    /**
     * Already a member? Then there is nothing to offer.
     *
     * The server has refused this since 18.1, but the check lived ONLY there,
     * so the local tier could still mint an invitation for somebody who was
     * already in the project — which is how an address ends up listed as an
     * active owner and as a pending admin at the same time.
     */
    const member = useCollabStore
      .getState()
      .members[projectId]?.find(
        (m) => m.status === 'active' && m.email.toLowerCase() === clean,
      )
    if (member) {
      return { ok: false, error: `${clean} is already a member of this project.` }
    }

    const existing = this.invitesOf(projectId).find(
      (i) => i.email === clean && i.status === 'pending',
    )
    if (existing) return { ok: true, invite: existing }

    const reply = await this.ask<{
      invite: ProjectInvite
      token: string | null
      delivery?: MailDelivery
      deliveryError?: string
    }>({
      action: 'create',
      projectId,
      email: clean,
      role,
      ...this.messageContext(projectId),
    })
    /**
     * The server exists and does not know this project.
     *
     * A local invitation here is not the Phase 7 tier, it is a dead end: no
     * message is sent (the server sends those), the token lives in this
     * browser alone, and the link the sender copies resolves to nothing
     * anywhere else — which the recipient is then told is an invitation that
     * was "revoked, expired or already used". Refusing is the only honest
     * answer, and it is one the sender can act on: opening the project once
     * with collaboration connected is what gives the server an ACL.
     */
    if (reply && !reply.ok && reply.unknownProject) {
      return { ok: false, error: reply.error, unknownProject: true }
    }
    if (reply && !reply.ok) return { ok: false, error: reply.error }

    const invite: ProjectInvite = reply
      ? { ...reply.data.invite, ...(reply.data.token ? { token: reply.data.token } : {}) }
      : this.localInvite(projectId, clean, role)

    this.store(projectId, [invite, ...this.invitesOf(projectId)])
    activityLog.log(projectId, 'member.invited', `${clean} was invited as ${role}`, invite.id)
    /**
     * Reserve the role server-side so the invitee is recognised by the
     * realtime backend the moment they sign in (16.2's unbound slot).
     *
     * Awaited, and its refusal returned: the sender is standing here, and
     * they are the only person who can act on "this project has no realtime
     * rooms yet". A no-op that answers `ok` on a build without a realtime
     * backend, so nothing is reported where nothing was attempted.
     */
    const { serverAcl } = await import('./ServerAclService')
    const reservation = await serverAcl.setRole(projectId, clean, role)
    return {
      ok: true,
      invite,
      delivery: reply?.ok ? reply.data.delivery : undefined,
      deliveryError: reply?.ok ? reply.data.deliveryError : undefined,
      reservationError: reservation.ok ? undefined : reservation.error,
    }
  }

  /**
   * What the message needs and the server cannot know (18.2).
   *
   * Postgres holds memberships, not projects, so the project's name lives
   * only here; and an address says nothing about what language its owner
   * reads, so the sender's UI language is the only signal there is. Both are
   * used for the body of the mail and for nothing else — no decision is made
   * from either.
   */
  private messageContext(projectId: string): Record<string, unknown> {
    const state = useStore.getState()
    return {
      projectName: state.projects[projectId]?.name ?? '',
      locale: state.locale,
    }
  }

  /**
   * Send it again — which, when a server holds the record, mints a NEW token
   * and retires the old link.
   *
   * That is not a choice this file makes: the server stores a digest, so the
   * previous link is unreproducible, and a resend that kept it could never
   * put a link in a message. The reply carries the new token, and it is
   * stored here so the sender can copy it.
   */
  async resend(projectId: string, inviteId: string): Promise<ProjectInvite | null> {
    const reply = await this.ask<{ invite: ProjectInvite; token: string }>({
      action: 'resend',
      projectId,
      inviteId,
      ...this.messageContext(projectId),
    })
    if (reply?.ok) {
      const updated = { ...reply.data.invite, token: reply.data.token }
      this.replace(projectId, updated)
      return updated
    }
    // a project the server holds no membership for is the local tier's, and
    // the invitation being resent was made here: patch it here too
    if (reply && !reply.ok && !reply.unknownProject) return null
    return this.patch(projectId, inviteId, {
      resentAt: Date.now(),
      expiresAt: Date.now() + INVITE_TTL_MS,
      status: 'pending',
    })
  }

  /**
   * Withdraw an offer, here and in the ACL that enforces it.
   *
   * A revoked invitation whose server-side reservation survives is not a
   * withdrawn offer: it is an address that still holds a role, off the screen
   * that was supposed to have removed it. So the second half is awaited, and
   * a refusal is raised as an event too (see `serverMirror`), because the
   * callers include a sweep across a whole vault with nobody watching it.
   *
   * The REFUSAL of the first half is returned rather than swallowed. The
   * server refusing to withdraw an invitation is the one outcome where
   * nothing changes anywhere, and it used to be the one outcome that said
   * nothing at all.
   */
  async revoke(projectId: string, inviteId: string): Promise<RevokeResult> {
    const invite = this.invitesOf(projectId).find((i) => i.id === inviteId)
    const reply = await this.ask<{ invite: ProjectInvite }>({
      action: 'revoke',
      projectId,
      inviteId,
    })
    if (reply?.ok) this.replace(projectId, reply.data.invite)
    else if (!reply || reply.unknownProject)
      this.patch(projectId, inviteId, { status: 'revoked' })
    else return { ok: false, error: reply.error }

    // drop the server-side reservation unless they already joined
    if (invite && invite.status === 'pending') {
      const [{ serverAcl }, { mirrorToServer }] = await Promise.all([
        import('./ServerAclService'),
        import('./serverMirror'),
      ])
      const mirrored = await mirrorToServer(
        projectId,
        `${invite.email} still holds a reserved role on the server.`,
        () => serverAcl.setRole(projectId, invite.email, null),
      )
      if (!mirrored.ok) return { ok: true, reservationError: mirrored.error }
    }
    return { ok: true }
  }

  /** Change what is being offered, which is only possible before acceptance. */
  async setRole(
    projectId: string,
    inviteId: string,
    role: CollabRole,
  ): Promise<ProjectInvite | null> {
    const reply = await this.ask<{ invite: ProjectInvite }>({
      action: 'set-role',
      projectId,
      inviteId,
      role,
    })
    if (reply?.ok) {
      this.replace(projectId, reply.data.invite)
      return reply.data.invite
    }
    if (reply && !reply.ok && !reply.unknownProject) return null
    return this.patch(projectId, inviteId, { role })
  }

  /** The recipient's answer, which is a different fact from being revoked. */
  async decline(token: string): Promise<boolean> {
    const reply = await this.askWithToken<{ invite: ProjectInvite }>({
      action: 'decline',
      token,
    })
    return !!reply?.ok
  }

  /* ---------------- acceptance (18.3, #90) ---------------- */

  /**
   * Accept an invitation, having proved the address it was sent to.
   *
   * Two paths, and which one applies is not a preference — it is what the
   * invitation is:
   *
   *  - **A server record** (`tokenHash` set) is accepted only by the server,
   *    which checks the caller's account against the invited address using
   *    identities the database says are verified. This browser never grants
   *    it locally, whatever it believes about who is signed in, because a
   *    browser is exactly the thing that cannot be trusted to answer that.
   *  - **A local invitation** (`tokenHash` empty) has no server behind it, so
   *    the address is all there is — and it now has to match. Before 18.3
   *    this branch added whoever was signed in, which is how an invitation
   *    sent to one address ended up granting membership to another.
   */
  async accept(invite: ProjectInvite, token?: string): Promise<AcceptOutcome> {
    if (!isLive(invite, Date.now())) {
      return { ok: false, error: notices().inviteStatus.other }
    }

    if (invite.tokenHash) {
      if (!token) {
        return { ok: false, address: invite.email, error: notices().inviteStatus.needsLink }
      }
      const reply = await this.ask<{
        invite: ProjectInvite
        projectId: string
        role: CollabRole
      }>({ action: 'accept', token })
      if (!reply) {
        return {
          ok: false,
          address: invite.email,
          error: notices().inviteStatus.signIn,
        }
      }
      if (!reply.ok) return { ok: false, address: invite.email, error: reply.error }
      this.replace(invite.projectId, reply.data.invite)
      return { ok: true, invite: reply.data.invite }
    }

    const identity = currentIdentity()
    if (!sameAddress(identity.email, invite.email)) {
      return { ok: false, address: invite.email }
    }
    membersService.addMember(invite.projectId, {
      userId: identity.userId,
      name: identity.name,
      email: identity.email,
      avatarUrl: identity.avatarUrl,
      role: invite.role,
      invitedBy: invite.invitedBy,
    })
    const patched = this.patch(invite.projectId, invite.id, {
      status: 'accepted',
      acceptedAt: Date.now(),
    })
    return { ok: true, invite: patched ?? invite }
  }

  /* ---------------- the local store ---------------- */

  private localInvite(
    projectId: string,
    email: string,
    role: CollabRole,
  ): ProjectInvite {
    const identity = currentIdentity()
    const now = Date.now()
    return {
      id: nid('inv'),
      projectId,
      email,
      role,
      // no server record, so there is no digest to compare against: the
      // token in this record IS the only copy, and the link only works
      // where this store is reachable
      tokenHash: '',
      token: nid('tok') + nid('tok'),
      createdAt: now,
      invitedBy: identity.userId,
      invitedByName: identity.name,
      status: 'pending',
      expiresAt: now + INVITE_TTL_MS,
      updatedAt: now,
    }
  }

  private store(projectId: string, invites: ProjectInvite[]): void {
    useCollabStore.getState().setInvites(projectId, invites)
    collabHub.broadcastState(projectId)
  }

  /** Put the server's version of a record in place of ours, token kept. */
  private replace(projectId: string, invite: ProjectInvite): void {
    const mine = this.invitesOf(projectId).find((i) => i.id === invite.id)
    const merged =
      !invite.token && mine?.token ? { ...invite, token: mine.token } : invite
    this.store(
      projectId,
      this.invitesOf(projectId).map((i) => (i.id === invite.id ? merged : i)),
    )
  }

  private patch(
    projectId: string,
    inviteId: string,
    patch: Partial<ProjectInvite>,
  ): ProjectInvite | null {
    let updated: ProjectInvite | null = null
    this.store(
      projectId,
      this.invitesOf(projectId).map((i) => {
        if (i.id !== inviteId) return i
        updated = { ...i, ...patch, updatedAt: Date.now() }
        return updated
      }),
    )
    return updated
  }
}

export const inviteService = new InviteService()
