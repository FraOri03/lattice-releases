import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { useFolderCopy } from '@/lib/i18n/projectFolderMessages'
import { announce } from '@/lib/a11y/announcer'
import { findFolder, useFolderDialog } from '@/lib/dashboard/projectFolders'
import { useModal } from '@/lib/ui/focusTrap'
import { IcX } from '@/components/Icons'

/** Names a folder: a new one, or one that exists. Nothing is written until the button (24.1). */
export function FolderDialog({ folderId, projectId }: { folderId?: string; projectId?: string }) {
  const t = useI18n()
  const f = useFolderCopy()
  const existing = useStore((s) => findFolder(folderId, s.workspaces)?.folder)
  const createProjectFolder = useStore((s) => s.createProjectFolder)
  const renameProjectFolder = useStore((s) => s.renameProjectFolder)
  const panel = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(existing?.name ?? '')
  const close = () => useFolderDialog.setState({ open: null })
  useModal({ open: true, surface: panel, initial: field, onClose: close })
  const submit = () => {
    const next = name.trim() || existing?.name || f.defaultName
    if (existing) renameProjectFolder(existing.id, next)
    else createProjectFolder(next, projectId)
    announce(existing ? f.renamed(next) : f.created(next))
    close()
  }

  return createPortal(
    <div
      className="modal-scrim-in fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="folder-dialog-title"
        className="modal-panel-in w-[380px] rounded-2xl border border-bord bg-panel p-5 shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id="folder-dialog-title" className="dh-dialog-title">
            {existing ? f.renameTitle : f.createTitle}
          </h2>
          <button className="icon-btn" onClick={close} aria-label={t.newProject.close}>
            <IcX size={14} />
          </button>
        </div>
        <label className="mb-1 block text-[12px] font-medium text-muted" htmlFor="folder-name">
          {f.name}
        </label>
        <input
          id="folder-name"
          ref={field}
          className="field mb-5"
          value={name}
          placeholder={f.defaultName}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
          }}
        />
        <div className="flex justify-end gap-2">
          <button className="btn" onClick={close}>
            {t.newProject.cancel}
          </button>
          <button className="btn dh-primary" onClick={submit}>
            {existing ? f.save : f.create}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
