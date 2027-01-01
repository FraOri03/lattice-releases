import { useMemo, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n, useTimeAgo, useLocale } from '@/lib/i18n'
import { useTrashRightsCopy } from '@/lib/i18n/trashRightsMessages'
import { useCollabStore } from '@/lib/collab/collabStore'
import { membersService } from '@/lib/collab/MembersService'
import { can } from '@/lib/collab/permissions'
import { announce } from '@/lib/a11y/announcer'
import { formatBytes } from '@/lib/media'
import { collectTrash, trashedBytes, RETENTION_DAYS, type TrashItem } from '@/lib/dashboard/trash'
import { confirmAndEmptyTrash, confirmAndPurge, kindName } from '@/lib/dashboard/destructive'
import { sectionState } from '@/lib/dashboard/sectionState'
import { KindTile, PageHead } from './look'
import { SectionStateBlock } from './SectionStateBlock'
import { IcAlert, IcClock, IcRestore, IcTrash } from '@/components/Icons'

/**
 * Trash (13.2 §5, 13.5 §3) — real, now that 15.6 gave it something to show.
 *
 * Until the soft-delete model landed this page presented as *unavailable*, and
 * the reason it gave was true: deleting was terminal, so there was no list and
 * nothing to restore. That sentence would now be a lie, which is why the page
 * changes in the same commit as the model.
 *
 * A file of a project this person can only view is listed without its two
 * actions: they would change nothing for anybody else, and the file would come
 * back. Projects are in one's own trash, whatever the role in them.
 *
 * Two things it is careful about, both from the prototype's own copy:
 *
 * - **Space is not reclaimed until the purge.** The payload stays exactly where
 *   it was, which is what makes restore free — so the bytes are still occupied
 *   and the page says so rather than implying the deletion freed anything.
 * - **Lattice's trash is not Drive's.** Nothing here touches the Drive mirror;
 *   a purge does, because that is when `storage.deleteDocument` finally runs.
 *
 * Deliberately not built: the prototype's origin filter, its four sorts and its
 * bulk selection. #115 is the model, and those are page affordances that can
 * arrive when there is enough in a trash to need them.
 */
export function TrashDestination() {
  const t = useI18n()
  const rights = useTrashRightsCopy()
  const timeAgo = useTimeAgo()
  const locale = useLocale()
  const [now] = useState(() => Date.now())

  const projects = useStore((s) => s.projects)
  const workspaces = useStore((s) => s.workspaces)
  const notes = useStore((s) => s.notes)
  const docs = useStore((s) => s.docs)
  const sheetDocs = useStore((s) => s.sheetDocs)
  const presentDocs = useStore((s) => s.presentDocs)
  const codeDocs = useStore((s) => s.codeDocs)
  const assets = useStore((s) => s.assets)
  const boards = useStore((s) => s.boards)
  const trashedDrawings = useStore((s) => s.trashedDrawings)
  const restoreFromTrash = useStore((s) => s.restoreFromTrash)

  const items = useMemo(
    () =>
      collectTrash(
        { notes, docs, sheetDocs, presentDocs, codeDocs, assets, boards, projects, trashedDrawings },
        workspaces,
        now,
      ),
    [notes, docs, sheetDocs, presentDocs, codeDocs, assets, boards, projects, trashedDrawings, workspaces, now],
  )
  // the roles are the member lists', and the "view as" preview is one too
  useCollabStore((s) => s.members)
  useCollabStore((s) => s.viewAsRole)
  // one whose project is not on this device any more is nobody else's to clear
  const mayAct = (item: TrashItem) =>
    !item.projectId || !projects[item.projectId] || can(membersService.effectiveRole(item.projectId), 'content.delete')
  const mine = items.filter(mayAct)
  const state = sectionState({ total: items.length })
  const bytes = trashedBytes(items)

  return (
    <div className="dh-page">
      <PageHead
        title={t.destinations.title.trash}
        action={
          mine.length > 0 && (
            <button className="btn dh-danger" onClick={() => void confirmAndEmptyTrash(mine, t)}>
              {t.trash.emptyTrash}
            </button>
          )
        }
      >
        {items.length === 0
          ? t.trash.nothingLine(RETENTION_DAYS)
          : t.trash.countLine(items.length, formatBytes(bytes) || '0 B')}
      </PageHead>

      <p className="dh-note">
        {t.trash.retentionNote(RETENTION_DAYS)}
      </p>
      {mine.length < items.length && <p className="dh-note">{rights.note}</p>}

      {state !== 'content' ? (
        <SectionStateBlock
          state={state}
          what={t.destinations.title.trash}
          title={t.trash.emptyTitle}
          body={t.trash.emptyBody(RETENTION_DAYS)}
        />
      ) : (
        <ul className="dh-rows mt-4">
          {items.map((item) => {
            const soon = item.daysLeft <= 0
            const allowed = mayAct(item)
            return (
              <li
                key={`${item.kind}:${item.id}`}
                className="flex-wrap"
              >
                <KindTile kind={item.kind} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="dh-row-name min-w-0">
                      {item.name}
                    </span>
                    {/* its project is in the trash too, so restore cannot put it
                        back where it came from — the row says so before you press */}
                    {item.orphaned && (
                      <span className="dh-state">
                        {t.trash.parentDeleted}
                      </span>
                    )}
                  </span>
                  <span className="dh-row-meta">
                    {t.trash.rowMeta(
                      kindName(t, item.kind),
                      item.location ?? t.shelves.noProject,
                      timeAgo(item.deletedAt),
                      item.deletedBy,
                    )}
                  </span>
                </span>

                {/* shape plus word, and red only once it is the last night */}
                <span
                  className="dh-state"
                  data-tone={soon ? 'last' : undefined}
                  title={(allowed ? t.trash : rights).purgeOn(
                    new Date(item.purgeDate).toLocaleDateString(locale, {
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                    }),
                  )}
                >
                  {soon ? <IcAlert size={10} aria-hidden /> : <IcClock size={10} aria-hidden />}
                  {soon ? t.trash.purgingTonight : t.trash.inDays(item.daysLeft)}
                </span>

                {allowed ? (
                  <>
                    <button
                      className="btn flex-none"
                      onClick={() => {
                        restoreFromTrash(item.kind, item.id)
                        announce(
                          item.orphaned
                            ? t.announcements.restoredToTop(item.name)
                            : t.announcements.restored(item.name, item.location ?? ''),
                        )
                      }}
                      title={
                        item.orphaned
                          ? t.trash.restoreToTopWhy
                          : t.trash.restoreToWhy(item.location ?? '')
                      }
                    >
                      <IcRestore size={11} /> {t.trash.restore}
                    </button>
                    {/*
                      Labelled, and the same size as the Restore button beside it
                      (24.4). It used to be a 24-pixel icon with no confirmation:
                      the reversible action was the loud one and the irreversible
                      one was the quiet one, which is backwards.
                    */}
                    <button
                      className="btn dh-danger flex-none"
                      onClick={() => void confirmAndPurge(item, t)}
                      aria-label={t.trash.deleteForever(item.name)}
                    >
                      <IcTrash size={11} /> {t.trash.deleteForeverShort}
                    </button>
                  </>
                ) : (
                  <span className="dh-state">{rights.viewOnly}</span>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
