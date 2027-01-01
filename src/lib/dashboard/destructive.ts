import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { announce } from '@/lib/a11y/announcer'
import { formatBytes } from '@/lib/media'
import { trashedBytes, type TrashItem, type TrashKind } from '@/lib/dashboard/trash'
import { useStore } from '@/store/useStore'
import { useSyncStore } from '@/lib/sync/syncStore'
import type { Catalog } from '@/lib/i18n'
import { isCreativeTabKind } from '@/lib/tabs/drawingKind'

/**
 * The only way to delete something forever (24.4).
 *
 * `purgeFromTrash` and `emptyTrash` are the two actions in Lattice with no
 * inverse: for a project that is the project, its boards, its notes, its
 * documents, its sheets, its presentations, its code, its assets, and on the
 * next sync the Drive copy too. Until this module they were reachable from a
 * 24-pixel icon button with no confirmation at all, sitting beside a *Restore*
 * button that was larger and labelled — the reversible action loud, the
 * irreversible one quiet.
 *
 * The fix is not a confirmation added to that button. It is that **the store
 * actions are not called from the UI at all**: every user-initiated purge goes
 * through the two functions here, each of which asks first. A guard test walks
 * `src/` and fails if anything else so much as names them, so a future button
 * cannot quietly reintroduce the one-click path.
 *
 * The scheduled sweep — `purgeExpired`, which runs on load — is deliberately
 * not routed here. It is the retention policy expiring, not a person deciding,
 * and the thing it needs is to be *announced* afterwards, which it already is.
 */

/** What a kind is called: a creative file as its tab calls it. */
export const kindName = (t: Catalog, kind: TrashKind): string => (isCreativeTabKind(kind) ? t.tabs[kind] : t.shelves.kind[kind])

/** The entity maps a project's contents are counted from. */
type Countable = Record<string, { projectId?: string }>

/**
 * What goes with a project, counted honestly.
 *
 * Everything carrying its id, trashed or not: a purge takes the lot, so a
 * count that skipped already-trashed children would under-state exactly the
 * case where the number matters most.
 */
export function projectContents(
  state: {
    boards: Countable
    notes: Countable
    docs: Countable
    sheetDocs: Countable
    presentDocs: Countable
    codeDocs: Countable
    assets: Countable
    drawings: Countable
    trashedDrawings: Countable
  },
  projectId: string,
): { boards: number; files: number } {
  const owned = (map: Countable) =>
    Object.values(map).filter((e) => e.projectId === projectId).length
  return {
    boards: owned(state.boards),
    files:
      owned(state.notes) +
      owned(state.docs) +
      owned(state.sheetDocs) +
      owned(state.presentDocs) +
      owned(state.codeDocs) +
      owned(state.assets) +
      owned(state.drawings) +
      owned(state.trashedDrawings),
  }
}

/** The body of a Delete forever dialog: what goes, and where else it goes from. */
export function purgeBody(item: TrashItem, t: Catalog, mirrored: boolean): string {
  const s = useStore.getState()
  const what =
    item.kind === 'project'
      ? t.trash.confirmProjectBody(projectContents(s, item.id))
      : t.trash.confirmItemBody(kindName(t, item.kind))
  // Lattice's trash is not Drive's, and a purge is the moment the two meet
  return mirrored ? `${what} ${t.trash.confirmDriveToo}` : what
}

/**
 * Delete one trashed item forever, having asked.
 *
 * Resolves `true` when it actually happened, so a caller can announce it
 * without having to guess whether the dialog was dismissed.
 */
export async function confirmAndPurge(item: TrashItem, t: Catalog): Promise<boolean> {
  const mirrored = useSyncStore.getState().provider !== 'none'
  const ok = await confirmDialog({
    title: t.trash.confirmTitle(item.name),
    body: purgeBody(item, t, mirrored),
    confirmLabel: t.trash.deleteForeverShort,
    cancelLabel: t.trash.cancel,
    danger: true,
  })
  if (!ok) return false
  useStore.getState().purgeFromTrash(item.kind, item.id)
  // after the fact: a screen reader is told what happened, not what is about
  // to, and the dialog has already said the second part
  announce(t.announcements.purged(item.name))
  return true
}

/**
 * Empty the trash of these items, having asked — through the same dialog as
 * one item. The page passes the ones this person may delete: a file of a
 * project they can only view stays.
 *
 * It used to ask through an inline banner the page rendered itself, which is
 * a second confirmation pattern for the same class of action: different
 * geometry, different focus behaviour, and no `alertdialog` semantics. One
 * dialog, so the two cannot drift.
 */
export async function confirmAndEmptyTrash(items: TrashItem[], t: Catalog): Promise<number> {
  if (!items.length) return 0
  const ok = await confirmDialog({
    title: t.trash.confirmEmptyTitle(items.length),
    body: t.trash.confirmEmptyBody(items.length, formatBytes(trashedBytes(items)) || '0 B'),
    confirmLabel: t.trash.deletePermanently,
    cancelLabel: t.trash.cancel,
    danger: true,
  })
  if (!ok) return 0
  const n = useStore.getState().emptyTrash(items)
  announce(t.announcements.purgedAll(n))
  return n
}
