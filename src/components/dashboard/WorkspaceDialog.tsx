import { useEffect, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { announce } from '@/lib/a11y/announcer'
import { useModal } from '@/lib/ui/focusTrap'
import { IcX } from '@/components/Icons'
import { WORKSPACE_ICONS, WorkspaceIcon, useWorkspaceIconName, workspaceArt } from './WorkspaceIcon'

/**
 * New workspace, and the same dialog in edit mode (24.6).
 *
 * Same contract as 24.1's: name and icon, `Cancel` and `Create workspace`,
 * and **nothing written until Create**. The old path was a
 * `window.prompt('Workspace name')` in the project switcher, which cannot
 * carry an icon, cannot be cancelled meaningfully on every platform, and
 * looks like the browser rather than like Lattice.
 *
 * Editing runs through the same component rather than a second one, because
 * *Rename* and *Change icon* are the same two fields with different focus —
 * and two dialogs over two fields is how they end up disagreeing about what a
 * blank name means.
 */
export function WorkspaceDialog({
  mode,
  workspaceId,
  onClose,
}: {
  mode: 'create' | 'rename' | 'icon'
  /** The workspace being edited. Ignored when creating. */
  workspaceId?: string
  onClose: () => void
}) {
  const t = useI18n()
  const workspaces = useStore((s) => s.workspaces)
  const createWorkspace = useStore((s) => s.createWorkspace)
  const updateWorkspace = useStore((s) => s.updateWorkspace)
  const setActiveWorkspace = useStore((s) => s.setActiveWorkspace)

  const existing = workspaceId ? workspaces[workspaceId] : undefined
  const panel = useRef<HTMLDivElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const iconRef = useRef<HTMLButtonElement>(null)
  const [name, setName] = useState(existing?.name ?? '')
  const [icon, setIcon] = useState<string>(existing?.icon ?? WORKSPACE_ICONS[1])
  const iconName = useWorkspaceIconName()
  // the choice a stored icon is, however its character was written (37.20)
  const chosen = workspaceArt(icon)?.name ?? icon

  // *Change icon* opens on the palette, *Rename* on the field: the item that
  // was chosen is the one the cursor should already be in
  useModal({ open: true, surface: panel, initial: mode === 'icon' ? iconRef : nameRef, onClose })

  useEffect(() => {
    setName(existing?.name ?? '')
    setIcon(existing?.icon ?? WORKSPACE_ICONS[1])
  }, [existing])

  const submit = () => {
    const trimmed = name.trim() || t.workspaceMenu.defaultName
    if (existing) {
      updateWorkspace(existing.id, { name: trimmed, icon })
      announce(t.announcements.workspaceUpdated(trimmed))
      onClose()
      return
    }
    const id = createWorkspace({ name: trimmed, icon })
    onClose()
    /*
     * It switches, and it says so. A new workspace you are not standing in is
     * a thing that appears to have done nothing; switching silently is a
     * surface that changed under you without a word. Both, and the
     * announcement is the only thing that carries it, since switching moves
     * no focus (13.1).
     */
    setActiveWorkspace(id)
    announce(t.announcements.workspaceCreated(trimmed))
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
        aria-labelledby="workspace-dialog-title"
        className="modal-panel-in w-[380px] rounded-2xl border border-bord bg-panel p-5 shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id="workspace-dialog-title" className="dh-dialog-title text-[14px] font-bold">
            {existing ? t.workspaceMenu.editTitle : t.workspaceMenu.createTitle}
          </h2>
          <button className="icon-btn" onClick={onClose} aria-label={t.newProject.close}>
            <IcX size={14} />
          </button>
        </div>

        <label className="mb-1 block text-[11px] font-medium text-muted" htmlFor="ws-name">
          {t.workspaceMenu.name}
        </label>
        <input
          id="ws-name"
          ref={nameRef}
          className="field mb-3"
          value={name}
          placeholder={t.workspaceMenu.defaultName}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
          }}
        />

        <span className="mb-1 block text-[11px] font-medium text-muted">
          {t.workspaceMenu.icon}
        </span>
        <div
          className="mb-4 flex flex-wrap gap-1"
          role="radiogroup"
          aria-label={t.workspaceMenu.icon}
        >
          {/* 37.20: drawn, as the owner's frame draws them, and named — where they were characters */}
          {WORKSPACE_ICONS.map((option, i) => {
            const on = chosen === (workspaceArt(option)?.name ?? option)
            return (
              <button
                key={option}
                ref={i === 0 ? iconRef : undefined}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={iconName(option)}
                title={iconName(option)}
                className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-[28%] border focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
                  on ? 'border-accent bg-accent/10 text-ink' : 'border-bord text-muted hover:border-accent hover:text-ink'
                }`}
                onClick={() => setIcon(option)}
              >
                <WorkspaceIcon icon={option} size={15} />
              </button>
            )
          })}
        </div>

        <div className="flex justify-end gap-2 border-t border-bord pt-3">
          <button className="btn" onClick={onClose}>
            {t.newProject.cancel}
          </button>
          <button
            className="btn border-accent/50 bg-accent/15 text-accent hover:!border-accent dh-primary"
            onClick={submit}
          >
            {existing ? t.workspaceMenu.save : t.workspaceMenu.create}
          </button>
        </div>
      </div>
    </div>
  )
}
