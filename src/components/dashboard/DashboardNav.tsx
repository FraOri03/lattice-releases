import { lazy, Suspense, useMemo } from 'react'
import { useStore } from '@/store/useStore'
import { useCollabStore } from '@/lib/collab/collabStore'
import { currentIdentity } from '@/lib/collab/CollaborationProvider'
import { useSyncStore } from '@/lib/sync/syncStore'
import { useSharedIndex } from '@/lib/dashboard/sharedIndex'
import { navCounts } from '@/lib/dashboard/navCounts'
import { useI18n } from '@/lib/i18n'
import { groupProjects } from '@/lib/projects/ProjectRegistry'
import { foldersOf } from '@/lib/dashboard/projectFolders'
import { DESTINATIONS, type Destination } from '@/lib/dashboard/destinations'
import { env } from '@/lib/env'
import { LatticeLogotype, LatticeMark } from '@/components/Brand'
import { NavProjectRow } from './NavProjectRow'
import { NavFolders } from './ProjectFolders'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'
import { SidebarStatus } from './SidebarStatus'
import { IcClock, IcHome, IcMail, IcStar, IcTrash, IcUsers } from '@/components/Icons'

/**
 * The dashboard's lateral navigation (13.1, built in 15.1).
 *
 * Three bands, in the order 13.1 settles them: the workspace you are in, the
 * six destinations, and the active workspace's projects grouped exactly as
 * `groupProjects()` groups them for the switcher.
 *
 * A project in a folder is listed under its folder (`workspace.folders`), and
 * the rest under their group; a starred one is in both.
 */

// the folder on this PC the workspace works in: the Windows program only (47.8)
const FolderPicker = __DESKTOP__ ? lazy(() => import('@/desktop/FolderPicker')) : null
const OcsMenu = __DESKTOP__ ? lazy(() => import('@/desktop/OcsMenu')) : null

const ICON: Record<Destination, typeof IcHome> = {
  home: IcHome,
  recents: IcClock,
  starred: IcStar,
  shared: IcUsers,
  invites: IcMail,
  trash: IcTrash,
}

export function DashboardNav() {
  const t = useI18n()
  const destination = useStore((s) => s.dashboardDestination)
  const inFolder = useStore((s) => s.dashboardDestination === 'home' && !!s.dashboardFolderId)
  const openDestination = useStore((s) => s.openDestination)
  const workspaces = useStore((s) => s.workspaces)
  const activeWorkspaceId = useStore((s) => s.activeWorkspaceId)
  const projects = useStore((s) => s.projects)
  const notes = useStore((s) => s.notes)
  const docs = useStore((s) => s.docs)
  const sheetDocs = useStore((s) => s.sheetDocs)
  const presentDocs = useStore((s) => s.presentDocs)
  const codeDocs = useStore((s) => s.codeDocs)
  const assets = useStore((s) => s.assets)
  const boards = useStore((s) => s.boards)
  const trashedDrawings = useStore((s) => s.trashedDrawings)
  const members = useCollabStore((s) => s.members)
  const provider = useSyncStore((s) => s.provider)
  const index = useSharedIndex()

  /*
   * 24.5 — the counts, read from the same folds the pages themselves use.
   *
   * Derived rather than stored, so they cannot go stale: accepting an
   * invitation, restoring from the trash or being removed from a project all
   * change the state these read, and the badge moves in the same tick as the
   * list does. `now` is captured per render for the same reason `TrashItem`'s
   * countdown is — an invitation that expires while the page is open stops
   * being countable at the next render, not at the next reload.
   */
  const counts = useMemo(
    () =>
      navCounts({
        index,
        projects,
        members,
        myUserId: currentIdentity().userId,
        scope: provider === 'none' ? 'browser' : 'drive',
        trash: { notes, docs, sheetDocs, presentDocs, codeDocs, assets, boards, projects, trashedDrawings },
        workspaces,
        now: Date.now(),
      }),
    [
      index,
      projects,
      members,
      provider,
      notes,
      docs,
      sheetDocs,
      presentDocs,
      codeDocs,
      assets,
      boards,
      trashedDrawings,
      workspaces,
    ],
  )

  /**
   * Zero renders nothing, and neither does a number that is not known yet.
   *
   * Only three destinations carry one. Starred and Recent are open-ended
   * lists, and a number over an open-ended list measures nothing.
   */
  const badge = (key: Destination) => {
    if (key !== 'invites' && key !== 'shared' && key !== 'trash') return null
    const value = counts[key === 'invites' ? 'invites' : key]
    if (value === null || value === 0) return null
    return (
      <span className="dh-count">
        {value}
        {/* never colour alone, and never a bare number: the badge says what it
            counts, so "Invitations, 2 pending" is what is read out (13.5 §2.7) */}
        <span className="sr-only"> {t.destinations.badge[key](value)}</span>
      </span>
    )
  }

  const workspace = workspaces[activeWorkspaceId]
  // the same scoping the project switcher applies — Home is the project index
  // for ONE workspace, and the tree below has to agree with it
  const wsProjects = workspace
    ? Object.values(projects).filter((p) => workspace.projectIds.includes(p.id))
    : Object.values(projects)
  const groups = groupProjects(wsProjects)
  const filed = new Set(foldersOf(workspace).flatMap((f) => f.projectIds))

  const group = (label: string, items: typeof groups.starred) =>
    items.length > 0 && (
      <div className="mt-6">
        <div className="dh-nav-label">
          {label}
        </div>
        {items.map((p) => (
          <NavProjectRow key={p.id} project={p} />
        ))}
      </div>
    )

  return (
    <div className="dh-nav flex h-full min-h-0 w-full flex-col">
      {/* the real trademark artwork, the same masthead the project sidebar
          draws — one brand, drawn once, so the two surfaces cannot drift into
          showing different marks or different versions */}
      <div className="flex flex-none items-center gap-2.5 px-5 pt-5 pb-3">
        <LatticeMark height={26} className="flex-none" />
        <div className="min-w-0">
          <LatticeLogotype height={12} />
          <div className="mt-1 text-[10px] leading-none tracking-wide text-muted">
            <span className="capitalize">{env.appStage}</span> v{env.appVersion}
          </div>
        </div>
      </div>
      {/* the workspace selector 13.1 settles: switching re-scopes the surface
          and never opens or creates a project. A menu since 24.6 — a native
          select cannot carry an icon, a count and a management surface */}
      <div className="flex-none px-3 pt-1 pb-2">
        <WorkspaceSwitcher />
        {FolderPicker && (
          <Suspense fallback={<div className="mt-1 h-[38px]" />}>
            <FolderPicker />
          </Suspense>
        )}
        {OcsMenu && (
          <Suspense fallback={<div className="mt-1 h-[38px]" />}>
            <OcsMenu />
          </Suspense>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        <nav aria-label={t.destinations.navLabel}>
          {DESTINATIONS.map((key) => {
            const Icon = ICON[key]
            const active = key === destination && !inFolder
            return (
              <button
                key={key}
                aria-current={active ? 'page' : undefined}
                onClick={() => openDestination(key)}
                className="dh-place"
              >
                <Icon size={16} className="flex-none" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{t.destinations.title[key]}</span>
                {badge(key)}
              </button>
            )
          })}
        </nav>

        {group(t.dashboard.starred, groups.starred)}
        <NavFolders />
        {group(t.dashboard.projects, groups.active.filter((p) => !filed.has(p.id)))}
        {group(t.dashboard.archived, groups.archived)}
      </div>

      <SidebarStatus />
    </div>
  )
}
