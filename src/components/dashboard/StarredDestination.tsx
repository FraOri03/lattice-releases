import { useMemo, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { announce } from '@/lib/a11y/announcer'
import { collectStarred } from '@/lib/dashboard/shelves'
import { sectionState } from '@/lib/dashboard/sectionState'
import { PageHead } from './look'
import { ShelfRow } from './ShelfRow'
import { SectionStateBlock } from './SectionStateBlock'
import { ALL_WORKSPACES, WorkspaceFilter, useWorkspaceFilter } from './WorkspaceFilter'

/**
 * Starred (13.1 · 13.5 §3) — the shelf you curate.
 *
 * The opposite of Recents, which is why it gets the controls Recents does not:
 * Recents reorders itself every time you open something and eventually evicts;
 * this never reshuffles and never evicts, so multi-select and bulk unstar are
 * worth their weight here and would be noise there.
 *
 * **Order never changes on its own** — `collectStarred` sorts by kind then
 * title, so nothing moves unless the user renames it. Sorting by "last opened"
 * would make the shelf behave like the log it exists to contrast with.
 *
 * It spans every workspace and labels each row, per 13.1's scoping rule.
 */
export function StarredDestination() {
  const t = useI18n()
  const filter = useWorkspaceFilter()
  const [selection, setSelection] = useState<string[]>([])
  const toggleStarred = useStore((s) => s.toggleStarred)

  const projects = useStore((s) => s.projects)
  const workspaces = useStore((s) => s.workspaces)
  const notes = useStore((s) => s.notes)
  const docs = useStore((s) => s.docs)
  const sheetDocs = useStore((s) => s.sheetDocs)
  const presentDocs = useStore((s) => s.presentDocs)
  const codeDocs = useStore((s) => s.codeDocs)
  const assets = useStore((s) => s.assets)
  const boards = useStore((s) => s.boards)

  const all = useMemo(
    () =>
      collectStarred(
        { notes, docs, sheetDocs, presentDocs, codeDocs, assets, boards, projects },
        workspaces,
      ),
    [notes, docs, sheetDocs, presentDocs, codeDocs, assets, boards, projects, workspaces],
  )

  const items = all.filter((i) => filter.accepts(i.workspaceId))
  const key = (kind: string, id: string) => `${kind}:${id}`
  const selected = items.filter((i) => selection.includes(key(i.kind, i.id)))
  // the shelf reads local state synchronously, so it is never loading and never
  // offline — what it can be is empty, or narrowed to nothing
  const state = sectionState({ total: all.length, filtered: items.length })

  const clearFilters = () => {
    filter.set(ALL_WORKSPACES)
    announce(t.announcements.filtersCleared(all.length))
  }

  const unstarSelected = () => {
    for (const item of selected) toggleStarred(item.kind, item.id)
    announce(t.announcements.bulkUnstarred(selected.length))
    setSelection([])
  }

  return (
    <div className="dh-page">
      <PageHead title={t.destinations.title.starred}>{t.destinations.description.starred}</PageHead>

      <div className="dh-tools">
        <WorkspaceFilter filter={filter} />
        {selected.length > 0 && (
          <>
            <span className="ml-2 text-[13.5px] font-semibold">
              {t.shelves.selectedCount(selected.length)}
            </span>
            <button className="btn" onClick={unstarSelected}>
              {t.shelves.unstarSelected}
            </button>
          </>
        )}
      </div>

      {state !== 'content' ? (
        <SectionStateBlock
          state={state}
          what={t.destinations.title.starred}
          title={t.shelves.starredEmptyTitle}
          body={state === 'empty' ? t.shelves.starredEmptyBody : t.shelves.noResultsBody}
          action={
            state === 'no-results'
              ? { label: t.states.noResultsAction, onClick: clearFilters }
              : undefined
          }
        />
      ) : (
        <ul className="dh-rows mt-4">
          {items.map((item) => {
            const k = key(item.kind, item.id)
            return (
              <ShelfRow
                key={k}
                item={item}
                starred
                meta={t.shelves.starredMeta(
                  t.shelves.kind[item.kind],
                  item.projectName,
                  item.workspaceName ?? t.shelves.noWorkspace,
                )}
                selected={selection.includes(k)}
                onSelectedChange={(on) =>
                  setSelection((s) => (on ? [...s, k] : s.filter((x) => x !== k)))
                }
              />
            )
          })}
        </ul>
      )}
    </div>
  )
}
