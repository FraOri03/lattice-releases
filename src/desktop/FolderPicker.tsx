import { IcCheck, IcChevronDown, IcExternal, IcFolder, IcPlus, IcX } from '@/components/Icons'
import { ContextMenu, menuTriggerProps, useMenu, type MenuEntry } from '@/components/ui/ContextMenu'
import { toast } from '@/components/ui/Toaster'
import { useDesktopCopy } from './desktopMessages'
import { forgetFolder, leaveFolder, pickFolder, showInExplorer, takeRecentFolder, useFolders, useFolderKey } from './folders'
import { ProgramRefusal } from './program'

/** The folder above, to tell two of the same name apart. */
const above = (path: string) => path.split('\\').filter(Boolean).at(-2)

/**
 * The folder this workspace works in, and the menu that changes it (47.8): the
 * ones picked lately, another one, none. Under the workspace's own switcher on
 * the dashboard, and as the head of the files in a project (`inProject`).
 */
export default function FolderPicker({ inProject = false }: { inProject?: boolean }) {
  const t = useDesktopCopy()
  const menu = useMenu()
  const workspace = useFolderKey(inProject)
  const folder = useFolders((s) => s.links[workspace])
  const recent = useFolders((s) => s.recent)

  const run = (act: () => Promise<unknown>) => () =>
    void act().catch((error: unknown) => toast.error(t.folderFailed, error instanceof ProgramRefusal ? error.why : String(error)))

  const entries: MenuEntry[] = [
    ...recent.map((r): MenuEntry => {
      const alike = recent.some((other) => other !== r && other.name.toLowerCase() === r.name.toLowerCase())
      return {
        id: r.path,
        label: r.name,
        shortcut: alike ? above(r.path) : undefined,
        icon: r.path === folder?.path ? IcCheck : IcFolder,
        checked: r.path === folder?.path,
        disabled: !r.here,
        disabledReason: r.here ? undefined : t.folderMissing,
        onSelect: run(() => takeRecentFolder(workspace, r.path)),
        contextMenu: [{ id: 'forget', label: t.folderForget, icon: IcX, onSelect: run(() => forgetFolder(r.path)) }],
      }
    }),
    ...(recent.length ? [{ id: 'sep', separator: true } as const] : []),
    { id: 'open', label: t.folderOpen, icon: IcPlus, onSelect: run(() => pickFolder(workspace)) },
    ...(folder
      ? [
          { id: 'show', label: t.folderShow, icon: IcExternal, disabled: !folder.here, onSelect: run(() => showInExplorer(folder.path)) },
          { id: 'none', label: t.folderLeave, icon: IcX, onSelect: run(() => leaveFolder(workspace)) },
        ]
      : []),
  ]

  return (
    <>
      <button
        {...menuTriggerProps(menu)}
        className={inProject ? 'flex min-h-7 min-w-0 flex-1 cursor-pointer items-center gap-2 text-left' : 'dh-place mt-1'}
        title={folder?.path ?? t.folderNoneHint}
        aria-label={folder ? t.folderOf(folder.name) : t.folderNone}
      >
        <IcFolder size={inProject ? 14 : 16} className="flex-none" aria-hidden />
        <span className={`min-w-0 flex-1 truncate ${folder ? '' : 'text-muted'}`}>{folder?.name ?? t.folderNone}</span>
        <IcChevronDown size={11} className="flex-none text-muted" aria-hidden />
      </button>
      <ContextMenu menu={menu} entries={entries} label={t.folder} />
    </>
  )
}
