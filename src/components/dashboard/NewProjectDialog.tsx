import { useEffect, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useUiStore } from '@/store/useUiStore'
import { useSyncStore } from '@/lib/sync/syncStore'
import { useI18n } from '@/lib/i18n'
import { useFolderCopy } from '@/lib/i18n/projectFolderMessages'
import { detached } from '@/lib/async/detached'
import { announce } from '@/lib/a11y/announcer'
import { useModal } from '@/lib/ui/focusTrap'
import { PROJECT_ICONS } from '@/lib/projects/ProjectRegistry'
import type { CardColor } from '@/types/model'
import { IcChevronDown, IcChevronRight, IcCloud, IcFolder, IcX } from '@/components/Icons'
import { ColorSwatches } from '@/components/ui/ColorSwatches'
import { projectLook } from './look'
import { WorkspaceIcon, useWorkspaceIconName } from './WorkspaceIcon'

/**
 * New project (24.1) — the dialog that comes *before* the project.
 *
 * The button used to call `createProject()` and only then open the settings
 * dialog, which meant the object already existed by the time it was named: a
 * mis-click left a project called *New project*, a `Main board`, a row in the
 * active workspace, a `project.created` line in the activity log and — once
 * Drive sync is on — a folder on someone's Drive, with a Cancel button that
 * cancelled none of it. Naming a thing after making it is backwards, and it
 * is most of why the dashboard read as a viewer of records.
 *
 * So: **nothing is written until Create.** Every field lives in this
 * component's own state, and the whole object reaches the store in one
 * `createProject` call. Escape, the scrim and Cancel are all genuinely free.
 *
 * It also asks the question the old flow had nowhere to put — *which
 * workspace* — and answers it at creation time rather than by creating into
 * whichever one happened to be active and moving it afterwards.
 *
 * Name, workspace and where it is kept are in sight; description, icon and
 * colour are under *Customise*, because none of them is needed to start. There
 * is no *kind* row: a choice of one is not a choice, and it comes back with
 * the first kind that asks for something at creation time.
 */
export function NewProjectDialog({
  /** Where the workspace field starts. Defaults to the active workspace. */
  workspaceId,
}: {
  workspaceId?: string
} = {}) {
  const t = useI18n()
  const f = useFolderCopy()
  const iconName = useWorkspaceIconName()
  const open = useUiStore((s) => s.newProjectOpen)
  const setOpen = useUiStore((s) => s.setNewProjectOpen)
  const onClose = () => setOpen(false)
  const workspaces = useStore((s) => s.workspaces)
  const activeWorkspaceId = useStore((s) => s.activeWorkspaceId)
  const createProject = useStore((s) => s.createProject)
  const setActiveProject = useStore((s) => s.setActiveProject)
  const provider = useSyncStore((s) => s.provider)

  const panel = useRef<HTMLDivElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [icon, setIcon] = useState<string>(PROJECT_ICONS[1])
  const [color, setColor] = useState<CardColor>('blue')
  const [styling, setStyling] = useState(false)
  const [target, setTarget] = useState(workspaceId ?? activeWorkspaceId)

  useModal({ open, surface: panel, initial: nameRef, onClose })

  // a dialog opened twice is a fresh dialog: the state of a creation that was
  // cancelled is not a draft, it is a decision not to create anything
  useEffect(() => {
    if (!open) return
    setName('')
    setDescription('')
    setIcon(PROJECT_ICONS[1])
    setColor('blue')
    setStyling(false)
    setTarget(workspaceId ?? activeWorkspaceId)
  }, [open, workspaceId, activeWorkspaceId])

  if (!open) return null

  const options = Object.values(workspaces).filter((ws) => !ws.archived || ws.id === target)
  const synced = provider !== 'none'

  const create = () => {
    const trimmed = name.trim()
    const { navSurface, dashboardFolderId } = useStore.getState()
    const id = createProject(
      {
        // an empty name is not an empty title: the placeholder is what the
        // project is called if you press Create without typing
        name: trimmed || t.newProject.defaultName,
        description: description.trim(),
        icon,
        color,
      },
      // made from inside a folder, it goes in it: `createProject` ignores one of another workspace
      { workspaceId: target, folderId: navSurface === 'dashboard' ? dashboardFolderId : null },
    )
    onClose()
    setActiveProject(id)
    announce(t.announcements.projectCreated(trimmed || t.newProject.defaultName, workspaces[target]?.name ?? ''))
  }

  return (
    <div
      className="modal-scrim-in fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-project-title"
        /* block flow, not a flex column: a scrollable column shrinks its own
           children, and the fields inside were being squashed to a few pixels
           by the panel that was supposed to be containing them */
        className="modal-panel-in max-h-full w-[440px] scroll-pb-20 overflow-y-auto rounded-2xl border border-bord bg-panel p-5 shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id="new-project-title" className="dh-dialog-title text-[14px] font-bold">
            {t.newProject.title}
          </h2>
          <button className="icon-btn" onClick={onClose} aria-label={t.newProject.close}>
            <IcX size={14} />
          </button>
        </div>

        <label className="mb-1 block text-[11px] font-medium text-muted" htmlFor="np-name">
          {t.newProject.name}
        </label>
        <input
          id="np-name"
          ref={nameRef}
          className="field mb-3"
          value={name}
          /* a placeholder, never a pre-filled value: typing a name should not
             have to begin with a select-all */
          placeholder={t.newProject.defaultName}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') create()
          }}
        />

        <label className="mb-1 block text-[11px] font-medium text-muted" htmlFor="np-workspace">
          {t.newProject.workspace}
        </label>
        <select
          id="np-workspace"
          className="field mb-1 cursor-pointer"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
        >
          {options.map((ws) => (
            <option key={ws.id} value={ws.id}>
              {ws.name}
            </option>
          ))}
        </select>
        <p className="mb-3 text-[10.5px] text-muted">{t.newProject.workspaceWhy}</p>

        {/*
          Storage is a statement, not a choice — because a choice would be a
          lie. The vault is mirrored as a whole or not at all: `Project` has no
          per-project sync flag, and the provider lives in `syncStore` for the
          browser. So the row that is not in force says exactly what would have
          to change for it to be, which is what 24.1 asks of this field.
        */}
        <span className="mb-1 block text-[11px] font-medium text-muted">
          {t.newProject.storage}
        </span>
        <ul className="mb-3 flex flex-col gap-1">
          {(
            [
              {
                id: 'local',
                on: !synced,
                Icon: IcFolder,
                label: t.newProject.storageLocal,
                why: synced ? t.newProject.storageLocalOff : t.newProject.storageLocalWhy,
              },
              {
                id: 'drive',
                on: synced,
                Icon: IcCloud,
                label: t.newProject.storageDrive,
                why: synced ? t.newProject.storageDriveWhy : t.newProject.storageDriveOff,
              },
            ] as const
          ).map((row) => (
            <li
              key={row.id}
              className={`flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-[11.5px] ${
                row.on ? 'border-bord bg-panel2' : 'border-bord/60 text-muted'
              }`}
            >
              <row.Icon size={12} className="mt-[3px] flex-none" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">
                  {row.label}
                  {row.on && (
                    <span className="ml-1.5 text-[10px] font-normal text-muted">
                      {t.newProject.storageInUse}
                    </span>
                  )}
                </span>
                <span className="mt-0.5 block text-[10.5px] leading-snug text-muted">
                  {row.why}
                </span>
              </span>
            </li>
          ))}
        </ul>

        {/* what a project looks like is not needed to make one: the defaults are
            good, and all three can be changed later from its settings */}
        <button
          type="button"
          className="mb-3 flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-lg text-left text-[12px] font-medium"
          aria-expanded={styling}
          onClick={() => setStyling((v) => !v)}
        >
          {styling ? <IcChevronDown size={12} aria-hidden /> : <IcChevronRight size={12} aria-hidden />}
          {t.newProject.customise}
          <span className="font-normal text-muted">{t.newProject.customiseWhat}</span>
        </button>
        {styling && (
          <div className="mb-3 border-l border-bord pl-4">
            <label className="mb-1 block text-[11px] font-medium text-muted" htmlFor="np-description">
              {t.newProject.description}
            </label>
            <textarea
              id="np-description"
              className="field mb-3 h-14 resize-none"
              value={description}
              placeholder={t.newProject.descriptionHint}
              onChange={(e) => setDescription(e.target.value)}
            />

            <span className="mb-1 block text-[11px] font-medium text-muted">
              {t.newProject.icon}
            </span>
            <div className="mb-3 grid w-fit grid-cols-6 gap-1.5" role="radiogroup" aria-label={t.newProject.icon}>
              {PROJECT_ICONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={icon === option}
                  aria-label={iconName(option)}
                  title={iconName(option)}
                  className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-[28%] border ${
                    icon === option ? 'border-accent bg-accent/10' : 'border-bord hover:border-accent'
                  }`}
                  onClick={() => setIcon(option)}
                >
                  <WorkspaceIcon icon={option} size={16} />
                </button>
              ))}
            </div>

            <span className="mb-1 block text-[11px] font-medium text-muted">
              {t.newProject.color}
            </span>
            <ColorSwatches className="gap-1" value={color} onChange={setColor} paint={(c) => projectLook(c).field} />
          </div>
        )}

        {/* in a low window the fields scroll and the two buttons stay */}
        <div className="sticky -bottom-5 -mx-5 -mb-5 flex justify-end gap-2 border-t border-bord bg-panel px-5 pt-3 pb-5">
          {/* the other way to have a project here: one that somebody saved (47.4) */}
          <button
            className="mr-auto min-h-8 cursor-pointer text-[12px] font-medium text-accent hover:underline"
            onClick={() => {
              if (!__DESKTOP__) return fileRef.current?.click()
              onClose()
              void import('@/desktop/ocsFiles').then((files) => files.opening(files.pickFile)()).catch(detached('ocs'))
            }}
          >
            {f.openFile}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".ocs"
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? [])
              e.target.value = ''
              if (!files.length) return
              onClose()
              void import('@/lib/ocs/actions').then(({ openFiles }) => openFiles(files)).catch(detached('ocs'))
            }}
          />
          <button className="btn" onClick={onClose}>
            {t.newProject.cancel}
          </button>
          <button
            className="btn border-accent/50 bg-accent/15 text-accent hover:!border-accent dh-primary"
            onClick={create}
          >
            {t.newProject.create}
          </button>
        </div>
      </div>
    </div>
  )
}
