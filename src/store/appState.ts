/** The shape of the store: what it holds, and everything it can be asked to do. */
import type { Connection, EdgeChange, NodeChange, XYPosition } from '@xyflow/react'
import type { JSONContent } from '@tiptap/core'
import type {
  AssetDoc,
  Board,
  BoardNode,
  BoardSection,
  CardData,
  CardType,
  CodeDocMeta,
  DocLastEdit,
  Folder,
  FolderCategory,
  SidebarSection,
  NoteDoc,
  PresentationDocMeta,
  Project,
  RecentEntry,
  StarKind,
  Locale,
  RichDocMeta,
  SpreadsheetDocMeta,
  Theme,
  VaultExport,
  ViewMode,
  WebEmbed,
  Workspace,
} from '@/types/model'
import type { EntityTab, TabSession } from '@/lib/tabs/tabSession'
import type { SpreadsheetBody } from '@/lib/sheet/sheetModel'
import type { GraphViewSettings } from '@/lib/graph/graphTypes'
import type { ResolvedNavigation, ShellSurface } from '@/lib/nav/navUrl'
import type { DrawingSummary } from '@/lib/creative/modes/drawingIndex'
import type { CreativeTabKind } from '@/lib/tabs/drawingKind'
import type { SettingsSection } from '@/lib/settings/sections'
import type { Destination } from '@/lib/dashboard/destinations'
import type { TrashItem, TrashKind } from '@/lib/dashboard/trash'
import type { Appearance } from '@/lib/theme/appearance'
import type { StoreApi } from 'zustand'

/** Sidebar file-type filter. */
export type SidebarFilter = 'all' | 'notes' | 'docs' | 'sheets' | 'code' | 'assets'

/** Storage shapes that predate the tab session, as `migrate` still finds them. */
export type PersistedBeforeTabs = Partial<AppState> & {
  codeTabs?: string[]
  activeNoteId?: string | null
  activeDocId?: string | null
  activeCodeId?: string | null
  activeSheetId?: string | null
  activePresentId?: string | null
  activeAssetId?: string | null
}

/**
 * Tab-session patches (Phase 11.3.2).
 *
 * Every state change that opens or closes an entity goes through one of
 * these, so the six `active*Id` slots are only ever written as a projection
 * of the active tab — the point of the whole phase. Writing a slot directly
 * anywhere else re-creates the second source of truth these replace.
 */
export type SessionPatch = { tabSessions: Record<string, TabSession> }

export interface AppState {
  /** workspaces — the layer above projects (Phase 8) */
  workspaces: Record<string, Workspace>
  activeWorkspaceId: string
  projects: Record<string, Project>
  activeProjectId: string
  /** recently active project ids, newest first */
  recentProjectIds: string[]
  boards: Record<string, Board>
  boardOrder: string[]
  activeBoardId: string
  notes: Record<string, NoteDoc>
  assets: Record<string, AssetDoc>
  /** Rich document METADATA only — bodies are lazy-loaded from storage. */
  docs: Record<string, RichDocMeta>
  /** Code document METADATA only — source text is lazy-loaded from storage. */
  codeDocs: Record<string, CodeDocMeta>
  /** Spreadsheet METADATA only — workbook bodies are lazy-loaded from storage. */
  sheetDocs: Record<string, SpreadsheetDocMeta>
  /** Presentation METADATA only — deck bodies are lazy-loaded from storage. */
  presentDocs: Record<string, PresentationDocMeta>
  /**
   * The drawings this browser holds (37.23) — Trace's documents, mirrored
   * from the Creative Core that keeps them (`lib/creative/core/drawingIndex`),
   * so a drawing's tab is named and a drawing that is gone loses its tab, as
   * any entity's does. Read again on every load, never persisted.
   */
  drawings: Record<string, DrawingSummary>
  /** Those in the trash, apart from `drawings`: whatever names, lists or opens a drawing reads the others. */
  trashedDrawings: Record<string, DrawingSummary>
  /** Whether `drawings` has been read: until it has, no drawing's tab is taken for gone. */
  drawingsKnown: boolean
  /**
   * The document each environment last showed, per project (37.23), keyed
   * `projectId:kind`: entering it again shows that one while its tab is open,
   * as a section shows what it had open. Not persisted: after a reload the
   * URL says what is open.
   */
  lastCreativeTab: Record<string, string>
  /**
   * Open entities per project, with one active tab (Phase 11.3).
   *
   * The single source of truth for what is open. There is no `activeNoteId`
   * or `activeDocId` beside it any more (11.3.5): a projection kept in state
   * is a second source of truth waiting for one `set()` to diverge, so what
   * is open is READ from here — `useOpenId` / `useOpenEntity` in
   * [`lib/tabs/openEntity`](../lib/tabs/openEntity.ts).
   */
  tabSessions: Record<string, TabSession>
  /** recently opened entities, newest first */
  recents: RecentEntry[]
  viewMode: ViewMode
  /**
   * Which creative environment is showing while `viewMode` is `creative`
   * (phase 25).
   *
   * A separate field rather than four `ViewMode` values, and a plain string
   * rather than a union, because the mode registry owns the list — see the
   * comment on `ViewMode` in `src/types/model.ts`. It is a slot in the same
   * sense the `active*Id` slots are, with the same warning attached: it says
   * which environment was last chosen, not which surface is on screen. The
   * surface is `viewMode === 'creative'` and nothing else.
   */
  activeCreativeModeId: string | null
  /**
   * Which shell surface is showing (Phase 11.0). Deliberately NOT persisted:
   * the URL is the source of truth for it, so a refresh inside a project
   * returns to that project while the bare root URL lands on the dashboard.
   */
  navSurface: ShellSurface
  /**
   * Which of the dashboard's six destinations is showing (Phase 13.1, built in
   * 15.1). Only meaningful while `navSurface` is 'dashboard'. Not persisted for
   * the same reason as `navSurface`: `d=…` owns it, which is what makes
   * "refresh keeps you on Trash" true without a special case.
   */
  dashboardDestination: Destination
  /** The project folder Home is showing, `f=…` in the URL; `null` shows the whole workspace. */
  dashboardFolderId: string | null
  /**
   * How dense the user wants their project lists (13.2 §3).
   *
   * Persisted like theme and locale, and shared by Home and every destination,
   * because it expresses a preference about the person rather than a fact about
   * a page. It governs the PROJECT SECTIONS only — the resume rail is always a
   * rail, the workspace chips are always chips, the stat tiles are always
   * tiles. A toggle that silently governs half a page is why the prototype's
   * reads as broken.
   */
  dashboardView: 'grid' | 'list'
  /**
   * The settings section showing over the current surface, or null when the
   * screen is shut (Phase 14.1). Like `navSurface` the URL owns it — `s=…`
   * rides alongside the surface params, so a deep link opens the exact panel
   * and closing settings leaves the surface underneath untouched.
   */
  settingsSection: SettingsSection | null
  /**
   * The RESOLVED theme — what the document wears and what every consumer
   * reads. `appearance.theme` is what the user asked for, and when that is
   * 'system' this field follows the OS live (14.3).
   */
  theme: Theme
  /** Appearance preferences (14.3): theme, contrast, density, size, motion. */
  appearance: Appearance
  locale: Locale
  search: string
  tagFilter: string | null
  sidebarFilter: SidebarFilter
  /** Graph View preferences, persisted per project (Phase 9.5). */
  graphSettings: Record<string, GraphViewSettings>
  /** user folders inside the sidebar categories, keyed by id */
  folders: Record<string, Folder>
  /** sidebar categories the user collapsed */
  collapsedCategories: SidebarSection[]

  setSearch: (s: string) => void
  setTagFilter: (t: string | null) => void
  setSidebarFilter: (f: SidebarFilter) => void
  setViewMode: (m: ViewMode) => void
  /** Enter a creative environment. Sets both halves, so they cannot disagree. */
  enterCreativeMode: (modeId: string) => void
  setTheme: (t: Theme) => void
  /** Change one appearance preference; the resolved theme follows. */
  setAppearance: (patch: Partial<Appearance>) => void
  setLocale: (l: Locale) => void
  /** Merge + clamp a project's graph settings (creates defaults on first use). */
  setGraphSettings: (projectId: string, patch: Partial<GraphViewSettings>) => void

  createFolder: (category: FolderCategory, name: string) => string
  renameFolder: (id: string, name: string) => void
  /**
   * Remove a folder. Its items are NEVER deleted: they lose the pointer and
   * reappear as unfiled, so a mis-click can only ever cost the grouping.
   */
  deleteFolder: (id: string) => void
  toggleFolderCollapsed: (id: string) => void
  toggleCategoryCollapsed: (category: SidebarSection) => void
  /** File an item into a folder, or out of every folder with null. */
  moveToFolder: (
    category: FolderCategory,
    itemId: string,
    folderId: string | null,
  ) => void

  createWorkspace: (partial?: Partial<Workspace>) => string
  updateWorkspace: (id: string, patch: Partial<Omit<Workspace, 'id'>>) => void
  /** Safe deletion: its projects move to the personal workspace. */
  deleteWorkspace: (id: string) => void
  setActiveWorkspace: (id: string) => void
  moveProjectToWorkspace: (projectId: string, workspaceId: string) => void
  /** A folder in the active workspace, or in the one of the project it is made for. */
  createProjectFolder: (name: string, projectId?: string) => string
  renameProjectFolder: (folderId: string, name: string) => void
  /** Its projects stay in the workspace. Returns what puts it back. */
  deleteProjectFolder: (folderId: string) => () => void
  /** `null` takes the project out of its folder. A folder of another workspace is refused. */
  moveProjectToFolder: (projectId: string, folderId: string | null) => void
  /**
   * Give every project a workspace: orphans join the personal one.
   * Membership is what the project lists filter on, so a project in no
   * workspace is invisible everywhere. See the definition for why that
   * happens and why this runs on hydration and after every pull.
   */
  adoptOrphanProjects: () => void

  /**
   * `opts.workspaceId` is where it lands (24.1). Without it a project could
   * only be created into the ACTIVE workspace and then moved, which writes
   * the record twice, logs a move nobody made, and is visible as a flicker
   * in whichever workspace happened to be open.
   */
  createProject: (partial?: Partial<Project>, opts?: { workspaceId?: string; folderId?: string | null }) => string
  updateProject: (id: string, patch: Partial<Omit<Project, 'id'>>) => void
  /**
   * Copy a project and its contents into the same workspace (24.3).
   *
   * **What "its contents" means is settled here, and it is the interesting
   * half of the feature.** Copied: boards, their cards and edges, folders,
   * notes, documents, sheets, presentations, code and assets — record *and*
   * body, because a document's text lives in IndexedDB rather than in this
   * store, and a copy that shares one is not a copy.
   *
   * **Not** copied: collaborators, the activity log, comments, versions and
   * the share link. A duplicate is a new object, and inheriting an ACL
   * silently is how a private copy becomes a shared one. Nor the star, the
   * archived flag or the trash stamp: those are states of the original.
   *
   * Async because the bodies come out of IndexedDB. Resolves to the new
   * project's id, or `null` when there was nothing to copy.
   */
  duplicateProject: (id: string) => Promise<string | null>
  /** Move to the trash — recoverable for 30 days (15.6). */
  deleteProject: (id: string) => void
  /** Remove for good. The trash calls this; nothing else should. */
  purgeProject: (id: string) => void
  setActiveProject: (id: string) => void
  /**
   * Restore navigable state from the URL / browser history (issue #10).
   * For the project surface: sets project, workspace, board, mode and the
   * single open entity in one transaction, without the side effects of the
   * open* helpers (no activity log, no mode remapping). For the dashboard
   * surface it only moves the shell Home — the active project and its open
   * entity are left untouched, so going back into it is free. Invalid ids are
   * expected to be resolved away by the caller (navUrl.resolveNav).
   */
  applyNav: (nav: ResolvedNavigation) => void
  /** Leave the project surface for the dashboard, at Home. */
  openDashboard: () => void
  /**
   * Enter the admin surface (31.3).
   *
   * Deliberately not a destination and not a `ViewMode`: the dashboard is a
   * view of YOUR things and the admin surface is a view of other people's,
   * and one frame for both is how an operator deletes a customer's project
   * believing it is their own.
   *
   * Nothing here checks whether the caller may — the profile menu renders
   * the entry only for an administrator, and the server re-checks every
   * request. A store that guarded this would be a third opinion about
   * authorisation, in the one place an attacker already controls.
   */
  openAdmin: () => void
  /** The one way out, back to the dashboard at Home. */
  leaveAdmin: () => void
  /**
   * Show a dashboard destination — from the lateral navigation, the palette or
   * a deep link. Moves the shell off a project if it is on one, which is what
   * makes "Trash" reachable from inside a project without a second action.
   */
  openDestination: (destination: Destination, folderId?: string) => void
  setDashboardView: (view: 'grid' | 'list') => void
  /**
   * Put something on the Starred shelf, or take it off (15.2).
   *
   * One action for all eight kinds, so the shelf can unstar a row without
   * knowing which map the row came from — and so starring a document and
   * starring a project stay the same gesture with the same meaning. Starring
   * does not touch `updatedAt`: pinning something is not editing it, and the
   * shelf would reorder itself under the user if it were.
   */
  toggleStarred: (kind: StarKind, id: string) => void
  /**
   * Put something in the trash (15.6). Recoverable for 30 days.
   *
   * The record is HIDDEN, not moved: `deletedAt` goes on the entity that is
   * already there, nothing is copied and `storage.deleteDocument` is not
   * called. Restore is therefore free, the bytes stay countable while they are
   * still occupied, and the Drive mirror is untouched until a purge runs — so
   * Lattice's trash and Drive's never empty one another.
   */
  moveToTrash: (kind: TrashKind, id: string) => void
  /** Take it back out. Its project may be gone; the page says so before you do. */
  restoreFromTrash: (kind: TrashKind, id: string) => void
  /** Remove one item for good — this is the destroy the delete actions do. */
  purgeFromTrash: (kind: TrashKind, id: string) => void
  /** Sweep everything past its 30 days. Returns how many went. */
  purgeExpired: (now?: number) => number
  /** Remove these from the trash for good, projects last. Returns how many went. */
  emptyTrash: (items: TrashItem[]) => number
  /** Show the settings screen over the current surface. */
  openSettings: (section?: SettingsSection) => void
  /** Close settings; the surface underneath was never left. */
  closeSettings: () => void

  setActiveBoard: (id: string) => void
  addBoard: () => string
  renameBoard: (id: string, name: string) => void
  /** Move to the trash — recoverable for 30 days (15.6). */
  deleteBoard: (id: string) => void
  /** Remove for good. The trash calls this; nothing else should. */
  purgeBoard: (id: string) => void

  onNodesChange: (changes: NodeChange<BoardNode>[]) => void
  onEdgesChange: (changes: EdgeChange[]) => void
  onConnect: (conn: Connection) => void

  addCard: (
    type: CardType,
    position: XYPosition,
    data?: Partial<CardData>,
    size?: { w: number; h: number },
  ) => string
  updateCardData: (id: string, patch: Partial<CardData>) => void
  resizeCard: (id: string, w: number, h: number) => void
  deleteCard: (id: string) => void
  /**
   * Copy a card in place. The copy points at the SAME entity (asset,
   * document, note, deck…), so inserting the same image twice never stores
   * its bytes twice; geometry, colour and card-local settings are
   * independent. Returns the new card id, or null when the source is gone.
   */
  duplicateCard: (id: string) => string | null
  /** Offset the given cards by (dx, dy) in flow space — keyboard arrow move. */
  nudgeCards: (ids: string[], dx: number, dy: number) => void
  /** Select exactly one card (or clear); keyboard focus drives this. */
  selectCard: (id: string | null) => void
  updateEdgeLabel: (id: string, label: string) => void
  deleteEdge: (id: string) => void

  addSection: (position: XYPosition, title?: string) => string
  updateSection: (id: string, patch: Partial<BoardSection>) => void
  toggleSectionCollapsed: (id: string) => void
  attachCardToSection: (cardId: string, sectionId: string) => void
  detachCardFromSection: (cardId: string) => void

  addWebEmbedCard: (
    rawUrl: string,
    position: XYPosition,
  ) => { cardId: string | null; reason?: string }
  updateWebEmbed: (cardId: string, patch: Partial<WebEmbed>) => void

  createNote: (partial?: Partial<NoteDoc>) => string
  updateNote: (id: string, patch: Partial<Omit<NoteDoc, 'id'>>) => void
  /** Move to the trash — recoverable for 30 days (15.6). */
  deleteNote: (id: string) => void
  /** Remove for good. The trash calls this; nothing else should. */
  purgeNote: (id: string) => void
  openNote: (id: string) => void
  openWikilink: (title: string) => void
  /**
   * Promote a note to a document: its markdown becomes a Tiptap body and
   * the note is consumed, so the same text never exists as both.
   *
   * One-way on purpose. A note is capture and a document is the
   * deliverable, so this is the direction real work travels; the reverse
   * would have to throw away tables, embeds and page setup to fit back
   * into markdown. Returns the new document's id, or null if the note is
   * already gone.
   */
  promoteNoteToDoc: (id: string) => Promise<string | null>

  addAsset: (asset: AssetDoc) => void
  renameAsset: (id: string, name: string) => void
  /** Patch asset fields (e.g. bundle dependency maps after a relink). */
  patchAsset: (id: string, patch: Partial<Omit<AssetDoc, 'id'>>) => void
  /** Move to the trash — recoverable for 30 days (15.6). */
  deleteAsset: (id: string) => void
  /** Remove for good. The trash calls this; nothing else should. */
  purgeAsset: (id: string) => void
  openAsset: (id: string) => void
  closeAsset: () => void

  createDoc: (partial?: Partial<RichDocMeta>) => string
  updateDocMeta: (id: string, patch: Partial<Omit<RichDocMeta, 'id' | 'type'>>) => void
  /**
   * Record (or clear) a document's Drive-readable companion — sync
   * bookkeeping, not a content edit, so unlike updateDocMeta this does
   * NOT bump updatedAt. Bumping it here would make the sync engine see
   * its own bookkeeping as new work and re-push every cycle.
   */
  setDocDriveExport: (id: string, driveExport: RichDocMeta['driveExport']) => void
  /**
   * Write a document body to storage and refresh its digested metadata.
   * `silent` skips the activity/announce hooks — used when persisting
   * remote CRDT changes that another user already authored.
   */
  /**
   * Write a document body. `silent` for a change that came from someone else;
   * `edit` for one made here (37.16), which it records as the document's last.
   */
  persistDocContent: (id: string, body: JSONContent, opts?: { silent?: boolean; edit?: Omit<DocLastEdit, 'at'> }) => void
  /** Move to the trash — recoverable for 30 days (15.6). */
  deleteDoc: (id: string) => void
  /** Remove for good. The trash calls this; nothing else should. */
  purgeDoc: (id: string) => void
  openDoc: (id: string) => void
  closeDoc: () => void

  createSheetDoc: (partial?: Partial<SpreadsheetDocMeta>) => string
  updateSheetMeta: (
    id: string,
    patch: Partial<Omit<SpreadsheetDocMeta, 'id' | 'type'>>,
  ) => void
  /** Write a workbook body to storage and refresh its digested metadata. */
  persistSheetBody: (id: string, body: SpreadsheetBody, opts?: { silent?: boolean }) => void
  /** Move to the trash — recoverable for 30 days (15.6). */
  deleteSheetDoc: (id: string) => void
  /** Remove for good. The trash calls this; nothing else should. */
  purgeSheetDoc: (id: string) => void
  openSheet: (id: string) => void
  closeSheet: () => void

  /** `body`: the deck to start from (an import, 43.12); a new empty deck otherwise */
  createPresentDoc: (partial?: Partial<PresentationDocMeta>, body?: import('@/lib/pitch/model').PitchBody) => string
  updatePresentMeta: (
    id: string,
    patch: Partial<Omit<PresentationDocMeta, 'id' | 'type'>>,
  ) => void
  /** Write a deck body to storage and refresh its digested metadata. */
  /** a Pitch deck (43.6) or a slide deck that has not been opened since */
  persistPresentBody: (id: string, body: import('@/lib/pitch/model').PitchBody) => void
  /** Move to the trash — recoverable for 30 days (15.6). */
  deletePresentDoc: (id: string) => void
  /** Remove for good. The trash calls this; nothing else should. */
  purgePresentDoc: (id: string) => void
  openPresent: (id: string) => void
  closePresent: () => void

  createCode: (partial?: Partial<CodeDocMeta>) => string
  updateCodeMeta: (id: string, patch: Partial<Omit<CodeDocMeta, 'id' | 'type'>>) => void
  /** Write code source to storage and refresh its digested metadata. */
  persistCodeContent: (id: string, content: string, opts?: { silent?: boolean }) => void
  /** Move to the trash — recoverable for 30 days (15.6). */
  deleteCode: (id: string) => void
  /** Remove for good. The trash calls this; nothing else should. */
  purgeCode: (id: string) => void
  openCode: (id: string) => void
  closeCode: () => void
  /** Close an open entity in the active project's session (Phase 11.3). */
  closeEntityTab: (tab: EntityTab) => void
  /**
   * Change the active project's tabs with one of `lib/tabs/tabGroups`' edits
   * (37.25) — a group made, moved, collapsed, closed; a tab moved. When the
   * edit moves the active tab, the section follows it, as closing a tab does;
   * renaming or recolouring a group never moves it.
   */
  editTabs: (edit: (session: TabSession) => TabSession) => void
  /** Drop tabs whose entity this browser no longer holds (Phase 11.3.4). */
  pruneTabSessions: () => void
  /** Give a name to every file and board that was left without one. */
  nameNameless: () => void
  /**
   * Turn a video conversion whose page load is gone into a failure with Retry
   * (#596). Runs on hydration; see `src/lib/video/conversionOwner.ts`.
   */
  settleInterruptedVideoConversions: () => void
  /** Focus an already-open entity without re-opening it. */
  activateEntityTab: (tab: EntityTab) => void
  /** The drawings as the Creative Core holds them now (37.23); the tab of one that is gone closes. */
  setDrawings: (drawings: Record<string, DrawingSummary>, trashed?: Record<string, DrawingSummary>) => void
  /**
   * Open a creative document in a tab of its own, in the environment it
   * belongs to (37.23) — a drawing in Trace. One that is open is focused.
   */
  /** Open a creative document's tab; `as` names its tab kind when the mirror does not know the document yet. */
  openCreativeDocument: (modeId: string, documentId: string, as?: CreativeTabKind) => void

  importVault: (data: VaultExport) => Promise<void>
}

/** What a slice is handed: the store's own `set` and `get`. */
export type SetState = StoreApi<AppState>['setState']
export type GetState = StoreApi<AppState>['getState']
