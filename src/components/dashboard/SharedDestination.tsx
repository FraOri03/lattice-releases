import { KindTile, PageHead, ProjectTile } from './look'
import { useMemo, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useCollabStore } from '@/lib/collab/collabStore'
import { currentIdentity } from '@/lib/collab/CollaborationProvider'
import {
  projectBootstrap,
  type BootstrapFailure,
} from '@/lib/collab/projectBootstrap'
import { useSyncStore } from '@/lib/sync/syncStore'
import { useI18n, useTimeAgo } from '@/lib/i18n'
import {
  collectShared,
  type SharedProject,
  type SharedScope,
} from '@/lib/dashboard/honestSections'
import { useSharedIndex } from '@/lib/dashboard/sharedIndex'
import { ROLE_LABEL } from '@/types/collab'
import { IcFolder } from '@/components/Icons'

/**
 * Shared with me (13.3, 13.5 §3, completed by 18.4).
 *
 * The index this page needed did not exist on any device: a browser knows
 * only its own memberships, and the realtime backend is an *authority* rather
 * than an index — it can answer "may this address enter this room?" and not
 * "which rooms may it enter?". So the page listed what this device already
 * held and said plainly what it could not see.
 *
 * `/api/shared` is that index (#91). Rows now come from three places and each
 * says which: this browser, a shared Drive folder, or the server. A
 * server-only row is a project shared with you that has not reached this
 * device — it has a role and an owner but no name, because titles live in Yjs
 * and Drive and never touch the database that knows the membership.
 */
export function SharedDestination() {
  const t = useI18n()
  const timeAgo = useTimeAgo()
  const projects = useStore((s) => s.projects)
  const setActiveProject = useStore((s) => s.setActiveProject)
  const members = useCollabStore((s) => s.members)
  const provider = useSyncStore((s) => s.provider)
  const { index, unavailable, loaded } = useSharedIndex()
  /** The project being fetched right now, if any. */
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState<Record<string, BootstrapFailure>>({})

  /**
   * Bring a shared project to this device, then open it.
   *
   * The same call the invite link and `?p=` make — three surfaces, one
   * sequence, so the error handling written once here is the error handling
   * all three get.
   */
  const open = async (projectId: string, role: SharedProject['role']) => {
    setBusy(projectId)
    setFailed((f) => {
      const { [projectId]: _gone, ...rest } = f
      return rest
    })
    const result = await projectBootstrap.bootstrap(projectId, role)
    setBusy(null)
    if (result.ok) setActiveProject(projectId)
    else setFailed((f) => ({ ...f, [projectId]: result.reason }))
  }

  const scope: SharedScope = provider === 'none' ? 'browser' : 'drive'
  const groups = useMemo(
    () => collectShared(projects, members, currentIdentity().userId, scope, index.projects),
    [projects, members, scope, index],
  )

  const grants = (role: 'admin' | 'editor' | 'commenter' | 'viewer') =>
    t.honest.shared.grants[role]

  return (
    <div className="dh-page">
      <PageHead title={t.destinations.title.shared}>{t.destinations.description.shared}</PageHead>

      <p className="dh-note">
        {t.honest.shared.intro}
      </p>

      {groups.length === 0 ? (
        <div className="dh-empty" data-tone="sun">
          <p className="dh-empty-title">{t.honest.shared.empty}</p>
        </div>
      ) : (
        groups.map((group) => (
          <section
            key={group.ownerEmail ?? '__unknown__'}
            aria-label={group.ownerName ?? t.honest.shared.unknownOwner}
            className="mt-9"
          >
            <h2 className="dh-h2 mb-1">
              {group.ownerName ?? t.honest.shared.unknownOwner}
              {group.ownerEmail && (
                <span className="dh-meta ml-2 font-normal tracking-normal">
                  {group.ownerEmail}
                </span>
              )}
            </h2>
            <ul className="dh-rows">
              {group.items.map((item) => (
                <li
                  key={item.projectId}
                  className="flex-wrap"
                >
                  {/* A project this device has never held is opened by
                      FETCHING it (18.5). It used to be a dead row — the page
                      knew you were a member, knew your role, and offered no
                      way to act on either, so "Share project" ended with the
                      recipient looking at a sentence instead of a project. */}
                  {item.name === null ? (
                    <button
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 text-left disabled:cursor-progress"
                      onClick={() => void open(item.projectId, item.role)}
                      disabled={busy === item.projectId}
                      aria-label={t.honest.shared.openShared}
                    >
                      <KindTile kind="project" />
                      <span className="min-w-0 flex-1">
                        <span className="dh-row-name">
                          {busy === item.projectId
                            ? t.honest.shared.fetching
                            : t.honest.shared.notHereYet}
                        </span>
                        <span className="dh-row-meta">
                          {busy === item.projectId
                            ? t.honest.shared.fetchingHint
                            : `${t.honest.shared.role(ROLE_LABEL[item.role])} · ${t.honest.shared.notHereYetHint}`}
                        </span>
                      </span>
                    </button>
                  ) : (
                    <button
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 text-left"
                      onClick={() => setActiveProject(item.projectId)}
                      aria-label={t.dashboard.openProject(item.name)}
                    >
                      <ProjectTile color={projects[item.projectId]?.color ?? 'gray'} icon={item.icon} />
                      <span className="min-w-0 flex-1">
                        <span className="dh-row-name">
                          {item.name}
                        </span>
                        {/* the role AND what it grants: a role name alone is not
                            consent, and this page is where you learn what you got */}
                        <span className="dh-row-meta">
                          {t.honest.shared.role(ROLE_LABEL[item.role])} · {grants(item.role)}
                        </span>
                      </span>
                    </button>
                  )}
                  {/* which of the two paths this row is READ from — never a
                      guess, and never colour alone */}
                  <span
                    className="dh-state"
                    title={
                      item.scope === 'server'
                        ? t.honest.shared.scopeServerWhy
                        : item.scope === 'drive'
                          ? t.honest.shared.scopeDriveWhy
                          : t.honest.shared.scopeBrowserWhy
                    }
                  >
                    {item.scope === 'server'
                      ? t.honest.shared.scopeServer
                      : item.scope === 'drive'
                        ? t.honest.shared.scopeDrive
                        : t.honest.shared.scopeBrowser}
                  </span>
                  {item.updatedAt > 0 && (
                    <span className="dh-meta flex-none">
                      {timeAgo(item.updatedAt)}
                    </span>
                  )}
                  {/* The refusal, in the row it belongs to and with the one
                      action that answers it. A fetch can fail for four
                      different reasons and only one of them is retryable by
                      standing still, so the message names which. */}
                  {failed[item.projectId] && (
                    <p
                      role="status"
                      className="w-full text-[10.5px] text-[var(--danger,#dc2626)]"
                    >
                      {t.honest.shared.failed[failed[item.projectId]]}{' '}
                      <button
                        className="cursor-pointer underline"
                        onClick={() => void open(item.projectId, item.role)}
                      >
                        {t.honest.shared.retry}
                      </button>
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}

      {/* Stated whether or not the list found anything — but only while it is
          TRUE. With the index answering (18.4) the page is no longer partial,
          and repeating that it is would be its own kind of dishonesty. Until
          an answer arrives it is assumed partial, which is the conservative
          claim and the one that was correct before this phase. */}
      {(!loaded || unavailable) && (
        <div className="mt-8 flex items-start gap-3 rounded-2xl bg-panel2 p-5">
          <IcFolder size={16} className="mt-0.5 flex-none" aria-hidden />
          <p className="max-w-[74ch] text-[13.5px] leading-normal">{t.honest.shared.whyPartial}</p>
        </div>
      )}
    </div>
  )
}
