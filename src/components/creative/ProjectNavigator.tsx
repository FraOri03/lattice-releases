import { useMemo, useState, type ComponentType } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n, type Catalog } from '@/lib/i18n'
import { ASSET_DRAG_MIME } from '@/lib/dnd'
import type { FolderCategory } from '@/types/model'
import { projectTree, type NavItem, type NavKind } from '@/lib/sidebar/projectTree'
import { IcBoard, IcChevronRight, IcCode, IcDoc, IcFile, IcFolder, IcImage, IcNote, IcPresentation, IcTable } from '@/components/Icons'

/**
 * The Project panel (36.26): the project's other content, without leaving the
 * environment — the sidebar's categories and folders (`projectTree`, read as
 * the sidebar reads them), a search over them, and the open document's own
 * parts beside them: a drawing's artboards. An item opens where it lives,
 * as from the sidebar; an artboard is selected and fitted where the work is.
 * An image file is placed in the drawing, linked, by its Place button or by
 * a drag onto the canvas — the drag is the sidebar's own, so a file dragged
 * from the sidebar places the same way.
 */

type IconComponent = ComponentType<{ size?: number; className?: string }>

const KIND_ICON: Record<NavKind, IconComponent> = {
  board: IcBoard,
  doc: IcDoc,
  sheet: IcTable,
  presentation: IcPresentation,
  code: IcCode,
  note: IcNote,
  asset: IcFile,
}

function categoryLabel(t: Catalog, category: FolderCategory): string {
  const c = t.sidebar.categories
  switch (category) {
    case 'boards':
      return c.boards
    case 'docs':
      return c.documents
    case 'sheets':
      return c.spreadsheets
    case 'presentations':
      return c.presentations
    case 'code':
      return c.code
    case 'notes':
      return c.notes
    case 'assets':
      return c.assets
  }
}

/** Open an item where it lives, as the sidebar opens it. */
function openItem(item: NavItem): void {
  const s = useStore.getState()
  switch (item.kind) {
    case 'board':
      s.setActiveBoard(item.id)
      s.setViewMode('board')
      return
    case 'doc':
      return s.openDoc(item.id)
    case 'sheet':
      return s.openSheet(item.id)
    case 'presentation':
      return s.openPresent(item.id)
    case 'code':
      return s.openCode(item.id)
    case 'note':
      return s.openNote(item.id)
    case 'asset':
      return s.openAsset(item.id)
  }
}

export interface NavigatorEnvironment {
  /** The open document's name. */
  title: string
  /** Its own parts — a drawing's artboards — the active one marked. */
  children: { id: string; name: string; active?: boolean }[]
  onOpenChild: (id: string) => void
}

const ROW =
  'flex min-h-6 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 text-left text-[11px] text-ink hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'
const SMALL =
  'h-6 flex-none cursor-pointer rounded border border-bord px-1.5 text-[10px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'

export function ProjectNavigator({
  projectId,
  environment,
  onPlace,
}: {
  projectId: string
  environment?: NavigatorEnvironment
  /** Place a file of the project in the open document; absent where nothing may be changed. */
  onPlace?: (assetId: string) => void
}) {
  const t = useI18n()
  const n = t.creative.navigator
  const [query, setQuery] = useState('')
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set())
  const boards = useStore((s) => s.boards)
  const boardOrder = useStore((s) => s.boardOrder)
  const docs = useStore((s) => s.docs)
  const sheetDocs = useStore((s) => s.sheetDocs)
  const presentDocs = useStore((s) => s.presentDocs)
  const codeDocs = useStore((s) => s.codeDocs)
  const notes = useStore((s) => s.notes)
  const assets = useStore((s) => s.assets)
  const folders = useStore((s) => s.folders)
  const tree = useMemo(
    () => projectTree({ boards, boardOrder, docs, sheetDocs, presentDocs, codeDocs, notes, assets, folders }, projectId, query),
    [boards, boardOrder, docs, sheetDocs, presentDocs, codeDocs, notes, assets, folders, projectId, query],
  )
  const toggle = (key: string) =>
    setClosed((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const any = tree.some((c) => c.unfiled.length || c.groups.some((g) => g.items.length))

  const row = (item: NavItem) => {
    const Icon = item.kind === 'asset' && item.assetKind === 'image' ? IcImage : KIND_ICON[item.kind]
    const placeable = !!onPlace && item.kind === 'asset' && item.assetKind === 'image'
    return (
      <li key={`${item.kind}:${item.id}`} className="flex items-center gap-1">
        <button
          type="button"
          className={ROW}
          aria-label={n.open(item.title)}
          title={placeable ? `${item.title} — ${n.dragHint}` : item.title}
          draggable={item.kind === 'asset'}
          onDragStart={(e) => {
            if (item.kind !== 'asset') return
            // the sidebar's own drag: the canvas places it as it places one from there
            e.dataTransfer.setData(ASSET_DRAG_MIME, item.id)
            e.dataTransfer.effectAllowed = 'copy'
          }}
          onClick={() => openItem(item)}
        >
          <Icon size={12} className="flex-none text-muted" />
          <span className="min-w-0 truncate">{item.title}</span>
        </button>
        {placeable ? (
          <button type="button" className={SMALL} aria-label={n.place(item.title)} title={n.place(item.title)} onClick={() => onPlace!(item.id)}>
            {n.placeShort}
          </button>
        ) : null}
      </li>
    )
  }

  const disclosure = (key: string, label: string, Icon: IconComponent) => {
    const open = !closed.has(key)
    return (
      <button
        type="button"
        aria-expanded={open}
        aria-label={open ? n.collapse(label) : n.expand(label)}
        className="flex min-h-6 w-full cursor-pointer items-center gap-1 rounded px-0.5 py-0.5 text-left text-[10px] font-semibold tracking-wide text-muted uppercase hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        onClick={() => toggle(key)}
      >
        <IcChevronRight size={10} className={`flex-none transition-transform ${open ? 'rotate-90' : ''}`} />
        <Icon size={11} className="flex-none" />
        <span className="truncate">{label}</span>
      </button>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <input
        type="search"
        className="h-6 w-full min-w-0 rounded border border-bord bg-panel px-1.5 text-[11px] text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        aria-label={n.search}
        placeholder={n.search}
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
      />

      {environment ? (
        <div role="group" aria-label={environment.title} className="flex flex-col gap-0.5">
          {disclosure('env', environment.title, IcImage)}
          {!closed.has('env') ? (
            <ul className="flex flex-col pl-3">
              {environment.children
                .filter((c) => !query.trim() || c.name.toLowerCase().includes(query.trim().toLowerCase()))
                .map((c) => (
                  <li key={c.id}>
                    <button type="button" className={`${ROW} ${c.active ? 'bg-panel2' : ''}`} aria-label={n.open(c.name)} aria-current={c.active ? 'true' : undefined} onClick={() => environment.onOpenChild(c.id)}>
                      <span className="min-w-0 truncate">{c.name}</span>
                    </button>
                  </li>
                ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {tree.map((category) => {
        if (!category.unfiled.length && !category.groups.some((g) => g.items.length)) return null
        const label = categoryLabel(t, category.category)
        const key = `cat:${category.category}`
        return (
          <section key={category.category} aria-label={label} className="flex flex-col gap-0.5">
            {disclosure(key, label, KIND_ICON[category.category === 'boards' ? 'board' : category.category === 'assets' ? 'asset' : category.category === 'docs' ? 'doc' : category.category === 'sheets' ? 'sheet' : category.category === 'presentations' ? 'presentation' : category.category === 'code' ? 'code' : 'note'])}
            {!closed.has(key) ? (
              <div className="flex flex-col gap-0.5 pl-3">
                {category.groups.map((g) =>
                  g.items.length ? (
                    <div key={g.folder.id} role="group" aria-label={g.folder.name} className="flex flex-col gap-0.5">
                      {disclosure(`folder:${g.folder.id}`, g.folder.name, IcFolder)}
                      {!closed.has(`folder:${g.folder.id}`) ? <ul className="flex flex-col pl-3">{g.items.map(row)}</ul> : null}
                    </div>
                  ) : null,
                )}
                {category.unfiled.length ? <ul className="flex flex-col">{category.unfiled.map(row)}</ul> : null}
              </div>
            ) : null}
          </section>
        )
      })}

      {!any ? <p className="text-[11px] text-muted">{query.trim() ? n.noMatch : n.empty}</p> : null}
    </div>
  )
}
