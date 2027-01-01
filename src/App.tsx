import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useCollabStore } from '@/lib/collab/collabStore'
import { useStore } from '@/store/useStore'
import { announce } from '@/lib/a11y/announcer'
import { messages, useI18n } from '@/lib/i18n'
import { tabShortcutFor, useOpenEntity } from '@/lib/tabs/openEntity'
import { useUiStore } from '@/store/useUiStore'
import { useWorkspaceLayoutStore } from '@/store/workspaceLayoutStore'
import type { ViewMode } from '@/types/model'
import { AccountProvider, useAccount } from '@/lib/auth/AccountProvider'
import { collabHub } from '@/lib/collab/hub'
import { yjsManager } from '@/lib/crdt/YjsManager'
import { presenceService } from '@/lib/collab/PresenceService'
import { realtimeBoardSync } from '@/lib/collab/RealtimeBoardSync'
import { realtimeDocumentSync } from '@/lib/collab/RealtimeDocumentSync'
import { notificationService } from '@/lib/collab/NotificationService'
import { autoSnapshot } from '@/lib/collab/AutoSnapshot'
import { membersService } from '@/lib/collab/MembersService'
import { inviteService } from '@/lib/collab/InviteService'
import { projectBootstrap } from '@/lib/collab/projectBootstrap'
import { projectIdentitySync } from '@/lib/collab/ProjectIdentitySync'
import { crossTabVault } from '@/lib/sync/crossTabVault'
import { Dashboard } from '@/components/dashboard/Dashboard'
import { Sidebar } from '@/components/Sidebar'
import { TopBar } from '@/components/TopBar'
import { Inspector } from '@/components/Inspector'
import { documentPaneFor } from '@/lib/nav/activePane'
import { LoginScreen } from '@/components/account/LoginScreen'
import { SurfaceTour } from '@/components/onboarding/SurfaceTour'
import { OnboardingBoot } from '@/components/onboarding/OnboardingBoot'
import { GuideLayer } from '@/components/onboarding/GuideLayer'
import { entrySurface, type EntrySurface } from '@/lib/onboarding/entrySurface'
import { AuthHandoff, useAuthHandoff } from '@/components/account/AuthHandoff'
import { CommandPalette } from '@/components/CommandPalette'
import { Toaster, toast } from '@/components/ui/Toaster'
import { CrashNotice, ErrorBoundary } from '@/components/ui/ErrorBoundary'
import { LiveRegion } from '@/components/a11y/LiveRegion'
import { StatusAnnouncer } from '@/components/a11y/StatusAnnouncer'
import { useUrlHistory } from '@/lib/nav/useUrlHistory'
import { parseNav } from '@/lib/nav/navUrl'
import { dropPrerender } from '@/lib/nav/landing'
import { useAiJobRestore } from '@/lib/ai/restoreOnBoot'
import { useTierAttribute } from '@/lib/layout/useTierAttribute'
import { useAppearance } from '@/lib/theme/useAppearance'
import { capabilityAt, splitAvailable } from '@/lib/layout/tiers'
import { useViewportTier } from '@/lib/layout/useViewportTier'
import { DialogHost, confirmDialog } from '@/components/ui/ConfirmDialog'

import { ProjectDragLayer } from '@/components/dashboard/ProjectDragLayer'
import { ReadOnlyBanner } from '@/components/collab/ReadOnlyBanner'
import {
  CodeModeWorkspace,
  ComfyModeWorkspace,
  StorageModeWorkspace,
  PhotoModeWorkspace,
  PresentationModeWorkspace,
  SheetModeWorkspace,
} from '@/components/workspaces/ModeWorkspaces'
import { activeTab, cycleTab } from '@/lib/tabs/tabSession'
import { EntityTabStrip } from '@/components/shell/EntityTabStrip'
import { detached } from '@/lib/async/detached'
import { SplitResizer } from '@/components/shell/SplitResizer'
import { CallProvider } from '@/components/call/CallProvider'
import { CallIsland } from '@/components/call/CallIsland'
import { notices, roleWord } from '@/lib/i18n/notices'

/**
 * The document section, and the text editor with it (40.14): a fifth of the
 * first load, for one section of eight. Asked for once the app is idle, so
 * opening a document waits for it only on a first visit.
 */
const loadDocuments = () => import('@/components/DocumentSection')
const DocumentSection = lazy(loadDocuments)

/**
 * The board, and React Flow with it (45.3): nobody's first screen is a board
 * that is not theirs, and a visitor to the portal never opens one. Asked for as
 * soon as a project is on screen, so it is there before the click that wants it.
 */
const loadBoard = () => import('@/components/board/BoardCanvas')
const BoardCanvas = lazy(() => loadBoard().then((m) => ({ default: m.BoardCanvas })))

/** Read by somebody who is not signed in, and by nobody after (40.14). */
const Portal = lazy(() => import('@/components/portal/Portal').then((m) => ({ default: m.Portal })))

/** Graph mode is lazily loaded: the renderer, worker client and layout code
 * stay out of the main bundle until the user opens Graph. */
// what it says is rare and what it asks can wait, so neither is first load
const VaultSafety = lazy(() => import('@/components/VaultSafety'))
const GraphWorkspace = lazy(() => import('@/components/graph/GraphWorkspace'))

/**
 * The creative shell (phase 25) is a lazy chunk, and 25.7 requires it to stay
 * one: every creative engine is loaded on demand, and the shell they all run
 * inside is loaded with the first of them rather than with the app.
 */
const CreativeShell = lazy(() => import('@/components/creative/CreativeShell'))

/**
 * The admin surface (31.3) is a lazy chunk (27.4.6): only an administrator
 * ever opens it, and every pane it holds — the overview, the inspector, the
 * reports, the recovery and the resources — used to load with everybody's app.
 */
const AdminPanes = lazy(() => import('@/components/admin/AdminPanes').then((m) => ({ default: m.AdminPanes })))

/**
 * Remote storage (39.2): its sidebar and its workspace, two halves of one lazy
 * chunk, placed where the project's sidebar and a section's content go. Only
 * somebody who opens the tab loads them.
 */
const StorageSidebar = lazy(() => import('@/components/storage/StorageSurface').then((m) => ({ default: m.StorageSidebar })))

/** Each of these loads when it is first opened: nobody starts there. */
const GithubDialog = lazy(() => import('@/components/github/GithubDialog').then((m) => ({ default: m.GithubDialog })))
const DriveDialog = lazy(() => import('@/components/account/DriveDialog').then((m) => ({ default: m.DriveDialog })))
const SettingsScreen = lazy(() => import('@/components/settings/SettingsScreen').then((m) => ({ default: m.SettingsScreen })))
const NewProjectDialog = lazy(() => import('@/components/dashboard/NewProjectDialog').then((m) => ({ default: m.NewProjectDialog })))
const WorkspaceManager = lazy(() => import('@/components/dashboard/WorkspaceManager').then((m) => ({ default: m.WorkspaceManager })))
const ShareDialog = lazy(() => import('@/components/collab/ShareDialog').then((m) => ({ default: m.ShareDialog })))
const ShortcutsDialog = lazy(() => import('@/components/ui/ShortcutsDialog').then((m) => ({ default: m.ShortcutsDialog })))
// the Windows program's offer of a newer one (47.7)
const ProgramSignIn = lazy(() => import('@/components/account/ProgramSignIn').then((m) => ({ default: m.ProgramSignIn })))
const ProgramCards = __DESKTOP__ ? lazy(() => import('@/desktop/ProgramCards')) : null
// and its files of a folder, kept with the disk (47.8)
const DiskFollower = __DESKTOP__ ? lazy(() => import('@/desktop/DiskFollower')) : null
// and the files projects are saved in (47.4): only past the sign-in, which decides whose vault a file opens in
const OcsFollower = __DESKTOP__ ? lazy(() => import('@/desktop/OcsFollower')) : null
const CollabPanel = lazy(() => import('@/components/collab/CollabPanel').then((m) => ({ default: m.CollabPanel })))

/** What is on screen only while `open`, and is fetched the first time it is. */
function WhenOpen({
  open,
  close,
  where,
  children,
}: {
  open: boolean
  close: () => void
  where: string
  children: ReactNode
}) {
  const t = useI18n()
  if (!open) return null
  return (
    <ErrorBoundary
      where={where}
      fallback={(error) => (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <CrashNotice
            title={t.crash.view}
            body={t.crash.viewBody}
            error={error}
            detailLabel={t.crash.detail}
            actions={[
              { label: t.workspaceManager.close, run: close },
              { label: t.crash.reload, run: () => window.location.reload() },
            ]}
          />
        </div>
      )}
    >
      <Suspense fallback={null}>{children}</Suspense>
    </ErrorBoundary>
  )
}

/** The dialogs that belong to no surface. */
function Dialogs() {
  const ui = useUiStore.getState()
  const github = useUiStore((s) => s.githubDialogOpen)
  const drive = useUiStore((s) => s.driveDialogOpen)
  const share = useUiStore((s) => s.shareDialogOpen)
  const shortcuts = useUiStore((s) => s.shortcutsOpen)
  const settings = useStore((s) => s.settingsSection !== null)
  return (
    <>
      <WhenOpen open={settings} close={() => useStore.getState().closeSettings()} where="settings">
        <SettingsScreen />
      </WhenOpen>
      <WhenOpen open={github} close={() => ui.setGithubDialogOpen(false)} where="github dialog">
        <GithubDialog />
      </WhenOpen>
      <WhenOpen open={drive} close={() => ui.setDriveDialogOpen(false)} where="drive dialog">
        <DriveDialog />
      </WhenOpen>
      <WhenOpen open={share} close={() => ui.setShareDialogOpen(false)} where="share dialog">
        <ShareDialog />
      </WhenOpen>
      <WhenOpen open={shortcuts} close={() => ui.setShortcutsOpen(false)} where="shortcuts">
        <ShortcutsDialog />
      </WhenOpen>
    </>
  )
}

/** New project, from wherever it was asked for. */
function NewProject() {
  const open = useUiStore((s) => s.newProjectOpen)
  return (
    <WhenOpen open={open} close={() => useUiStore.getState().setNewProjectOpen(false)} where="new-project">
      <NewProjectDialog />
    </WhenOpen>
  )
}

function Workspaces() {
  const open = useUiStore((s) => s.workspaceManagerOpen)
  return (
    <WhenOpen open={open} close={() => useUiStore.getState().setWorkspaceManagerOpen(false)} where="workspaces">
      <WorkspaceManager />
    </WhenOpen>
  )
}

function Collaboration() {
  const open = useCollabStore((s) => s.panel !== null)
  return (
    <WhenOpen open={open} close={() => useCollabStore.getState().setPanel(null)} where="collaboration panel">
      <CollabPanel />
    </WhenOpen>
  )
}

/** Floating progress toast while the universal importer is working. */
function ImportProgressToast() {
  const progress = useUiStore((s) => s.importProgress)
  if (!progress) return null
  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0
  return (
    <div className="fixed right-4 bottom-4 z-50 w-72 rounded-xl border border-bord bg-panel p-3 shadow-xl">
      <div className="mb-1 flex items-center justify-between text-[11px]">
        <span className="font-semibold">
          Importing {progress.done + 1}/{progress.total}
        </span>
        <span className="text-muted">{pct}%</span>
      </div>
      <div className="mb-1.5 truncate text-[11px] text-muted">{progress.current}</div>
      <div className="h-1.5 overflow-hidden rounded-full bg-panel2">
        <div
          className="h-full rounded-full bg-accent transition-all"
          style={{ width: `${Math.max(pct, 4)}%` }}
        />
      </div>
    </div>
  )
}

/** Boot the collaboration layer once the workspace is visible. */
function useCollaboration() {
  const activeProjectId = useStore((s) => s.activeProjectId)

  useEffect(() => {
    yjsManager.start() // CRDT rooms + optional realtime attach (Phase 8)
    collabHub.start()
    presenceService.start()
    realtimeBoardSync.start()
    realtimeDocumentSync.start()
    // the project record itself travels between devices too (18.5) — before
    // this, everything a project contained could sync and the project could
    // still have no name anywhere but the browser that made it
    projectIdentitySync.start()
    notificationService.start()
    autoSnapshot.start()
    return () => {
      autoSnapshot.stop()
      notificationService.stop()
      projectIdentitySync.stop()
      realtimeDocumentSync.stop()
      realtimeBoardSync.stop()
      presenceService.stop()
      collabHub.stop()
      yjsManager.stop()
    }
  }, [])

  // every project the user opens has an owner (bootstraps pre-Phase-7 projects)
  useEffect(() => {
    membersService.ensureOwner(activeProjectId)
  }, [activeProjectId])
}

/**
 * The button in an invitation e-mail: `…/#invite=<token>`.
 *
 * ## Why the token is not thrown away on sight
 *
 * It used to be. The hash was cleared in the first line of the effect,
 * before the invitation had even been looked up — so every outcome short of
 * "accepted" left the recipient on a clean URL with nothing to retry, and
 * the only way back was the e-mail. Two of those outcomes are ordinary:
 *
 *  - **opened as a guest.** This runs inside the shell, and the shell is
 *    reachable without an account ("continue without signing in"). Accepting
 *    needs a session, so it refuses — and the token that would have worked a
 *    minute later, after signing in, was already gone.
 *  - **opened as the wrong address.** The refusal names the mailbox that was
 *    invited, which is advice you can only act on by signing in as it. The
 *    link has to survive that round trip.
 *
 * So the token is cleared when the invitation is SETTLED — accepted,
 * declined, or dead — and kept when the answer was about who is holding it.
 * Because it is kept, this re-runs when the account changes: signing in is
 * what the recipient was told to do, and it should be enough.
 */
function useInviteLink() {
  const { account } = useAccount()
  /** The `${who}:${token}` pair already offered, so one sign-in prompts once. */
  const offered = useRef('')

  useEffect(() => {
    const token = new URLSearchParams(location.hash.slice(1)).get('invite')
    if (!token) return
    const attempt = `${account?.email ?? ''}:${token}`
    if (offered.current === attempt) return
    offered.current = attempt

    /** Take the token out of the URL — only ever on a settled outcome. */
    const settle = () => {
      const hash = new URLSearchParams(location.hash.slice(1))
      hash.delete('invite')
      const rest = hash.toString()
      history.replaceState(
        null,
        '',
        location.pathname + location.search + (rest ? `#${rest}` : ''),
      )
    }

    void inviteService.findByToken(token).then((found) => {
      if (!found.found) {
        /**
         * Nothing was learned — the lookup never got an answer. That is not
         * an outcome, so the token stays in the URL: opening the link again
         * on a working connection is the whole fix, and clearing it would
         * send the recipient back to the e-mail for a fault that was ours.
         */
        if (found.error === null) {
          const [title, body] = notices().inviteUnchecked
          toast.warning(title, body)
          return
        }
        settle()
        toast.warning(notices().inviteClosed, found.error)
        return
      }
      const { invite } = found
      const words = notices().invite
      const role = roleWord(invite.role)
      void confirmDialog({
        title: words.title,
        body: words.body(invite.invitedByName, invite.email, role),
        confirmLabel: words.confirm,
      }).then(async (confirmed) => {
        // declining the prompt is an answer, and it settles the link: the
        // alternative is being asked again on every sign-in
        if (!confirmed) {
          settle()
          return
        }
        /**
         * 18.3 — the address is proved before anything is granted, and by
         * the server whenever there is one. A refusal names the mailbox that
         * was invited, because that is the only fact that lets somebody act
         * on it: sign in as that address, or ask the sender to invite the
         * one you actually use.
         */
        const outcome = await inviteService.accept(invite, token)
        if (outcome.ok) {
          settle()
          /**
           * Accepting is not arriving (18.5).
           *
           * This used to call `setActiveProject` and declare success — on a
           * browser that had never held the project, which meant the store
           * had nothing to make active, the call did nothing, and the toast
           * announced a completed join that left the recipient looking at
           * their dashboard. The membership was real; the project was not
           * there. Fetching it is the other half of accepting, so it happens
           * before anything is claimed.
           */
          const brought = await projectBootstrap.bootstrap(invite.projectId, invite.role)
          if (brought.ok) {
            useStore.getState().setActiveProject(invite.projectId)
            toast.success(words.accepted, `${words.joinedAs(role)}.`)
          } else {
            // the membership stands, and "Shared with me" can retry it — so
            // this reports the half that did not happen, not a failure
            toast.warning(words.joinedAs(role), words.notHereYet)
          }
          return
        }
        toast.warning(
          words.notYours,
          outcome.error ??
            (outcome.address
              ? words.sentTo(outcome.address)
              : words.notOpen),
        )
      })
    })
  }, [account?.email])
}

/**
 * A project link opened on a device that does not hold the project (18.5).
 *
 * `resolveNav` drops a `p=` it cannot find, on purpose: landing in someone
 * else's or a deleted project would be a worse answer than Home. But "cannot
 * find" was answered from the local store alone, so a link to a project
 * genuinely shared with you — the ordinary case for a link somebody sends —
 * landed on Home with nothing said. The membership existed, the server knew
 * it, and the URL was treated as a typo.
 *
 * The id is read during render rather than in the effect because
 * `useUrlHistory` rewrites the URL to the resolved nav on ITS mount effect,
 * which drops the very parameter this needs to read.
 */
function useSharedProjectLink() {
  const { account } = useAccount()
  const requested = useRef(parseNav(location.search).projectId ?? '')
  const attempted = useRef('')

  useEffect(() => {
    const token = requested.current
    if (!token || !account) return
    const attempt = `${account.email}:${token}`
    if (attempted.current === attempt) return
    attempted.current = attempt

    const known = useStore.getState().projects
    // `p=a` and `p=proj_a` address the same project
    const candidates = token.startsWith('proj_') ? [token] : [token, `proj_${token}`]
    if (candidates.some((id) => known[id] && !known[id].deletedAt)) return

    void (async () => {
      const shared = await projectBootstrap.resolveLink(candidates)
      if (!shared) return // not ours: Home, exactly as before
      const brought = await projectBootstrap.bootstrap(shared.projectId, shared.role)
      if (brought.ok) {
        useStore.getState().setActiveProject(shared.projectId)
        return
      }
      const [title, body] = notices().projectNotHere
      toast.warning(title, body)
    })()
  }, [account])
}

/** Global shortcuts that aren't tied to a specific pane. */
function useGlobalShortcuts() {
  const setShortcutsOpen = useUiStore((s) => s.setShortcutsOpen)
  useEffect(() => {
    let lastG = 0
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        setShortcutsOpen(true)
        return
      }
      // Tabs (Phase 11.3.3) — the binding itself lives in `tabShortcutFor`,
      // which is pure and therefore assertable without a keyboard.
      const command = tabShortcutFor(e)
      if (command) {
        const s = useStore.getState()
        const session = s.tabSessions[s.activeProjectId]
        if (!session) return
        const target =
          command === 'close' ? activeTab(session) : cycleTab(session, command === 'next' ? 1 : -1)
        if (target) {
          e.preventDefault()
          if (command === 'close') s.closeEntityTab(target)
          else s.activateEntityTab(target)
        }
        return
      }
      // "G G" chord opens Graph mode — ignored while typing / with modifiers
      const el = e.target as HTMLElement | null
      const typing =
        !!el &&
        (el.isContentEditable ||
          el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT')
      if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'g' || e.key === 'G')) {
        const now = Date.now()
        if (now - lastG < 500) {
          e.preventDefault()
          useStore.getState().setViewMode('graph')
          lastG = 0
        } else {
          lastG = now
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setShortcutsOpen])
}

/** The board, with its own ground while it is fetched, so nothing beside it moves. */
function BoardPane() {
  return (
    <Suspense fallback={<div className="min-w-0 flex-1 bg-bg" aria-busy="true" />}>
      <BoardCanvas />
    </Suspense>
  )
}

/** Graph mode fallback, reused by the single and split panes. */
function GraphPane() {
  return (
    <Suspense fallback={<div className="min-w-0 flex-1 bg-bg" aria-busy="true" />}>
      <GraphWorkspace />
    </Suspense>
  )
}

/**
 * The content a pane renders for a given section (or the graph view). This is
 * the former single-pane switch, now reusable so it can fill either the whole
 * area or the primary pane of a split.
 */
function SectionContent({ viewMode }: { viewMode: ViewMode }) {
  const t = useI18n()
  const projectId = useStore((s) => s.activeProjectId)
  // a view that fails is that view's failure (36.18): the sidebar and the top
  // bar stay, and opening another view — or another project — tries again
  return (
    <ErrorBoundary
      where={`view ${viewMode}`}
      resetKeys={[viewMode, projectId]}
      fallback={(error, reset) => (
        <CrashNotice
          title={t.crash.view}
          body={t.crash.viewBody}
          error={error}
          detailLabel={t.crash.detail}
          actions={[
            { label: t.crash.retry, run: reset },
            { label: t.crash.reload, run: () => window.location.reload() },
          ]}
        />
      )}
    >
      <SectionViews viewMode={viewMode} />
    </ErrorBoundary>
  )
}

function SectionViews({ viewMode }: { viewMode: ViewMode }) {
  const open = useOpenEntity()

  // Document section: editor · matching inspector. The inspector follows
  // whatever DocumentView actually mounts, so the two can never disagree —
  // docking the document inspector next to a spreadsheet is what made the
  // two views look stacked. Code files and spreadsheets are owned by their
  // own sections and never render here.
  const docWorkspace = viewMode === 'doc' && documentPaneFor(viewMode, open) === 'doc'

  // 37.14: inside each kind's editor, its colour is the accent — carried by a
  // `display: contents` box, so the layout is the one it was
  return (
    <>
      {viewMode === 'doc' && (
        <div className="contents" data-kind-accent="doc">
          <Suspense fallback={<div className="min-w-0 flex-1 bg-bg" />}>
            <DocumentSection inspector={docWorkspace} />
          </Suspense>
        </div>
      )}
      {viewMode === 'sheet' && (
        <div className="contents" data-kind-accent="sheet">
          <SheetModeWorkspace />
        </div>
      )}
      {viewMode === 'presentation' && (
        <div className="contents" data-kind-accent="present">
          <PresentationModeWorkspace />
        </div>
      )}
      {viewMode === 'code' && (
        <div className="contents" data-kind-accent="code">
          <CodeModeWorkspace />
        </div>
      )}
      {viewMode === 'photo' && <PhotoModeWorkspace />}
      {viewMode === 'comfy' && <ComfyModeWorkspace />}
      {viewMode === 'storage' && <StorageModeWorkspace />}
      {viewMode === 'creative' && (
        <Suspense
          fallback={
            <div className="flex min-w-0 flex-1 items-center justify-center bg-bg text-xs text-muted" />
          }
        >
          <CreativeShell />
        </Suspense>
      )}
      {viewMode === 'graph' && <GraphPane />}
      {viewMode === 'board' && (
        <>
          <BoardPane />
          <Inspector />
        </>
      )}
    </>
  )
}

/** The project surface: sidebar, top bar and the editor panes. */
function ProjectSurface() {
  const viewMode = useStore((s) => s.viewMode)
  const projectName = useStore((s) => (s.activeProjectId ? s.projects[s.activeProjectId]?.name : ''))
  const split = useWorkspaceLayoutStore((s) => s.split)
  const direction = useWorkspaceLayoutStore((s) => s.direction)
  const ratio = useWorkspaceLayoutStore((s) => s.ratio)
  const secondaryContent = useWorkspaceLayoutStore((s) => s.secondaryContent)
  const setRatio = useWorkspaceLayoutStore((s) => s.setRatio)
  const closeSplit = useWorkspaceLayoutStore((s) => s.closeSplit)

  // before the click that wants it, and after what this screen asked for (45.3)
  useEffect(() => {
    const timer = setTimeout(() => void loadBoard().catch(() => {}), 300)
    return () => clearTimeout(timer)
  }, [])

  // A window that stops being wide enough closes the split rather than
  // rendering two unusable panes. It is closed in the STORE, not just hidden:
  // `currentNav` serialises `split` into the URL, so a layout the shell is not
  // showing must not survive in a link (12.2).
  const tier = useViewportTier()
  const fitsSplit = splitAvailable(tier)
  useEffect(() => {
    if (!fitsSplit && split) closeSplit()
  }, [fitsSplit, split, closeSplit])

  // Presentation, Photo and ComfyUI are full-page sections that do not split.
  const showSplit =
    split &&
    fitsSplit &&
    viewMode !== 'presentation' &&
    viewMode !== 'photo' &&
    viewMode !== 'comfy' &&
    // Remote storage is the project as a whole, with its own navigation (39.2)
    viewMode !== 'storage' &&
    // a creative environment owns its whole area: a tool rail, a canvas, its
    // panels and a status bar do not fit into half of one
    viewMode !== 'creative'

  return (
    // `relative` so the sidebar can leave the flow below the Compact tier and
    // overlay the surface instead of being squeezed out of it (12.2).
    //
    // `overflow-x-clip` because a drawer arrives by sliding in from its edge,
    // and for the length of that slide it sits outside its container — where
    // it extends the document's scrollable width and the page can be dragged
    // sideways, which is the exact thing this phase exists to remove. `clip`
    // rather than `hidden`: it does not create a scroll container, so nothing
    // inside starts scrolling for having been told not to overflow (12.5).
    <div className="relative flex h-full overflow-x-clip">
      {/* Remote storage brings its own navigation, in the sidebar's place (39.2) */}
      {viewMode === 'storage' && capabilityAt('storage', tier) !== 'desktop-only' ? (
        <Suspense fallback={<div className="w-60 flex-none" />}>
          <StorageSidebar />
        </Suspense>
      ) : (
        <Sidebar />
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        {/* the project's open entities, above the section they open into */}
        <EntityTabStrip />
        <ReadOnlyBanner />
        {/* 23.5 — one short lesson about this surface, the first time it is
            opened. In the flow, so it covers nothing, and it never takes focus. */}
        <SurfaceTour mode={viewMode} />
        {/* the containing block for the inspector and collaboration drawers —
            clipped on the inline axis for the same reason as the surface above */}
        <div
          id="workspace-main"
          role="main"
          tabIndex={-1}
          className="relative flex min-h-0 flex-1 overflow-x-clip outline-none"
        >
          {/* the page's name, for whoever moves by headings: the breadcrumb shows it to the eye */}
          <h1 className="sr-only">{projectName}</h1>
          {showSplit ? (
            <div
              className={`flex min-h-0 min-w-0 flex-1 ${
                direction === 'vertical' ? 'flex-col' : 'flex-row'
              }`}
            >
              <div
                className="flex min-h-0 min-w-0 overflow-hidden"
                style={{ flex: `${ratio} 1 0%` }}
              >
                <SectionContent viewMode={viewMode} />
              </div>
              <SplitResizer direction={direction} ratio={ratio} onRatio={setRatio} />
              <div
                className="flex min-h-0 min-w-0 overflow-hidden"
                style={{ flex: `${1 - ratio} 1 0%` }}
              >
                {secondaryContent === 'graph' ? (
                  <GraphPane />
                ) : (
                  <>
                    <BoardPane />
                    <Inspector />
                  </>
                )}
              </div>
            </div>
          ) : (
            <SectionContent viewMode={viewMode} />
          )}
          <CallIsland />
          <Collaboration />
        </div>
      </div>
    </div>
  )
}

/**
 * The shell that outlives every surface.
 *
 * Collaboration, the global shortcuts and the URL binding are mounted HERE,
 * above the surface, and not inside one. `useUrlHistory` is the single writer
 * of browser history: put it inside a surface and it unmounts the moment you
 * leave that surface, so the dashboard would arrive by dropping the very
 * binding that puts it in the URL. `useCollaboration` follows the same rule
 * as `CallProvider` above it — a trip to the dashboard should not tear down
 * and re-attach the CRDT rooms of the project you were just in.
 *
 * The overlays sit here for the same reason: none of them belongs to a
 * surface, each is `fixed inset-0` so it does not need the surface's flex
 * container, and the command palette has to answer on the dashboard too.
 *
 * The surface switch below is the whole of `navSurface`'s effect on what you
 * see: the URL owns which one is showing (bare root = Home), and opening a
 * project is what leaves the dashboard again.
 */
/** The trash's 30 days (15.6), said rather than done quietly: how many went. */
function sweepTrash(): void {
  const removed = useStore.getState().purgeExpired()
  if (removed > 0) announce(messages[useStore.getState().locale].announcements.purgedOnOpen(removed))
}

function AppShell() {
  const surface = useStore((s) => s.navSurface)

  useCollaboration()
  useInviteLink()
  useSharedProjectLink()
  useGlobalShortcuts()
  useUrlHistory()
  // a generation that outlived a refresh is reattached here rather than in
  // the AI panel: it is already being paid for, and the panel may never open
  useAiJobRestore()
  // the viewport tier, published on :root for CSS and read by the shell. It
  // is mounted here for the same reason as the history binding: one writer,
  // above the surface switch, so it survives the trip to the dashboard.
  useTierAttribute()

  // tabs of this browser share one vault: a tab left open adopts what the
  // others save instead of writing its stale copy back over it (#751, #776)
  useEffect(() => {
    crossTabVault.start()
    return () => crossTabVault.stop()
  }, [])

  /**
   * The 30-day sweep (15.6). Nothing schedules a purge while the app is shut,
   * so it runs on open — which means a device left closed for two months takes
   * a batch out at once. It says how many rather than quietly shrinking.
   */
  useEffect(sweepTrash, [])
  // the drawings, for their tabs (37.23): Trace's documents are the Creative
  // Core's, and the store mirrors their titles from here, on every surface —
  // read just after the first load, which does not carry the Core's storage;
  // the project's decks keep in step with its room from the same place (44.2)
  useEffect(() => {
    let live = true
    let stop = () => {}
    void import('@/lib/boot/afterFirstLoad')
      .then(({ runAfterFirstLoad }) => {
        if (live) stop = runAfterFirstLoad((drawings, trashed) => {
          const first = !useStore.getState().drawingsKnown
          useStore.getState().setDrawings(drawings, trashed)
          // the 30 days of the drawings' trash, which was not read yet when the sweep ran
          if (first) sweepTrash()
        })
      })
      // not read, the drawings' tabs keep their placeholder name and none is taken for gone
      .catch(detached('afterFirstLoad'))
    return () => {
      live = false
      stop()
    }
  }, [])
  // the editor a document opens in, fetched while nothing else is asked for (40.14)
  useEffect(() => {
    const timer = setTimeout(() => loadDocuments().catch(() => {}), 4000)
    return () => clearTimeout(timer)
  }, [])
  // theme, contrast, density, UI scale and motion, published on :root by the
  // one writer that owns them (14.3) — including the live 'system' theme
  useAppearance()

  return (
    <>
      {/* Three surfaces since 31.3. Admin is a peer of the other two rather
          than a destination inside the dashboard, because the dashboard is a
          view of YOUR things and this is a view of other people's — see
          `AdminSurface`. It has no URL, so a refresh lands back on the
          dashboard and the way in is the profile menu. */}
      {surface === 'admin' ? (
        <Suspense fallback={null}>
          <AdminPanes />
        </Suspense>
      ) : surface === 'dashboard' ? (
        <Dashboard />
      ) : (
        <ProjectSurface />
      )}
      {/* settings covers the surface it was opened from, so it mounts beside
          the switch rather than inside either branch (14.1) */}
      {/* 23.8 — the record travels with the account, the session is counted
          once, and a returning user lands where they asked to. Renders
          nothing; it is mounted here so it outlives the surface switch. */}
      <OnboardingBoot />
      {OcsFollower && (
        <Suspense fallback={null}>
          <OcsFollower />
        </Suspense>
      )}
      {/* phase 42 — the first-run path and the guide centre; a separate chunk
          that is only fetched once something asks for it */}
      <GuideLayer />
      <Dialogs />
      <CommandPalette />

      <ImportProgressToast />
      <Suspense fallback={null}>
        <VaultSafety />
      </Suspense>
    </>
  )
}

function Gate() {
  const { account, loginSkipped, skipLogin } = useAccount()
  const open = !!account || loginSkipped
  const phase = useAuthHandoff(open)
  // whatever is pressed and goes away gives focus to what comes next, on every surface
  useEffect(() => {
    let stop: (() => void) | undefined
    let live = true
    void import('@/lib/ui/pressedFocus')
      .then((m) => {
        if (live) stop = m.keepPressedFocus()
      })
      .catch(detached('pressedFocus'))
    return () => {
      live = false
      stop?.()
    }
  }, [])
  const wasGated = useRef(!open)
  /**
   * Which signed-out surface is showing (23.1).
   *
   * The default is the portal, because the default visitor has never seen
   * Lattice. An arrival that carries an invitation or a deep link is not that
   * visitor and goes straight to sign-in — `entrySurface` is where that rule
   * lives, and it is asserted there rather than inlined here.
   */
  const [entry, setEntry] = useState<EntrySurface>(entrySurface)

  // Landing: signing in lands on Home, not on whatever project the URL
  // still remembers from last time. This runs AFTER useUrlHistory's restore
  // (child effects fire before the parent's), so it is the last word on the
  // surface — and the URL follows it to the bare root. Only a real
  // transition through the login screen triggers it: someone who is already
  // signed in and opens a deep link keeps their link.
  useEffect(() => {
    if (wasGated.current && open) useStore.getState().openDashboard()
    wasGated.current = !open
  }, [open])

  // the static landing page stays up until its live self replaces it (`Portal`);
  // anything else that shows here has to take it away
  useLayoutEffect(() => {
    if (open || entry === 'sign-in') dropPrerender()
  }, [open, entry])

  // the Windows program opened this browser to sign its user in (47.2)
  const [forProgram] = useState(() => !__DESKTOP__ && /[#&]program=/.test(location.hash))
  if (forProgram) {
    return (
      <Suspense fallback={null}>
        <ProgramSignIn />
      </Suspense>
    )
  }

  const gate =
    entry === 'sign-in' ? (
      <LoginScreen onBack={__DESKTOP__ ? undefined : () => setEntry('portal')} />
    ) : (
      <Suspense fallback={null}>
        <Portal onSignIn={() => setEntry('sign-in')} onGuest={skipLogin} />
      </Suspense>
    )

  if (!open) return gate
  // The call provider sits ABOVE the shell: switching section, toggling
  // Split or opening the Graph re-renders the panes, but never remounts the
  // LiveKit room, so a call survives navigation.
  return (
    <>
      {/* while the cover is opaque the login card is still the thing
          underneath — the swap happens behind it, never in front */}
      {phase === 'cover' ? (
        gate
      ) : (
        <CallProvider>
          <AppShell />
        </CallProvider>
      )}
      <AuthHandoff phase={phase} />
    </>
  )
}

export default function App() {
  return (
    <AccountProvider>
      <Gate />
      {/* 24.1 — mounted once: the dashboard, the project switcher and the
          command palette all offer "New project", and one dialog is what
          makes them the same action rather than three */}
      <NewProject />
      {/* 24.7 — reachable from the switcher, and from inside a project's own
          switcher later: a workspace should not need a project to be managed */}
      <Workspaces />
      <ProjectDragLayer />
      <DialogHost />
      {ProgramCards && (
        <Suspense fallback={null}>
          <ProgramCards />
        </Suspense>
      )}
      {DiskFollower && (
        <Suspense fallback={null}>
          <DiskFollower />
        </Suspense>
      )}
      <Toaster />
      <LiveRegion />
      <StatusAnnouncer />
    </AccountProvider>
  )
}
