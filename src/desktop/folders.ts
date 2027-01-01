import { create } from 'zustand'
import { vaultKey } from '@/lib/storage/vaultScope'
import { useStore } from '@/store/useStore'
import { callProgram } from './program'

/**
 * The folder on this PC each workspace works in (47.8, `desktop/src/folders.rs`).
 *
 * The program keeps them, not the vault: a path means something on this PC
 * only, and being on the program's list is what lets the page read the folder.
 */
export interface Folder {
  path: string
  name: string
  /** False when it was moved, deleted, or is on a disk that is not connected. */
  here: boolean
}

interface Folders {
  links: Record<string, Folder>
  /** Picked lately, the last one first. */
  recent: Folder[]
}

export const useFolders = create<Folders>()(() => ({ links: {}, recent: [] }))

const take = async (answer: Promise<Response>) => useFolders.setState((await (await answer).json()) as Folders)

export const readFolders = () => take(callProgram('folders', 'GET'))
/** Windows' own window for picking one. Closed without picking, nothing changes. */
export const pickFolder = (workspace: string) => take(callProgram('folders/pick', 'POST', { workspace }))
export const takeRecentFolder = (workspace: string, path: string) => take(callProgram('folders/use', 'POST', { workspace, path }))
export const leaveFolder = (workspace: string) => take(callProgram('folders/none', 'POST', { workspace }))
export const forgetFolder = (path: string) => take(callProgram('folders/forget', 'POST', { path }))
/** For "forget this device": the program's list goes with the vault, the folders themselves stay. */
export async function forgetFolders(): Promise<void> {
  for (const id of Object.keys(useStore.getState().workspaces)) {
    const folder = useFolders.getState().links[folderKey(id)]
    if (!folder) continue
    await leaveFolder(folderKey(id))
    await forgetFolder(folder.path)
  }
}
export const showInExplorer = (root: string, path = '') => callProgram('files/show', 'POST', { root, path })

export interface Entry {
  name: string
  folder: boolean
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** What is in a folder of the folder: folders first, each by name as Explorer has them. */
export async function listFolder(root: string, path: string): Promise<Entry[]> {
  const found = (await (await callProgram('files/list', 'GET', { root, path })).json()) as Entry[]
  return found.sort((a, b) => Number(b.folder) - Number(a.folder) || byName.compare(a.name, b.name))
}

/**
 * A workspace as the program knows it. The personal one has the same id for
 * everybody, and two accounts on one PC must not find each other's folder.
 */
export const folderKey = (workspaceId: string): string => vaultKey(workspaceId)

/** The workspace on screen: the open project's own, which the dashboard may not be on. */
export const useFolderKey = (ofProject: boolean): string =>
  folderKey(useStore((s) => (ofProject && Object.values(s.workspaces).find((ws) => ws.projectIds.includes(s.activeProjectId))?.id) || s.activeWorkspaceId))
