import { useEffect, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { ContextMenu, menuTriggerProps } from '@/components/ui/ContextMenu'
import { ProjectTile } from './look'
import { useProjectActions } from './useProjectActions'
import { IcMore } from '@/components/Icons'
import type { Project } from '@/types/model'

/**
 * A project in the dashboard's navigation tree, with the same menu the card
 * has (24.3).
 *
 * Its own component because the menu is stateful — one controller per row —
 * and a hook cannot be called inside the `.map()` that draws the tree. The
 * *contents* of the menu are not restated here: they come from the same
 * `useProjectActions` the card uses, which is the entire point of building
 * the list as data rather than as markup.
 *
 * The row is denser than a card, so the `⋯` appears on hover and on focus
 * rather than permanently — and stays a real tab stop either way, because a
 * control that only exists under a pointer is a control a keyboard cannot
 * reach.
 */
export function NavProjectRow({ project }: { project: Project }) {
  const t = useI18n()
  const setActiveProject = useStore((s) => s.setActiveProject)
  const { menu, entries, renaming, commitRename, cancelRename } = useProjectActions(project)
  const nameInput = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState(project.name)

  /**
   * *Rename* from this row's menu renames here, inline, as it does on the
   * card (#780). The menu used to set the shared `renaming` flag and then
   * nothing on the row read it, so the menu closed and the name sat still.
   */
  useEffect(() => {
    if (!renaming) return
    setDraft(project.name)
    const timer = window.setTimeout(() => {
      nameInput.current?.focus()
      nameInput.current?.select()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [renaming, project.name])

  return (
    <div
      className="group flex min-h-9 w-full items-center gap-1 rounded-full pr-1.5 hover:bg-panel2"
      onContextMenu={menu.onContextMenu}
    >
      {renaming ? (
        <input
          ref={nameInput}
          className="field mx-1 min-w-0 flex-1 !py-0.5 text-[12px]"
          value={draft}
          aria-label={t.projectMenu.renameLabel(project.name)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => commitRename(draft)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') commitRename(draft)
            if (e.key === 'Escape') cancelRename()
          }}
        />
      ) : (
        <button
          className="flex min-h-6 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-full py-1 pr-1 pl-2.5 text-left text-[13.5px] font-medium text-ink"
          onClick={() => setActiveProject(project.id)}
          aria-label={t.dashboard.openProject(project.name)}
        >
          <ProjectTile color={project.color} icon={project.icon} size={24} />
          <span className="min-w-0 flex-1 truncate">{project.name}</span>
        </button>
      )}
      <button
        {...menuTriggerProps(menu)}
        className="icon-btn h-6 w-6 flex-none opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
        aria-label={t.projectMenu.more(project.name)}
      >
        <IcMore size={12} className="text-muted" />
      </button>
      <ContextMenu menu={menu} entries={entries} label={t.projectMenu.label(project.name)} />
    </div>
  )
}
