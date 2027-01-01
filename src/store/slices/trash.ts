/** The trash and the stars, which every kind of record shares. */
import type { Board, Project } from '@/types/model'
import type { EntityTab } from '@/lib/tabs/tabSession'
import { DEFAULT_DESTINATION } from '@/lib/dashboard/destinations'
import { collectTrash, isExpired } from '@/lib/dashboard/trash'
import { isCreativeTabKind } from '@/lib/tabs/drawingKind'
import { detached } from '@/lib/async/detached'
import {
  currentActorName,
  CARD_LINK,
  TRASH_SLICE,
  STAR_SLICE,
  dropRecent,
  withClosedTab,
  stripCards,
  touchProject,
} from '../helpers'
import type { AppState, SetState, GetState } from '../appState'

/** The creative files' trash is on the Core's envelopes, not on a record here; the mirror follows it, and with it the tabs. */
const inDrawingTrash = (work: (m: typeof import('@/lib/creative/modes/drawingTrash')) => Promise<void>) =>
  void import('@/lib/boot/afterFirstLoad').then((m) => work(m.drawingTrash)).catch(detached('drawingTrash'))

export const trashSlice = (set: SetState, get: GetState) => ({
  /* Deleting stops being terminal (15.6): every delete affordance in the
     app now routes here, and the destroy lives on `purge*` for the trash
     to call. One change point rather than seventeen call sites, so no
     surface can be left hard-deleting by accident. */
  deleteNote: (id) => get().moveToTrash('note', id),
  deleteDoc: (id) => get().moveToTrash('doc', id),
  deleteSheetDoc: (id) => get().moveToTrash('sheet', id),
  deletePresentDoc: (id) => get().moveToTrash('present', id),
  deleteCode: (id) => get().moveToTrash('code', id),
  deleteAsset: (id) => get().moveToTrash('asset', id),
  deleteBoard: (id) => get().moveToTrash('board', id),
  deleteProject: (id) => get().moveToTrash('project', id),

  /* ---------------- trash (15.6) ---------------- */

  moveToTrash: (kind, id) => {
    const now = Date.now()
    /**
     * `updatedAt` moves with the tombstone. It is what makes the delete
     * a change the sync engine can see and Drive can hold — without it
     * the trash was a local-only opinion that the next pull overruled.
     * See `touchProject`.
     */
    const stamp = { deletedAt: now, deletedBy: currentActorName(), updatedAt: now }
    if (kind === 'project') {
      const s = get()
      const p = s.projects[id]
      if (!p || p.deletedAt) return
      // …and the transition carries its own moment, so a sync settles
      // "trashed" against "restored" rather than against a rename (22.17)
      set({
        projects: {
          ...s.projects,
          [id]: { ...p, ...stamp, lifecycleAt: { ...p.lifecycleAt, deletedAt: now } },
        },
      })
      // trashing the project you are standing in leaves the surface pointing
      // at something the user just removed; 13.1's landing rule for a
      // missing project is Home, so that is where this goes too
      if (s.activeProjectId === id && s.navSurface === 'project') {
        set({ navSurface: 'dashboard', dashboardDestination: DEFAULT_DESTINATION })
      }
      return
    }
    if (isCreativeTabKind(kind)) {
      inDrawingTrash((m) => m.moveDrawing(id, true, stamp.deletedBy))
      return set((s) => ({ projects: touchProject(s.projects, s.drawings[id]?.projectId, now) }))
    }
    set((s) => {
      const slice = TRASH_SLICE[kind]
      const map = s[slice] as Record<
        string,
        { deletedAt?: number; updatedAt?: number; projectId?: string }
      >
      const rec = map[id]
      if (!rec || rec.deletedAt) return {}
      /**
       * Boards and assets carry no `updatedAt` (a board has no
       * timestamps at all, an asset has `importedAt` and is immutable
       * after import), so one is not invented for them — the project
       * touch below is what carries their tombstone to Drive either way,
       * and the pull merges both kinds by presence rather than by date.
       */
      const tombstoned =
        rec.updatedAt === undefined
          ? { ...rec, deletedAt: now, deletedBy: stamp.deletedBy }
          : { ...rec, ...stamp }
      const next = { ...map, [id]: tombstoned }
      /**
       * Cards pointing at it go now, exactly as they did before soft
       * delete — and they do NOT come back on restore.
       *
       * The alternative was leaving them on the board pointing at a
       * hidden record, which is a dangling card the canvas has no state
       * for. So the boards stay consistent and the promise shrinks
       * honestly: the entity is recoverable, its placements are not. The
       * confirmation says so before you press.
       *
       * Read from `next` when the thing being trashed IS a board, or
       * this key overwrites the slice key above with the untombstoned
       * map — which is what it used to do, silently, for exactly one of
       * the eight kinds: deleting a board stripped its cards from every
       * canvas and never marked the board itself deleted, so it stayed
       * in the sidebar and never reached the trash.
       */
      const stripped = stripCards(
        slice === 'boards' ? (next as Record<string, Board>) : s.boards,
        (d) => CARD_LINK[kind](d, id),
      )
      /**
       * Trashing the board on screen moves the canvas to a board that is
       * still there (#763). Leaving `activeBoardId` alone kept the trashed
       * board's canvas, title and inspector up as if nothing had happened.
       */
      const boardSwitch: Partial<AppState> = {}
      if (kind === 'board' && s.activeBoardId === id) {
        const sibling = s.boardOrder.find(
          (b) =>
            b !== id &&
            stripped[b] &&
            !stripped[b].deletedAt &&
            stripped[b].projectId === (rec.projectId ?? s.activeProjectId),
        )
        if (sibling) boardSwitch.activeBoardId = sibling
      }
      return {
        ...boardSwitch,
        [slice]: next,
        projects: touchProject(s.projects, rec.projectId, now),
        // it stops being somewhere you can return to, so it leaves the tab
        // strip and the recents log — both of which resolve live records
        ...withClosedTab(s, s.activeProjectId, { kind, id } as EntityTab),
        recents: dropRecent(s.recents, kind, id),
        boards: stripped,
      } as Partial<AppState>
    })
  },

  restoreFromTrash: (kind, id) => {
    /**
     * Lifting a tombstone is a change too, and it has to outrank the
     * tombstone it lifts: both sides of a sync compare `updatedAt`, so a
     * restore that left the clock alone would lose to the copy on Drive
     * that still says deleted, and the item would come straight back out
     * of the trash on the next pull.
     */
    const now = Date.now()
    if (kind === 'project') {
      set((s) => {
        const p = s.projects[id]
        if (!p) return {}
        const { deletedAt: _at, deletedBy: _by, ...live } = p
        return {
          projects: {
            ...s.projects,
            [id]: {
              ...live,
              updatedAt: now,
              // a restore is a transition, and it has to outrank the
              // tombstone on its own terms, not on the record's (22.17)
              lifecycleAt: { ...p.lifecycleAt, deletedAt: now },
            } as Project,
          },
        }
      })
      return
    }
    if (isCreativeTabKind(kind)) {
      inDrawingTrash((m) => m.moveDrawing(id, false))
      return set((s) => ({ projects: touchProject(s.projects, s.trashedDrawings[id]?.projectId, now) }))
    }
    set((s) => {
      const slice = TRASH_SLICE[kind]
      const map = s[slice] as Record<
        string,
        { deletedAt?: number; deletedBy?: string; updatedAt?: number; projectId?: string }
      >
      const rec = map[id]
      if (!rec) return {}
      const { deletedAt: _at, deletedBy: _by, ...live } = rec
      return {
        [slice]: {
          ...map,
          [id]: rec.updatedAt === undefined ? live : { ...live, updatedAt: now },
        },
        projects: touchProject(s.projects, rec.projectId, now),
      } as Partial<AppState>
    })
  },

  /**
   * The destroy, which is exactly what the delete actions already did.
   *
   * Reusing them rather than reimplementing eight teardowns is the point:
   * each one knows its own consequences — stripping cards that referenced
   * it, releasing an object URL, removing the blob — and a second copy of
   * that knowledge is how a purge starts leaving something behind.
   */
  purgeFromTrash: (kind, id) => {
    const s = get()
    if (isCreativeTabKind(kind)) {
      inDrawingTrash((m) => m.purgeDrawing(id))
      // its cards show a picture of what is no longer there to open; until now they did
      return set({
        projects: touchProject(s.projects, s.trashedDrawings[id]?.projectId, Date.now()),
        boards: stripCards(s.boards, (d) => d.creativeDocumentId === id),
      })
    }
    switch (kind) {
      case 'project':
        return s.purgeProject(id)
      case 'note':
        return s.purgeNote(id)
      case 'doc':
        return s.purgeDoc(id)
      case 'sheet':
        return s.purgeSheetDoc(id)
      case 'present':
        return s.purgePresentDoc(id)
      case 'code':
        return s.purgeCode(id)
      case 'asset':
        return s.purgeAsset(id)
      case 'board':
        return s.purgeBoard(id)
    }
  },

  purgeExpired: (now = Date.now()) => {
    const s = get()
    const due = collectTrash(s, s.workspaces, now).filter((i) => isExpired(i.deletedAt, now))
    // entities first: purging a project takes its entities with it, and a
    // second pass over ids that no longer exist is a no-op either way
    for (const item of due.filter((i) => i.kind !== 'project')) {
      get().purgeFromTrash(item.kind, item.id)
    }
    for (const item of due.filter((i) => i.kind === 'project')) {
      get().purgeFromTrash(item.kind, item.id)
    }
    return due.length
  },

  emptyTrash: (all) => {
    for (const item of all.filter((i) => i.kind !== 'project')) {
      get().purgeFromTrash(item.kind, item.id)
    }
    for (const item of all.filter((i) => i.kind === 'project')) {
      get().purgeFromTrash(item.kind, item.id)
    }
    return all.length
  },

  toggleStarred: (kind, id) =>
    set((s) => {
      if (kind === 'project') {
        const p = s.projects[id]
        if (!p) return {}
        return {
          projects: {
            ...s.projects,
            [id]: {
              ...p,
              starred: !p.starred,
              lifecycleAt: { ...p.lifecycleAt, starred: Date.now() },
            },
          },
        }
      }
      const slice = STAR_SLICE[kind]
      const map = s[slice] as Record<string, { starred?: boolean; starredAt?: number }>
      const entity = map[id]
      if (!entity) return {}
      return {
        [slice]: { ...map, [id]: { ...entity, starred: !entity.starred, starredAt: Date.now() } },
      } as Partial<AppState>
    }),
}) satisfies Partial<AppState>
