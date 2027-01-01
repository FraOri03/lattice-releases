import { createPortal } from 'react-dom'
import { useProjectDrag } from '@/lib/dashboard/projectDrag'
import { IcFolder } from '@/components/Icons'

/**
 * What follows the pointer during a project drag (24.8).
 *
 * Portalled and `pointer-events: none`, for the reason the whole gesture is
 * built on hit-testing: the layer must never be what `elementFromPoint` finds
 * under the cursor, or the drag would be permanently hovering itself.
 *
 * `aria-hidden`, because there is nothing here for a screen reader to do. The
 * keyboard route to this action is the menu (24.3), which announces its own
 * result — a live region narrating a pointer gesture would be reading out
 * something its listener cannot perform.
 */
export function ProjectDragLayer() {
  const { projectId, projectName, point, over } = useProjectDrag()
  if (!projectId || !point) return null

  return createPortal(
    <div
      aria-hidden
      className="pointer-events-none fixed z-[95] flex items-center gap-1.5 rounded-lg border border-bord bg-panel px-2 py-1 text-[11.5px] shadow-xl"
      style={{
        left: point.x + 10,
        top: point.y + 10,
        // the chip says whether letting go will do anything
        opacity: over ? 1 : 0.65,
        borderColor: over ? 'var(--accent)' : undefined,
      }}
    >
      <IcFolder size={11} className="flex-none text-muted" />
      <span className="max-w-40 truncate">{projectName}</span>
    </div>,
    document.body,
  )
}
