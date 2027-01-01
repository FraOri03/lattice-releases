import { ProjectTile } from '@/components/dashboard/look'
import { useEffect, useRef, useState } from 'react'
import { WorkspaceIcon, useWorkspaceIconName } from '@/components/dashboard/WorkspaceIcon'
import { useDismissLayer } from '@/lib/ui/dismissLayer'
import { useStore } from '@/store/useStore'
import { useUiStore } from '@/store/useUiStore'
import { useActiveProject, useRecentProjects } from '@/lib/projects/ProjectStore'
import { groupProjects, PROJECT_ICONS } from '@/lib/projects/ProjectRegistry'
import type { Project } from '@/types/model'
import { ColorSwatches } from '@/components/ui/ColorSwatches'
import { TitleInput } from '@/components/ui/TitleInput'
import { useModal } from '@/lib/ui/focusTrap'
import { confirmDialog, promptDialog } from '@/components/ui/ConfirmDialog'
import {
  IcArchive,
  IcCheck,
  IcChevronDown,
  IcClock,
  IcPlus,
  IcSettings,
  IcStar,
  IcTrash,
  IcX,
} from '@/components/Icons'
import { shellCopy } from '@/lib/i18n/shellMessages'
import { useLocale } from '@/lib/i18n'

/** Project switcher (ChatGPT/Claude-style spaces) for the sidebar top. */
export function ProjectSwitcher() {
  const tx = shellCopy[useLocale()]
  const project = useActiveProject()
  const projects = useStore((s) => s.projects)
  const workspaces = useStore((s) => s.workspaces)
  const activeWorkspaceId = useStore((s) => s.activeWorkspaceId)
  const setActiveWorkspace = useStore((s) => s.setActiveWorkspace)
  const setNewProjectOpen = useUiStore((s) => s.setNewProjectOpen)
  const createWorkspace = useStore((s) => s.createWorkspace)
  const updateWorkspace = useStore((s) => s.updateWorkspace)
  const deleteWorkspace = useStore((s) => s.deleteWorkspace)
  const setActiveProject = useStore((s) => s.setActiveProject)
  const updateProject = useStore((s) => s.updateProject)
  const recent = useRecentProjects(4)
  const setProjectDialogOpen = useUiStore((s) => s.setProjectDialogOpen)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  // Escape arrives with the shared layer; the hand-rolled listener this
  // replaces only ever handled the pointer.
  useDismissLayer({ open, onDismiss: () => setOpen(false), surface: ref })

  if (!project) return null
  const activeWorkspace = workspaces[activeWorkspaceId]
  // only this workspace's projects appear in the switcher
  const wsProjects = activeWorkspace
    ? Object.values(projects).filter((p) => activeWorkspace.projectIds.includes(p.id))
    : Object.values(projects)
  const groups = groupProjects(wsProjects)
  const wsList = Object.values(workspaces).sort((a, b) =>
    a.personal === b.personal ? a.name.localeCompare(b.name) : a.personal ? -1 : 1,
  )

  const row = (p: Project, hint?: React.ReactNode) => (
    <button
      key={p.id}
      className={`flex w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[13px] ${
        p.id === project.id ? 'bg-panel2 font-semibold text-ink' : 'text-ink hover:bg-panel2/60'
      }`}
      onClick={() => {
        setActiveProject(p.id)
        setOpen(false)
      }}
    >
      <ProjectTile color={p.color} icon={p.icon} size={22} />
      <span className="min-w-0 flex-1 truncate">{p.name}</span>
      {hint}
      {p.starred && <IcStar size={11} className="flex-none text-[#ffcd29]" />}
      {p.id === project.id && <IcCheck size={12} className="flex-none text-accent" />}
    </button>
  )

  return (
    <div className="relative px-3 pb-2" ref={ref}>
      <button
        className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-2xl border border-transparent bg-panel px-2.5 py-2 hover:border-ink"
        onClick={() => setOpen((v) => !v)}
        title={project.description || project.name}
      >
        <ProjectTile color={project.color} icon={project.icon} size={30} />
        <span className="min-w-0 flex-1 truncate text-left text-[14px] font-bold">
          {project.name}
        </span>
        <IcChevronDown size={12} className="flex-none text-muted" />
      </button>

      {open && (
        <div className="popover-in absolute top-full right-3 left-3 z-50 mt-1 max-h-[60vh] overflow-y-auto rounded-2xl border border-bord bg-panel p-2 shadow-xl">
          <div className="px-2 pt-1 pb-0.5 text-[12px] font-semibold text-muted">
            {tx.workspaces}
          </div>
          {wsList
            .filter((ws) => !ws.archived || ws.id === activeWorkspaceId)
            .map((ws) => (
              <div key={ws.id} className="group/ws flex items-center">
                <button
                  className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[13px] ${
                    ws.id === activeWorkspaceId
                      ? 'bg-panel2 text-ink'
                      : 'text-muted hover:bg-panel2/60'
                  }`}
                  onClick={() => {
                    setActiveWorkspace(ws.id)
                    setOpen(false)
                  }}
                  aria-current={ws.id === activeWorkspaceId}
                >
                  <WorkspaceIcon icon={ws.icon} size={13} />
                  <span className="min-w-0 flex-1 truncate">
                    {ws.name}
                    {ws.archived ? ' (archived)' : ''}
                  </span>
                  <span className="text-[10px] text-muted">
                    {ws.projectIds.length} prj
                  </span>
                  {ws.id === activeWorkspaceId && (
                    <IcCheck size={12} className="flex-none text-accent" />
                  )}
                </button>
                {!ws.personal && (
                  <span className="hidden flex-none gap-0.5 group-hover/ws:flex">
                    <button
                      className="icon-btn h-6 w-6"
                      title={ws.archived ? tx.unarchiveWorkspace : tx.archiveWorkspace}
                      aria-label={ws.archived ? tx.unarchiveNamed(ws.name) : tx.archiveNamed(ws.name)}
                      onClick={() => updateWorkspace(ws.id, { archived: !ws.archived })}
                    >
                      <IcArchive size={10} />
                    </button>
                    <button
                      className="icon-btn h-6 w-6 text-danger"
                      title={tx.deleteWorkspaceItsProjects}
                      aria-label={tx.deleteNamed(ws.name)}
                      onClick={async () => {
                        if (
                          await confirmDialog({
                            title: tx.deleteWorkspaceTitle(ws.name),
                            body: tx.deleteWorkspaceBody(ws.projectIds.length),
                            confirmLabel: tx.deleteWorkspace,
                            danger: true,
                          })
                        )
                          deleteWorkspace(ws.id)
                      }}
                    >
                      <IcTrash size={10} />
                    </button>
                  </span>
                )}
              </div>
            ))}
          <button
            className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-[12px] text-muted hover:bg-panel2 hover:text-ink"
            onClick={async () => {
              const name = await promptDialog({ title: tx.newWorkspace, label: tx.workspaceName, initialValue: tx.teamWorkspace })
              if (!name?.trim()) return
              const id = createWorkspace({ name: name.trim() })
              setActiveWorkspace(id)
              setOpen(false)
            }}
          >
            <IcPlus size={12} /> {tx.newWorkspace}
          </button>
          <div className="mx-1 my-1 h-px bg-bord" role="separator" />
          {groups.starred.length > 0 && (
            <>
              <div className="px-2 pt-1 pb-0.5 text-[12px] font-semibold text-muted">
                {tx.starred}
              </div>
              {groups.starred.map((p) => row(p))}
            </>
          )}
          {recent.filter((p) => p.id !== project.id).length > 0 && (
            <>
              <div className="px-2 pt-2 pb-0.5 text-[12px] font-semibold text-muted">
                {tx.recent}
              </div>
              {recent
                .filter((p) => p.id !== project.id && !p.starred)
                .map((p) => row(p, <IcClock size={10} className="flex-none text-muted" />))}
            </>
          )}
          {groups.active.length > 0 && (
            <>
              <div className="px-2 pt-2 pb-0.5 text-[12px] font-semibold text-muted">
                {tx.projects}
              </div>
              {groups.active.map((p) => row(p))}
            </>
          )}
          {groups.archived.length > 0 && (
            <>
              <div className="px-2 pt-2 pb-0.5 text-[12px] font-semibold text-muted">
                {tx.archived}
              </div>
              {groups.archived.map((p) =>
                row(p, <IcArchive size={10} className="flex-none text-muted" />),
              )}
            </>
          )}
          <div className="mt-1 flex gap-1 border-t border-bord pt-1.5">
            <button
              className="flex flex-1 cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-[12px] text-muted hover:bg-panel2 hover:text-ink"
              onClick={() => {
                // 24.1: the dialog decides, and nothing exists until it does
                setOpen(false)
                setNewProjectOpen(true)
              }}
            >
              <IcPlus size={12} /> {tx.newProject}
            </button>
            <button
              className="flex cursor-pointer items-center gap-1.5 rounded-xl px-2.5 py-2 text-[12px] text-muted hover:bg-panel2 hover:text-ink"
              title={tx.projectSettings}
              onClick={() => {
                setOpen(false)
                setProjectDialogOpen(true)
              }}
            >
              <IcSettings size={12} />
            </button>
          </div>
        </div>
      )}

      <ProjectDialog
        project={project}
        updateProject={updateProject}
      />
    </div>
  )
}

/** Modal for editing the active project: name, icon, color, description, archive, delete. */
function ProjectDialog({
  project,
  updateProject,
}: {
  project: Project
  updateProject: (id: string, patch: Partial<Omit<Project, 'id'>>) => void
}) {
  const tx = shellCopy[useLocale()]
  const iconName = useWorkspaceIconName()
  const open = useUiStore((s) => s.projectDialogOpen)
  const setOpen = useUiStore((s) => s.setProjectDialogOpen)
  const deleteProject = useStore((s) => s.deleteProject)
  const projectCount = useStore((s) => Object.keys(s.projects).length)
  const workspaces = useStore((s) => s.workspaces)
  const moveProjectToWorkspace = useStore((s) => s.moveProjectToWorkspace)
  const containingWs = Object.values(workspaces).find((ws) =>
    ws.projectIds.includes(project.id),
  )

  // the name it had when the dialog opened: what an emptied one goes back to
  const opened = useRef(project.name)
  useEffect(() => {
    if (open) opened.current = useStore.getState().projects[project.id]?.name || opened.current
  }, [open, project.id])
  const panel = useRef<HTMLDivElement>(null)
  useModal({ open, surface: panel, onClose: () => setOpen(false) })

  if (!open) return null

  return (
    <div
      className="modal-scrim-in fixed inset-0 z-50 flex items-center justify-center bg-black/50"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false)
      }}
    >
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby="project-settings-title" className="modal-panel-in w-[420px] rounded-2xl border border-bord bg-panel p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 id="project-settings-title" className="text-[14px] font-bold">{tx.projectSettings}</h2>
          <button className="icon-btn" aria-label={tx.closeProjectSettings} onClick={() => setOpen(false)}>
            <IcX size={14} />
          </button>
        </div>

        <label htmlFor="project-settings-name" className="mb-1 block text-[11px] font-medium text-muted">{tx.name}</label>
        <TitleInput
          className="field mb-3"
          id="project-settings-name"
          value={project.name}
          fallback={opened.current}
          onSave={(name) => updateProject(project.id, { name })}
        />

        <label htmlFor="project-settings-description" className="mb-1 block text-[11px] font-medium text-muted">{tx.description}</label>
        <textarea
          id="project-settings-description"
          className="field mb-3 h-16 resize-none"
          value={project.description}
          placeholder={tx.whatIsThisProject}
          onChange={(e) => updateProject(project.id, { description: e.target.value })}
        />

        <label className="mb-1 block text-[11px] font-medium text-muted">{tx.icon}</label>
        <div className="mb-3 flex flex-wrap gap-1">
          {PROJECT_ICONS.map((icon) => (
            <button
              key={icon}
              type="button"
              aria-pressed={project.icon === icon}
              aria-label={iconName(icon)}
              title={iconName(icon)}
              className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-[28%] border ${
                project.icon === icon
                  ? 'border-accent bg-accent/10'
                  : 'border-bord hover:border-accent'
              }`}
              onClick={() => updateProject(project.id, { icon })}
            >
              <WorkspaceIcon icon={icon} size={16} />
            </button>
          ))}
        </div>

        <label className="mb-1 block text-[11px] font-medium text-muted">{tx.workspace}</label>
        <select
          className="field mb-3 cursor-pointer"
          value={containingWs?.id ?? ''}
          aria-label={tx.moveProjectToWorkspace}
          onChange={(e) => moveProjectToWorkspace(project.id, e.target.value)}
        >
          {Object.values(workspaces)
            .filter((ws) => !ws.archived || ws.id === containingWs?.id)
            .map((ws) => (
              <option key={ws.id} value={ws.id}>
                {ws.name}
              </option>
            ))}
        </select>

        <label className="mb-1 block text-[11px] font-medium text-muted">{tx.color}</label>
        <ColorSwatches className="mb-4 gap-1" value={project.color} onChange={(color) => updateProject(project.id, { color })} />

        <div className="flex items-center gap-2 border-t border-bord pt-3">
          <button
            className="btn"
            onClick={() => updateProject(project.id, { starred: !project.starred })}
          >
            <IcStar size={12} className={project.starred ? 'text-[#ffcd29]' : ''} />
            {project.starred ? tx.unstar : tx.star}
          </button>
          <button
            className="btn"
            onClick={() => updateProject(project.id, { archived: !project.archived })}
          >
            <IcArchive size={12} />
            {project.archived ? tx.unarchive : tx.archive}
          </button>
          <div className="flex-1" />
          <button
            className="btn !border-[#f24822]/50 !text-danger"
            disabled={projectCount <= 1}
            title={
              projectCount <= 1
                ? tx.theLastProjectCannot
                : tx.deleteTheProjectAnd
            }
            onClick={async () => {
              if (
                await confirmDialog({
                  title: tx.deleteProjectTitle(project.name),
                  body: tx.theProjectGoesTo,
                  confirmLabel: tx.deleteProject,
                  danger: true,
                })
              ) {
                setOpen(false)
                deleteProject(project.id)
              }
            }}
          >
            <IcTrash size={12} /> {tx.deleteIt}
          </button>
        </div>
      </div>
    </div>
  )
}
