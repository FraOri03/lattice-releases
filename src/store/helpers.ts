/** What the slices share: small rules about records, tabs, names and activity. */
import { ARROW_CLOSED } from '@/lib/board/flowChanges'
import type {
  Board,
  CardData,
  CardType,
  FolderCategory,
  NoteDoc,
  Project,
  RecentEntry,
  StarKind,
  Workspace,
} from '@/types/model'
import type { ActivityType } from '@/types/collab'
import { preferredLocale } from '@/lib/i18n/localePreference'
import { messages } from '@/lib/i18n/catalogs'
import { freeTitle } from '@/lib/entities/freeTitle'
import {
  activeTab,
  closeTab,
  EMPTY_SESSION,
  openTab,
  type EntityTab,
  type TabSession,
} from '@/lib/tabs/tabSession'
import { notTrashed } from '@/lib/entities/entityLabel'
import { refreshSectionChildren } from '@/lib/board/sections'
import type { DrawingSummary } from '@/lib/creative/modes/drawingIndex'
import { summaryTabKind, type CreativeTabKind } from '@/lib/tabs/drawingKind'
import { detached } from '@/lib/async/detached'
import { rewriteWikilinks } from '@/lib/markdown'
import { useStore } from './useStore'
import type { SessionPatch, AppState } from './appState'

export const CARD_DEFAULTS: Record<CardType, { w: number; h: number }> = {
  note: { w: 300, h: 240 },
  image: { w: 300, h: 220 },
  video: { w: 340, h: 240 },
  link: { w: 280, h: 96 },
  file: { w: 280, h: 150 },
  embed3d: { w: 320, h: 260 },
  asset: { w: 300, h: 220 },
  richdoc: { w: 320, h: 230 },
  code: { w: 360, h: 250 },
  sheet: { w: 380, h: 260 },
  presentation: { w: 360, h: 260 },
  section: { w: 640, h: 420 },
  webembed: { w: 460, h: 340 },
  photo: { w: 380, h: 300 },
  artboard: { w: 360, h: 280 },
}

/** Header height of a collapsed section. */
export const SECTION_COLLAPSED_H = 40

/** Offset of a duplicated card from its original, so the copy is visible. */
export const DUPLICATE_OFFSET = 24

/** Which state slice holds the items of each sidebar category. */
export const FOLDER_RECORD_KEY = {
  boards: 'boards',
  docs: 'docs',
  sheets: 'sheetDocs',
  presentations: 'presentDocs',
  code: 'codeDocs',
  notes: 'notes',
  assets: 'assets',
} as const satisfies Record<FolderCategory, keyof AppState>

export const DEFAULT_EDGE = {
  type: 'default' as const,
  markerEnd: { type: ARROW_CLOSED, width: 16, height: 16 },
}

/**
 * How many entries the recents log keeps (15.2).
 *
 * 11.2 capped it at 15, which is a sensible depth for a sidebar rail and far
 * too short for the Recents destination: a page that groups by day cannot fill
 * a second day out of fifteen entries, so "last week" would always look empty.
 * 200 is the prototype's number and roughly a fortnight of ordinary use.
 *
 * The log stays device-local and unsynced, and the page says so — it is a
 * machine-written record of what *this browser* opened, not a library.
 */
export const RECENTS_CAP = 200

/**
 * Who is performing an action, for the trash row that names them.
 *
 * Read straight from the stored account the way `currentIdentity` reads it,
 * rather than importing it: that module pulls in the whole collaboration graph
 * (Yjs included), and the store is imported by everything.
 */
export function currentActorName(): string | undefined {
  try {
    const raw = localStorage.getItem('lattice-account')
    if (!raw) return undefined
    const acc = JSON.parse(raw) as { name?: string }
    return acc?.name || undefined
  } catch {
    return undefined
  }
}

/**
 * Which card field points at each entity kind — the same predicates the delete
 * actions have always used, in one place so trashing and purging cannot start
 * disagreeing about what a card refers to.
 */
export const CARD_LINK: Record<
  Exclude<StarKind, 'project'>,
  (d: Record<string, unknown>, id: string) => boolean
> = {
  note: (d, id) => d.noteId === id,
  doc: (d, id) => d.docId === id,
  sheet: (d, id) => d.sheetId === id,
  present: (d, id) => d.presentId === id,
  code: (d, id) => d.codeId === id,
  asset: (d, id) => d.assetId === id,
  // a board is not placed on another board
  board: () => false,
}

/** Which store slice holds each trashable entity kind. */
export const TRASH_SLICE = {
  note: 'notes',
  doc: 'docs',
  sheet: 'sheetDocs',
  present: 'presentDocs',
  code: 'codeDocs',
  asset: 'assets',
  board: 'boards',
} as const satisfies Record<Exclude<StarKind, 'project'>, keyof AppState>

/**
 * Which store slice holds each starrable entity kind — the one place the seven
 * maps are named, so `toggleStarred` does not restate the mapping that
 * `describeEntity` already encodes on the read side.
 */
export const STAR_SLICE = {
  note: 'notes',
  doc: 'docs',
  sheet: 'sheetDocs',
  present: 'presentDocs',
  code: 'codeDocs',
  asset: 'assets',
  board: 'boards',
} as const satisfies Record<Exclude<StarKind, 'project'>, keyof AppState>

/** What a new file is called: its kind's word in the reader's language, numbered while the project has one by that name. */
export function untitled(s: AppState, kind: Exclude<keyof typeof messages.en.untitled, 'board' | 'section' | 'mainBoard' | 'file' | 'project'>): string {
  const base = messages[s.locale].untitled[kind]
  const own = Object.values(s[STAR_SLICE[kind]]).filter((e) => e.projectId === s.activeProjectId && notTrashed(e))
  return freeTitle(base, (n) => (kind === 'code' ? `${base}-${n}` : `${base} ${n}`), own.map((e) => ('title' in e ? e.title : '')))
}

/** The records with a blank name, named after their kind. An empty patch when there are none. */
export function namesForNameless(s: AppState): Partial<AppState> {
  const words = messages[s.locale].untitled
  const named = <T extends object>(records: Record<string, T>, field: keyof T, word: (r: T) => string) => {
    const blank = Object.entries(records).filter(([, r]) => !String(r[field] ?? '').trim())
    return blank.length ? { ...records, ...Object.fromEntries(blank.map(([id, r]) => [id, { ...r, [field]: word(r) }])) } : null
  }
  const patch = {
    notes: named(s.notes, 'title', () => words.note),
    docs: named(s.docs, 'title', () => words.doc),
    sheetDocs: named(s.sheetDocs, 'title', () => words.sheet),
    presentDocs: named(s.presentDocs, 'title', () => words.present),
    codeDocs: named(s.codeDocs, 'title', () => words.code),
    assets: named(s.assets, 'name', (a) => a.originalName || words.file),
    boards: named(s.boards, 'name', () => words.board),
    projects: named(s.projects, 'name', () => words.project),
  }
  return Object.fromEntries(Object.entries(patch).filter(([, records]) => records)) as Partial<AppState>
}

/** A new board's name: numbered, and never a number the project already has. */
export function boardName(s: AppState): string {
  const own = Object.values(s.boards).filter((b) => b.projectId === s.activeProjectId && notTrashed(b))
  const first = `Board ${own.length + 1}`
  return freeTitle(first, (n) => `Board ${own.length + n}`, own.map((b) => b.name))
}

export function pushRecent(recents: RecentEntry[], entry: Omit<RecentEntry, 'at'>): RecentEntry[] {
  const next = [
    { ...entry, at: Date.now() },
    ...recents.filter((r) => !(r.kind === entry.kind && r.id === entry.id)),
  ]
  return next.slice(0, RECENTS_CAP)
}

export function dropRecent(recents: RecentEntry[], kind: RecentEntry['kind'], id: string) {
  return recents.filter((r) => !(r.kind === kind && r.id === id))
}

/** A project's most recently changed drawing (37.23), if it has any. */
export function latestDrawing(drawings: Record<string, DrawingSummary>, projectId: string, kind: CreativeTabKind = 'drawing'): string | undefined {
  let best: [string, DrawingSummary] | undefined
  for (const entry of Object.entries(drawings)) {
    if (summaryTabKind(entry[1]) !== kind) continue
    if (entry[1].projectId === projectId && (!best || entry[1].modifiedAt > best[1].modifiedAt)) best = entry
  }
  return best?.[0]
}

export function sessionOf(s: Pick<AppState, 'tabSessions'>, projectId: string): TabSession {
  return s.tabSessions[projectId] ?? EMPTY_SESSION
}

export function withSession(
  s: Pick<AppState, 'tabSessions'>,
  projectId: string,
  session: TabSession,
): SessionPatch {
  // Just the session. Until 11.3.5 this also had to spread the six derived
  // slots into the patch; now that they are read rather than stored, keeping
  // them in step is not a thing anyone has to remember to do.
  return { tabSessions: { ...s.tabSessions, [projectId]: session } }
}

export function withOpenTab(
  s: Pick<AppState, 'tabSessions'>,
  projectId: string,
  tab: EntityTab,
): SessionPatch {
  return withSession(s, projectId, openTab(sessionOf(s, projectId), tab))
}

export function withClosedTab(
  s: Pick<AppState, 'tabSessions'>,
  projectId: string,
  tab: EntityTab,
): SessionPatch {
  return withSession(s, projectId, closeTab(sessionOf(s, projectId), tab))
}

/**
 * The `closeDoc` / `closeSheet` / … family: they take no id because they mean
 * "close what this section has open". With tabs that is the active tab, and
 * only when it is really that kind — closing a section while another kind is
 * focused must not close someone else's tab.
 */
export function closeActiveOfKind(
  s: Pick<AppState, 'tabSessions' | 'activeProjectId'>,
  kind: EntityTab['kind'],
): SessionPatch | Record<string, never> {
  const tab = activeTab(sessionOf(s, s.activeProjectId))
  if (tab?.kind !== kind) return {}
  return withClosedTab(s, s.activeProjectId, tab)
}

export function patchBoard(
  state: AppState,
  boardId: string,
  patch: Partial<Board>,
): Pick<AppState, 'boards'> {
  const board = state.boards[boardId]
  return { boards: { ...state.boards, [boardId]: { ...board, ...patch } } }
}

/** Remove every card (on every board) whose data matches the predicate. */
export function stripCards(
  boards: Record<string, Board>,
  matches: (data: CardData) => boolean,
): Record<string, Board> {
  return Object.fromEntries(
    Object.entries(boards).map(([bid, b]) => {
      const gone = new Set(b.nodes.filter((n) => matches(n.data)).map((n) => n.id))
      if (!gone.size) return [bid, b]
      return [
        bid,
        {
          ...b,
          nodes: refreshSectionChildren(b.nodes.filter((n) => !gone.has(n.id))),
          edges: b.edges.filter((e) => !gone.has(e.source) && !gone.has(e.target)),
        },
      ]
    }),
  )
}

/**
 * Write to a project's activity log, without ever being able to break the
 * action that wrote it.
 *
 * The import has to stay dynamic: `ActivityLogService` reaches `collab/hub`,
 * which imports this module back, and a static edge would close the cycle at
 * evaluation time. A cycle broken by `import()` is still a cycle, though —
 * resolve it while this module is mid-initialisation and the namespace comes
 * back with `activityLog` not yet assigned, which produced an *unhandled*
 * rejection: a background note about something that had already succeeded,
 * failing loudly and somewhere else entirely.
 *
 * So the write is guarded and its failure is reported rather than thrown. It
 * is a log entry; the project it describes is already created either way.
 */
export function logActivity(
  projectId: string,
  type: ActivityType,
  message: string,
  entityId?: string,
): void {
  void import('@/lib/collab/ActivityLogService')
    .then((mod) => mod.activityLog?.log(projectId, type, message, entityId))
    .catch((err) => console.error('activity log unavailable', err))
}

/**
 * Tell the collaboration layer that a body was saved: other sessions
 * refresh their open editors, and the activity log records the edit
 * (deduped). Dynamic imports keep the store free of static dependencies
 * on the collab layer (which itself imports this store).
 */
export function announceEdit(
  kind: 'doc' | 'code' | 'sheet' | 'present',
  id: string,
  message: string,
) {
  void import('@/lib/collab/RealtimeDocumentSync').then(({ realtimeDocumentSync }) =>
    realtimeDocumentSync.announceSave(id, kind),
  ).catch(detached('RealtimeDocumentSync'))
  logActivity(useStore.getState().activeProjectId, `${kind}.edited`, message, id)
  // 10-minute auto snapshots for actively edited targets (Phase 8)
  void import('@/lib/collab/AutoSnapshot').then(({ autoSnapshot }) =>
    autoSnapshot.markDirty(kind, id),
  ).catch(detached('AutoSnapshot'))
}

/** Current account id straight from storage (no collab-layer import cycle). */
export function accountIdFromStorage(): string {
  try {
    const raw = localStorage.getItem('lattice-account')
    return raw ? ((JSON.parse(raw) as { id?: string }).id ?? 'local') : 'local'
  } catch {
    return 'local'
  }
}

/**
 * Links follow a rename (#762).
 *
 * A wikilink is a title, so renaming a document left every `[[old title]]`
 * pointing at nothing, and following one created an empty note under the
 * old name. Titles are edited a keystroke at a time, so the rename is
 * settled first — from the title before the first keystroke to the one
 * after the last — and the notes of the project are then rewritten once.
 *
 * Skipped when the old title still names something else: the links were
 * already ambiguous, and rewriting them would move links that meant the
 * other thing.
 */
export const RENAME_SETTLE_MS = 900

export const pendingRenames = new Map<
  string,
  { from: string; to: string; projectId?: string; timer: ReturnType<typeof setTimeout> }
>()

export function followRename(
  entity: { kind: string; id: string; projectId?: string },
  before: string,
  after: string,
): void {
  if (typeof after !== 'string' || before === after) return
  const key = `${entity.kind}:${entity.id}`
  const pending = pendingRenames.get(key)
  if (pending) clearTimeout(pending.timer)
  const from = pending?.from ?? before
  const timer = setTimeout(() => {
    pendingRenames.delete(key)
    const to = after.trim()
    if (!from.trim() || !to || from.trim().toLowerCase() === to.toLowerCase()) return
    const s = useStore.getState()
    const wanted = from.trim().toLowerCase()
    const sameProject = (e: { projectId?: string }) => e.projectId === entity.projectId
    const others = [
      ...Object.values(s.notes).map((e) => ({ ...e, k: 'note' })),
      ...Object.values(s.docs).map((e) => ({ ...e, k: 'doc' })),
      ...Object.values(s.codeDocs).map((e) => ({ ...e, k: 'code' })),
      ...Object.values(s.sheetDocs).map((e) => ({ ...e, k: 'sheet' })),
      ...Object.values(s.presentDocs).map((e) => ({ ...e, k: 'present' })),
    ]
    const stillNamed = others.some(
      (e) =>
        !(e.k === entity.kind && e.id === entity.id) &&
        sameProject(e) &&
        notTrashed(e) &&
        e.title.trim().toLowerCase() === wanted,
    )
    if (stillNamed) return
    const now = Date.now()
    let changed: Record<string, NoteDoc> | null = null
    for (const note of Object.values(s.notes)) {
      if (!sameProject(note) || !note.content.includes('[[')) continue
      const content = rewriteWikilinks(note.content, from, to)
      if (content === note.content) continue
      changed ??= { ...s.notes }
      changed[note.id] = { ...note, content, updatedAt: now }
    }
    if (changed) useStore.setState({ notes: changed })
  }, RENAME_SETTLE_MS)
  pendingRenames.set(key, { from, to: after, projectId: entity.projectId, timer })
}

export const PERSONAL_WORKSPACE_ID = 'ws_personal'

/**
 * The workspaces a vault file restores (#765).
 *
 * A v8 file carries them; each keeps only the projects the file also
 * carries, Personal is always there, and a project no workspace claims goes
 * to Personal — so a file can never restore a project nowhere. A file from
 * before v8 has none and restores everything into Personal, as it always did.
 */
export function importedWorkspaces(
  fromFile: Record<string, Workspace> | undefined,
  projects: Record<string, Project>,
): Record<string, Workspace> {
  const ids = Object.keys(projects)
  if (!fromFile || !Object.keys(fromFile).length) {
    return { [PERSONAL_WORKSPACE_ID]: makePersonalWorkspace(ids) }
  }
  const out: Record<string, Workspace> = {}
  for (const [id, ws] of Object.entries(fromFile)) {
    if (!ws || typeof ws !== 'object') continue
    out[id] = {
      ...ws,
      id,
      projectIds: (ws.projectIds ?? []).filter((p) => projects[p]),
      ...(ws.folders ? { folders: ws.folders.map((f) => ({ ...f, projectIds: f.projectIds.filter((p) => projects[p]) })) } : {}),
    }
  }
  if (!out[PERSONAL_WORKSPACE_ID]) out[PERSONAL_WORKSPACE_ID] = makePersonalWorkspace([])
  const claimed = new Set(Object.values(out).flatMap((w) => w.projectIds))
  const orphans = ids.filter((p) => !claimed.has(p))
  if (orphans.length) {
    const personal = out[PERSONAL_WORKSPACE_ID]
    out[PERSONAL_WORKSPACE_ID] = { ...personal, projectIds: [...personal.projectIds, ...orphans] }
  }
  return out
}

/** The personal workspace every vault starts with (undeletable). */
export function makePersonalWorkspace(projectIds: string[]): Workspace {
  const now = Date.now()
  return {
    id: PERSONAL_WORKSPACE_ID,
    name: 'Personal',
    icon: '🏠',
    color: 'blue',
    ownerId: accountIdFromStorage(),
    memberIds: [],
    projectIds,
    settings: {},
    archived: false,
    personal: true,
    createdAt: now,
    updatedAt: now,
  }
}

/**
 * Move a project's `updatedAt` forward, so the sync engine notices.
 *
 * ## Why trashing something has to touch its project
 *
 * `SyncEngine.projectDirtyAt` decides whether `project.json` is re-uploaded,
 * and it reads timestamps — `project.updatedAt` and the entities' own. A
 * soft delete used to write `deletedAt` and nothing else, so every clock the
 * engine consults still read the same as at the last push and the tombstone
 * simply never left the device. Drive kept the pre-delete snapshot, and the
 * next browser to pull it — a new machine, a new origin, or this one after a
 * purge — got the project back, alive, exactly as the user last saw it
 * before deleting it.
 *
 * A tombstone is a change to the record like any other. It has to be dated
 * like one, and the project that carries the record in its snapshot has to
 * be dated too, because the snapshot is what actually travels.
 *
 * Deliberately a no-op for a project that is itself trashed: restoring
 * something inside it must not quietly resurrect its container.
 */
export function touchProject(
  projects: Record<string, Project>,
  projectId: string | undefined,
  now: number,
): Record<string, Project> {
  if (!projectId) return projects
  const project = projects[projectId]
  if (!project || project.deletedAt) return projects
  return { ...projects, [projectId]: { ...project, updatedAt: now } }
}

/** Stamp every entity of a legacy (pre-projects) vault with a project id. */
export function stampProject<T extends { projectId?: string }>(
  record: Record<string, T>,
  projectId: string,
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(record).map(([id, e]) => [
      id,
      e.projectId ? e : { ...e, projectId },
    ]),
  )
}

/**
 * The `open*` actions refuse a record the trash is holding (22.18).
 *
 * Filtering the lists is not enough on its own: a URL, a wikilink, a
 * recents entry or a stale board card can all reach an id directly, and
 * opening one used to put it back into Recents and hand the user an
 * editable surface for something inside a thirty-day timer. This is the
 * last gate, so nothing that opens an entity has to remember the rule.
 */
export const opensFrom = <T extends { deletedAt?: number }>(
  map: Record<string, T>,
  id: string,
): boolean => {
  const rec = map[id]
  return !!rec && notTrashed(rec)
}

/**
 * The locale the seed vault is built in. Read once, here, rather than through
 * `useI18n`: the seed is written before there is a component to re-render, and
 * the words in a vault are the user's content afterwards -- switching language
 * later must not rewrite a note they may have edited (33.7).
 */
export const seedLocale = preferredLocale()
