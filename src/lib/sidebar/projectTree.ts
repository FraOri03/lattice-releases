import type { AssetKind, Board, Folder, FolderCategory } from '@/types/model'
import { notTrashed } from '@/lib/entities/entityLabel'
import { foldersOf, groupByFolder } from './folders'

/**
 * The project's tree, as the sidebar's explorer shows it (36.26) — for a
 * navigator elsewhere (the creative shell's Project panel) that must agree
 * with it item for item.
 *
 * The same reading the sidebar does: the project's own items, none the trash
 * is holding (22.18), boards in the board order, files by when they came in,
 * everything else newest first; folders by `foldersOf`, items into them by
 * `groupByFolder` — the functions the sidebar's categories use. A search
 * narrows each category by title, and a folder left empty by it is dropped.
 */

export type NavKind = 'board' | 'doc' | 'sheet' | 'presentation' | 'code' | 'note' | 'asset'

export interface NavItem {
  kind: NavKind
  id: string
  title: string
  folderId?: string
  /** A file's type, for what can be placed where. */
  mime?: string
  assetKind?: AssetKind
}

export interface NavCategory {
  category: FolderCategory
  groups: { folder: Folder; items: NavItem[] }[]
  unfiled: NavItem[]
}

type Titled = { id: string; title: string; projectId?: string; updatedAt: number; folderId?: string; deletedAt?: number }

export interface ProjectTreeSource {
  boards: Record<string, Board>
  boardOrder: readonly string[]
  docs: Record<string, Titled>
  sheetDocs: Record<string, Titled>
  presentDocs: Record<string, Titled>
  codeDocs: Record<string, Titled>
  notes: Record<string, Titled>
  assets: Record<string, { id: string; name: string; projectId?: string; importedAt: number; folderId?: string; deletedAt?: number; kind: AssetKind; mime: string }>
  folders: Record<string, Folder>
}

/** The sidebar's order of categories. */
export const NAV_CATEGORIES: readonly FolderCategory[] = ['boards', 'docs', 'sheets', 'presentations', 'code', 'notes', 'assets']

export function projectTree(s: ProjectTreeSource, projectId: string, query = ''): NavCategory[] {
  const q = query.trim().toLowerCase()
  const named = (title: string) => !q || title.toLowerCase().includes(q)
  const titled = (map: Record<string, Titled>, kind: NavKind): NavItem[] =>
    Object.values(map)
      .filter((d) => d.projectId === projectId && notTrashed(d) && named(d.title))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((d) => ({ kind, id: d.id, title: d.title, folderId: d.folderId }))
  const items: Record<FolderCategory, NavItem[]> = {
    boards: s.boardOrder
      .map((id) => s.boards[id])
      .filter((b): b is Board => !!b && b.projectId === projectId && notTrashed(b) && named(b.name))
      .map((b) => ({ kind: 'board' as const, id: b.id, title: b.name, folderId: (b as Board & { folderId?: string }).folderId })),
    docs: titled(s.docs, 'doc'),
    sheets: titled(s.sheetDocs, 'sheet'),
    presentations: titled(s.presentDocs, 'presentation'),
    code: titled(s.codeDocs, 'code'),
    notes: titled(s.notes, 'note'),
    assets: Object.values(s.assets)
      .filter((a) => a.projectId === projectId && notTrashed(a) && named(a.name))
      .sort((a, b) => b.importedAt - a.importedAt)
      .map((a) => ({ kind: 'asset' as const, id: a.id, title: a.name, folderId: a.folderId, mime: a.mime, assetKind: a.kind })),
  }
  return NAV_CATEGORIES.map((category) => {
    const { groups, unfiled } = groupByFolder(items[category], foldersOf(s.folders, category, projectId))
    return { category, groups: q ? groups.filter((g) => g.items.length) : groups, unfiled }
  })
}
