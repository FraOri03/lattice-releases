import { create } from 'zustand'
import type { ProjectFolder, Workspace } from '@/types/model'

/**
 * The folders a workspace keeps its projects in.
 *
 * They live inside the workspace record, as `projectIds` does: a folder is a
 * way of arranging one workspace's projects, so it is saved, exported and
 * settled between tabs with it, and a project is in one folder at most. Like
 * the workspace itself they stay in this browser: the account's index does not
 * carry them.
 *
 * Not `Folder`, which files the documents INSIDE a project (13.1).
 */

const NONE: ProjectFolder[] = []

export const foldersOf = (workspace: Workspace | undefined): ProjectFolder[] => workspace?.folders ?? NONE

/** A folder and the workspace it is in. */
export function findFolder(
  folderId: string | null | undefined,
  workspaces: Record<string, Workspace>,
): { folder: ProjectFolder; workspace: Workspace } | null {
  if (!folderId) return null
  for (const workspace of Object.values(workspaces)) {
    const folder = foldersOf(workspace).find((f) => f.id === folderId)
    if (folder) return { folder, workspace }
  }
  return null
}

export function folderOfProject(projectId: string, workspaces: Record<string, Workspace>): ProjectFolder | null {
  for (const ws of Object.values(workspaces))
    for (const folder of foldersOf(ws)) if (folder.projectIds.includes(projectId)) return folder
  return null
}

/** The folders with a project taken out of whichever holds it, and put into `folderId` if one is named. */
export function refile(folders: ProjectFolder[], projectId: string, folderId: string | null = null): ProjectFolder[] {
  return folders.map((f) => {
    const has = f.projectIds.includes(projectId)
    if (has === (f.id === folderId)) return f
    return { ...f, projectIds: has ? f.projectIds.filter((p) => p !== projectId) : [...f.projectIds, projectId] }
  })
}

/** Where a dragged project can be let go: a folder, or (with no id) out of any folder. */
const DROP = 'folder:'
export const folderDropTarget = (folderId: string | null) => DROP + (folderId ?? '')
/** The folder a drop target names, `null` for "no folder", `undefined` for a target that is not a folder. */
export const droppedFolder = (target: string): string | null | undefined =>
  target.startsWith(DROP) ? target.slice(DROP.length) || null : undefined

/** The dialog that names a folder: a new one (for a project, when one is waiting to go in it) or one to rename. */
export const useFolderDialog = create<{ open: null | { folderId?: string; projectId?: string } }>()(() => ({ open: null }))
