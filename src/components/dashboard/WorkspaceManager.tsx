import { useMemo, useRef, useState } from 'react'
import { WorkspaceIcon } from '@/components/dashboard/WorkspaceIcon'
import { useStore } from '@/store/useStore'
import { useUiStore } from '@/store/useUiStore'
import { useCollabStore } from '@/lib/collab/collabStore'
import { currentIdentity } from '@/lib/collab/CollaborationProvider'
import { useSyncStore } from '@/lib/sync/syncStore'
import { useI18n } from '@/lib/i18n'
import { announce } from '@/lib/a11y/announcer'
import { formatBytes } from '@/lib/media'
import { displayAddress } from '@/lib/auth/addressAlias'
import { useModal } from '@/lib/ui/focusTrap'
import { sortWorkspaces } from '@/lib/dashboard/workspaceMenu'
import { workspaceFacts } from '@/lib/dashboard/workspaceFacts'
import { useProjectDrag } from '@/lib/dashboard/projectDrag'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { InfoPopover } from '@/components/ui/InfoPopover'
import { WorkspaceDialog } from './WorkspaceDialog'
import { IcArchive, IcCloud, IcCloudOff, IcEdit, IcLogOut, IcTrash, IcUserPlus, IcX } from '@/components/Icons'

/**
 * Manage workspaces (24.7).
 *
 * Every question a user had about a workspace — who else is in this, how much
 * is in it, am I the owner, is it syncing — could previously only be answered
 * project by project, or not at all. This is where workspaces and multiplayer
 * stop being two features side by side.
 *
 * It is also where a mockup most easily becomes a lie, so three things are
 * deliberately smaller than they could look:
 *
 * - **The people list is not a roster.** Membership is per project (see
 *   [`workspaceFacts`](../../lib/dashboard/workspaceFacts.ts)); this is who
 *   can reach a project in here, said in those words, with the count of
 *   projects each person came through. Documented in `docs/limitations.md`.
 * - **Storage is the measured asset figure**, from the same sum the storage
 *   panel uses. `vaultUsage` exists because a previous version of this number
 *   was wrong in a way that looked plausible, so nothing new is summed here.
 * - **Cloud sync reports the connection, not the intent.** The provider is the
 *   browser's, and the row says which one is in force rather than implying a
 *   per-workspace setting.
 *
 * **Leave workspace** is shown and disabled, with the reason. The issue asked
 * for a decided answer to "what happens to the projects the leaver owns", and
 * blocked-until-transferred is the answer — stated on the control, rather than
 * a button that silently orphans them.
 */
export function WorkspaceManager() {
  const t = useI18n()
  const open = useUiStore((s) => s.workspaceManagerOpen)
  const focusId = useUiStore((s) => s.workspaceManagerFocus)
  const setOpen = useUiStore((s) => s.setWorkspaceManagerOpen)

  const workspaces = useStore((s) => s.workspaces)
  const projects = useStore((s) => s.projects)
  const assets = useStore((s) => s.assets)
  const activeWorkspaceId = useStore((s) => s.activeWorkspaceId)
  const updateWorkspace = useStore((s) => s.updateWorkspace)
  const deleteWorkspace = useStore((s) => s.deleteWorkspace)
  const members = useCollabStore((s) => s.members)
  const provider = useSyncStore((s) => s.provider)

  /** The workspace a dragged project is over right now (24.8). */
  const dropping = useProjectDrag((s) => (s.projectId ? s.over : null))
  const panel = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [dialog, setDialog] = useState<{ mode: 'rename' | 'icon'; workspaceId: string } | null>(
    null,
  )

  useModal({ open, surface: panel, onClose: () => setOpen(false) })

  const listed = sortWorkspaces(Object.values(workspaces))
  const current = (selected ?? focusId ?? activeWorkspaceId) as string
  const workspace = workspaces[current] ?? listed[0]

  const facts = useMemo(
    () =>
      workspace
        ? workspaceFacts({
            workspace,
            projects,
            members,
            assets,
            myUserId: currentIdentity().userId,
          })
        : null,
    [workspace, projects, members, assets],
  )

  if (!open || !workspace || !facts) return null

  const deletable = listed.filter((ws) => !ws.personal)
  const synced = provider !== 'none'
  const SyncIcon = synced ? IcCloud : IcCloudOff

  const remove = () => {
    void (async () => {
      if (
        !(await confirmDialog({
          title: t.workspaceMenu.confirmDeleteTitle(workspace.name),
          body: t.workspaceMenu.confirmDeleteBody(facts.projects.length),
          confirmLabel: t.workspaceMenu.delete,
          cancelLabel: t.trash.cancel,
          danger: true,
        }))
      )
        return
      deleteWorkspace(workspace.id)
      announce(t.announcements.workspaceDeleted(workspace.name, facts.projects.length))
      setSelected(null)
    })()
  }

  /** A fact, with its own explanation rather than one paragraph for four. */
  const stat = (label: string, value: string, why: string, icon?: React.ReactNode) => (
    <div className="flex items-center gap-2 rounded-xl border border-bord bg-panel2 px-3 py-2">
      <span className="min-w-0 flex-1">
        <span className="block text-[10px] tracking-wide text-muted uppercase">{label}</span>
        <span className="flex items-center gap-1.5 text-[12.5px] font-medium">
          {icon}
          {value}
        </span>
      </span>
      <InfoPopover label={t.status.howAria(label)} title={label} tier="above-modal">
        <p className="text-[11.5px] leading-relaxed text-muted">{why}</p>
      </InfoPopover>
    </div>
  )

  return (
    <div
      className="modal-scrim-in fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false)
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="workspace-manager-title"
        className="modal-panel-in flex h-[520px] max-h-full w-full max-w-3xl overflow-hidden rounded-2xl border border-bord bg-panel shadow-2xl"
      >
        {/* the list */}
        <div className="flex w-56 flex-none flex-col border-r border-bord">
          <div className="flex-none px-3 pt-4 pb-2">
            <h2 id="workspace-manager-title" className="dh-dialog-title text-[13px] font-bold">
              {t.workspaceManager.title}
            </h2>
            <p className="mt-0.5 text-[10.5px] leading-snug text-muted">
              {t.workspaceManager.subtitle}
            </p>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto p-2" aria-label={t.workspaceManager.listLabel}>
            {listed.map((ws) => (
              <li key={ws.id}>
                <button
                  data-drop-target={ws.id}
                  className={`flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] ${
                    ws.id === workspace.id ? 'bg-panel2 font-semibold text-ink' : 'text-muted hover:text-ink'
                  } ${
                    // a target says it is one, and only while something is over it
                    dropping === ws.id ? 'ring-1 ring-accent' : ''
                  }`}
                  aria-current={ws.id === workspace.id}
                  onClick={() => setSelected(ws.id)}
                >
                  <WorkspaceIcon icon={ws.icon} size={13} />
                  <span className="min-w-0 flex-1 truncate">{ws.name}</span>
                  {ws.archived && (
                    <span className="flex-none rounded-full border border-bord px-1.5 text-[9px] text-muted">
                      {t.workspaceManager.archived}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>

        {/* the detail */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-none items-start gap-2 border-b border-bord px-4 py-3">
            <WorkspaceIcon icon={workspace.icon} size={18} className="mt-0.5" />
            <div className="min-w-0 flex-1">
              <h3 className="dh-dialog-title truncate text-[14px] font-bold">{workspace.name}</h3>
              {workspace.personal && (
                <span className="text-[10.5px] text-muted">{t.workspaceManager.personal}</span>
              )}
            </div>
            <button
              className="btn"
              onClick={() => setDialog({ mode: 'rename', workspaceId: workspace.id })}
            >
              <IcEdit size={11} /> {t.workspaceMenu.rename}
            </button>
            <button className="icon-btn" onClick={() => setOpen(false)} aria-label={t.workspaceManager.close}>
              <IcX size={14} />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {stat(
                t.workspaceManager.projects,
                String(facts.projects.length),
                t.workspaceManager.projectsWhy,
              )}
              {stat(
                t.workspaceManager.storage,
                formatBytes(facts.assetBytes) || '0 B',
                t.workspaceManager.storageWhy,
              )}
              {stat(
                t.workspaceManager.cloudSync,
                synced ? t.workspaceManager.connected : t.workspaceManager.notConnected,
                t.workspaceManager.syncWhy,
                <SyncIcon size={12} aria-hidden />,
              )}
            </div>

            <div className="mt-5 flex items-center gap-2">
              <h4 className="min-w-0 flex-1 text-[12px] font-semibold">
                {t.workspaceManager.people}
              </h4>
              {/* invitations are per project, and the button says so rather
                  than opening a flow that cannot exist at this level */}
              <button
                className="btn"
                disabled
                title={t.workspaceManager.inviteWhy}
                aria-label={`${t.workspaceManager.invite} — ${t.workspaceManager.inviteWhy}`}
              >
                <IcUserPlus size={11} /> {t.workspaceManager.invite}
              </button>
            </div>
            <p className="mt-1 rounded-xl border border-bord bg-panel2 p-2.5 text-[11px] leading-relaxed text-muted">
              {t.workspaceManager.peopleWhy}
            </p>

            {facts.people.length === 0 ? (
              <p className="mt-2 text-[11.5px] text-muted">{t.workspaceManager.noPeople}</p>
            ) : (
              <ul className="mt-2 flex flex-col gap-1">
                {facts.people.map((person) => (
                  <li
                    key={person.userId}
                    className="flex items-center gap-2 rounded-xl border border-bord px-3 py-1.5"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-medium">
                        {person.name || displayAddress(person.email)}
                      </span>
                      <span className="block truncate text-[10.5px] text-muted">
                        {displayAddress(person.email)} · {t.workspaceManager.viaProjects(person.projects)}
                      </span>
                    </span>
                    <span className="flex-none text-[11px] text-muted">{t.roles[person.role]}</span>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-6 flex flex-wrap gap-2 border-t border-bord pt-3">
              <button
                className="btn"
                disabled={workspace.personal}
                title={workspace.personal ? t.workspaceMenu.personalWhy : undefined}
                onClick={() => {
                  updateWorkspace(workspace.id, { archived: !workspace.archived })
                  announce(
                    workspace.archived
                      ? t.announcements.workspaceUnarchived(workspace.name)
                      : t.announcements.workspaceArchived(workspace.name),
                  )
                }}
              >
                <IcArchive size={11} />
                {workspace.archived ? t.workspaceMenu.unarchive : t.workspaceMenu.archive}
              </button>
              {/* shown and disabled, with the reason: the projects a leaver
                  owns would be left with no owner, and orphaning them
                  silently is the one answer that is not defensible */}
              <button
                className="btn"
                disabled
                title={t.workspaceManager.leaveWhy}
                aria-label={`${t.workspaceManager.leave} — ${t.workspaceManager.leaveWhy}`}
              >
                <IcLogOut size={11} /> {t.workspaceManager.leave}
              </button>
              <div className="flex-1" />
              <button
                className="btn border-[#f24822]/50 bg-[#f24822]/15 text-danger hover:!border-[#f24822]"
                disabled={workspace.personal || deletable.length <= 1}
                title={
                  workspace.personal
                    ? t.workspaceMenu.personalWhy
                    : deletable.length <= 1
                      ? t.workspaceMenu.lastWhy
                      : undefined
                }
                onClick={remove}
              >
                <IcTrash size={11} /> {t.workspaceMenu.delete}
              </button>
            </div>
          </div>
        </div>
      </div>

      {dialog && (
        <WorkspaceDialog
          mode={dialog.mode}
          workspaceId={dialog.workspaceId}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  )
}
