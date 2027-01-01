import { useState } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { useFolderCopy } from '@/lib/i18n/projectFolderMessages'
import { announce } from '@/lib/a11y/announcer'
import { foldersOf, folderDropTarget, useFolderDialog } from '@/lib/dashboard/projectFolders'
import { useIsDropTarget } from '@/lib/dashboard/projectDrag'
import { ContextMenu, menuTriggerProps, useMenu, type MenuEntry } from '@/components/ui/ContextMenu'
import { toast } from '@/components/ui/Toaster'
import { IcChevronDown, IcEdit, IcFolder, IcMore, IcTrash } from '@/components/Icons'
import type { Project, ProjectFolder } from '@/types/model'
import { NavProjectRow } from './NavProjectRow'
import { ProjectTile } from './look'

/** The projects of a folder that can be shown: not the ones in the trash, nor any this browser no longer has. */
export const folderProjects = (folder: ProjectFolder, projects: Record<string, Project>): Project[] =>
  folder.projectIds.map((id) => projects[id]).filter((p): p is Project => !!p && !p.deletedAt)

/** What you can do to a folder: the same list on its card, on its page and in the navigation. */
function useFolderMenu(folder: ProjectFolder) {
  const t = useI18n()
  const f = useFolderCopy()
  const menu = useMenu()
  const openDestination = useStore((s) => s.openDestination)
  const entries: MenuEntry[] = [
    { id: 'open', label: f.openMenu, icon: IcFolder, onSelect: () => openDestination('home', folder.id) },
    { id: 'rename', label: f.rename, icon: IcEdit, onSelect: () => useFolderDialog.setState({ open: { folderId: folder.id } }) },
    { id: 'sep', separator: true },
    {
      id: 'delete',
      label: f.remove,
      icon: IcTrash,
      danger: true,
      // no question first: the projects stay, and Undo puts the folder back (24.4)
      onSelect: () => {
        const undo = useStore.getState().deleteProjectFolder(folder.id)
        announce(f.removed(folder.name))
        toast.success(f.removed(folder.name), undefined, { label: t.projectMenu.undo, run: undo })
      },
    },
  ]
  return { menu, entries }
}

export function FolderMenuButton({ folder, className = '' }: { folder: ProjectFolder; className?: string }) {
  const f = useFolderCopy()
  const { menu, entries } = useFolderMenu(folder)
  return (
    <>
      <button {...menuTriggerProps(menu)} className={`icon-btn flex-none ${className}`} aria-label={f.more(folder.name)}>
        <IcMore size={16} />
      </button>
      <ContextMenu menu={menu} entries={entries} label={f.menu(folder.name)} />
    </>
  )
}

function FolderCard({ folder }: { folder: ProjectFolder }) {
  const t = useI18n()
  const f = useFolderCopy()
  const projects = useStore((s) => s.projects)
  const openDestination = useStore((s) => s.openDestination)
  const target = folderDropTarget(folder.id)
  const over = useIsDropTarget(target)
  const inside = folderProjects(folder, projects)
  return (
    <li className="dh-folder" data-drop-target={target} data-over={over || undefined}>
      <button className="dh-folder-open" onClick={() => openDestination('home', folder.id)} aria-label={f.open(folder.name)}>
        <span className="flex h-9 -space-x-2">
          {inside.slice(0, 5).map((p) => (
            <ProjectTile key={p.id} color={p.color} icon={p.icon} size={36} />
          ))}
          {inside.length === 0 && <IcFolder size={26} className="self-center text-muted" />}
        </span>
        <span className="mt-4 block w-full truncate pr-8 text-[16px] font-bold">{folder.name}</span>
        <span className="dh-meta">{t.dashboard.projectCount(inside.length)}</span>
      </button>
      <FolderMenuButton folder={folder} className="absolute right-2 bottom-3 h-8 w-8" />
    </li>
  )
}

/** The active workspace's folders, at the head of Home's projects. Hidden until there is one. */
export function FolderShelf({ folders }: { folders: ProjectFolder[] }) {
  const f = useFolderCopy()
  if (!folders.length) return null
  return (
    <ul className="dh-folders mt-6 mb-7" aria-label={f.folders}>
      {folders.map((folder) => (
        <FolderCard key={folder.id} folder={folder} />
      ))}
    </ul>
  )
}

function NavFolder({ folder }: { folder: ProjectFolder }) {
  const f = useFolderCopy()
  const projects = useStore((s) => s.projects)
  const openDestination = useStore((s) => s.openDestination)
  const current = useStore((s) => s.dashboardFolderId === folder.id && s.dashboardDestination === 'home')
  const [open, setOpen] = useState(false)
  const target = folderDropTarget(folder.id)
  const over = useIsDropTarget(target)
  const inside = folderProjects(folder, projects).filter((p) => !p.archived)
  return (
    <>
      <div className="dh-nav-folder" data-drop-target={target} data-over={over || undefined}>
        <button
          className="icon-btn ml-1 h-6 w-6 flex-none"
          aria-expanded={open}
          aria-label={f.expand(folder.name)}
          onClick={() => setOpen(!open)}
        >
          <IcChevronDown size={12} className={open ? '' : '-rotate-90'} />
        </button>
        <button
          className="flex min-h-6 min-w-0 flex-1 cursor-pointer items-center gap-2 py-1 text-left text-[13.5px] font-medium"
          aria-current={current ? 'page' : undefined}
          aria-label={f.open(folder.name)}
          onClick={() => openDestination('home', folder.id)}
        >
          <IcFolder size={15} className="flex-none" />
          <span className="min-w-0 flex-1 truncate">{folder.name}</span>
          <span aria-hidden className="dh-meta pr-3">
            {inside.length}
          </span>
        </button>
      </div>
      {open && inside.length > 0 && (
        <div className="pl-5">
          {inside.map((p) => (
            <NavProjectRow key={p.id} project={p} />
          ))}
        </div>
      )}
    </>
  )
}

/** The same folders in the navigation, each opening in place. */
export function NavFolders() {
  const f = useFolderCopy()
  const folders = useStore((s) => foldersOf(s.workspaces[s.activeWorkspaceId]))
  if (!folders.length) return null
  return (
    <div className="mt-6">
      <div className="dh-nav-label">{f.folders}</div>
      {folders.map((folder) => (
        <NavFolder key={folder.id} folder={folder} />
      ))}
    </div>
  )
}
