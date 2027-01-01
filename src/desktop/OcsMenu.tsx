import { useEffect } from 'react'
import { IcAlert, IcChevronDown, IcExternal, IcFile, IcPlus, IcX } from '@/components/Icons'
import { ActionIcon } from '@/components/ActionIcons'
import { ContextMenu, menuTriggerProps, useMenu, type MenuEntry } from '@/components/ui/ContextMenu'
import { useStore } from '@/store/useStore'
import { useDesktopCopy } from './desktopMessages'
import { forgetFile, opening, openFile, pickFile, readRecent, saveProject, showFile, useOcsFiles } from './ocsFiles'

const MOD = __MAC__ ? '⌘' : 'Ctrl+'
const SHIFT = __MAC__ ? '⇧' : 'Shift+'

/**
 * The `.ocs` file a project is saved in (47.4): which one, whether everything is in
 * it, and the menu that saves, opens and goes back to the ones used lately. On the
 * dashboard, where no project is open, only the last two.
 */
export default function OcsMenu({ inProject = false }: { inProject?: boolean }) {
  const t = useDesktopCopy()
  const menu = useMenu()
  const projectId = useStore((s) => s.activeProjectId)
  const file = useOcsFiles((s) => (inProject ? s.links[projectId] : undefined))
  const saving = useOcsFiles((s) => inProject && projectId in s.saving)
  const ahead = useOcsFiles((s) => s.ahead.has(projectId))
  const trouble = useOcsFiles((s) => (inProject ? s.elsewhere[projectId] : undefined))
  const recent = useOcsFiles((s) => s.recent)
  useEffect(() => {
    if (menu.open) void readRecent().catch(console.error)
  }, [menu.open])

  const state = !file ? null : saving ? t.ocsSaving : trouble ? t.ocsTrouble[trouble] : ahead ? t.ocsAhead : t.ocsInIt
  const entries: MenuEntry[] = [
    ...(inProject
      ? ([
          { id: 'save', label: file ? t.ocsSave : t.ocsSaveFirst, icon: ActionIcon.Export, shortcut: `${MOD}S`, disabled: saving, onSelect: () => void saveProject(projectId) },
          ...(file ? [{ id: 'save-as', label: t.ocsSaveAs, icon: ActionIcon.Export, shortcut: `${MOD}${SHIFT}S`, disabled: saving, onSelect: () => void saveProject(projectId, true) }] : []),
          ...(file && trouble === 'changed' ? [{ id: 'theirs', label: t.ocsOpenTheirs, icon: IcFile, onSelect: opening(() => openFile({ ...file, size: null })) }] : []),
          ...(file && trouble !== 'gone' ? [{ id: 'show', label: t.folderShow, icon: IcExternal, onSelect: opening(() => showFile(file.path)) }] : []),
          { id: 'sep-1', separator: true },
        ] satisfies MenuEntry[])
      : []),
    { id: 'open', label: t.ocsOpen, icon: IcPlus, shortcut: `${MOD}O`, onSelect: opening(pickFile) },
    ...(recent.length ? [{ id: 'sep-2', separator: true } as const] : []),
    ...recent.map(
      (r): MenuEntry => ({
        id: r.path,
        label: r.name,
        icon: IcFile,
        disabled: !r.stamp,
        disabledReason: r.stamp ? undefined : t.folderMissing,
        onSelect: opening(() => openFile(r)),
        contextMenu: [{ id: 'forget', label: t.folderForget, icon: IcX, onSelect: opening(() => forgetFile(r.path)) }],
      }),
    ),
  ]
  const Icon = trouble ? IcAlert : IcFile

  return (
    <>
      <button
        {...menuTriggerProps(menu)}
        className={inProject ? 'mx-3 mb-2 flex min-h-7 min-w-0 cursor-pointer items-center gap-2 text-left text-[12px]' : 'dh-place mt-1'}
        title={file?.path ?? t.ocsHint}
        aria-label={file ? t.ocsOf(file.name, state ?? '') : inProject ? t.ocsNone : t.ocsFiles}
      >
        <Icon size={inProject ? 14 : 16} className={`flex-none ${trouble ? 'text-warn' : ''}`} aria-hidden />
        <span className={`min-w-0 flex-1 truncate ${file ? '' : 'text-muted'}`}>{file?.name ?? (inProject ? t.ocsNone : t.ocsFiles)}</span>
        {state && <span className={`flex-none text-[11px] ${trouble || ahead ? 'text-ink' : 'text-muted'}`}>{state}</span>}
        <IcChevronDown size={11} className="flex-none text-muted" aria-hidden />
      </button>
      {file && <span role="status" className="sr-only">{trouble || saving ? state : ''}</span>}
      <ContextMenu menu={menu} entries={entries} label={t.ocsFiles} />
    </>
  )
}
