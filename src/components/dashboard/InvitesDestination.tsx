import { useMemo, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useCollabStore } from '@/lib/collab/collabStore'
import { inviteService } from '@/lib/collab/InviteService'
import { projectBootstrap } from '@/lib/collab/projectBootstrap'
import { useI18n, useTimeAgo } from '@/lib/i18n'
import { collectSentInvites } from '@/lib/dashboard/honestSections'
import { sharedIndex, useSharedIndex } from '@/lib/dashboard/sharedIndex'
import { displayAddress } from '@/lib/auth/addressAlias'
import { ROLE_LABEL, type ProjectInvite } from '@/types/collab'
import { toast } from '@/components/ui/Toaster'
import { PageHead } from './look'
import { SectionStateBlock } from './SectionStateBlock'
import { IcCheck, IcClock, IcCopy, IcX } from '@/components/Icons'

/**
 * Invites (13.3, 13.5 §3) — one tab that works and one that cannot.
 *
 * **Received is still unavailable, but the reason has moved.** It used to be
 * that the recipient's copy existed nowhere at all; from 18.1 the invitation is
 * a server record, and what is missing is the question — "what is waiting for
 * my address" — which is 18.4's index (#91). You still learn of an invitation
 * by opening its `#invite=` link.
 *
 * **Sent is real**, as an aggregation: per-project invitations already ship, and
 * a workspace-wide list is a UI fold over the projects this device holds rather
 * than a server feature.
 *
 * One claim this page still refuses to make: there is no e-mail backend, so no
 * *delivered* and no *failed* (18.2, #89). *Expired* it now can make, because
 * `expiresAt` is real and the shared rules compute it. Delivery is what
 * `inviteService.linkFor()` actually does — copy the link and send it yourself
 * — and the page says so instead of implying a mail was sent.
 */
/**
 * Received — real from 18.4.
 *
 * It listed nothing before, and could not: the recipient's copy of an
 * invitation existed nowhere, on any device. `/api/shared` answers "what is
 * waiting for my address" from the server, for every address this account has
 * verified — so a row here is an invitation, not a guess.
 *
 * Accepting needs no link. 18.3's gate is the address, and it is satisfied by
 * the same verified identities that produced this list; the token proves a
 * mailbox received something, which this reader has already proved otherwise.
 */
function ReceivedTab() {
  const t = useI18n()
  const timeAgo = useTimeAgo()
  const { index, loading, unavailable, loaded } = useSharedIndex()
  const [busy, setBusy] = useState<string | null>(null)

  /**
   * Until an answer arrives, this section cannot be shown — and "not yet
   * asked" reads the same as "cannot be asked". Rendering the empty state
   * early would claim nothing is waiting for you, which is a different thing
   * from not knowing.
   */
  if (!loaded || unavailable) {
    return (
      <SectionStateBlock
        state="unavailable"
        what={t.destinations.title.invites}
        body={loading ? t.honest.invites.loading : t.honest.invites.whyNoInbox}
      />
    )
  }

  const answer = async (invite: ProjectInvite, accept: boolean) => {
    setBusy(invite.id)
    const result = accept
      ? await sharedIndex.accept(invite.id)
      : await sharedIndex.decline(invite.id)
    if (!result.ok) {
      setBusy(null)
      toast.error(t.honest.invites.answerFailed, result.error)
      return
    }
    if (!accept) {
      setBusy(null)
      return
    }
    /**
     * Accepting is not arriving (18.5).
     *
     * The membership is real the moment the server writes it, and on a
     * browser that has never held the project that was the end of it: the
     * toast said "invitation accepted" and the project appeared nowhere,
     * because nothing fetched it. So the fetch is part of accepting, and the
     * button stays busy until the project is actually here.
     */
    const brought = await projectBootstrap.bootstrap(invite.projectId, invite.role)
    setBusy(null)
    if (brought.ok) {
      toast.success(t.honest.invites.accepted)
      useStore.getState().setActiveProject(invite.projectId)
      return
    }
    // the membership stands; only the copy is missing, and "Shared with me"
    // is where it can be tried again
    toast.warning(t.honest.invites.accepted, t.honest.shared.failed[brought.reason])
  }

  if (!index.invitations.length) {
    return (
      <div className="dh-empty" data-tone="sun">
        <p className="dh-empty-title">{t.honest.invites.receivedEmpty}</p>
      </div>
    )
  }

  return (
    <>
      <p className="dh-note">
        {t.honest.invites.receivedIntro(index.addresses.join(', '))}
      </p>
      <ul className="dh-rows mt-4">
        {index.invitations.map((invite) => (
          <li
            key={invite.id}
            className="flex-wrap"
          >
            <span className="min-w-0 flex-1">
              <span className="dh-row-name">
                {t.honest.invites.invitedBy(invite.invitedByName, ROLE_LABEL[invite.role])}
              </span>
              <span className="dh-row-meta">
                {displayAddress(invite.email)} · {t.honest.invites.expires(timeAgo(invite.expiresAt))}
              </span>
            </span>
            <button
              className="btn dh-primary flex-none"
              disabled={busy === invite.id}
              onClick={() => void answer(invite, true)}
            >
              <IcCheck size={11} />
              {t.honest.invites.accept}
            </button>
            <button
              className="btn flex-none"
              disabled={busy === invite.id}
              onClick={() => void answer(invite, false)}
            >
              {t.honest.invites.decline}
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

export function InvitesDestination() {
  const t = useI18n()
  const timeAgo = useTimeAgo()
  const [tab, setTab] = useState<'received' | 'sent'>('sent')
  const [copied, setCopied] = useState<string | null>(null)
  const projects = useStore((s) => s.projects)
  // subscribing to the map is what re-renders this page when one is revoked
  const invites = useCollabStore((s) => s.invites)

  const sent = useMemo(
    () => collectSentInvites(projects, (id) => invites[id] ?? inviteService.invitesOf(id)),
    [projects, invites],
  )

  const STATUS_ICON = {
    pending: IcClock,
    accepted: IcCheck,
    declined: IcX,
    revoked: IcX,
    expired: IcClock,
  } as const
  const TONE: Partial<Record<ProjectInvite['status'], string>> = { pending: 'wait', accepted: 'good' }

  return (
    <div className="dh-page">
      <PageHead title={t.destinations.title.invites}>{t.destinations.description.invites}</PageHead>

      {/* Sent is the default tab: opening on the one that cannot answer would
          make the page look broken rather than partial */}
      <div role="tablist" aria-label={t.destinations.title.invites} className="dh-tools">
        {(['sent', 'received'] as const).map((key) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className="dh-chip"
          >
            {key === 'sent' ? t.honest.invites.sent : t.honest.invites.received}
          </button>
        ))}
      </div>

      {tab === 'received' ? (
        <ReceivedTab />
      ) : (
        <>
          <p className="dh-note">
            {t.honest.invites.sentIntro} {t.honest.invites.noDeliveryClaim}
          </p>

          {sent.length === 0 ? (
            <div className="dh-empty" data-tone="sun">
              <p className="dh-empty-title">{t.honest.invites.sentEmpty}</p>
            </div>
          ) : (
            <ul className="dh-rows mt-4">
              {sent.map(({ invite, projectName }) => {
                const Icon = STATUS_ICON[invite.status as keyof typeof STATUS_ICON]
                return (
                  <li
                    key={invite.id}
                    className="flex-wrap"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="dh-row-name">
                        {t.honest.invites.invitedTo(displayAddress(invite.email), projectName)}
                      </span>
                      <span className="dh-row-meta">
                        {ROLE_LABEL[invite.role]} · {timeAgo(invite.createdAt)}
                      </span>
                    </span>
                    {/* shape plus word, never colour alone (13.5 §2.7) */}
                    <span className="dh-state" data-tone={TONE[invite.status]}>
                      {Icon && <Icon size={10} aria-hidden />}
                      {t.honest.invites.status[invite.status as keyof typeof t.honest.invites.status]}
                    </span>
                    {/* the link exists only where its token does (18.1): a
                        record this device did not create carries a digest */}
                    {invite.status === 'pending' && inviteService.linkFor(invite) && (
                      <button
                        className="btn flex-none"
                        onClick={() => {
                          const link = inviteService.linkFor(invite)
                          if (!link) return
                          void navigator.clipboard?.writeText(link)
                          setCopied(invite.id)
                        }}
                      >
                        <IcCopy size={11} />
                        {copied === invite.id
                          ? t.honest.invites.copied
                          : t.honest.invites.copyLink}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
