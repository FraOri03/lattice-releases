import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react'
import { useStore } from '@/store/useStore'
import { activeTab, groupOf, groupSpan, tabKey, type EntityTab, type TabGroup, type TabSession } from '@/lib/tabs/tabSession'
import { describeEntity } from '@/lib/entities/entityLabel'
// from its own file: the barrel would bring every toolbar into the first load
import { TOOLBAR_CONTROL_ATTR, useRovingFocus } from '@/components/ui/toolbar/useRovingFocus'
import { ContextMenu, useMenu, type MenuEntry } from '@/components/ui/ContextMenu'
import { useI18n } from '@/lib/i18n'
// the environments' icons are the creative registry's: Trace's resolves here as in the header
import '@/lib/creative/modes/modeIcons'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { IcBoardModel3d } from '@/components/lattice-glyphs/boardShared'
import {
  IcCode,
  IcDoc,
  IcFile,
  IcNote,
  IcPresentation,
  IcTable,
  IcX,
} from '@/components/Icons'

/** Shared by both states, so the empty bar is the same box as the full one. */
const STRIP =
  'flex flex-none items-center gap-0.5 overflow-x-auto border-b border-bord bg-panel2 px-1 pt-1'

/**
 * The colour each kind of document is (37.14): documents and notes blue,
 * sheets green, presentations orange, code purple. A project's files have no
 * kind and keep the strip's own look, and so do Trace's drawings (37.23),
 * which no frame has given a colour yet.
 */
export const TAB_KIND = {
  note: 'doc',
  doc: 'doc',
  sheet: 'sheet',
  present: 'present',
  code: 'code',
  asset: undefined,
  drawing: undefined,
  image: undefined,
  scene: undefined,
  layout: undefined,
  film: undefined,
  product: undefined,
} as const satisfies Record<EntityTab['kind'], 'doc' | 'sheet' | 'present' | 'code' | undefined>

const TAB_ICON = {
  note: IcNote,
  doc: IcDoc,
  sheet: IcTable,
  present: IcPresentation,
  code: IcCode,
  asset: IcFile,
  // Trace's own icon, as the header's button for it draws it
  drawing: (p: { size?: number; className?: string }) => <CreativeIcon id="mode.trace" size={p.size} className={p.className} />,
  // 28.1: a Forge image, by Forge's mark
  image: (p: { size?: number; className?: string }) => <CreativeIcon id="mode.forge" size={p.size} className={p.className} />,
  // 28.16.2: a 3D scene, by the 3D mark the board's model card and the 3D Studio's workspace use
  scene: IcBoardModel3d,
  // 29.1: a Folio publication, by Folio's mark
  layout: (p: { size?: number; className?: string }) => <CreativeIcon id="mode.folio" size={p.size} className={p.className} />,
  // 30.1: a Flux project, by Flux's mark
  film: (p: { size?: number; className?: string }) => <CreativeIcon id="mode.flux" size={p.size} className={p.className} />,
  product: (p: { size?: number; className?: string }) => <CreativeIcon id="mode.forge" size={p.size} className={p.className} />,
} as const satisfies Record<EntityTab['kind'], unknown>

/**
 * The strip's menus and the edits behind them, a drop and a chip's click
 * (37.25): a module of their own, loaded the first time one is used — or as
 * soon as a group is drawn or a drag starts, so that time is not waited for.
 * Drawing the groups needs only the session.
 */
type Actions = typeof import('./tabStripActions')
let actions: Promise<Actions> | null = null
const loadActions = () => (actions ??= import('./tabStripActions'))

/** What is being dragged: a tab, or a whole group by its chip (37.25). */
type Dragged = { type: 'tab'; key: string } | { type: 'group'; id: string }

/** Where a drop would land, and the mark that says so: on a tab, a chip, a group, or the strip's end. */
interface Landing {
  before: number
  group: string | null
  mark: { at: string; side: 'before' | 'after' }
}

/** The drag's data type: a tab is the strip's own, and no editor takes it as text. */
const DRAG_TYPE = 'application/x-lattice-tab'

/**
 * The open entities of this project, across every section (Phase 11.3.3).
 *
 * One strip for the whole project, not one per section: the session is the
 * project's, and a note, a spreadsheet and a code file are all just things
 * you have open. Selecting a tab takes you to the section that entity lives
 * in, which is why the strip can sit above the workspace and outlive the
 * section switch underneath it.
 *
 * It replaces the code-only strip that used to live inside the code pane.
 * That strip listed the same session filtered by kind, so keeping both would
 * have shown the same files twice on the same screen. Its accessibility work
 * (Phase 11.1.6c) is carried over here rather than lost: a real `tablist`,
 * with one tab stop and arrow navigation, close targets that clear the 24px
 * floor of WCAG 2.2 SC 2.5.8, and every control named after its file.
 *
 * Tabs are grouped as Chrome groups them (37.25): a group's chip — its name,
 * its colour — before its tabs, which a click on the chip collapses and opens
 * again; tabs and groups moved by dragging, and by their menus, where every
 * move has an entry the keyboard can reach (the menu key, or Shift+F10).
 */
export function EntityTabStrip() {
  const t = useI18n().tabs
  const activeProjectId = useStore((s) => s.activeProjectId)
  const session = useStore((s) => s.tabSessions[s.activeProjectId])
  const notes = useStore((s) => s.notes)
  const docs = useStore((s) => s.docs)
  const sheetDocs = useStore((s) => s.sheetDocs)
  const presentDocs = useStore((s) => s.presentDocs)
  const codeDocs = useStore((s) => s.codeDocs)
  const assets = useStore((s) => s.assets)
  const boards = useStore((s) => s.boards)
  const projects = useStore((s) => s.projects)
  // 37.23: a Trace drawing is a tab too, named from the store's mirror of the drawings
  const drawings = useStore((s) => s.drawings)
  const drawingsKnown = useStore((s) => s.drawingsKnown)
  const activateEntityTab = useStore((s) => s.activateEntityTab)
  const closeEntityTab = useStore((s) => s.closeEntityTab)
  const editTabs = useStore((s) => s.editTabs)

  const strip = useRef<HTMLDivElement>(null)
  const ids = useId()
  const tabId = (key: string) => `${ids}-${key}`
  const roving = useRovingFocus(strip, 'horizontal')
  const menu = useMenu()
  const [menuEntries, setMenuEntries] = useState<{ label: string; entries: MenuEntry[] } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const chips = useRef(new Map<string, HTMLButtonElement>())
  const dragged = useRef<Dragged | null>(null)
  const [landing, setLanding] = useState<Landing | null>(null)

  // resolved in a memo rather than in the selector, so React sees a stable
  // snapshot instead of a freshly built array on every store read
  const titles = useMemo(() => {
    const src = { notes, docs, sheetDocs, presentDocs, codeDocs, assets, boards, projects, drawings }
    const out = new Map<string, string>()
    for (const tab of session?.tabs ?? []) {
      const hit = describeEntity(tab.kind, tab.id, src)
      // a drawing opened before the drawings are read is named once they are; until then, by Trace's word for one
      if (hit) out.set(tabKey(tab), hit.title)
      else if (tab.kind === 'drawing' && !drawingsKnown) out.set(tabKey(tab), t.drawing)
      else if (tab.kind === 'image' && !drawingsKnown) out.set(tabKey(tab), t.image)
      else if (tab.kind === 'scene' && !drawingsKnown) out.set(tabKey(tab), t.scene)
      else if (tab.kind === 'layout' && !drawingsKnown) out.set(tabKey(tab), t.layout)
      else if (tab.kind === 'film' && !drawingsKnown) out.set(tabKey(tab), t.film)
      else if (tab.kind === 'product' && !drawingsKnown) out.set(tabKey(tab), t.product)
    }
    return out
  }, [session, notes, docs, sheetDocs, presentDocs, codeDocs, assets, boards, projects, drawings, drawingsKnown, t])

  // a strip that draws a group will soon be asked to change one
  const hasGroups = !!session?.groups?.length
  useEffect(() => {
    if (hasGroups) void loadActions()
  }, [hasGroups])

  /*
   * The name field takes the keyboard two frames on: a menu that closes
   * gives focus back to its tab one frame after it closes, and a field
   * focused before that would lose it at once — and be committed empty.
   */
  useEffect(() => {
    if (!renaming) return
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        nameField.current?.focus()
        nameField.current?.select()
      })
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
  }, [renaming])

  // The bar belongs to the project, not to what happens to be open in it: it
  // stays put when the last tab closes, so the workspace underneath never
  // jumps by a row as you open and close things — and a project you enter on
  // the Board section still shows where its files would be.
  //
  // Empty, it is deliberately NOT a `tablist`: a tab list with no tabs is a
  // control a screen reader announces and then cannot enter. It carries the
  // same box as the full strip (`.code-tab` around one line of 11.5px text is
  // exactly as tall as a tab), so nothing shifts when the first tab arrives.
  if (!session || !titles.size) {
    return (
      <div role="navigation" aria-label={t.strip} className={STRIP} data-project={activeProjectId}>
        <span className="code-tab cursor-default">{t.empty}</span>
      </div>
    )
  }

  const current = activeTab(session)
  const currentKey = current ? tabKey(current) : null
  const indexOf = (key: string) => session.tabs.findIndex((tab) => tabKey(tab) === key)
  const commitName = (id: string, value: string) => {
    if (renaming !== id) return
    setRenaming(null)
    void loadActions().then((m) => editTabs((s) => m.renameGroup(s, id, value)))
    requestAnimationFrame(() => chips.current.get(id)?.focus())
  }

  /* ---------------- the menus ---------------- */

  const deps = { t, editTabs, closeEntityTab, rename: setRenaming }
  /** Open a menu at once, and fill it when its module is there — at once too, after the first time. */
  const openMenu = (e: ReactMouseEvent, label: string, build: (m: Actions, session: TabSession) => MenuEntry[]) => {
    menu.onContextMenu(e)
    setMenuEntries(null)
    void loadActions().then((m) => {
      const now = useStore.getState()
      setMenuEntries({ label, entries: build(m, now.tabSessions[now.activeProjectId] ?? session) })
    })
  }

  /* ---------------- dragging ---------------- */

  const startDrag = (e: ReactDragEvent, what: Dragged) => {
    dragged.current = what
    void loadActions()
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData(DRAG_TYPE, what.type === 'tab' ? what.key : what.id)
    }
  }

  const endDrag = () => {
    dragged.current = null
    setLanding(null)
  }

  /** Where the pointer would let the dragged tab or group go, read from what it is over. */
  const landingAt = (e: ReactDragEvent): Landing | null => {
    const what = dragged.current
    if (!what) return null
    const over = (e.target as HTMLElement).closest<HTMLElement>('[data-tab-key],[data-group-chip]')
    const after = (el: Element) => {
      const box = el.getBoundingClientRect()
      return e.clientX > box.left + box.width / 2
    }
    const end: Landing = { before: session.tabs.length, group: null, mark: { at: 'end', side: 'after' } }
    if (!over) return end
    const key = over.dataset.tabKey
    const chip = over.dataset.groupChip
    if (what.type === 'tab') {
      if (key) {
        if (key === what.key) return null
        const i = indexOf(key)
        const side = after(over) ? 'after' : 'before'
        return { before: i + (side === 'after' ? 1 : 0), group: session.tabs[i].group ?? null, mark: { at: `tab:${key}`, side } }
      }
      const span = chip ? groupSpan(session, chip) : null
      if (!chip || !span) return end
      // the chip's first half is before the group; its second, into it — at the end of a collapsed one
      if (!after(over)) return { before: span.start, group: null, mark: { at: `group:${chip}`, side: 'before' } }
      return { before: groupOf(session, chip)?.collapsed ? span.end : span.start, group: chip, mark: { at: `chip:${chip}`, side: 'after' } }
    }
    // a group goes between blocks: before or after a tab in no group, or a whole group
    const overGroup = chip ?? (key ? session.tabs[indexOf(key)]?.group : undefined)
    if (overGroup === what.id) return null
    if (overGroup) {
      const span = groupSpan(session, overGroup)
      const box = over.closest('[data-group]') ?? over
      if (!span) return end
      const side = after(box) ? 'after' : 'before'
      return { before: side === 'after' ? span.end : span.start, group: null, mark: { at: `group:${overGroup}`, side } }
    }
    const i = key ? indexOf(key) : -1
    if (i < 0) return end
    const side = after(over) ? 'after' : 'before'
    return { before: i + (side === 'after' ? 1 : 0), group: null, mark: { at: `tab:${key}`, side } }
  }

  const onDragOver = (e: ReactDragEvent) => {
    const next = landingAt(e)
    if (!next) {
      setLanding(null)
      return
    }
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    setLanding((was) => (was && was.before === next.before && was.group === next.group && was.mark.at === next.mark.at && was.mark.side === next.mark.side ? was : next))
  }

  const onDrop = (e: ReactDragEvent) => {
    const what = dragged.current
    const where = landingAt(e)
    endDrag()
    if (!what || !where) return
    e.preventDefault()
    void loadActions().then((m) =>
      editTabs((s: TabSession) => (what.type === 'tab' ? m.moveTab(s, what.key, where.before, where.group) : m.moveGroup(s, what.id, where.before))),
    )
  }

  const markOf = (at: string) => (landing?.mark.at === at ? landing.mark.side : undefined)

  /* ---------------- the strip ---------------- */

  const renderTab = (tab: EntityTab): ReactNode => {
    const key = tabKey(tab)
    const title = titles.get(key)
    if (title === undefined) return null
    const Icon = TAB_ICON[tab.kind]
    const kind = TAB_KIND[tab.kind]
    const selected = key === currentKey
    return (
      // 37.14: on — shown — in its kind's colour, off in the same hue dark; `aria-selected` says which too
      <div
        key={key}
        className={`code-tab ${selected ? 'is-active' : ''}`}
        data-kind={kind}
        data-tab-key={key}
        data-drop={markOf(`tab:${key}`)}
        draggable
        onDragStart={(e) => startDrag(e, { type: 'tab', key })}
        onDragEnd={endDrag}
        onContextMenu={(e) => openMenu(e, t.menu, (m, s) => m.tabMenu(s, key, deps))}
      >
        <button
          type="button"
          role="tab"
          id={tabId(key)}
          {...{ [TOOLBAR_CONTROL_ATTR]: '' }}
          aria-selected={selected}
          className="-my-[5px] flex min-h-6 max-w-40 cursor-pointer items-center gap-1.5 self-stretch truncate bg-transparent py-[5px]"
          title={title}
          onClick={() => activateEntityTab(tab)}
        >
          <Icon size={11} className={kind ? 'flex-none' : 'flex-none text-muted'} aria-hidden />
          <span className="truncate">{title}</span>
        </button>
        <button
          type="button"
          {...{ [TOOLBAR_CONTROL_ATTR]: '' }}
          className="icon-btn -m-1 h-6 w-6 p-1"
          title={t.close(title)}
          aria-label={t.close(title)}
          onClick={() => closeEntityTab(tab)}
        >
          <IcX size={9} />
        </button>
      </div>
    )
  }

  const renderGroup = (g: TabGroup, members: EntityTab[]): ReactNode => {
    const shown = members.filter((m) => titles.has(tabKey(m)))
    if (!shown.length) return null
    const label = t.group.chip(g.title || t.group.unnamed, shown.length)
    return (
      <div key={`group:${g.id}`} className="tab-group" data-group={g.id} data-group-color={g.color} data-drop={markOf(`group:${g.id}`)}>
        {renaming === g.id ? (
          <input
            ref={nameField}
            className="tab-group-name"
            aria-label={t.group.name}
            defaultValue={g.title}
            maxLength={40}
            spellCheck={false}
            onKeyDown={(e) => {
              // the strip's arrows and the shell's keys are not this field's
              e.stopPropagation()
              if (e.key === 'Enter') commitName(g.id, e.currentTarget.value)
              else if (e.key === 'Escape') {
                setRenaming(null)
                requestAnimationFrame(() => chips.current.get(g.id)?.focus())
              }
            }}
            onBlur={(e) => commitName(g.id, e.currentTarget.value)}
          />
        ) : (
          <button
            type="button"
            ref={(el) => {
              if (el) chips.current.set(g.id, el)
              else chips.current.delete(g.id)
            }}
            {...{ [TOOLBAR_CONTROL_ATTR]: '' }}
            className="tab-group-chip"
            data-group-chip={g.id}
            data-drop={markOf(`chip:${g.id}`)}
            aria-expanded={!g.collapsed}
            aria-label={label}
            title={label}
            draggable
            onDragStart={(e) => startDrag(e, { type: 'group', id: g.id })}
            onDragEnd={endDrag}
            onClick={() => void loadActions().then((m) => editTabs((s) => m.toggleGroup(s, g.id)))}
            onContextMenu={(e) => openMenu(e, t.group.menu, (m, s) => m.groupMenu(s, g.id, deps))}
          >
            {/* named, the name; unnamed, its colour alone — and how many it holds once collapsed */}
            {g.title ? <span className="truncate">{g.title}</span> : g.collapsed ? <span>{shown.length}</span> : null}
          </button>
        )}
        {!g.collapsed && shown.map(renderTab)}
      </div>
    )
  }

  /** The tabs on screen: a collapsed group keeps its own to itself. */
  const drawn = session.tabs.filter((tab) => titles.has(tabKey(tab)) && !(tab.group && groupOf(session, tab.group)?.collapsed)).map((tab) => tabId(tabKey(tab)))
  const runs: ReactNode[] = []
  for (let i = 0; i < session.tabs.length; ) {
    const tab = session.tabs[i]
    const g = tab.group ? groupOf(session, tab.group) : undefined
    if (!g) {
      runs.push(renderTab(tab))
      i++
      continue
    }
    const members: EntityTab[] = []
    while (i < session.tabs.length && session.tabs[i].group === g.id) members.push(session.tabs[i++])
    runs.push(renderGroup(g, members))
  }

  return (
    <>
      <div
        ref={strip}
        role="navigation"
        aria-label={t.strip}
        className={STRIP}
        onKeyDown={roving.onKeyDown}
        onFocus={roving.onFocus}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onDragLeave={(e) => {
          if (!strip.current?.contains(e.relatedTarget as Node | null)) setLanding(null)
        }}
        data-project={activeProjectId}
      >
        {/* A tab list may hold tabs and nothing else, and each of these has its own ×
            beside it: the list is this element, and says which buttons are its tabs. */}
        <span role="tablist" aria-label={t.strip} aria-orientation="horizontal" aria-owns={drawn.join(' ')} className="sr-only" />
        {runs}
        {landing?.mark.at === 'end' && <span aria-hidden className="tab-drop-end" />}
      </div>
      {/* beside the strip, not in it: a menu's keys bubble through React to its parents,
          and the strip's arrows would move focus along the tabs under an open menu */}
      <ContextMenu menu={menu} entries={menuEntries?.entries ?? []} label={menuEntries?.label ?? t.menu} />
    </>
  )
}
