import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { keepFocus } from '@/lib/ui/keepFocus'
import { useStore } from '@/store/useStore'
import { useCollabStore } from '@/lib/collab/collabStore'
import { displayAddress } from '@/lib/auth/addressAlias'
import { useSyncStore } from '@/lib/sync/syncStore'
import { useI18n, useTimeAgo } from '@/lib/i18n'
import { announce } from '@/lib/a11y/announcer'
import { workspaceOfProject } from '@/lib/dashboard/shelves'
import { folderOfProject, droppedFolder } from '@/lib/dashboard/projectFolders'
import type { Project } from '@/types/model'
import { startProjectDrag, useProjectDrag } from '@/lib/dashboard/projectDrag'
import { ContextMenu, menuTriggerProps } from '@/components/ui/ContextMenu'
import { ProjectCover, ProjectTile, type Print } from './look'
import { useProjectActions } from './useProjectActions'
import {
  IcArchive,
  IcCloud,
  IcCloudOff,
  IcMore,
  IcStar,
} from '@/components/Icons'

/**
 * A project, in the two shapes 13.2 §4 specifies.
 *
 * One component rather than two, because the anatomy is the same list of facts
 * in a different order — and two components are how a card and a row end up
 * disagreeing about what a project is called or where the star lives.
 *
 * **The star is why this exists.** 15.2 gave every entity kind a `starred`
 * field, and projects stayed unstarrable outside `ProjectSwitcher` because the
 * old card was a single `<button>` and a nested star is invalid HTML. The card
 * is now a container with three separate controls in it, which is also what
 * 13.5 §4 asks for: the card, its star and its overflow are three tab stops,
 * and that verbosity is the price of not hiding actions from the keyboard.
 *
 * **The overflow was documented here for two phases before it existed.** 24.2
 * built the menu and 24.3 filled it, so the third tab stop is now real: the
 * `⋯` button and a right-click on the card open the same list, and every
 * project action that is not *open* or *star* finally has a route from this
 * surface. Renaming happens in place, on the card, rather than in a dialog —
 * the name is already on screen, and a dialog to edit a visible string is a
 * detour.
 *
 * Deliberately absent: **author**. 13.2 lists it and `Project` has no field for
 * it — no `createdBy`, nothing. Rendering the current user there would be a
 * guess dressed as a fact, so the line is simply not drawn.
 */

export function ProjectCard({
  project,
  view,
  counts,
  prints,
  badge,
}: {
  project: Project
  view: 'grid' | 'list'
  counts: { boards: number; files: number }
  /** Its latest files, newest first: what the cover shows. */
  prints: Print[]
  badge?: 'starred' | 'archived' | 'recent'
}) {
  const t = useI18n()
  const timeAgo = useTimeAgo()
  const setActiveProject = useStore((s) => s.setActiveProject)
  const toggleStarred = useStore((s) => s.toggleStarred)
  const workspaces = useStore((s) => s.workspaces)
  const members = useCollabStore((s) => s.members[project.id])
  const provider = useSyncStore((s) => s.provider)

  const workspace = workspaceOfProject(project.id, workspaces)
  const folder = folderOfProject(project.id, workspaces)
  const place = [workspace?.name, folder?.name].filter(Boolean).join(' / ')
  const synced = provider !== 'none'
  const SyncIcon = synced ? IcCloud : IcCloudOff

  const star = (e: MouseEvent<HTMLButtonElement>) => {
    // the card moves to another list, and the button with it
    keepFocus(e.currentTarget, e.detail === 0)
    toggleStarred('project', project.id)
    announce(
      project.starred
        ? t.announcements.unstarred(project.name)
        : t.announcements.starred(project.name),
    )
  }

  /** Star and overflow are always ≥24px and always in the same corner. */
  const starButton = (
    <button
      data-no-drag
      className="icon-btn h-8 w-8 flex-none"
      data-moves={`project:${project.id}`}
      onClick={star}
      aria-pressed={!!project.starred}
      aria-label={
        project.starred ? t.cards.unstarLabel(project.name) : t.cards.starLabel(project.name)
      }
    >
      <IcStar size={16} />
    </button>
  )

  /** Shape plus word, never colour alone (13.5 §2.7). */
  const syncChip = (
    <span
      className="dh-meta inline-flex flex-none items-center gap-1"
      title={synced ? t.cards.syncDriveWhy : t.cards.syncLocalWhy}
    >
      <SyncIcon size={12} aria-hidden />
      {synced ? t.cards.syncDrive : t.cards.syncLocal}
    </span>
  )

  const open = () => setActiveProject(project.id)

  const { menu, entries, renaming, commitRename, cancelRename, moveToWorkspace, moveToFolder } =
    useProjectActions(project)
  const nameInput = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState(project.name)

  // the field starts from the current name each time it opens, so a cancelled
  // rename does not leave a stale draft waiting for the next one
  useEffect(() => {
    if (!renaming) return
    setDraft(project.name)
    const t = window.setTimeout(() => {
      nameInput.current?.focus()
      nameInput.current?.select()
    }, 0)
    return () => window.clearTimeout(t)
  }, [renaming, project.name])

  /** Escape reverts, Enter commits, blur commits, empty reverts. */
  const renameField = (
    <input
      ref={nameInput}
      className="field min-w-0 flex-1 !py-0.5 text-[15px]"
      value={draft}
      aria-label={t.projectMenu.renameLabel(project.name)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => commitRename(draft)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') commitRename(draft)
        if (e.key === 'Escape') cancelRename()
      }}
    />
  )

  /** The third tab stop the card has always documented. Always ≥24px. */
  const overflowButton = (
    <button
      {...menuTriggerProps(menu)}
      data-no-drag
      className="icon-btn h-8 w-8 flex-none"
      aria-label={t.projectMenu.more(project.name)}
    >
      <IcMore size={16} />
    </button>
  )

  const cardMenu = <ContextMenu menu={menu} entries={entries} label={t.projectMenu.label(project.name)} />

  /**
   * The drag (24.8), and the one thing the card knows that the drop targets
   * do not: where this project already is. Its own workspace is not a target.
   *
   * `touch-action: pan-y` is the honest compromise on a phone. The page has to
   * keep scrolling from a card — a list you cannot scroll is worse than a
   * gesture you cannot perform — so the vertical axis stays the browser's and
   * the long-press claims the rest.
   */
  const dragging = useProjectDrag((s) => s.projectId === project.id)
  const dragProps = {
    onPointerDown: (e: React.PointerEvent) =>
      startProjectDrag({
        event: e,
        projectId: project.id,
        projectName: project.name,
        fromWorkspaceId: workspace?.id ?? null,
        onDrop: (workspaceId) => {
          const folderId = droppedFolder(workspaceId)
          if (folderId !== undefined) return moveToFolder(folderId)
          // its own workspace is not a target; letting go there changes
          // nothing and says nothing
          if (workspaceId === workspace?.id) return
          moveToWorkspace(workspaceId)
        },
      }),
    style: { touchAction: 'pan-y' as const },
  }

  if (view === 'list') {
    return (
      <li
        className={dragging ? 'opacity-50' : ''}
        onContextMenu={menu.onContextMenu}
        {...dragProps}
      >
        <ProjectTile color={project.color} icon={project.icon} size={40} />
        {renaming ? (
          renameField
        ) : (
          <button
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
            onClick={open}
            aria-label={t.dashboard.openProject(project.name)}
          >
            <span className="min-w-0 flex-1">
              {/* the name truncates; nothing else pushes it */}
              <span className="dh-row-name min-w-[140px]">
                {project.name}
              </span>
              <span className="dh-row-meta">
                {place} · {t.dashboard.updated(timeAgo(project.updatedAt))}
              </span>
            </span>
          </button>
        )}
        {/* location and time drop before the name does, so the chip goes first */}
        <span className="hidden sm:flex">{syncChip}</span>
        {starButton}
        {overflowButton}
        {cardMenu}
      </li>
    )
  }

  return (
    <li
      className={`dh-card ${dragging ? 'opacity-50' : ''}`}
      onContextMenu={menu.onContextMenu}
      {...dragProps}
    >
      {/* the cover opens the project too, for a pointer: the name under it is
          the one stop a keyboard and a screen reader get */}
      <span className="block cursor-pointer" onClick={open}>
        <ProjectCover color={project.color} icon={project.icon} prints={prints} />
      </span>

      <span className="mt-3 flex items-center gap-0.5">
        {/* taller than 24px: the title is a target like any other (13.5 §6) */}
        {renaming ? (
          renameField
        ) : (
          <button className="dh-card-name" onClick={open} aria-label={t.dashboard.openProject(project.name)}>
            {project.name}
          </button>
        )}
        {starButton}
        {overflowButton}
      </span>
      {cardMenu}

      {project.description && <span className="mt-0.5 line-clamp-2 text-[13.5px] leading-snug">{project.description}</span>}

      <span className="dh-meta mt-2 flex flex-wrap items-center gap-x-1.5">
        {badge === 'archived' && (
          <>
            <IcArchive size={12} aria-hidden />
            {t.dashboard.archivedBadge}
            <span aria-hidden>·</span>
          </>
        )}
        {t.dashboard.boardCount(counts.boards)}
        <span aria-hidden>·</span>
        {t.dashboard.fileCount(counts.files)}
        <span aria-hidden>·</span>
        {syncChip}
      </span>

      <span className="dh-meta flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate">
          {place ? `${place} · ` : ''}
          {t.dashboard.updated(timeAgo(project.updatedAt))}
        </span>
        {/* members, NOT presence: no room is attached on the dashboard, so
            these are the people with access rather than who is here now */}
        {members && members.length > 0 && (
          <span className="flex flex-none -space-x-1.5" title={t.cards.membersTitle(members.length)}>
            {members.slice(0, 3).map((m) => (
              <span
                key={m.userId}
                className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-bg bg-ink text-[10px] font-bold text-bg"
              >
                {(m.name || displayAddress(m.email)).slice(0, 1).toUpperCase()}
              </span>
            ))}
          </span>
        )}
      </span>
    </li>
  )
}
