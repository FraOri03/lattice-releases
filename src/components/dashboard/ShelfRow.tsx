import type { MouseEvent } from 'react'
import { keepFocus } from '@/lib/ui/keepFocus'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { announce } from '@/lib/a11y/announcer'
import { openRecent } from '@/lib/recents/resolveRecents'
import type { ShelfItem } from '@/lib/dashboard/shelves'
import { KindTile } from './look'
import { IcStar } from '@/components/Icons'

/**
 * One row on a shelf — the shape Recents and Starred share (13.2 §4).
 *
 * List-first rather than cards: both shelves are collections you scan for one
 * thing, and a row names its project and its workspace in the space a card
 * spends on a preview. The star and the row are two separate stops, because
 * hiding the unstar behind a menu would put it out of reach of the keyboard —
 * 13.5 §4 accepts the extra tab stop per row for exactly that reason.
 */

/** Open anything a shelf can list. Projects move the surface; entities open. */
export function openShelfItem(item: ShelfItem): void {
  if (item.kind === 'project') {
    useStore.getState().setActiveProject(item.id)
    return
  }
  openRecent({
    kind: item.kind,
    id: item.id,
    at: 0,
    title: item.title,
    projectId: item.projectId,
    projectName: item.projectName,
  })
}

export function ShelfRow({
  item,
  starred,
  meta,
  selected,
  onSelectedChange,
}: {
  item: ShelfItem
  /** Whether the star is filled — Recents shows it too, so it can be set there. */
  starred: boolean
  /** The line under the title. Built by the caller: Recents adds a time. */
  meta: string
  /** Omit to render no checkbox — Recents has no bulk action. */
  selected?: boolean
  onSelectedChange?: (selected: boolean) => void
}) {
  const t = useI18n()
  const toggleStarred = useStore((s) => s.toggleStarred)

  const star = (e: MouseEvent<HTMLButtonElement>) => {
    // on the shelf the row leaves, and the next one takes the focus
    keepFocus(e.currentTarget, e.detail === 0)
    toggleStarred(item.kind, item.id)
    // the shelf is the one surface where the result of starring is the row
    // leaving it, so the announcement is what confirms the action happened
    announce(
      starred
        ? t.announcements.unstarred(item.title)
        : t.announcements.starred(item.title),
    )
  }

  return (
    <li>
      {onSelectedChange && (
        <label className="flex flex-none cursor-pointer items-center justify-center">
          <span className="sr-only">{t.cards.select(item.title)}</span>
          {/* 24px on the INPUT, not on the label: the target size WCAG 2.2
              SC 2.5.8 measures is the focusable element, so a 16px checkbox
              inside a 24px wrapper still fails. 13.5 §6 named this exact case
              as a known offender to fix rather than inherit. */}
          <input
            type="checkbox"
            className="h-6 w-6 cursor-pointer"
            checked={!!selected}
            onChange={(e) => onSelectedChange(e.target.checked)}
          />
        </label>
      )}

      <button
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 text-left"
        onClick={() => openShelfItem(item)}
        aria-label={t.cards.openItem(item.title)}
      >
        <KindTile kind={item.kind} />
        <span className="min-w-0 flex-1">
          <span className="dh-row-name">{item.title}</span>
          <span className="dh-row-meta">{meta}</span>
        </span>
      </button>

      <button
        className="icon-btn h-8 w-8 flex-none"
        data-moves={`${item.kind}:${item.id}`}
        onClick={star}
        aria-pressed={starred}
        aria-label={
          starred ? t.cards.unstarLabel(item.title) : t.cards.starLabel(item.title)
        }
      >
        <IcStar size={16} />
      </button>
    </li>
  )
}
