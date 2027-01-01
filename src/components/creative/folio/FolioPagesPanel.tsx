import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { ContextMenu, menuTriggerProps, useMenu, type MenuEntry } from '@/components/ui/ContextMenu'
import { announce } from '@/lib/a11y/announcer'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { addPages, copyPages, deleteMaster, deletePages, newMasterPage, putMaster, reorderPages, saveAsMaster, setPages, targetPages } from '@/lib/creative/modes/folio/editor/pages'
import { runFolioCommand } from '@/lib/creative/modes/folio/editor/commands'
import { PAGE_PRESETS } from '@/lib/creative/modes/folio/model/document'
import { masterName, pagesUsing } from '@/lib/creative/modes/folio/model/masters'
import { mastersOf, pagesOf, paginate, paginateMaster, type Pagination, type PlacedPage, type Spread } from '@/lib/creative/modes/folio/model/spreads'
import type { FolioMaster, FolioTree } from '@/lib/creative/modes/folio/model/types'
import { Action } from './folioFields'
import { PageThumb } from './PageThumb'
import { useFolio, useFolioText } from './useFolioText'

/**
 * The pages (29.2), as the frame draws them: masters in cards, the spreads
 * under them, and what can be done with the ones selected at the foot. Only the
 * rows in view exist, so 500 pages are as light as twelve.
 *
 * The list is one stop for the keyboard: arrows go from page to page (up and
 * down, from spread to spread), Shift extends, Alt moves the pages selected,
 * Enter shows the page and the menu key has the rest.
 */

const ROW = 68
const THUMB = 44
const OVERSCAN = 3
const FOCUS = 'focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'

export function FolioPagesPanel({ editor, readOnly }: { editor: FolioEditor; readOnly: boolean }) {
  useFolio(editor)
  const text = useFolioText()
  const x = text.pages
  const p = editor.shown!
  const inMaster = editor.scope.kind === 'master'
  const doc: Pagination = useMemo(() => (inMaster ? paginate({ tree: p.tree, setup: p.setup }) : editor.layout.pages), [inMaster, p.tree, p.setup, editor])
  const [query, setQuery] = useState('')
  const spreads = useMemo(() => (query.trim() ? doc.spreads.filter((s) => s.pages.some((pl) => matches(pl, query, p.tree))) : doc.spreads), [doc, query, p.tree])
  const masters = mastersOf(p.tree)
  const version = editor.panelVersion()
  const current = inMaster ? null : (editor.currentPage?.page.id ?? null)
  const selected = editor.pageSelection
  const has = targetPages(editor).length > 0
  return (
    <div className="flex h-full min-h-72 flex-col gap-2 text-[12px] text-ink">
      <label className="flex h-7 flex-none items-center gap-2 rounded-md border border-bord bg-panel2 px-2 focus-within:border-accent">
        <CreativeIcon id="ui.search" size={13} className="flex-none text-muted" />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={x.search} aria-label={x.search} className="w-full min-w-0 self-stretch bg-transparent outline-none" />
      </label>
      <ul aria-label={x.masters} className="grid max-h-44 flex-none grid-cols-2 gap-2 overflow-y-auto">
        {masters.map((m) => (
          <MasterCard key={m.id} editor={editor} master={m} readOnly={readOnly} version={version} />
        ))}
      </ul>
      <SpreadList editor={editor} readOnly={readOnly} doc={doc} spreads={spreads} selected={selected} current={current} version={version} />
      <div className="flex flex-none items-center justify-between border-t border-bord pt-2 text-[11px] text-muted">
        <span>{x.count(doc.pages.length)}</span>
        <span>{x.spreads(doc.spreads.length)}</span>
      </div>
      <div className="flex flex-none gap-1" role="toolbar" aria-label={text.panel.pages}>
        <Action icon="ui.add" label={x.add} hideLabel disabled={readOnly} onClick={() => void addPages(editor)} />
        <Action icon="folio.duplicate" label={x.duplicate} hideLabel disabled={readOnly || !has} onClick={() => void copyPages(editor)} />
        <Action
          icon="folio.panel.masters"
          label={x.newMaster}
          hideLabel
          disabled={readOnly}
          onClick={() => {
            const id = newMasterPage(editor, text.masters.defaultName)
            if (id) editor.editMaster(id)
          }}
        />
        <span className="flex-1" />
        <Action icon="folio.delete" label={x.remove} hideLabel disabled={readOnly || !has} onClick={() => void deletePages(editor)} />
      </div>
    </div>
  )
}

function matches(pl: PlacedPage, query: string, tree: FolioTree): boolean {
  const q = query.trim().toLowerCase()
  if (pl.label.toLowerCase() === q) return true
  const words = [pl.section?.name ?? '', pl.section?.marker ?? '', pl.page.domain.masterId ? masterName(tree, pl.page.domain.masterId) : '']
  return !/^\d+$/.test(q) && words.some((w) => w.toLowerCase().includes(q))
}

/** A master: how many pages it is on, and a menu of what can be done with it. */
function MasterCard({ editor, master, readOnly, version }: { editor: FolioEditor; master: FolioMaster; readOnly: boolean; version: number }) {
  const text = useFolioText()
  const x = text.pages
  const menu = useMenu()
  const p = editor.shown!
  const name = masterName(p.tree, master.id)
  const pages = useMemo(() => paginateMaster(p, master.id).pages, [p, master.id])
  const on = editor.scope.kind === 'master' ? editor.scope.masterId === master.id : editor.currentPage?.page.domain.masterId === master.id
  const entries = (): MenuEntry[] => [
    { id: 'apply', label: x.applyMaster(name), disabled: readOnly || !targetPages(editor).length, onSelect: () => void putMaster(editor, master.id) },
    { id: 'edit', label: text.masters.edit, onSelect: () => editor.editMaster(master.id) },
    { id: 'options', label: text.commands.openMasters, onSelect: () => void runFolioCommand(editor, 'folio.openMasters', !readOnly) },
    { id: 's', separator: true },
    { id: 'remove', label: text.masters.remove, disabled: readOnly, onSelect: () => void deleteMaster(editor, master.id) },
  ]
  return (
    <li className="min-w-0">
      <button
        type="button"
        {...menuTriggerProps(menu)}
        onContextMenu={menu.onContextMenu}
        onDoubleClick={() => {
          menu.close()
          editor.editMaster(master.id)
        }}
        title={`${name} — ${text.masters.usage(pagesUsing(p, master.id, pagesOf(p.tree)).length)}`}
        className={`flex w-full min-w-0 cursor-pointer flex-col items-start gap-1.5 rounded-md border p-2 text-left ${on ? 'border-accent bg-panel2' : 'border-bord hover:bg-panel2'} ${FOCUS}`}
      >
        <span className="flex">
          {pages.map((pl) => (
            <PageThumb key={pl.page.id} editor={editor} placed={pl} height={34} version={version} master={master.id} />
          ))}
        </span>
        <span className={`w-full truncate text-[11px] ${on ? 'font-medium text-[var(--lattice-brand-folio)]' : ''}`}>{name}</span>
      </button>
      <ContextMenu menu={menu} entries={menu.open ? entries() : []} label={name} />
    </li>
  )
}

interface ListProps {
  editor: FolioEditor
  readOnly: boolean
  doc: Pagination
  spreads: readonly Spread[]
  selected: ReadonlySet<string>
  current: string | null
  version: number
}

type Drop = { pageId: string; side: 'before' | 'after' }

function SpreadList({ editor, readOnly, doc, spreads, selected, current, version }: ListProps) {
  const text = useFolioText()
  const x = text.pages
  const base = useId()
  const scroller = useRef<HTMLDivElement | null>(null)
  const [view, setView] = useState({ top: 0, height: 320 })
  const [active, setActive] = useState<string | null>(null)
  const anchor = useRef<string | null>(null)
  const [drop, setDrop] = useState<Drop | null>(null)
  const menu = useMenu()
  const tree = editor.shown!.tree
  const focus = (active && doc.byId.has(active) && active) || current || spreads[0]?.pages[0].page.id || null
  const rowOf = (id: string) => spreads.findIndex((s) => s.pages.some((pl) => pl.page.id === id))

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const measure = () => setView({ top: el.scrollTop, height: el.clientHeight || 320 })
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    measure()
    return () => watch.disconnect()
  }, [])

  const reveal = (id: string) => {
    const el = scroller.current
    const row = rowOf(id)
    if (!el || row < 0) return
    if (row * ROW < el.scrollTop) el.scrollTop = row * ROW
    else if ((row + 1) * ROW > el.scrollTop + el.clientHeight) el.scrollTop = (row + 1) * ROW - el.clientHeight
  }
  // the page worked on is in sight, whoever turned to it
  const seen = useRef<string | null>(null)
  useEffect(() => {
    if (current && current !== seen.current) reveal(current)
    seen.current = current
  })

  const choose = (ids: readonly string[], how: { add?: boolean; range?: boolean }) => {
    const last = ids[ids.length - 1]
    let next: Set<string>
    if (how.range && anchor.current) {
      const at = [doc.byId.get(anchor.current)?.index ?? 0, ...ids.map((id) => doc.byId.get(id)!.index)]
      next = new Set(doc.pages.slice(Math.min(...at), Math.max(...at) + 1).map((pl) => pl.page.id))
    } else {
      next = how.add ? new Set(selected) : new Set()
      const off = how.add && ids.every((id) => selected.has(id))
      for (const id of ids) if (off) next.delete(id)
      else next.add(id)
      anchor.current = ids[0]
    }
    editor.pageSelection = next
    setActive(last)
    editor.touch()
  }
  const go = (id: string) => {
    if (editor.scope.kind === 'master') editor.editMaster(null)
    editor.revealPage(id)
  }

  const move = (by: -1 | 1) => {
    const ids = targetPages(editor)
    if (!ids.length || readOnly) return
    const places = ids.map((id) => doc.byId.get(id)!.index)
    const to = by < 0 ? Math.min(...places) - 2 : Math.max(...places) + 1
    if (by > 0 && to >= doc.pages.length) return
    if (by < 0 && Math.min(...places) === 0) return
    if (reorderPages(editor, ids, to < 0 ? null : doc.pages[to].page.id)) announce(by < 0 ? x.moveEarlier : x.moveLater)
  }

  const keyDown = (e: KeyboardEvent) => {
    if (!focus) return
    const done = () => {
      e.preventDefault()
      e.stopPropagation()
    }
    const back = e.key === 'ArrowUp' || e.key === 'ArrowLeft'
    if (back || e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      done()
      if (e.altKey) return move(back ? -1 : 1)
      const sideways = e.key === 'ArrowLeft' || e.key === 'ArrowRight'
      const list = spreads.flatMap((s) => s.pages)
      const i = list.findIndex((pl) => pl.page.id === focus)
      const row = rowOf(focus)
      const to = sideways ? list[i + (back ? -1 : 1)] : spreads[row + (back ? -1 : 1)]?.pages[0]
      if (!to) return
      choose([to.page.id], { range: e.shiftKey })
      return reveal(to.page.id)
    }
    if (e.key === 'Home' || e.key === 'End') {
      done()
      const to = e.key === 'Home' ? spreads[0]?.pages[0] : spreads[spreads.length - 1]?.pages[0]
      if (!to) return
      choose([to.page.id], { range: e.shiftKey })
      return reveal(to.page.id)
    }
    if (e.key === 'Enter') return done(), go(focus)
    if (e.key === ' ') return done(), choose([focus], { add: true })
    if (e.key === 'Delete' && !readOnly) return done(), void deletePages(editor)
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      done()
      editor.pageSelection = new Set(doc.pages.map((pl) => pl.page.id))
      editor.touch()
    }
  }

  const pageUnder = (e: MouseEvent | DragEvent): { ids: string[]; drop: Drop } | null => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-page],[data-row]')
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (el.dataset.page) return { ids: [el.dataset.page], drop: { pageId: el.dataset.page, side: e.clientX < r.left + r.width / 2 ? 'before' : 'after' } }
    const { pages } = spreads[Number(el.dataset.row)] ?? { pages: [] }
    if (!pages.length) return null
    return { ids: pages.map((pl) => pl.page.id), drop: e.clientY < r.top + r.height / 2 ? { pageId: pages[0].page.id, side: 'before' } : { pageId: pages[pages.length - 1].page.id, side: 'after' } }
  }

  const first = Math.max(0, Math.floor(view.top / ROW) - OVERSCAN)
  const last = Math.min(spreads.length, Math.ceil((view.top + view.height) / ROW) + OVERSCAN)
  const rows = Array.from({ length: Math.max(0, last - first) }, (_, i) => first + i)
  // the focused page exists even out of sight, or the list would have no current option
  const focusRow = focus ? rowOf(focus) : -1
  if (focusRow >= 0 && (focusRow < first || focusRow >= last)) rows.push(focusRow)

  return (
    <div ref={scroller} className="relative min-h-32 flex-1 overflow-y-auto" onScroll={(e) => setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight || 320 })}>
      <p id={`${base}-help`} className="sr-only">
        {x.help}
      </p>
      {!spreads.length && <p className="p-1 text-[11px] text-muted">{x.none}</p>}
      <div
        role="listbox"
        aria-label={x.list}
        aria-multiselectable
        aria-describedby={`${base}-help`}
        aria-activedescendant={focus ? `${base}-${focus}` : undefined}
        tabIndex={0}
        className={`relative rounded-md ${FOCUS}`}
        style={{ height: spreads.length * ROW }}
        onKeyDown={keyDown}
        onContextMenu={(e) => {
          const at = pageUnder(e)
          if (at && !at.ids.some((id) => selected.has(id))) choose(at.ids, {})
          menu.onContextMenu(e)
        }}
        onDragOver={(e) => {
          const at = pageUnder(e)
          if (!at || !e.dataTransfer.types.includes(DRAG)) return
          e.preventDefault()
          if (drop?.pageId !== at.drop.pageId || drop.side !== at.drop.side) setDrop(at.drop)
        }}
        onDragLeave={() => setDrop(null)}
        onDrop={(e) => {
          const at = pageUnder(e)
          setDrop(null)
          if (!at || !e.dataTransfer.types.includes(DRAG)) return
          e.preventDefault()
          const { index } = doc.byId.get(at.drop.pageId)!
          reorderPages(editor, targetPages(editor), at.drop.side === 'after' ? at.drop.pageId : (doc.pages[index - 1]?.page.id ?? null))
        }}
      >
        {rows.map((i) => {
          const s = spreads[i]
          const now = s.pages.some((pl) => pl.page.id === current)
          const [head] = s.pages
          const title = s.pages.find((pl) => pl.page.domain.section?.name)?.section?.name ?? head.section?.name ?? ''
          const master = [...new Set(s.pages.map((pl) => (pl.page.domain.masterId ? masterName(tree, pl.page.domain.masterId) : x.noMaster)))].join(', ')
          return (
            <div
              key={head.page.id}
              role="presentation"
              data-row={i}
              draggable={!readOnly}
              onDragStart={(e) => {
                const at = pageUnder(e)
                if (!at) return
                if (!at.ids.some((id) => selected.has(id))) choose(at.ids, {})
                e.dataTransfer.setData(DRAG, '')
                e.dataTransfer.effectAllowed = 'move'
              }}
              onClick={(e) => {
                const at = pageUnder(e)
                if (!at) return
                choose(at.ids, { add: e.ctrlKey || e.metaKey, range: e.shiftKey })
                if (!e.shiftKey && !e.ctrlKey && !e.metaKey) go(at.ids[0])
              }}
              className={`absolute inset-x-0 flex cursor-pointer items-center gap-2.5 rounded-md border px-1.5 ${now ? 'border-accent bg-panel2' : 'border-transparent hover:bg-panel2'}`}
              style={{ top: i * ROW, height: ROW - 4 }}
            >
              <span className="flex">
                {s.pages.map((pl) => {
                  const id = pl.page.id
                  return (
                    <span
                      key={id}
                      id={`${base}-${id}`}
                      role="option"
                      aria-selected={selected.has(id)}
                      aria-setsize={doc.pages.length}
                      aria-posinset={pl.index + 1}
                      aria-label={[text.common.page(pl.label), pl.section?.name, master].filter(Boolean).join(', ')}
                      aria-current={id === current ? 'page' : undefined}
                      data-page={id}
                      className={`relative flex ${selected.has(id) ? 'z-[1] outline-2 outline-accent' : id === focus ? 'outline-1 outline-muted' : ''}`}
                    >
                      <PageThumb editor={editor} placed={pl} height={THUMB} version={version} />
                      {drop?.pageId === id && <span aria-hidden className={`absolute inset-y-[-4px] z-[2] w-0.5 bg-accent ${drop.side === 'before' ? 'left-[-2px]' : 'right-[-2px]'}`} />}
                    </span>
                  )
                })}
              </span>
              <span aria-hidden className="flex min-w-0 flex-col text-[10px] leading-[14px] text-muted">
                <span className={`text-[12px] ${now ? 'font-semibold text-[var(--lattice-brand-folio)]' : 'text-ink'}`}>{s.pages.map((pl) => pl.label).join('–')}</span>
                {title && <span className="truncate">{title}</span>}
                <span className="truncate">{master}</span>
              </span>
            </div>
          )
        })}
      </div>
      <ContextMenu menu={menu} entries={menu.open ? pageMenu(editor, text, readOnly, move) : []} label={text.panel.pages} />
    </div>
  )
}

const DRAG = 'application/x-lattice-folio-pages'

function pageMenu(editor: FolioEditor, text: ReturnType<typeof useFolioText>, readOnly: boolean, move: (by: -1 | 1) => void): MenuEntry[] {
  const x = text.pages
  const p = editor.payload!
  const ids = targetPages(editor)
  const chosen = pagesOf(p.tree).filter((pg) => ids.includes(pg.id))
  const disabled = readOnly || !chosen.length
  const joined = chosen.some((pg) => pg.domain.join)
  const hidden = chosen.length > 0 && chosen.every((pg) => pg.domain.hideMaster)
  const size = (id: string, label: string, width: number | null, height: number | null): MenuEntry => ({
    id,
    label,
    checked: chosen.length > 0 && chosen.every((pg) => (pg.domain.width === null ? width === null : width !== null && Math.abs(pg.domain.width - width) < 0.01 && Math.abs((pg.domain.height ?? 0) - height!) < 0.01)),
    onSelect: () => void setPages(editor, ids, { width, height }, editor.text.pageOptions),
  })
  return [
    { id: 'add', label: x.add, disabled: readOnly, onSelect: () => void addPages(editor) },
    { id: 'duplicate', label: x.duplicate, disabled, onSelect: () => void copyPages(editor) },
    { id: 'earlier', label: x.moveEarlier, disabled, onSelect: () => move(-1) },
    { id: 'later', label: x.moveLater, disabled, onSelect: () => move(1) },
    { id: 's1', separator: true },
    {
      id: 'master',
      label: text.masters.applyTo,
      disabled,
      submenu: [
        ...mastersOf(p.tree).map((m): MenuEntry => ({ id: m.id, label: masterName(p.tree, m.id), checked: chosen.every((pg) => pg.domain.masterId === m.id), onSelect: () => void putMaster(editor, m.id, ids) })),
        { id: 'none', label: x.noMaster, checked: chosen.every((pg) => !pg.domain.masterId), onSelect: () => void putMaster(editor, null, ids) },
      ],
    },
    { id: 'hide', label: hidden ? x.showItems : x.hideItems, disabled, onSelect: () => void setPages(editor, ids, { hideMaster: !hidden }, editor.text.pageOptions) },
    { id: 'save', label: text.masters.fromPage, disabled, onSelect: () => void saveAsMaster(editor, text.masters.defaultName) },
    { id: 's2', separator: true },
    { id: 'size', label: x.size, disabled, submenu: [size('document', x.documentSize, null, null), { id: 's', separator: true }, ...PAGE_PRESETS.map((q) => size(q.id, text.document.presets[q.id], q.width, q.height))] },
    // one page joins the spread before it; several, the first of them
    { id: 'join', label: joined ? x.allowShuffle : x.keepSpread, disabled, onSelect: () => void setPages(editor, ids, (pg) => ({ join: !joined && (chosen.length === 1 || pg.id !== chosen[0].id) }), editor.text.pageOptions) },
    { id: 'section', label: text.commands.openSections, disabled: !chosen.length, onSelect: () => void runFolioCommand(editor, 'folio.openSections', !readOnly) },
    { id: 's3', separator: true },
    { id: 'delete', label: x.remove, disabled, onSelect: () => void deletePages(editor) },
  ]
}
