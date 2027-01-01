import type { MenuEntry } from '@/components/ui/ContextMenu'
import type { Catalog } from '@/lib/i18n'
import type { Workspace } from '@/types/model'
import { IcArchive, IcEdit, IcPalette, IcPlus, IcSettings, IcTrash } from '@/components/Icons'

/**
 * The workspace switcher, as data (24.6).
 *
 * The workspace you are in used to be a native `<select>` of `<option>`
 * elements. That is the wrong shape twice over: it *looks* like a filter —
 * and there is a real filter two components away, doing a different job — and
 * an `<option>` can hold a string and nothing else, so the row could never
 * carry what a workspace actually has: its icon, how much is in it, whether it
 * is shared, whether it is syncing.
 *
 * Ordering is deliberately not re-decided here. `personal` first, then by
 * name, is what `ProjectSwitcher` already does, and two surfaces that disagree
 * about the order of the same list are two surfaces the user has to learn
 * separately.
 */

/** Personal first, then by name — the switcher's order, shared. */
export function sortWorkspaces(workspaces: Workspace[]): Workspace[] {
  return [...workspaces].sort((a, b) =>
    a.personal === b.personal ? a.name.localeCompare(b.name) : a.personal ? -1 : 1,
  )
}

export interface WorkspaceMenuActions {
  switchTo: (id: string) => void
  create: () => void
  manage: () => void
  rename: (id: string) => void
  changeIcon: (id: string) => void
  manageOne: (id: string) => void
  toggleArchive: (id: string) => void
  remove: (id: string) => void
}

export function workspaceMenu({
  workspaces,
  activeId,
  t,
  actions,
}: {
  workspaces: Workspace[]
  activeId: string
  t: Catalog
  actions: WorkspaceMenuActions
}): MenuEntry[] {
  // archived workspaces are hidden unless you are standing in one — the rule
  // `DashboardNav` already applied to its select
  const listed = sortWorkspaces(workspaces).filter((ws) => !ws.archived || ws.id === activeId)
  const deletable = listed.filter((ws) => !ws.personal)

  const rows: MenuEntry[] = listed.map((ws) => ({
    id: `ws-${ws.id}`,
    label: `${ws.name} · ${t.destinations.projectCount(ws.projectIds.length)}`,
    checked: ws.id === activeId,
    // a workspace is somewhere a dragged project can land (24.8); which of
    // them are NOT targets is decided by the card, since only it knows where
    // the project it is carrying already lives
    dropTarget: ws.id,
    onSelect: () => actions.switchTo(ws.id),
    /*
     * The row's own menu, on right-click. Switching to a workspace and
     * *managing* one are different intentions, and folding the second into
     * the first would mean every rename began by moving the user somewhere.
     */
    contextMenu: [
      { id: 'rename', label: t.workspaceMenu.rename, icon: IcEdit, onSelect: () => actions.rename(ws.id) },
      {
        id: 'icon',
        label: t.workspaceMenu.changeIcon,
        icon: IcPalette,
        onSelect: () => actions.changeIcon(ws.id),
      },
      {
        id: 'manage',
        label: t.workspaceMenu.manageOne,
        icon: IcSettings,
        onSelect: () => actions.manageOne(ws.id),
      },
      { id: 'sep', separator: true },
      {
        id: 'archive',
        label: ws.archived ? t.workspaceMenu.unarchive : t.workspaceMenu.archive,
        icon: IcArchive,
        danger: !ws.archived,
        // the personal workspace is where a deleted workspace's projects go;
        // archiving it would hide the only guaranteed destination
        disabled: ws.personal,
        disabledReason: ws.personal ? t.workspaceMenu.personalWhy : undefined,
        onSelect: () => actions.toggleArchive(ws.id),
      },
      {
        id: 'delete',
        label: t.workspaceMenu.delete,
        icon: IcTrash,
        danger: true,
        disabled: ws.personal || deletable.length <= 1,
        disabledReason: ws.personal
          ? t.workspaceMenu.personalWhy
          : deletable.length <= 1
            ? t.workspaceMenu.lastWhy
            : undefined,
        onSelect: () => actions.remove(ws.id),
      },
    ],
  }))

  return [
    ...rows,
    { id: 'sep-1', separator: true },
    { id: 'new', label: t.workspaceMenu.new, icon: IcPlus, onSelect: actions.create },
    { id: 'manage', label: t.workspaceMenu.manage, icon: IcSettings, onSelect: actions.manage },
  ]
}
