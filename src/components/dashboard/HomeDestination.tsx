import { lazy, Suspense, useMemo, type CSSProperties, type ReactNode } from 'react'
import { WorkspaceIcon } from '@/components/dashboard/WorkspaceIcon'
import { useStore } from '@/store/useStore'
import { useSyncStore } from '@/lib/sync/syncStore'
import { useOptionalAccount } from '@/lib/auth/AccountProvider'
import { formatBytes } from '@/lib/media'
import { useRecentProjects } from '@/lib/projects/ProjectStore'
import { groupProjects } from '@/lib/projects/ProjectRegistry'
import { openRecent, resolveRecents } from '@/lib/recents/resolveRecents'
import { useI18n, useTimeAgo } from '@/lib/i18n'
import { useFolderCopy } from '@/lib/i18n/projectFolderMessages'
import { foldersOf, folderDropTarget, useFolderDialog } from '@/lib/dashboard/projectFolders'
import { useIsDropTarget } from '@/lib/dashboard/projectDrag'
import { useUiStore } from '@/store/useUiStore'
import { EmptyRegion } from '@/components/onboarding/EmptyRegion'
import { StarterOffer } from '@/components/onboarding/StarterOffer'
import type { AssetDoc, Project } from '@/types/model'
import { FolderMenuButton, FolderShelf, folderProjects } from './ProjectFolders'
import { NotHereYet } from './NotHereYet'
import { ProjectCard } from './ProjectCard'
import { ViewToggle } from './ViewToggle'
import { IcChevronLeft, IcFolder, IcPlus } from '@/components/Icons'
import { KIND, KindTile, PageHead, PrintSheet, fieldStyle, type Print } from './look'

/** Shown until it is done or declined, then never again: not in the first load. */
const SetupNotice = lazy(() => import('@/components/onboarding/SetupNotice').then((m) => ({ default: m.SetupNotice })))

/** The newest files of each project, as its cover shows them. */
const PRINTS = 3
const isPicture = (asset: AssetDoc | undefined) => asset?.kind === 'image'

/**
 * Home — the dashboard's first destination, and the project index (13.1).
 *
 * This is the body of the Dashboard shipped in 11.2, moved onto the shell built
 * in 15.1: the greeting, the workspace's totals, the resume rail and the project
 * sections all keep working the way they did. What changes is around it — a
 * lateral navigation it did not have, and five sibling destinations — plus the
 * three section rules 13.2 §6 settles and 11.2 predates: the rail hides below
 * two entries, the workspaces row appears once there is more than the personal
 * one, and every section keeps its own empty behaviour instead of the page
 * having one.
 *
 * Deliberately still absent: everything that needs a source Lattice does not
 * have. Those are the other five destinations, and what they are allowed to say
 * is #80's to settle, not this file's.
 */
export function HomeDestination() {
  const all = useI18n()
  const t = all.dashboard
  const f = useFolderCopy()
  const folderId = useStore((s) => s.dashboardFolderId)
  const openDestination = useStore((s) => s.openDestination)
  const overRoot = useIsDropTarget(folderDropTarget(null))
  const setNewProjectOpen = useUiStore((s) => s.setNewProjectOpen)
  const timeAgo = useTimeAgo()
  const projects = useStore((s) => s.projects)
  const workspaces = useStore((s) => s.workspaces)
  const activeWorkspaceId = useStore((s) => s.activeWorkspaceId)
  const setActiveWorkspace = useStore((s) => s.setActiveWorkspace)
  const view = useStore((s) => s.dashboardView)
  const recent = useRecentProjects(12)
  // decoration only: Home renders with or without a signed-in identity
  const account = useOptionalAccount()
  const syncProvider = useSyncStore((s) => s.provider)
  const lastSyncAt = useSyncStore((s) => s.lastSyncAt)
  const recents = useStore((s) => s.recents)
  const notes = useStore((s) => s.notes)
  const docs = useStore((s) => s.docs)
  const sheetDocs = useStore((s) => s.sheetDocs)
  const presentDocs = useStore((s) => s.presentDocs)
  const codeDocs = useStore((s) => s.codeDocs)
  const assets = useStore((s) => s.assets)
  const boards = useStore((s) => s.boards)

  // resolved in a memo, not in the selector: the selector would build a new
  // array on every store read and React would never see a stable snapshot.
  const recentFiles = useMemo(
    () =>
      resolveRecents(
        recents,
        { notes, docs, sheetDocs, presentDocs, codeDocs, assets, boards, projects },
        // Home shows every project's files, but only the ones it can name a
        // project for: opening one has to land the surface somewhere real.
        { attributedOnly: true, limit: 4 },
      ),
    [recents, notes, docs, sheetDocs, presentDocs, codeDocs, assets, boards, projects],
  )

  const workspace = workspaces[activeWorkspaceId]
  // the dashboard scopes to the active workspace, like the project switcher
  const wsProjects = (
    workspace
      ? Object.values(projects).filter((p) => workspace.projectIds.includes(p.id))
      : Object.values(projects)
  ).filter((p) => !p.deletedAt)
  const groups = groupProjects(wsProjects)
  const wsList = Object.values(workspaces).filter(
    (ws) => !ws.archived || ws.id === activeWorkspaceId,
  )

  /**
   * What each project holds, and what the workspace holds in total.
   *
   * Counted per project id and only for entities that carry one: the same
   * rule the recent-files list follows. An entity that predates project ids
   * is not silently attributed to whichever project you happen to be in —
   * it is left out of the count rather than counted somewhere wrong.
   */
  const tally = useMemo(() => {
    const perProject: Record<string, { boards: number; files: number }> = {}
    const bump = (projectId: string | undefined, key: 'boards' | 'files') => {
      if (!projectId) return
      perProject[projectId] ??= { boards: 0, files: 0 }
      perProject[projectId][key] += 1
    }
    // a trashed entity is not "in" its project any more, so it stops counting
    for (const b of Object.values(boards)) if (!b.deletedAt) bump(b.projectId, 'boards')
    const fileMaps: Record<string, { projectId?: string; deletedAt?: number }>[] = [
      notes,
      docs,
      sheetDocs,
      presentDocs,
      codeDocs,
      assets,
    ]
    for (const map of fileMaps)
      for (const e of Object.values(map)) if (!e.deletedAt) bump(e.projectId, 'files')
    return perProject
  }, [boards, notes, docs, sheetDocs, presentDocs, codeDocs, assets])

  const prints = useMemo(() => {
    const byProject: Record<string, (Print & { at: number })[]> = {}
    const lay = (projectId: string | undefined, print: Print & { at: number }) => {
      if (projectId) (byProject[projectId] ??= []).push(print)
    }
    const kinds = { note: notes, doc: docs, sheet: sheetDocs, present: presentDocs, code: codeDocs } as const
    for (const [kind, map] of Object.entries(kinds) as [keyof typeof kinds, (typeof kinds)[keyof typeof kinds]][])
      for (const e of Object.values(map))
        if (!e.deletedAt) lay(e.projectId, { kind, id: e.id, title: e.title, picture: false, at: e.updatedAt })
    for (const a of Object.values(assets))
      if (!a.deletedAt) lay(a.projectId, { kind: 'asset', id: a.id, title: a.name, picture: isPicture(a), at: a.importedAt })
    for (const list of Object.values(byProject)) {
      list.sort((x, y) => y.at - x.at)
      list.length = Math.min(list.length, PRINTS)
    }
    return byProject
  }, [notes, docs, sheetDocs, presentDocs, codeDocs, assets])

  const totals = useMemo(() => {
    const ids = new Set(wsProjects.map((p) => p.id))
    let boardCount = 0
    let fileCount = 0
    for (const [id, counts] of Object.entries(tally)) {
      if (!ids.has(id)) continue
      boardCount += counts.boards
      fileCount += counts.files
    }
    const bytes = Object.values(assets)
      .filter((a) => !a.deletedAt && a.projectId && ids.has(a.projectId))
      .reduce((sum, a) => sum + (a.size ?? 0), 0)
    return { projects: wsProjects.length, boards: boardCount, files: fileCount, bytes }
  }, [wsProjects, tally, assets])

  // A project belongs to exactly one section, claimed in the order they are
  // rendered: Starred, then Recent, then the rest. The switcher can afford to
  // repeat a project in two lists because its rows are one line; cards are
  // not, and the same project twice on a Home screen reads as a bug.
  const recentOnly = recent.filter((p) => !p.starred).slice(0, 3)
  const recentIds = new Set(recentOnly.map((p) => p.id))
  // a project in a folder is found in its folder; Starred and Recent still show it
  const folders = foldersOf(workspace)
  const filed = new Set(folders.flatMap((x) => x.projectIds))
  const activeOnly = groups.active.filter((p) => !recentIds.has(p.id) && !filed.has(p.id))

  const firstName = account?.name?.trim().split(/\s+/)[0] ?? ''
  const syncLine =
    syncProvider === 'none'
      ? t.localOnly
      : lastSyncAt
        ? t.syncedAgo(timeAgo(lastSyncAt))
        : t.syncPending

  const stat = (label: string, value: string) => (
    <span>
      <strong>{value}</strong>
      {label}
    </span>
  )

  // the file you left last takes the stage, on the colour of its kind
  const [last, ...others] = recentFiles

  const section = (
    id: string,
    label: string,
    items: Project[],
    index: number,
    badge?: 'starred' | 'archived' | 'recent',
    /** What comes before the cards, when something does. */
    lead?: ReactNode,
  ) =>
    (items.length > 0 || lead) && (
      <section
        aria-labelledby={id}
        className="anim-rise anim-stagger mb-14"
        style={{ '--i': index } as CSSProperties}
      >
        <h2 id={id} className="dh-h2 mb-4">
          {label}
        </h2>
        {lead}
        {/* a list, not a bare grid (13.5 §4): a screen reader announces how
            many projects a section holds before the user walks into it. The
            wrapper IS the grid cell — `display: contents` would be tidier and
            is unreliable with an ARIA role on it. */}
        <ul
          className={view === 'grid' ? 'dh-cards' : 'dh-rows'}
        >
          {items.map((p) => (
            <ProjectCard
              key={p.id}
              project={p}
              view={view}
              counts={tally[p.id] ?? { boards: 0, files: 0 }}
              prints={prints[p.id] ?? []}
              badge={badge}
            />
          ))}
        </ul>
      </section>
    )

  const folder = folders.find((x) => x.id === folderId)
  if (folder && workspace) {
    const inside = groupProjects(folderProjects(folder, projects))
    const count = folderProjects(folder, projects).length
    return (
      <div className="dh-page">
        <button
          className="dh-back"
          data-drop-target={folderDropTarget(null)}
          data-over={overRoot || undefined}
          onClick={() => openDestination('home')}
        >
          <IcChevronLeft size={14} aria-hidden /> {f.allProjects}
        </button>
        <PageHead
          title={folder.name}
          action={
            <span className="flex items-center gap-2">
              <ViewToggle />
              <FolderMenuButton folder={folder} className="h-9 w-9" />
            </span>
          }
        >
          {f.inWorkspace(t.projectCount(count), workspace.name)}
        </PageHead>
        <div className="mt-9">
          {section('dash-starred', t.starred, inside.starred, 1, 'starred')}
          {section('dash-projects', t.projects, inside.active, 2)}
          {section('dash-archived', t.archived, inside.archived, 3, 'archived')}
        </div>
        {count === 0 && (
          <div className="dh-empty" data-tone="sun">
            <EmptyRegion
              kind="none"
              title={f.emptyTitle}
              body={f.emptyBody}
              action={{ label: t.newProject, icon: <IcPlus size={13} aria-hidden />, onClick: () => setNewProjectOpen(true) }}
            />
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      <div className="dh-page !pb-7">
        <PageHead title={t.greeting(firstName)}>
          {/* where you are and whether your work is leaving this browser */}
          <p className="flex flex-wrap items-center gap-x-2">
            {workspace && (
              <span className="inline-flex items-center gap-1.5">
                <WorkspaceIcon icon={workspace.icon} size={15} />
                {t.inWorkspace(workspace.name)}
              </span>
            )}
            {workspace && <span aria-hidden>·</span>}
            <span>{syncLine}</span>
          </p>
        </PageHead>
        <section aria-label={t.overview} className="dh-glance mt-3">
          {stat(t.projects, String(totals.projects))}
          {stat(t.boards, String(totals.boards))}
          {stat(t.files, String(totals.files))}
          {/* formatBytes answers '' for nothing stored, which would leave a
              label with no number — an empty vault says so */}
          {stat(t.storage, formatBytes(totals.bytes) || t.nothingStored)}
        </section>
        {/* 23.4 — a workspace that is not empty, offered rather than imposed.
            It decides for itself whether this is somebody it should talk to. */}
        <StarterOffer />
      </div>

      {/* 13.2 §6: a rail of one is noise, so it starts at two */}
      {last && others.length > 0 && (
        <section aria-labelledby="dash-files" className="dh-stage" style={fieldStyle(KIND[last.kind])}>
          <div className="dh-page dh-stage-in">
            <button className="dh-last" onClick={() => openRecent(last)} aria-label={t.openRecent(last.title, last.projectName ?? '')}>
              <span className="text-[14px] font-semibold">
                {last.projectName} · {timeAgo(last.at)}
              </span>
              <span className="dh-last-title">{last.title}</span>
              <span className="dh-last-open">{all.projectMenu.open}</span>
              <PrintSheet
                print={{
                  kind: last.kind,
                  id: last.id,
                  title: last.title,
                  picture: isPicture(assets[last.id]),
                }}
              />
            </button>
            <div>
              <h2 id="dash-files" className="mb-1.5 text-[14px] font-semibold">
                {t.recentFiles}
              </h2>
              <div role="list">
                {others.map((r) => (
                  <div role="listitem" key={`${r.kind}:${r.id}`}>
                    <button className="dh-resume" onClick={() => openRecent(r)} aria-label={t.openRecent(r.title, r.projectName ?? '')}>
                      <KindTile kind={r.kind} size={40} picture={isPicture(assets[r.id]) ? r.id : undefined} />
                      <span className="dh-resume-name">{r.title}</span>
                      <span className="dh-resume-meta">
                        {r.projectName} · {timeAgo(r.at)}
                      </span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      <div className="dh-page">
      {/* 13.1 correction #1: the prototype's "Folders" row is the workspace
          list. A chip switches the workspace and stays on Home — which is now
          what `setActiveWorkspace` does. Hidden when there is only one. The
          view toggle sits with them, over the sections it governs. */}
      <div className="mb-9 flex flex-wrap items-center gap-3">
        {wsList.length > 1 && (
          <section aria-label={t.workspaces} className="flex min-w-0 flex-wrap gap-2">
            {wsList.map((ws) => (
              <button
                key={ws.id}
                onClick={() => setActiveWorkspace(ws.id)}
                aria-current={ws.id === activeWorkspaceId ? 'true' : undefined}
                className="dh-chip"
              >
                <WorkspaceIcon icon={ws.icon} size={15} />
                <span className="min-w-0 truncate">{ws.name}</span>
                <span className="font-normal">{t.projectCount(ws.projectIds.length)}</span>
              </button>
            ))}
          </section>
        )}
        <span className="flex-1" />
        {wsProjects.length > 0 && (
          <button className="btn" onClick={() => useFolderDialog.setState({ open: {} })}>
            <IcFolder size={14} aria-hidden /> {f.newFolder}
          </button>
        )}
        <ViewToggle />
      </div>

      {/* 24.9: the index arrives before the content does, so what the account
          owns is on screen while it is still being fetched */}
      <NotHereYet />

      {section('dash-starred', t.starred, groups.starred, 5, 'starred')}
      {section('dash-recent', t.recent, recentOnly, 6, 'recent')}
      {/* the folders are where the filed projects are, so they open the list of
          projects instead of standing over the whole page */}
      {section(
        'dash-projects',
        t.projects,
        activeOnly,
        7,
        undefined,
        // every project may already be under Starred or Recent: with no folder
        // either, a heading over nothing would say there are none
        folders.length > 0 && <FolderShelf folders={folders} />,
      )}
      {section('dash-archived', t.archived, groups.archived, 8, 'archived')}

      {/* 23.6 case one: nothing here because nothing has been made yet, and
          the state performs the action it names rather than describing it */}
      {wsProjects.length === 0 && (
        <div className="dh-empty" data-tone="sun">
          <EmptyRegion
            kind="none"
            title={t.emptyTitle}
            body={t.emptyBody}
            action={{
              label: t.newProject,
              icon: <IcPlus size={13} aria-hidden />,
              onClick: () => setNewProjectOpen(true),
            }}
          />
        </div>
      )}

      {/* 23.7 — last, and one line: what is connected is for Settings, and
          none of it comes before the projects */}
      <Suspense fallback={null}>
        <SetupNotice />
      </Suspense>
      </div>
    </>
  )
}
