import { findFolder } from '@/lib/dashboard/projectFolders'
import { useEffect, useRef } from 'react'
import { notTrashed } from '@/lib/entities/entityLabel'
import { useStore } from '@/store/useStore'
import { APP_PATH } from './landing'
import { useWorkspaceLayoutStore } from '@/store/workspaceLayoutStore'
import { activeTab, EMPTY_SESSION } from '@/lib/tabs/tabSession'
import {
  environmentEntity,
  navKey,
  parseNav,
  resolveNav,
  serializeNav,
  type NavSnapshot,
  type NavState,
  type ResolvedNavigation,
} from './navUrl'
import { creativeModes } from '@/lib/creative/core/modeRegistry'
import { isCreativeDocumentId } from '@/lib/creative/core/ids'
import { isCreativeTabKind, summaryTabKind } from '@/lib/tabs/drawingKind'

/**
 * useUrlHistory — binds the app's navigable state to the browser History API
 * (issue #10). Mounted once inside the workspace.
 *
 *   store change (surface/project/mode/board/entity) ──▶ history.pushState
 *   Back / Forward (popstate)                        ──▶ store.applyNav
 *   direct load / refresh                            ──▶ restore from the URL
 *
 * Surfaces (Phase 11.0): the bare root URL is the dashboard at Home, `?p=…` is
 * a project. An unknown project id lands on the dashboard rather than guessing
 * a project. The settings screen (14.1) rides over either surface as `s=…`,
 * so it is navigation too: opening it pushes an entry and Back closes it. The
 * dashboard's six destinations (13.1, built in 15.1) ride as `d=…`, so Back and
 * Forward walk them and a refresh on Trash stays on Trash.
 *
 * Loop-safety: an `applying` flag suppresses pushes while we are restoring
 * from the URL, and a `navKey` dedup means only genuine navigation (not the
 * stream of transient store writes from typing, dragging or selecting) ever
 * touches history. The `#invite=` hash flow is untouched — this only owns
 * the search string and always preserves the current hash.
 */

/**
 * The nav state implied by the current store — i.e. what the URL must say.
 * Exported because it *is* the serialisation half of the URL contract, and a
 * contract that only runs inside a mounted hook cannot be asserted.
 */
export function currentNav(): ResolvedNavigation {
  const s = useStore.getState()
  const settings = s.settingsSection ?? undefined
  /**
   * `!== 'project'` rather than `=== 'dashboard'`, because 31.3 added a
   * third shell surface the URL cannot express. The admin surface serialises
   * as the dashboard it was entered from and returns to: the alternative —
   * falling through to the project branch — would put `?p=…` in the address
   * bar for a surface that is not showing a project, and Back would then
   * open one.
   */
  if (s.navSurface !== 'project') {
    const nav: ResolvedNavigation = { surface: 'dashboard', destination: s.dashboardDestination }
    if (s.dashboardFolderId && nav.destination === 'home') nav.folderId = s.dashboardFolderId
    return settings ? { ...nav, settings } : nav
  }
  // The URL's entity is the ACTIVE TAB, read from the session rather than
  // from the six `active*Id` slots. Those are a projection of this same
  // fact (11.3.2), and the priority order this used to walk them in --
  // doc before code before sheet -- was an arbitrary tie-break for a tie
  // that can no longer happen.
  const entity: NavState['entity'] =
    activeTab(s.tabSessions[s.activeProjectId] ?? EMPTY_SESSION) ?? undefined
  return {
    surface: 'project',
    projectId: s.activeProjectId,
    mode: s.viewMode,
    creativeModeId:
      s.viewMode === 'creative' ? (s.activeCreativeModeId ?? undefined) : undefined,
    split: useWorkspaceLayoutStore.getState().split || undefined,
    boardId: s.activeBoardId,
    entity,
    settings,
  }
}

function snapshot(): NavSnapshot {
  const s = useStore.getState()
  const maps = {
    note: s.notes,
    doc: s.docs,
    code: s.codeDocs,
    sheet: s.sheetDocs,
    present: s.presentDocs,
    asset: s.assets,
  } as const
  return {
    hasProjectFolder: (id) => !!findFolder(id, s.workspaces),
    hasProject: (id) => !!s.projects[id] && notTrashed(s.projects[id]),
    // an environment is a destination only while it is registered AND its
    // availability predicate says yes — see `NavSnapshot`
    creativeModeAvailable: (id) => creativeModes.get(id)?.available().ok === true,
    boardBelongsTo: (bid, pid) =>
      s.boards[bid]?.projectId === pid && notTrashed(s.boards[bid]),
    firstBoardOf: (pid) =>
      s.boardOrder.find((b) => s.boards[b]?.projectId === pid && notTrashed(s.boards[b])),
    entityExists: (kind, id, pid) => {
      if (isCreativeTabKind(kind)) {
        // the drawings are read just after the first load (37.23): a link to
        // one is taken at its word until they are, and its tab closes if not —
        // its whole id, never the short one the URL writes. A Forge image
        // (28.1) is in the same mirror, as an image
        if (!s.drawingsKnown) return isCreativeDocumentId(id)
        const d = s.drawings[id]
        return d?.projectId === pid && summaryTabKind(d) === kind
      }
      const rec = (maps[kind] as Record<string, { projectId?: string; deletedAt?: number }>)[
        id
      ]
      // legacy entities may lack a projectId — accept them for the active one
      if (!rec || (rec.projectId !== pid && rec.projectId !== undefined)) return false
      // …but a link to something in the trash resolves to nothing, so the
      // caller lands somewhere sensible instead of reopening it (22.18)
      return notTrashed(rec)
    },
  }
}

function urlFor(nav: ResolvedNavigation): string {
  // the workspace is at the root, wherever it was opened from (`/it/` is the landing page's)
  return APP_PATH + serializeNav(nav) + location.hash
}

/**
 * An environment choosing the document it shows (37.23) — Trace entered with
 * no drawing open opens one, or one is picked from its empty state — is not a
 * place of its own: it replaces the entry instead of adding one, so Back from
 * the drawing goes to where Trace was entered from, not to a Trace with no
 * drawing that would only choose one again.
 */
export function settlesEnvironment(prev: ResolvedNavigation | null, next: ResolvedNavigation): boolean {
  if (!prev || prev.surface !== 'project' || next.surface !== 'project') return false
  if (prev.mode !== 'creative' || next.mode !== 'creative') return false
  if (prev.projectId !== next.projectId || !prev.creativeModeId || prev.creativeModeId !== next.creativeModeId) return false
  const kind = environmentEntity(prev.creativeModeId)
  return !!kind && prev.entity?.kind !== kind && next.entity?.kind === kind
}

export function useUrlHistory() {
  const applyingRef = useRef(false)
  const lastKeyRef = useRef<string | null>(null)
  const lastNavRef = useRef<ResolvedNavigation | null>(null)

  const restoreFromUrl = (replace: boolean) => {
    // the resolver answers for both surfaces: no/unknown `p` ⇒ dashboard,
    // a valid `p` ⇒ that project. Either way the store follows the URL.
    const nav = resolveNav(parseNav(location.search), snapshot())
    applyingRef.current = true
    useStore.getState().applyNav(nav)
    applyingRef.current = false
    lastKeyRef.current = navKey(nav)
    lastNavRef.current = nav
    const method = replace ? 'replaceState' : 'pushState'
    history[method](history.state, '', urlFor(nav))
  }

  // 1) initial load / refresh / direct link → restore (replace, no new entry)
  useEffect(() => {
    restoreFromUrl(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 2) genuine navigation → push a history entry (deduped by navKey).
  // Both the section/entity store and the layout (split) store can change the
  // navigable identity, so both are watched.
  useEffect(() => {
    const onChange = () => {
      if (applyingRef.current) return
      const nav = currentNav()
      const key = navKey(nav)
      if (key === lastKeyRef.current) return
      const settles = settlesEnvironment(lastNavRef.current, nav)
      lastKeyRef.current = key
      lastNavRef.current = nav
      history[settles ? 'replaceState' : 'pushState'](history.state, '', urlFor(nav))
    }
    const unsubStore = useStore.subscribe(onChange)
    const unsubLayout = useWorkspaceLayoutStore.subscribe(onChange)
    return () => {
      unsubStore()
      unsubLayout()
    }
  }, [])

  // 3) Back / Forward → apply the URL's state to the store
  useEffect(() => {
    const onPop = () => {
      const nav = resolveNav(parseNav(location.search), snapshot())
      applyingRef.current = true
      useStore.getState().applyNav(nav)
      applyingRef.current = false
      lastKeyRef.current = navKey(nav)
      lastNavRef.current = nav
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
}
