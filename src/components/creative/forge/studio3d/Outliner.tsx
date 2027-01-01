import { useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import { ContextMenu, useMenu, type MenuEntry } from '@/components/ui/ContextMenu'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import * as A from '@/lib/studio3d/actions'
import { childrenOf, type SceneDoc, type SceneObject } from '@/lib/studio3d/model'
import { useStudio, useStudioShallow } from './context'
import { useLocale } from '@/lib/i18n'
import { acceptMaterial, droppedMaterial, wear } from './materialDrag'
import { opItem } from './menus'

/**
 * The scene as a tree: every object under its parent, in order. Click to
 * select (Shift toggles, Ctrl adds), double-click or F2 to rename, drag a row
 * onto another to parent it there or between two to move it, the eye to hide
 * and the lock to make it unselectable in the viewport. The arrow keys walk
 * the tree.
 */

const TYPE_ICON: Record<SceneObject['type'], string> = {
  mesh: 'studio3d.mesh',
  light: 'studio3d.light',
  camera: 'studio3d.camera',
  empty: 'studio3d.empty',
  model: 'studio3d.model',
}

interface Row {
  object: SceneObject
  depth: number
  hasChildren: boolean
}

function rowsOf(doc: SceneDoc, collapsed: ReadonlySet<string>, filter: string): Row[] {
  const out: Row[] = []
  const needle = filter.trim().toLowerCase()
  if (needle) {
    // a filtered list is flat: every match, wherever it sits
    for (const id of doc.order) {
      const object = doc.objects[id]
      if (object && object.name.toLowerCase().includes(needle)) out.push({ object, depth: 0, hasChildren: false })
    }
    return out
  }
  const visit = (parent: string | null, depth: number) => {
    for (const id of childrenOf(doc, parent)) {
      const object = doc.objects[id]
      const kids = childrenOf(doc, id).length > 0
      out.push({ object, depth, hasChildren: kids })
      if (kids && !collapsed.has(id)) visit(id, depth + 1)
    }
  }
  visit(null, 0)
  return out
}

export function Outliner() {
  const api = useStudio()
  const { store, words } = api
  const locale = useLocale()
  const { doc, selection, mode, readOnly } = useStudioShallow((s) => ({ doc: s.doc, selection: s.selection, mode: s.mode, readOnly: s.readOnly }))
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [filter, setFilter] = useState('')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [focusId, setFocusId] = useState<string | null>(null)
  const [drop, setDrop] = useState<{ id: string | null; where: 'before' | 'inside' | 'after' } | null>(null)
  const dragging = useRef<string | null>(null)
  const rowRefs = useRef(new Map<string, HTMLDivElement>())
  const menu = useMenu()
  const rows = useMemo(() => rowsOf(doc, collapsed, filter), [doc, collapsed, filter])
  const selected = new Set(selection.ids)

  const focusRow = (id: string) => {
    setFocusId(id)
    requestAnimationFrame(() => rowRefs.current.get(id)?.focus())
  }

  const pick = (id: string, how: A.PickMode) => {
    if (mode === 'edit') A.exitEditMode(store)
    A.selectObjects(store, [id], how, how === 'subtract' ? undefined : id)
    setFocusId(id)
  }

  const toggleCollapsed = (id: string, open?: boolean) => {
    setCollapsed((current) => {
      const next = new Set(current)
      const isOpen = !next.has(id)
      if (open ?? !isOpen) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const contextEntries = (): MenuEntry[] => [
    opItem(api, 'object.rename'),
    opItem(api, 'object.duplicate'),
    opItem(api, 'view.frameSelected'),
    { id: 'sep-1', separator: true },
    opItem(api, 'object.hide'),
    opItem(api, 'object.reveal'),
    opItem(api, 'object.parent'),
    opItem(api, 'object.clearParent'),
    { id: 'sep-2', separator: true },
    opItem(api, 'object.delete', { danger: true }),
  ]

  /**
   * A row's own keys, taken in the capture phase — before the studio's
   * shortcuts, which listen further up — and only when the row itself has
   * focus (not the name field inside it).
   */
  const onKey = (event: KeyboardEvent<HTMLDivElement>, row: Row, index: number) => {
    if (event.target !== event.currentTarget) return
    const id = row.object.id
    const move = (to: number) => {
      const target = rows[Math.max(0, Math.min(rows.length - 1, to))]
      if (target) focusRow(target.object.id)
    }
    let handled = true
    if (event.key === 'ArrowDown') move(index + 1)
    else if (event.key === 'ArrowUp') move(index - 1)
    else if (event.key === 'Home') move(0)
    else if (event.key === 'End') move(rows.length - 1)
    else if (event.key === 'ArrowRight') {
      if (row.hasChildren && collapsed.has(id)) toggleCollapsed(id, true)
      else if (row.hasChildren) move(index + 1)
    } else if (event.key === 'ArrowLeft') {
      if (row.hasChildren && !collapsed.has(id)) toggleCollapsed(id, false)
      else if (row.object.parentId) focusRow(row.object.parentId)
    } else if (event.key === 'Enter' || event.key === ' ') pick(id, event.shiftKey ? 'toggle' : event.ctrlKey || event.metaKey ? 'extend' : 'set')
    else if (event.key === 'F2' && !readOnly) setRenaming(id)
    else if ((event.key === 'Delete' || event.key === 'Backspace') && !readOnly) {
      if (!selected.has(id)) pick(id, 'set')
      api.run('object.delete')
    } else if (event.key.toLowerCase() === 'h' && !event.ctrlKey && !event.metaKey && !readOnly) A.setHidden(store, [id], !row.object.hidden)
    else handled = false
    if (handled) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  const dragOver = (event: DragEvent<HTMLDivElement>, id: string) => {
    const type = doc.objects[id]?.type
    if (!dragging.current && !readOnly && (type === 'mesh' || type === 'model') && acceptMaterial(event)) {
      setDrop({ id, where: 'inside' })
      return
    }
    if (!dragging.current || readOnly) return
    event.preventDefault()
    const bounds = event.currentTarget.getBoundingClientRect()
    const y = (event.clientY - bounds.top) / bounds.height
    setDrop({ id, where: y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'inside' })
  }

  const dropOn = (target: { id: string | null; where: 'before' | 'inside' | 'after' }) => {
    const id = dragging.current
    dragging.current = null
    setDrop(null)
    if (!id || readOnly) return
    const moving = selected.has(id) ? A.topLevelSelection(doc, selection.ids) : [id]
    for (const each of moving) {
      if (target.id === null) {
        A.moveInOutliner(store, each, null, null)
        continue
      }
      const over = doc.objects[target.id]
      if (!over || over.id === each) continue
      if (target.where === 'inside') {
        A.moveInOutliner(store, each, over.id, null)
        setCollapsed((current) => {
          const next = new Set(current)
          next.delete(over.id)
          return next
        })
      } else {
        const siblings = childrenOf(store.getState().doc, over.parentId)
        const at = siblings.indexOf(over.id)
        const before = target.where === 'before' ? over.id : siblings[at + 1] ?? null
        A.moveInOutliner(store, each, over.parentId, before === each ? null : before)
      }
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-none items-center gap-1.5 border-b border-bord px-2 py-1.5">
        <h2 className="flex-none text-[11px] font-semibold tracking-wide text-muted uppercase">{words.outliner.title}</h2>
        <input
          type="search"
          aria-label={words.outliner.filter}
          placeholder={words.outliner.filter}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          onKeyDown={(event) => event.stopPropagation()}
          className="field h-6 min-w-0 flex-1 px-1.5 py-0 text-xs"
        />
        <button type="button" className="icon-btn h-6 w-6" aria-label={words.ops['add.menu']} title={words.ops['add.menu']} disabled={readOnly} onClick={() => api.run('add.menu')}>
          <CreativeIcon id="studio3d.add" size={13} />
        </button>
      </div>
      <div
        role="tree"
        aria-label={words.outliner.tree}
        aria-multiselectable
        className="min-h-0 flex-1 overflow-auto py-1 text-xs"
        onContextMenu={(event) => {
          if (event.target === event.currentTarget) A.deselectAll(store)
          menu.onContextMenu(event)
        }}
        onDragOver={(event) => {
          if (event.target === event.currentTarget && dragging.current) {
            event.preventDefault()
            setDrop({ id: null, where: 'after' })
          }
        }}
        onDrop={(event) => {
          if (event.target === event.currentTarget) {
            event.preventDefault()
            dropOn({ id: null, where: 'after' })
          }
        }}
      >
        {!rows.length && <p className="px-3 py-2 text-muted">{filter ? words.outliner.nothingMatches : words.emptyScene}</p>}
        {rows.map((row, index) => {
          const { object, depth, hasChildren } = row
          const id = object.id
          const isSelected = selected.has(id)
          const isActive = selection.active === id && isSelected
          const tabbable = focusId ? focusId === id : index === 0
          const dropHere = drop?.id === id ? drop.where : null
          return (
            <div
              key={id}
              ref={(element) => {
                if (element) rowRefs.current.set(id, element)
                else rowRefs.current.delete(id)
              }}
              role="treeitem"
              aria-level={depth + 1}
              aria-selected={isSelected}
              aria-expanded={hasChildren ? !collapsed.has(id) : undefined}
              tabIndex={tabbable ? 0 : -1}
              draggable={!readOnly && renaming !== id}
              onDragStart={(event) => {
                dragging.current = id
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', object.name)
              }}
              onDragEnd={() => {
                dragging.current = null
                setDrop(null)
              }}
              onDragOver={(event) => dragOver(event, id)}
              onDragLeave={() => setDrop((current) => (current?.id === id ? null : current))}
              onDrop={(event) => {
                event.preventDefault()
                event.stopPropagation()
                const payload = dragging.current ? null : droppedMaterial(event)
                if (payload) {
                  setDrop(null)
                  wear(store, locale, payload, [id])
                } else if (drop) dropOn(drop)
              }}
              onClick={(event) => pick(id, event.shiftKey ? 'toggle' : event.ctrlKey || event.metaKey ? 'extend' : 'set')}
              onDoubleClick={() => !readOnly && setRenaming(id)}
              onContextMenu={(event) => {
                if (!isSelected) pick(id, 'set')
                menu.onContextMenu(event)
              }}
              onKeyDownCapture={(event) => onKey(event, row, index)}
              onFocus={() => setFocusId(id)}
              className={`group relative flex h-7 cursor-default items-center gap-1 pr-1 outline-none select-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset ${
                isActive ? 'bg-accent/30 text-ink' : isSelected ? 'bg-accent/15 text-ink' : 'hover:bg-panel2'
              } ${object.hidden ? 'opacity-55' : ''} ${dropHere === 'inside' ? 'outline outline-1 outline-accent' : ''}`}
              style={{ paddingLeft: 6 + depth * 14 }}
            >
              {dropHere === 'before' && <div aria-hidden className="absolute inset-x-1 top-0 h-0.5 bg-accent" />}
              {dropHere === 'after' && <div aria-hidden className="absolute inset-x-1 bottom-0 h-0.5 bg-accent" />}
              {hasChildren ? (
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={collapsed.has(id) ? words.outliner.expand(object.name) : words.outliner.collapse(object.name)}
                  className="grid size-4 flex-none place-items-center text-muted hover:text-ink"
                  onClick={(event) => {
                    event.stopPropagation()
                    toggleCollapsed(id)
                  }}
                >
                  <CreativeIcon id={collapsed.has(id) ? 'studio3d.expand' : 'studio3d.collapse'} size={11} />
                </button>
              ) : (
                <span className="size-4 flex-none" />
              )}
              <span className={isActive ? 'text-accent' : 'text-muted'}>
                <CreativeIcon id={TYPE_ICON[object.type]} size={13} />
              </span>
              {renaming === id ? (
                <input
                  autoFocus
                  aria-label={words.outliner.rename}
                  defaultValue={object.name}
                  className="field h-6 min-w-0 flex-1 px-1 py-0 text-xs"
                  onClick={(event) => event.stopPropagation()}
                  onKeyDown={(event) => {
                    event.stopPropagation()
                    if (event.key === 'Enter') {
                      A.renameObject(store, id, event.currentTarget.value)
                      setRenaming(null)
                      focusRow(id)
                    } else if (event.key === 'Escape') {
                      setRenaming(null)
                      focusRow(id)
                    }
                  }}
                  onBlur={(event) => {
                    A.renameObject(store, id, event.currentTarget.value)
                    setRenaming(null)
                  }}
                />
              ) : (
                <span className="min-w-0 flex-1 truncate">{object.name}</span>
              )}
              {doc.activeCameraId === id && <CreativeIcon id="studio3d.camera" size={11} className="flex-none text-accent" />}
              <button
                type="button"
                tabIndex={-1}
                aria-label={object.hidden ? words.outliner.show(object.name) : words.outliner.hide(object.name)}
                title={object.hidden ? words.outliner.show(object.name) : words.outliner.hide(object.name)}
                disabled={readOnly}
                className={`grid size-6 flex-none place-items-center rounded text-muted hover:bg-panel2 hover:text-ink ${object.hidden ? '' : 'opacity-60 group-hover:opacity-100'}`}
                onClick={(event) => {
                  event.stopPropagation()
                  A.setHidden(store, [id], !object.hidden)
                }}
              >
                <CreativeIcon id={object.hidden ? 'studio3d.hidden' : 'studio3d.visible'} size={13} />
              </button>
              <button
                type="button"
                tabIndex={-1}
                aria-label={object.locked ? words.outliner.unlock(object.name) : words.outliner.lock(object.name)}
                title={object.locked ? words.outliner.unlock(object.name) : words.outliner.lock(object.name)}
                disabled={readOnly}
                className={`grid size-6 flex-none place-items-center rounded text-muted hover:bg-panel2 hover:text-ink ${object.locked ? '' : 'opacity-0 group-hover:opacity-60 focus:opacity-100'}`}
                onClick={(event) => {
                  event.stopPropagation()
                  A.setLocked(store, [id], !object.locked)
                }}
              >
                <CreativeIcon id={object.locked ? 'studio3d.locked' : 'studio3d.unlocked'} size={13} />
              </button>
            </div>
          )
        })}
        {drop?.id === null && <div aria-hidden className="mx-2 mt-1 rounded border border-dashed border-accent px-2 py-1 text-[11px] text-muted">{words.outliner.dropRoot}</div>}
      </div>
      {menu.open && <ContextMenu menu={menu} label={words.menus.context} entries={selection.ids.length ? contextEntries() : [opItem(api, 'add.menu'), opItem(api, 'object.reveal')]} />}
    </div>
  )
}
