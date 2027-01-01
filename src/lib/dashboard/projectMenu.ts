import type { MenuEntry } from '@/components/ui/ContextMenu'
import type { Catalog } from '@/lib/i18n'
import { can } from '@/lib/collab/permissions'
import type { CollabRole } from '@/types/collab'
import type { FolderCopy } from '@/lib/i18n/projectFolderMessages'
import type { Project, ProjectFolder, Workspace } from '@/types/model'
import { ActionIcon } from '@/components/ActionIcons'
import {
  IcArchive,
  IcCopy,
  IcEdit,
  IcExternal,
  IcFolder,
  IcLink,
  IcStar,
  IcTrash,
  IcUsers,
} from '@/components/Icons'

/**
 * What you can do to a project (24.3), as data.
 *
 * From the dashboard a project could be *opened* and *starred*. That was the
 * whole vocabulary — and not because the actions were hard:
 * `moveProjectToWorkspace`, `updateProject` and `toggleStarred` were already
 * written and already tested, with no caller anywhere on this surface. What
 * was missing was somewhere to offer them, which is why the dashboard read as
 * a list of things you may look at.
 *
 * A pure builder rather than JSX for two reasons. The list is identical on the
 * card, on the list row and on the navigation's project entries, and three
 * copies of it is how those three drift apart. And 24.2's acceptance criteria
 * ask that a surface's menu be assertable without a screenshot — which it is,
 * because this returns an array.
 *
 * **Order is part of the contract**, not layout: open before change, change
 * before destination, destination before lifecycle, and *Move to trash* alone
 * under a separator so it is never the item next to Archive by accident.
 */

export interface ProjectMenuActions {
  open: () => void
  openInNewWindow: () => void
  toggleStar: () => void
  rename: () => void
  duplicate: () => void
  /** Into an `.ocs` file: a download, or in the program where the reader says. */
  saveAsFile: () => void
  moveTo: (workspaceId: string) => void
  /** `null` takes it out of its folder. */
  moveToFolder: (folderId: string | null) => void
  newFolder: () => void
  share: () => void
  copyLink: () => void
  toggleArchive: () => void
  trash: () => void
}

export function projectMenu({
  project,
  workspaces,
  currentWorkspaceId,
  folders,
  currentFolderId,
  role,
  t,
  f,
  actions,
}: {
  project: Project
  /** Every workspace, for the *Move to workspace* submenu. */
  workspaces: Workspace[]
  /** The one the project is in now — marked, and not a target. */
  currentWorkspaceId: string | null
  /** The folders of the workspace it is in, and the one that holds it. */
  folders: ProjectFolder[]
  currentFolderId: string | null
  /**
   * What this reader may do in this project. `owner` for a project nobody has
   * shared, which is what {@link roleInProject} answers for a local vault.
   */
  role: CollabRole
  t: Catalog
  /** The words of the folders and of the files, which are not in the catalogue. */
  f: FolderCopy
  actions: ProjectMenuActions
}): MenuEntry[] {
  const mayEdit = can(role, 'content.edit')
  const mayShare = can(role, 'members.manage')
  const mayDelete = can(role, 'project.delete')
  /*
   * A reason, every time, rather than a hidden row (24.3).
   *
   * Hiding an action answers a different question than the one that was
   * asked: "can I rename this?" becomes "does this app have renaming?". The
   * one place hiding would be correct is where the existence of the action
   * leaks something — and nothing here does: every one of these names a
   * project the reader can already see.
   */
  const readOnly = t.projectMenu.readOnly(t.roles[role])

  const targets = workspaces.filter((ws) => !ws.archived || ws.id === currentWorkspaceId)

  return [
    { id: 'open', label: t.projectMenu.open, icon: IcFolder, onSelect: actions.open },
    {
      id: 'open-window',
      label: t.projectMenu.openInNewWindow,
      icon: IcExternal,
      onSelect: actions.openInNewWindow,
    },
    { id: 'sep-1', separator: true },
    {
      id: 'star',
      label: project.starred ? t.projectMenu.unstar : t.projectMenu.star,
      icon: IcStar,
      onSelect: actions.toggleStar,
    },
    {
      id: 'rename',
      label: t.projectMenu.rename,
      icon: IcEdit,
      disabled: !mayEdit,
      disabledReason: mayEdit ? undefined : readOnly,
      onSelect: actions.rename,
    },
    {
      id: 'duplicate',
      label: t.projectMenu.duplicate,
      icon: IcCopy,
      onSelect: actions.duplicate,
    },
    { id: 'file', label: __DESKTOP__ ? f.saveAsFile : f.downloadFile, icon: ActionIcon.Export, onSelect: actions.saveAsFile },
    { id: 'sep-2', separator: true },
    {
      // never refused: where a project is filed is this reader's own arrangement, not the project's
      id: 'folder',
      label: f.moveTo,
      icon: IcFolder,
      submenu: [
        ...(folders.length
          ? [
              { id: 'folder-none', label: f.none, checked: !currentFolderId, onSelect: () => actions.moveToFolder(null) },
              ...folders.map((folder) => ({
                id: `folder-${folder.id}`,
                label: folder.name,
                checked: folder.id === currentFolderId,
                onSelect: () => actions.moveToFolder(folder.id),
              })),
              { id: 'folder-sep', separator: true as const },
            ]
          : []),
        { id: 'folder-new', label: f.newFolderMenu, onSelect: actions.newFolder },
      ],
    },
    {
      id: 'move',
      label: t.projectMenu.move,
      icon: IcFolder,
      disabled: !mayEdit || targets.length < 2,
      disabledReason: !mayEdit
        ? readOnly
        : targets.length < 2
          ? t.projectMenu.moveNowhere
          : undefined,
      submenu: targets.map((ws) => ({
        id: `move-${ws.id}`,
        label: ws.name,
        // the current one is marked AND inert: a move to where it already is
        // is not a smaller version of a move, it is not a move
        checked: ws.id === currentWorkspaceId,
        disabled: ws.id === currentWorkspaceId,
        disabledReason: ws.id === currentWorkspaceId ? t.projectMenu.alreadyHere : undefined,
        onSelect: () => actions.moveTo(ws.id),
      })),
    },
    {
      id: 'share',
      label: t.projectMenu.share,
      icon: IcUsers,
      disabled: !mayShare,
      disabledReason: mayShare ? undefined : readOnly,
      onSelect: actions.share,
    },
    { id: 'copy-link', label: t.projectMenu.copyLink, icon: IcLink, onSelect: actions.copyLink },
    { id: 'sep-3', separator: true },
    {
      id: 'archive',
      label: project.archived ? t.projectMenu.unarchive : t.projectMenu.archive,
      icon: IcArchive,
      disabled: !mayEdit,
      disabledReason: mayEdit ? undefined : readOnly,
      onSelect: actions.toggleArchive,
    },
    { id: 'sep-4', separator: true },
    {
      id: 'trash',
      label: t.projectMenu.trash,
      icon: IcTrash,
      danger: true,
      disabled: !mayDelete,
      disabledReason: mayDelete ? undefined : readOnly,
      /*
       * No confirmation. It is a soft delete — `deletedAt` is set, the
       * thirty-day countdown starts, and the item is in the Trash — and a
       * confirmation on a reversible action is what teaches people to click
       * through the one that is not (24.4).
       */
      onSelect: actions.trash,
    },
  ]
}
