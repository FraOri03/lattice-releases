import type { Project } from '@/types/model'

/**
 * ProjectRegistry — pure helpers around the Project entity: cloud paths,
 * sorting, palette. Store mutations live in the Zustand store (see
 * ProjectStore for the hook-level API).
 */

/** Where a project's data lives inside the cloud vault (/Lattice on Drive). */
export function projectStorageRoot(project: Project): string {
  return project.storageRoot || `projects/${project.id}`
}

/** Subfolders every project owns in cloud storage (mirrors the vault layout). */
export const PROJECT_SUBFOLDERS = [
  'notes',
  'documents',
  'spreadsheets',
  'presentations',
  'code',
  'boards',
  'assets',
  'imports',
  'config',
] as const

/** Emoji choices offered by the project dialogs. */
export const PROJECT_ICONS = [
  '🗂️', '📁', '🚀', '💡', '🎨', '📚', '🧪', '🏗️', '🎯', '🌱', '🔬', '✏️',
] as const

export interface ProjectGroups {
  starred: Project[]
  active: Project[]
  archived: Project[]
}

/** Starred first, then active, then archived — each newest-updated first. */
export function groupProjects(projects: Project[]): ProjectGroups {
  const byRecent = (a: Project, b: Project) => b.updatedAt - a.updatedAt
  // a trashed project is in none of the three groups (15.6): this is the one
  // fold Home, the dashboard tree and the project switcher all read, so hiding
  // it here hides it from every list that is not the trash
  //
  // a project still being bootstrapped (18.5) is hidden for the same reason
  // and a different one: it is not trash, it is a shell with no name yet, and
  // a row reading "" in the switcher is worse than no row for the second or
  // two it takes the room to answer. "Shared with me" shows it, because that
  // is the page the bootstrap was started from and the only one where its
  // progress means anything.
  const live = projects.filter((p) => !p.deletedAt && !p.pendingBootstrap)
  return {
    starred: live.filter((p) => p.starred && !p.archived).sort(byRecent),
    active: live.filter((p) => !p.starred && !p.archived).sort(byRecent),
    archived: live.filter((p) => p.archived).sort(byRecent),
  }
}
