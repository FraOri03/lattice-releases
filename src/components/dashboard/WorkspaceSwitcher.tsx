import { useEffect, useState } from 'react'
import { WorkspaceIcon } from '@/components/dashboard/WorkspaceIcon'
import { useStore } from '@/store/useStore'
import { useUiStore } from '@/store/useUiStore'
import { useI18n } from '@/lib/i18n'
import { announce } from '@/lib/a11y/announcer'
import { workspaceMenu } from '@/lib/dashboard/workspaceMenu'
import { useProjectDrag } from '@/lib/dashboard/projectDrag'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { ContextMenu, menuTriggerProps, useMenu } from '@/components/ui/ContextMenu'
import { IcChevronDown } from '@/components/Icons'
import { WorkspaceDialog } from './WorkspaceDialog'

/**
 * The workspace switcher (24.6) — one click, not a select element.
 *
 * The workspace is meant to be the top of the user's organisation: the thing
 * that scopes Home, the project tree and everything below them. A native
 * `<select>` cannot say that. It reads as a filter, it cannot show an icon
 * beside a count, and — the part that mattered — creating, renaming, archiving
 * or deleting a workspace was possible only from `ProjectSwitcher`, *inside* a
 * project. The dashboard, which is the surface about workspaces, was the one
 * place you could not manage them.
 *
 * `WorkspaceFilter` stays a filter and stays separate. It answers a different
 * question — *which workspaces am I looking at right now* — and 13.1's
 * reasoning for keeping the two apart still holds.
 */
/** What the drag hit-tests against to know it is over this trigger. */
const SPRING_ID = 'workspace-switcher'

export function WorkspaceSwitcher() {
  const t = useI18n()
  const menu = useMenu()
  const workspaces = useStore((s) => s.workspaces)
  const activeWorkspaceId = useStore((s) => s.activeWorkspaceId)
  const setActiveWorkspace = useStore((s) => s.setActiveWorkspace)
  const updateWorkspace = useStore((s) => s.updateWorkspace)
  const deleteWorkspace = useStore((s) => s.deleteWorkspace)
  const setWorkspaceManager = useUiStore((s) => s.setWorkspaceManagerOpen)

  const [dialog, setDialog] = useState<
    { mode: 'create' | 'rename' | 'icon'; workspaceId?: string } | null
  >(null)

  const active = workspaces[activeWorkspaceId]

  /*
   * Spring-loading (24.8).
   *
   * The workspace list lives behind this menu, and a menu cannot be opened
   * with a card already in your hand — so hovering the trigger during a drag
   * opens it, the way a Finder folder opens under a dragged file. The delay
   * is in `startProjectDrag`; all that is left here is to obey it.
   *
   * It also sidesteps `useDismissLayer` cleanly: the menu opens *after* the
   * gesture's single `mousedown`, so nothing dismisses it mid-drag.
   */
  const sprung = useProjectDrag((s) => s.sprung === SPRING_ID)
  useEffect(() => {
    if (sprung && !menu.open) menu.toggle()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sprung])

  const entries = workspaceMenu({
    workspaces: Object.values(workspaces),
    activeId: activeWorkspaceId,
    t,
    actions: {
      switchTo: (id) => {
        setActiveWorkspace(id)
        // switching re-scopes the whole surface without moving focus, so the
        // announcement is the only thing that says it happened (13.1)
        const next = workspaces[id]
        if (next) announce(t.announcements.workspaceSwitched(next.name, next.projectIds.length))
      },
      create: () => setDialog({ mode: 'create' }),
      manage: () => setWorkspaceManager(true),
      rename: (id) => setDialog({ mode: 'rename', workspaceId: id }),
      changeIcon: (id) => setDialog({ mode: 'icon', workspaceId: id }),
      manageOne: (id) => setWorkspaceManager(true, id),
      toggleArchive: (id) => {
        const ws = workspaces[id]
        if (!ws) return
        void (async () => {
          if (
            !ws.archived &&
            !(await confirmDialog({
              title: t.workspaceMenu.confirmArchiveTitle(ws.name),
              body: t.workspaceMenu.confirmArchiveBody(ws.projectIds.length),
              confirmLabel: t.workspaceMenu.archive,
              cancelLabel: t.trash.cancel,
              danger: true,
            }))
          )
            return
          updateWorkspace(id, { archived: !ws.archived })
          announce(
            ws.archived
              ? t.announcements.workspaceUnarchived(ws.name)
              : t.announcements.workspaceArchived(ws.name),
          )
        })()
      },
      remove: (id) => {
        const ws = workspaces[id]
        if (!ws) return
        void (async () => {
          // what happens to its projects is stated BEFORE it happens: they are
          // adopted by the personal workspace, which is why this is not a
          // delete that loses anything and why the body says so in a count
          if (
            !(await confirmDialog({
              title: t.workspaceMenu.confirmDeleteTitle(ws.name),
              body: t.workspaceMenu.confirmDeleteBody(ws.projectIds.length),
              confirmLabel: t.workspaceMenu.delete,
              cancelLabel: t.trash.cancel,
              danger: true,
            }))
          )
            return
          deleteWorkspace(id)
          announce(t.announcements.workspaceDeleted(ws.name, ws.projectIds.length))
        })()
      },
    },
  })

  return (
    <>
      <button
        {...menuTriggerProps(menu)}
        data-drop-springload={SPRING_ID}
        aria-label={`${t.destinations.workspaceTrigger(active?.name ?? '')}, ${t.destinations.projectCount(active?.projectIds.length ?? 0)}`}
        className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-2xl border border-transparent bg-panel px-3.5 py-2 text-left text-[14px] hover:border-ink"
      >
        <WorkspaceIcon icon={active?.icon} size={17} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-bold">{active?.name ?? ''}</span>
          <span className="block truncate text-[12px] text-muted">
            {t.destinations.projectCount(active?.projectIds.length ?? 0)}
          </span>
        </span>
        <IcChevronDown size={12} className="flex-none text-muted" aria-hidden />
      </button>
      <ContextMenu menu={menu} entries={entries} label={t.destinations.workspaceLabel} />

      {dialog && (
        <WorkspaceDialog
          mode={dialog.mode}
          workspaceId={dialog.workspaceId}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  )
}
