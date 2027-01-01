import { detached } from '@/lib/async/detached'
import { useCallback, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useUiStore } from '@/store/useUiStore'
import { useCollabStore } from '@/lib/collab/collabStore'
import { currentIdentity } from '@/lib/collab/CollaborationProvider'
import { roleInProject } from '@/lib/collab/memberRole'
import { useI18n } from '@/lib/i18n'
import { announce } from '@/lib/a11y/announcer'
import { siteOrigin } from '@/lib/env'
import { APP_PATH } from '@/lib/nav/landing'
import { serializeNav } from '@/lib/nav/navUrl'
import { useFolderCopy } from '@/lib/i18n/projectFolderMessages'
import { folderOfProject, foldersOf, useFolderDialog } from '@/lib/dashboard/projectFolders'
import { projectMenu } from '@/lib/dashboard/projectMenu'
import { workspaceOfProject } from '@/lib/dashboard/shelves'
import { toast } from '@/components/ui/Toaster'
import { useMenu, type MenuController, type MenuEntry } from '@/components/ui/ContextMenu'
import type { Project } from '@/types/model'

/**
 * The project menu, wired (24.3).
 *
 * The list itself is [`projectMenu`](../../lib/dashboard/projectMenu.ts) —
 * pure, and assertable. This is the other half: what each item actually does,
 * written once so the card, the list row and the navigation's project entries
 * cannot end up with three slightly different ideas of what *Duplicate* means.
 *
 * Two rules run through all of it:
 *
 * - **Everything that changes something announces it**, because none of these
 *   move focus and a screen reader would otherwise be told nothing at all.
 * - **Everything undoable offers Undo**, in the toast rather than in a dialog.
 *   Move, Archive and Move to trash are all cheap to reverse, and asking first
 *   about a reversible action is how people learn to click through the
 *   confirmation on the one that is not (24.4).
 */
export function useProjectActions(project: Project): {
  menu: MenuController
  entries: MenuEntry[]
  /** True while the name is being edited in place on the surface. */
  renaming: boolean
  startRename: () => void
  /** Commit a new name. Empty reverts, as does an unchanged one. */
  commitRename: (value: string) => void
  cancelRename: () => void
  /**
   * Move the project, exactly as the menu's *Move to workspace* does —
   * toast, Undo and announcement included.
   *
   * Exposed so 24.8's drag lands on the same code path as 24.7's menu item.
   * The gesture and the menu are two routes to one action; two
   * implementations of it would be two actions that happen to agree today.
   */
  moveToWorkspace: (workspaceId: string) => void
  /** The same for a folder: the drag and the menu are one action. */
  moveToFolder: (folderId: string | null) => void
} {
  const t = useI18n()
  const f = useFolderCopy()
  const menu = useMenu()
  const [renaming, setRenaming] = useState(false)

  const workspaces = useStore((s) => s.workspaces)
  const members = useCollabStore((s) => s.members[project.id])
  const workspace = workspaceOfProject(project.id, workspaces)

  const folder = folderOfProject(project.id, workspaces)
  const moveProjectToFolder = useStore((s) => s.moveProjectToFolder)

  const setActiveProject = useStore((s) => s.setActiveProject)
  const toggleStarred = useStore((s) => s.toggleStarred)
  const updateProject = useStore((s) => s.updateProject)
  const duplicateProject = useStore((s) => s.duplicateProject)
  const moveProjectToWorkspace = useStore((s) => s.moveProjectToWorkspace)
  const deleteProject = useStore((s) => s.deleteProject)
  const restoreFromTrash = useStore((s) => s.restoreFromTrash)
  const setShareDialogOpen = useUiStore((s) => s.setShareDialogOpen)

  const commitRename = useCallback(
    (value: string) => {
      setRenaming(false)
      const next = value.trim()
      // empty reverts: a project with no name is not a rename, it is a loss
      if (!next || next === project.name) return
      updateProject(project.id, { name: next })
      announce(t.announcements.projectRenamed(next))
    },
    [project.id, project.name, updateProject, t],
  )

  const moveToWorkspace = useCallback(
    (workspaceId: string) => {
      const from = workspace?.id
      if (!workspaceId || workspaceId === from) return
      moveProjectToWorkspace(project.id, workspaceId)
      const to = useStore.getState().workspaces[workspaceId]?.name ?? ''
      announce(t.announcements.projectMoved(project.name, to))
      toast.success(
        t.announcements.projectMoved(project.name, to),
        undefined,
        from
          ? {
              label: t.projectMenu.undo,
              run: () => {
                moveProjectToWorkspace(project.id, from)
                if (folder) moveProjectToFolder(project.id, folder.id)
              },
            }
          : undefined,
      )
    },
    [project.id, project.name, workspace?.id, folder, moveProjectToWorkspace, moveProjectToFolder, t],
  )

  const moveToFolder = useCallback(
    (folderId: string | null) => {
      const from = folder?.id ?? null
      if (folderId === from) return
      moveProjectToFolder(project.id, folderId)
      const to = folderOfProject(project.id, useStore.getState().workspaces)
      const said = to ? f.moved(project.name, to.name) : f.takenOut(project.name)
      announce(said)
      toast.success(said, undefined, { label: t.projectMenu.undo, run: () => moveProjectToFolder(project.id, from) })
    },
    [project.id, project.name, folder?.id, moveProjectToFolder, t, f],
  )

  const entries = projectMenu({
    project,
    workspaces: Object.values(workspaces),
    currentWorkspaceId: workspace?.id ?? null,
    folders: foldersOf(workspace ? workspaces[workspace.id] : undefined),
    currentFolderId: folder?.id ?? null,
    role: roleInProject(members, currentIdentity()),
    t,
    f,
    actions: {
      open: () => setActiveProject(project.id),
      /*
       * A link, not a session feature: the URL contract already round-trips a
       * project, so the second window resolves it the same way a refresh
       * does. `?p=…&m=board` is a real address.
       */
      openInNewWindow: () => {
        const url = `${window.location.origin}${APP_PATH}${serializeNav({
          surface: 'project',
          projectId: project.id,
          mode: 'board',
        })}`
        window.open(url, '_blank', 'noopener')
      },
      toggleStar: () => {
        toggleStarred('project', project.id)
        announce(
          project.starred
            ? t.announcements.unstarred(project.name)
            : t.announcements.starred(project.name),
        )
      },
      // inline on the surface, not a dialog: the name is already on screen
      rename: () => setRenaming(true),
      duplicate: () => {
        void (async () => {
          const id = await duplicateProject(project.id)
          if (!id) {
            toast.error(t.projectMenu.duplicateFailed)
            return
          }
          const name = useStore.getState().projects[id]?.name ?? ''
          announce(t.announcements.projectDuplicated(name))
          toast.success(t.announcements.projectDuplicated(name))
        })()
      },
      saveAsFile: () =>
        void (__DESKTOP__
          ? import('@/desktop/ocsFiles').then((files) => files.saveProject(project.id, true))
          : import('@/lib/ocs/actions').then((files) => files.downloadProject(project.id))
        ).catch(detached('ocs')),
      moveTo: moveToWorkspace,
      moveToFolder,
      newFolder: () => useFolderDialog.setState({ open: { projectId: project.id } }),
      share: () => setShareDialogOpen(true, project.id),
      copyLink: () => {
        const url = `${siteOrigin()}${APP_PATH}${serializeNav({
          surface: 'project',
          projectId: project.id,
          mode: 'board',
        })}`
        void navigator.clipboard?.writeText(url).then(
          () => toast.success(t.projectMenu.linkCopied),
          () => toast.error(t.projectMenu.linkCopied),
        )
      },
      toggleArchive: () => {
        const next = !project.archived
        updateProject(project.id, { archived: next })
        const said = next
          ? t.announcements.projectArchived(project.name)
          : t.announcements.projectUnarchived(project.name)
        announce(said)
        toast.success(said, undefined, {
          label: t.projectMenu.undo,
          run: () => updateProject(project.id, { archived: !next }),
        })
      },
      trash: () => {
        deleteProject(project.id)
        announce(t.announcements.projectTrashed(project.name))
        toast.success(t.announcements.projectTrashed(project.name), undefined, {
          label: t.projectMenu.undo,
          run: () => {
            restoreFromTrash('project', project.id)
            announce(t.announcements.projectRestored(project.name))
          },
        })
      },
    },
  })

  return {
    menu,
    entries,
    renaming,
    startRename: () => setRenaming(true),
    commitRename,
    cancelRename: () => setRenaming(false),
    moveToWorkspace,
    moveToFolder,
  }
}
