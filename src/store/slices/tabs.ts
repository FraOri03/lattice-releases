/** The open tabs, and the drawings opened in them. */
import type { ViewMode } from '@/types/model'
import {
  interruptedConversionState,
  isInterruptedConversion,
  livePages,
  thisDevice,
} from '@/lib/video/conversionOwner'
import {
  activeTab,
  closeTab,
  EMPTY_SESSION,
  pruneTabs,
  type EntityTab,
  type TabSession,
} from '@/lib/tabs/tabSession'
import { describeEntity } from '@/lib/entities/entityLabel'
import {
  ENTITY_ENVIRONMENT,
  ENTITY_MODE,
  environmentEntity,
  type NavSurface,
} from '@/lib/nav/navUrl'
import { isCreativeTabKind, summaryTabKind } from '@/lib/tabs/drawingKind'
import { useWorkspaceLayoutStore } from '../workspaceLayoutStore'
import { namesForNameless, pushRecent, sessionOf, withSession, withOpenTab, withClosedTab } from '../helpers'
import type { AppState, SetState, GetState } from '../appState'

export const tabsSlice = (set: SetState, get: GetState) => ({
  closeEntityTab: (tab) => {
    // a drawing taking its place is shown in its environment, which does not split
    const after = activeTab(closeTab(sessionOf(get(), get().activeProjectId), tab))
    if (after && ENTITY_ENVIRONMENT[after.kind]) useWorkspaceLayoutStore.getState().closeSplit()
    set((s) => {
      const patch = withClosedTab(s, s.activeProjectId, tab)
      // Focus moves to the neighbour, so the SECTION has to move with it:
      // closing a note while a code file takes its place otherwise leaves
      // the Document section rendering nothing, with `m=doc&e=code.…` in
      // the URL. Nothing to follow when the strip empties — in Trace,
      // that is Trace with no drawing open (37.23).
      const next = activeTab(patch.tabSessions[s.activeProjectId])
      if (!next) return patch
      const env = ENTITY_ENVIRONMENT[next.kind]
      return { ...patch, viewMode: ENTITY_MODE[next.kind], ...(env ? { activeCreativeModeId: env } : {}) }
    })
  },

  editTabs: (edit) => {
    const before = sessionOf(get(), get().activeProjectId)
    const after = edit(before)
    if (after === before) return
    // collapsing or closing a group can move the active tab; the section goes with it
    const next = after.activeKey !== before.activeKey ? activeTab(after) : null
    if (next && ENTITY_ENVIRONMENT[next.kind]) useWorkspaceLayoutStore.getState().closeSplit()
    set((s) => {
      const patch = withSession(s, s.activeProjectId, after)
      if (!next) return patch
      const env = ENTITY_ENVIRONMENT[next.kind]
      return { ...patch, viewMode: ENTITY_MODE[next.kind], ...(env ? { activeCreativeModeId: env } : {}) }
    })
  },

  /**
   * Sessions outlive the entities they point at: a file deleted in
   * another browser, or a vault restored from a different export, leaves
   * tabs referring to nothing. The strip already refuses to draw those,
   * but a ghost tab is still reachable by keyboard — "next tab" would
   * happily focus a note that no longer exists. Dropping them at load is
   * the fix at the source.
   */
  settleInterruptedVideoConversions: () =>
    set((s) => {
      const here = { device: thisDevice(), livePages: livePages() }
      let assets: typeof s.assets | null = null
      for (const [id, asset] of Object.entries(s.assets)) {
        if (!asset.videoConversion || !isInterruptedConversion(asset.videoConversion, here)) {
          continue
        }
        assets ??= { ...s.assets }
        assets[id] = { ...asset, videoConversion: interruptedConversionState() }
      }
      return assets ? { assets } : {}
    }),

  pruneTabSessions: () =>
    set((s) => {
      const exists = (tab: EntityTab) =>
        // the drawings are read after the store is (37.23): until they are,
        // a drawing's tab is not taken for gone — `setDrawings` prunes them
        (isCreativeTabKind(tab.kind) && !s.drawingsKnown) ||
        !!describeEntity(tab.kind, tab.id, {
          notes: s.notes,
          docs: s.docs,
          sheetDocs: s.sheetDocs,
          presentDocs: s.presentDocs,
          codeDocs: s.codeDocs,
          assets: s.assets,
          boards: s.boards,
          projects: s.projects,
          drawings: s.drawings,
        })
      const tabSessions: Record<string, TabSession> = {}
      let changed = false
      for (const [projectId, session] of Object.entries(s.tabSessions)) {
        const pruned = pruneTabs(session, exists)
        tabSessions[projectId] = pruned
        if (pruned !== session) changed = true
      }
      if (!changed) return {}
      return withSession(
        { tabSessions },
        s.activeProjectId,
        tabSessions[s.activeProjectId] ?? EMPTY_SESSION,
      )
    }),

  /**
   * A title used to be saved as it was typed, empty included: a file with no
   * name is a row with nothing to read, a tab 17 px wide and a button that
   * says nothing. The fields no longer save one, and what was saved is named.
   */
  nameNameless: () => set((s) => namesForNameless(s)),

  activateEntityTab: (tab) => {
    const env = ENTITY_ENVIRONMENT[tab.kind]
    // a drawing is shown in its environment (37.23), which does not split
    if (env) useWorkspaceLayoutStore.getState().closeSplit()
    set((s) => ({
      ...withOpenTab(s, s.activeProjectId, tab),
      viewMode: ENTITY_MODE[tab.kind],
      navSurface: 'project' as NavSurface,
      ...(env
        ? {
            activeCreativeModeId: env,
            lastCreativeTab: { ...s.lastCreativeTab, [`${s.activeProjectId}:${tab.kind}`]: tab.id },
          }
        : {}),
      // drawings are not among the recents yet: those are the store's own entities
      recents: isCreativeTabKind(tab.kind) ? s.recents : pushRecent(s.recents, { kind: tab.kind, id: tab.id }),
    }))
  },

  setDrawings: (drawings, trashedDrawings = {}) =>
    set((s) => {
      // a drawing deleted — here, or in another tab of this browser — takes its tab with it
      const tabSessions: Record<string, TabSession> = {}
      let changed = false
      for (const [projectId, session] of Object.entries(s.tabSessions)) {
        // a Forge image (28.1) is in the same mirror: its tab goes with it too
        const pruned = pruneTabs(session, (tab) => !isCreativeTabKind(tab.kind) || summaryTabKind(drawings[tab.id]) === tab.kind)
        tabSessions[projectId] = pruned
        if (pruned !== session) changed = true
      }
      return { drawings, trashedDrawings, drawingsKnown: true, ...(changed ? { tabSessions } : {}) }
    }),

  openCreativeDocument: (modeId, documentId, as) => {
    if (get().trashedDrawings[documentId]) return
    // an environment with more than one kind of document (Forge: images and,
    // 28.16.2, scenes) opens each as its own kind of tab
    const kind = as ?? summaryTabKind(get().drawings[documentId]) ?? environmentEntity(modeId)
    if (!kind || ENTITY_ENVIRONMENT[kind] !== modeId) return
    useWorkspaceLayoutStore.getState().closeSplit()
    set((s) => ({
      ...withOpenTab(s, s.activeProjectId, { kind, id: documentId }),
      viewMode: 'creative' as ViewMode,
      activeCreativeModeId: modeId,
      navSurface: 'project' as NavSurface,
      lastCreativeTab: { ...s.lastCreativeTab, [`${s.activeProjectId}:${kind}`]: documentId },
    }))
  },
}) satisfies Partial<AppState>
