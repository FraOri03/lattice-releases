import { useState, type ReactNode } from 'react'
import { useStore } from '@/store/useStore'
import type { Folder, FolderCategory, SidebarSection } from '@/types/model'
import {
  applyAutoGroups,
  DRAG_MIME_FOR_CATEGORY,
  foldersOf,
  groupByFolder,
  type AutoGroup,
  type FoldableItem,
} from '@/lib/sidebar/folders'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import { useI18n } from '@/lib/i18n'
import {
  IcChevronDown,
  IcChevronRight,
  IcEdit,
  IcFolder,
  IcPlus,
  IcSection,
  IcTrash,
} from '@/components/Icons'

/**
 * One sidebar section (Boards, Documents, …) with collapsible user folders.
 *
 * Folders group items INSIDE a category, so the item rendering stays with
 * the caller — this component owns only the tree around it: collapse
 * state, folder CRUD, and the drop targets that move an item between
 * folders. Items publish their id on the category's existing drag MIME, so
 * dragging to the canvas keeps working unchanged.
 */

export interface SidebarCategoryProps<T extends FoldableItem> {
  /** The creative files have no folders: a section that is not a folder category is `flat`. */
  category: SidebarSection
  label: string
  items: T[]
  renderItem: (item: T) => ReactNode
  /** shown when the category has no items at all */
  emptyHint?: string
  /**
   * A search is on: `items` are its results. A category without any is not
   * drawn, nor a folder without any, and one that was closed opens on its own.
   */
  searching?: boolean
  /** create a new item of this kind (hidden for read-only roles) */
  onCreate?: () => void
  createLabel?: string
  /** false hides folder creation (read-only roles) */
  mayEditFolders?: boolean
  /**
   * No folder tree at all: one list, newest first. For categories that are
   * capture rather than filing (Notes) — an inbox you skim, not a cabinet
   * you organise. Any folder record a category once had is left untouched
   * in the store, and its items simply appear in the flat list.
   */
  flat?: boolean
  /**
   * Derived groups shown under the user folders, for items no folder
   * claims. Read-only: they come from the data, so there is nothing to
   * rename, delete or drop into.
   */
  autoGroups?: AutoGroup<T>[]
}

export function SidebarCategory<T extends FoldableItem>({
  category: section,
  label,
  items,
  renderItem,
  emptyHint,
  searching = false,
  onCreate,
  createLabel,
  mayEditFolders = true,
  flat = false,
  autoGroups,
}: SidebarCategoryProps<T>) {
  // what the folder machinery is asked for; a flat section never reaches it
  const category = section as FolderCategory
  const allFolders = useStore((s) => s.folders)
  const activeProjectId = useStore((s) => s.activeProjectId)
  const collapsedCategories = useStore((s) => s.collapsedCategories)
  const createFolder = useStore((s) => s.createFolder)
  const toggleCategoryCollapsed = useStore((s) => s.toggleCategoryCollapsed)
  const moveToFolder = useStore((s) => s.moveToFolder)
  const t = useI18n().sidebar

  const [dropTarget, setDropTarget] = useState<string | null>(null)
  // derived groups have no persisted record to collapse, so the open/shut
  // state lives here rather than in the store
  const [shutGroups, setShutGroups] = useState<string[]>([])

  const folders = flat ? [] : foldersOf(allFolders, category, activeProjectId)
  const { groups, unfiled } = groupByFolder(items, folders)
  const { groups: derived, rest } = applyAutoGroups(unfiled, autoGroups ?? [])
  const collapsed = !searching && collapsedCategories.includes(category)
  const mime = DRAG_MIME_FOR_CATEGORY[category]

  /** Accept a drop only when it carries this category's own item type. */
  const dragHasItem = (e: React.DragEvent) => e.dataTransfer.types.includes(mime)

  const onDropInto = (folderId: string | null) => (e: React.DragEvent) => {
    const itemId = e.dataTransfer.getData(mime)
    setDropTarget(null)
    if (!itemId) return
    e.preventDefault()
    e.stopPropagation()
    moveToFolder(category, itemId, folderId)
  }

  const dropProps = (key: string, folderId: string | null) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!dragHasItem(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move' as const
      setDropTarget(key)
    },
    onDragLeave: () => setDropTarget((t) => (t === key ? null : t)),
    onDrop: onDropInto(folderId),
  })

  if (searching && items.length === 0) return null

  return (
    <>
      <div className="sb-h">
        <button
          /* min-h-6: the row's own text is 10px, which made this a 15px-tall
             target — under the 24px floor of WCAG 2.2 SC 2.5.8, and this is a
             panel you open with a thumb below the Compact tier (12.2) */
          className="flex min-h-6 min-w-0 flex-1 cursor-pointer items-center gap-1 text-left"
          onClick={() => toggleCategoryCollapsed(category)}
          aria-expanded={!collapsed}
          title={collapsed ? t.expandCategory(label) : t.collapseCategory(label)}
        >
          {collapsed ? <IcChevronRight size={11} /> : <IcChevronDown size={11} />}
          <span className="truncate">{label}</span>
          {collapsed && items.length > 0 && (
            <span className="ml-1 text-[10px] font-normal text-muted">{items.length}</span>
          )}
        </button>
        {!collapsed && mayEditFolders && !flat && (
          <button
            className="icon-btn h-6 w-6"
            title={t.newFolderIn(label)}
            aria-label={t.newFolderIn(label)}
            onClick={() => createFolder(category, t.newFolder)}
          >
            <IcFolder size={12} />
          </button>
        )}
        {!collapsed && onCreate && (
          <button
            className="icon-btn h-6 w-6"
            title={createLabel}
            aria-label={createLabel}
            onClick={onCreate}
          >
            <IcPlus size={12} />
          </button>
        )}
      </div>

      {!collapsed && (
        <>
          {(searching ? groups.filter((g) => g.items.length > 0) : groups).map(({ folder, items: filed }) => (
            <FolderRow
              key={folder.id}
              folder={folder}
              count={filed.length}
              isDropTarget={dropTarget === folder.id}
              dropProps={dropProps(folder.id, folder.id)}
              forceOpen={searching}
              mayEdit={mayEditFolders}
            >
              {filed.map(renderItem)}
            </FolderRow>
          ))}

          {derived.map((group) => (
            <AutoGroupRow
              key={group.id}
              label={group.label}
              hint={group.hint}
              count={group.items.length}
              collapsed={shutGroups.includes(group.id)}
              onToggle={() =>
                setShutGroups((shut) =>
                  shut.includes(group.id)
                    ? shut.filter((id) => id !== group.id)
                    : [...shut, group.id],
                )
              }
            >
              {group.items.map(renderItem)}
            </AutoGroupRow>
          ))}

          {/* unfiled items double as the "move out of a folder" drop target */}
          <div
            className={`rounded-2xl ${
              dropTarget === '__unfiled__' ? 'bg-accent-soft ring-1 ring-accent' : ''
            }`}
            {...dropProps('__unfiled__', null)}
          >
            {rest.map(renderItem)}
            {!searching && folders.length > 0 && unfiled.length === 0 && (
              <div className="sb-hint">
                {t.unfiledDropHint}
              </div>
            )}
          </div>

          {items.length === 0 && emptyHint && (
            <div className="sb-hint">{emptyHint}</div>
          )}
        </>
      )}
    </>
  )
}

/**
 * A derived group's header. Deliberately thinner than FolderRow: no
 * rename, no delete, no drop target — the group is a reading of the data,
 * so the only thing the user owns here is whether it is open.
 */
function AutoGroupRow({
  label,
  hint,
  count,
  collapsed,
  onToggle,
  children,
}: {
  label: string
  hint?: string
  count: number
  collapsed: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <div>
      <button
        className="sb-row w-full cursor-pointer text-left"
        onClick={onToggle}
        aria-expanded={!collapsed}
        title={hint}
      >
        {collapsed ? <IcChevronRight size={11} /> : <IcChevronDown size={11} />}
        <IcSection size={13} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="sb-n">{count}</span>
      </button>
      {!collapsed && <div className="ml-3">{children}</div>}
    </div>
  )
}

function FolderRow({
  folder,
  count,
  children,
  isDropTarget,
  dropProps,
  forceOpen,
  mayEdit,
}: {
  folder: Folder
  count: number
  children: ReactNode
  isDropTarget: boolean
  dropProps: Record<string, unknown>
  /** a search found something in it */
  forceOpen: boolean
  mayEdit: boolean
}) {
  const toggleFolderCollapsed = useStore((s) => s.toggleFolderCollapsed)
  const t = useI18n().sidebar
  const renameFolder = useStore((s) => s.renameFolder)
  const deleteFolder = useStore((s) => s.deleteFolder)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(folder.name)
  const shut = folder.collapsed && !forceOpen

  const commit = () => {
    setEditing(false)
    const next = draft.trim()
    if (next && next !== folder.name) renameFolder(folder.id, next)
    else setDraft(folder.name)
  }

  return (
    <div className={isDropTarget ? 'rounded-2xl bg-accent-soft ring-1 ring-accent' : ''}>
      <div
        className="sb-row group"
        {...dropProps}
      >
        <button
          className="flex min-h-6 min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
          onClick={() => toggleFolderCollapsed(folder.id)}
          aria-expanded={!shut}
          title={shut ? t.expandFolder : t.collapseFolder}
        >
          {shut ? <IcChevronRight size={11} /> : <IcChevronDown size={11} />}
          <IcFolder size={13} />
          {editing ? (
            <input
              className="field h-5 min-w-0 flex-1 px-1 py-0 text-xs"
              value={draft}
              autoFocus
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commit()
                if (e.key === 'Escape') {
                  setDraft(folder.name)
                  setEditing(false)
                }
              }}
              aria-label={t.folderName}
            />
          ) : (
            <span className="min-w-0 flex-1 truncate">{folder.name}</span>
          )}
          <span className="sb-n">{count}</span>
        </button>
        {mayEdit && !editing && (
          <>
            <button
              className="icon-btn hidden h-6 w-6 group-focus-within:flex group-hover:flex"
              title={t.renameFolder}
              aria-label={t.renameFolderNamed(folder.name)}
              onClick={() => {
                setDraft(folder.name)
                setEditing(true)
              }}
            >
              <IcEdit size={11} />
            </button>
            <button
              className="icon-btn hidden h-6 w-6 group-focus-within:flex group-hover:flex"
              title={t.deleteFolder}
              aria-label={t.deleteFolderNamed(folder.name)}
              onClick={async () => {
                if (
                  await confirmDialog({
                    title: t.deleteFolderTitle(folder.name),
                    body: t.deleteFolderBody(count),
                    confirmLabel: t.deleteFolder,
                    danger: true,
                  })
                )
                  deleteFolder(folder.id)
              }}
            >
              <IcTrash size={11} />
            </button>
          </>
        )}
      </div>
      {!shut && <div className="ml-3">{children}</div>}
    </div>
  )
}
