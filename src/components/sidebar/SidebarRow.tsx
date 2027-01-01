import { useStore } from '@/store/useStore'
import { useWorkspaceLayoutStore } from '@/store/workspaceLayoutStore'
import { useOpenEntity } from '@/lib/tabs/openEntity'
import type { NavEntityKind } from '@/lib/nav/navUrl'
import type { ViewMode } from '@/types/model'
import { useI18n } from '@/lib/i18n'
import { useCan } from '@/lib/collab/useCollab'
import { pressable } from '@/lib/a11y/pressable'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { KindTile } from '@/components/dashboard/look'
import { IcTrash } from '@/components/Icons'

export type RowKind = NavEntityKind | 'board'

/** The section that shows a file of each kind. The creative ones ask their tool. */
const SECTION: Partial<Record<RowKind, ViewMode>> = {
  note: 'doc',
  doc: 'doc',
  asset: 'doc',
  sheet: 'sheet',
  present: 'presentation',
  code: 'code',
}

/**
 * Whether a row is what is on screen, which is the only thing the filled row
 * says. Every mode remembers its last file and its last board, so "selected"
 * filled two rows at once: the document being written and the board behind it.
 */
export function useOnScreen(): (kind: RowKind, id: string) => boolean {
  const viewMode = useStore((s) => s.viewMode)
  const activeBoardId = useStore((s) => s.activeBoardId)
  const open = useOpenEntity()
  const beside = useWorkspaceLayoutStore((s) => (s.split ? s.secondaryContent : null))
  return (kind, id) =>
    kind === 'board'
      ? id === activeBoardId && (viewMode === 'board' || beside === 'board')
      : open?.kind === kind && open.id === id && SECTION[kind] === viewMode
}

/**
 * One file or board in the sidebar: its tile, its name, what it measures, and
 * the bin. The row is clicked anywhere and dragged; its name is the button.
 */
export function SidebarRow({
  kind,
  id,
  name,
  hint,
  count,
  on,
  dragMime,
  onOpen,
  remove,
}: {
  kind: RowKind
  id: string
  name: string
  hint?: string
  count?: string | number
  /** It is what is on screen. */
  on: boolean
  /** What it is dragged as; absent, it is not dragged. */
  dragMime?: string
  onOpen: () => void
  /** `body` is asked when the bin is pressed: what a file is used by can change. */
  remove?: { action: string; title: string; body: () => string; confirm: string; cancel?: string; run: () => void }
}) {
  const sb = useI18n().sidebar
  const mayDelete = useCan('content.delete')
  return (
    <div
      draggable={!!dragMime}
      onDragStart={
        dragMime
          ? (e) => {
              e.dataTransfer.setData(dragMime, id)
              e.dataTransfer.effectAllowed = kind === 'board' ? 'move' : 'copyMove'
            }
          : undefined
      }
      onClick={onOpen}
      title={hint}
      data-on={on || undefined}
      className={`sb-row group ${dragMime && kind !== 'board' ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
    >
      <KindTile kind={kind} size={22} />
      <span {...pressable} aria-current={on || undefined} className="sb-name">
        {name}
      </span>
      {count !== undefined && <span className="sb-n">{count}</span>}
      {remove && mayDelete && (
        <button
          className="icon-btn hidden h-6 w-6 group-focus-within:flex group-hover:flex"
          title={remove.action}
          aria-label={sb.deleteNamed(remove.action, name)}
          onClick={async (e) => {
            e.stopPropagation()
            const { title, confirm: confirmLabel, cancel: cancelLabel } = remove
            if (await confirmDialog({ title, body: remove.body(), confirmLabel, cancelLabel, danger: true })) remove.run()
          }}
        >
          <IcTrash size={11} />
        </button>
      )}
    </div>
  )
}
