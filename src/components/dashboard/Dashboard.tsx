import { lazy, Suspense, useEffect, useLayoutEffect } from 'react'
import { useStore } from '@/store/useStore'
import { useUiStore } from '@/store/useUiStore'
import { useWorkspaceLayoutStore } from '@/store/workspaceLayoutStore'
import { useI18n } from '@/lib/i18n'
import { announce } from '@/lib/a11y/announcer'
import { SidePanel } from '@/components/shell/SidePanel'
import { AdoptionNotice } from '@/components/onboarding/AdoptionNotice'
import { TopBar } from '@/components/TopBar'
import { IcPlus } from '@/components/Icons'
import { findFolder, useFolderDialog } from '@/lib/dashboard/projectFolders'
import { DashboardNav } from './DashboardNav'
import { HomeDestination } from './HomeDestination'
import { RecentsDestination } from './RecentsDestination'
import { SharedDestination } from './SharedDestination'
import { StarredDestination } from './StarredDestination'

/** Opened now and then: neither is in the first load. */
const InvitesDestination = lazy(() => import('./InvitesDestination').then((m) => ({ default: m.InvitesDestination })))
const TrashDestination = lazy(() => import('./TrashDestination').then((m) => ({ default: m.TrashDestination })))
const FolderDialog = lazy(() => import('./FolderDialog').then((m) => ({ default: m.FolderDialog })))

/**
 * The dashboard (Phase 15.1) — the shell the six destinations live in.
 *
 * This replaces the Dashboard shipped in 11.2, which was a single scrolling
 * page mounted with no chrome at all: going Home meant losing the project tree,
 * the search launcher and every way of reaching anything that was not a project
 * card. 13.1 settled that the shell stays up here too, and that the surface has
 * five siblings besides Home.
 *
 * Three decisions worth stating, because each one is a thing this file does
 * *not* do:
 *
 * - **The navigation is `SidePanel`**, the same component the project sidebar
 *   uses, so "docked at Full and Compact, an overlay drawer with an edge handle
 *   below" is inherited from the tier model (12.2) rather than restated here.
 *   One drawer implementation, one set of focus rules, one Escape.
 * - **The URL owns the destination**, not this component: `d=…` is parsed in
 *   `lib/nav/navUrl` and applied by `applyNav`, which is what makes a refresh on
 *   Trash stay on Trash and lets Back walk the destinations.
 * - **The top bar is `TopBar`**, in the dashboard variant it grew in 15.7 —
 *   not a second bar. Search, notifications, sync, theme and profile were all
 *   already built and mounted only inside the project surface; what the variant
 *   drops is everything that names a project which is not open.
 */
export function Dashboard() {
  const t = useI18n()
  const destination = useStore((s) => s.dashboardDestination)
  /**
   * 24.1: the button opens a dialog and creates nothing. It used to call
   * `createProject()` and then open the settings dialog on the object it had
   * just written, which made Cancel a word rather than an action. The flag is
   * in `useUiStore` because three surfaces offer this same action and they
   * must open the same dialog.
   */
  const folder = useStore((s) => (s.dashboardDestination === 'home' ? findFolder(s.dashboardFolderId, s.workspaces)?.folder : undefined))
  const folderDialog = useFolderDialog((s) => s.open)
  const setNewProjectOpen = useUiStore((s) => s.setNewProjectOpen)
  const navCollapsed = useWorkspaceLayoutStore((s) => s.dashboardNavCollapsed)
  const setNavCollapsed = useWorkspaceLayoutStore((s) => s.setDashboardNavCollapsed)

  // the dashboard's look is on the root, not on this element: the menus and the
  // dialogs opened from here are drawn in portals (styles/dashboard.css)
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.surface = 'dashboard'
    return () => {
      delete root.dataset.surface
    }
  }, [])

  // Arriving somewhere is announced once, the way switching settings panel is
  // (14.1). Focus is deliberately not moved: it would evict a keyboard user
  // from the navigation they are still walking.
  useEffect(() => {
    announce(folder?.name ?? t.destinations.title[destination])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destination, folder?.id])

  return (
    <div className="flex h-full w-full bg-bg">
      <SidePanel
        side="left"
        title={t.destinations.navLabel}
        width={256}
        collapsed={navCollapsed}
        onCollapsedChange={setNavCollapsed}
        chrome="none"
      >
        <DashboardNav />
      </SidePanel>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* the shell's own bar, in its dashboard variant — search, notifications,
            sync, theme and profile were all already built and mounted only
            inside the project surface until 15.7 */}
        <TopBar
          variant="dashboard"
          title={folder?.name ?? t.destinations.title[destination]}
          trailing={
            <button className="btn dh-primary" onClick={() => setNewProjectOpen(true)}>
              <IcPlus size={13} /> {t.dashboard.newProject}
            </button>
          }
        />

        {/* keyed by place, so each one opens at its top */}
        <main key={folder?.id ?? destination} className="min-h-0 flex-1 overflow-y-auto">
          <div className="dh-notices">
            {/* 23.3 — what happened to the guest vault, on the first screen
                after the sign-in that decided it. It reads its record once and
                clears it, so it costs nothing on every later visit. */}
            <AdoptionNotice />
          </div>
          {destination === 'home' ? (
            <HomeDestination />
          ) : destination === 'recents' ? (
            <RecentsDestination />
          ) : destination === 'starred' ? (
            <StarredDestination />
          ) : destination === 'shared' ? (
            <SharedDestination />
          ) : (
            <Suspense fallback={null}>{destination === 'invites' ? <InvitesDestination /> : <TrashDestination />}</Suspense>
          )}
        </main>
      </div>
      {folderDialog && (
        <Suspense fallback={null}>
          <FolderDialog {...folderDialog} />
        </Suspense>
      )}
    </div>
  )
}
