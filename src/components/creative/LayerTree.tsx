import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { useI18n } from '@/lib/i18n'
import { IcChevronDown, IcChevronRight, IcMore, IcPlus, IcSearch, IcTrash } from '@/components/Icons'
import { CreativeIcon, registerCreativeIcon, type CreativeIconComponent } from '@/lib/creative/tools/icons'
import { layerTreeText, registerLayerTreeCatalogue } from '@/lib/creative/services/layerTreeMessages'

// the tree's words and controls arrive with the tree, not in the first load
// (see layerTreeMessages.ts); the ids are the Core's, for every environment
registerLayerTreeCatalogue()
for (const [id, icon] of [
  ['ui.chevronRight', IcChevronRight],
  ['ui.chevronDown', IcChevronDown],
  ['ui.search', IcSearch],
  ['ui.add', IcPlus],
  ['ui.delete', IcTrash],
  ['ui.more', IcMore],
] as const) {
  registerCreativeIcon(id, icon as CreativeIconComponent)
}

/**
 * The layer tree (25.2's panel pattern, built out in 26.7).
 *
 * One component for every environment: Trace fills it with layers, groups
 * and paths; Forge (28.3) will fill it with raster layers. The environment
 * hands over a flat, pre-order list — each level topmost first, the way every
 * layer panel lists a stack — and answers the edits; the tree owns
 * everything about showing and operating it.
 *
 * ## At the 25.7 target it is still a list of twenty rows
 *
 * Fifty thousand objects are fifty thousand items, and only the rows in view
 * (plus a margin, plus the focused one) are in the DOM, each a fixed height.
 * Expanding, filtering and searching are one pass over the items. The tree
 * keeps DOM focus on itself and points at the focused row with
 * `aria-activedescendant`, so a row scrolled out of the window is never the
 * element that holds focus.
 *
 * ## Never colour alone
 *
 * Hidden and locked are icons that change identity (an open and a struck eye,
 * a closed and an open padlock), pressed buttons, and words in each row's
 * accessible name. A layer's colour is a swatch beside its name *and* the
 * colour's name. Selection is a background and a bar at the row's edge.
 *
 * ## Rows as the v3 panel draws them (37.1)
 *
 * Every row is its own framed strip — the panel's surface and its border —
 * and a root row (a layer, in Trace) is set a step lighter, so the structure
 * reads at a glance. Names are in the ink colour; the controls stay quiet
 * until they are wanted.
 *
 * ## The keyboard does everything the pointer does
 *
 * Arrows move, Right and Left open and close, Space selects, Ctrl+Space adds,
 * Shift+arrows extend, F2 renames, H hides, L locks, and Alt+arrows move the
 * selection in the stack — up, down, out of its container and into the one
 * below it — which is the keyboard's drag. Every change is announced.
 */

export interface LayerTreeItem {
  id: string
  parentId: string | null
  depth: number
  name: string
  /** The environment's kind, for the filter: `layer`, `group`, `path`… */
  kind: string
  /** The kind in words — shown, and read out. */
  kindLabel: string
  iconId: string
  /** Can hold other items: it opens, and things can be dropped into it. */
  container: boolean
  defaultExpanded: boolean
  hidden: boolean
  locked: boolean
  hiddenByParent: boolean
  lockedByParent: boolean
  /** A layer's colour, with its name so the colour is never the only cue. */
  color?: string
  colorName?: string
  /** Short words beside the name: "Template", "Clipping path"… */
  badges?: readonly string[]
}

export type TreeDrop = 'before' | 'after' | 'inside'
export type TreeNudge = 'up' | 'down' | 'out' | 'in'

export interface LayerTreeProps {
  items: readonly LayerTreeItem[]
  selected: ReadonlySet<string>
  label: string
  readOnly?: boolean
  /** Kinds the filter offers, beyond everything / hidden / locked. */
  kinds?: readonly { id: string; label: string }[]
  onSelect: (ids: string[]) => void
  onToggleHidden?: (ids: string[], hidden: boolean) => void
  onToggleLocked?: (ids: string[], locked: boolean) => void
  onRename?: (id: string, name: string) => void
  canDrop?: (ids: string[], targetId: string, position: TreeDrop) => boolean
  onDrop?: (ids: string[], targetId: string, position: TreeDrop) => boolean
  onNudge?: (ids: string[], direction: TreeNudge) => boolean
  /** A double-click on a container: enter it. */
  onOpen?: (id: string) => void
  /**
   * A double-click (or Enter) on a row: the row's own panel, which the
   * environment knows — an adjustment's controls, a text layer's type. Where it
   * is given the double-click is this and nothing else, so a name is renamed
   * with F2: a double-click that sometimes renames and sometimes opens a panel
   * depends on where in the row the pointer happened to be.
   */
  onActivate?: (id: string, row: HTMLElement | null) => void
  /** Controls at the end of a row — a layer's options. */
  rowExtra?: (item: LayerTreeItem) => ReactNode
}

export const TREE_ROW = 24
const OVERSCAN = 10
const DRAG_THRESHOLD = 4
const EDGE = 24

interface DragState {
  ids: string[]
  pointerId: number
  startX: number
  startY: number
  active: boolean
  over: { targetId: string; position: TreeDrop; valid: boolean } | null
}

function safeId(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, '_')
}

export const LayerTree = memo(function LayerTree(props: LayerTreeProps) {
  const { items, selected, label, readOnly = false, kinds = [] } = props
  const t = useI18n()
  const s = layerTreeText(t)
  const base = useId().replace(/[^A-Za-z0-9_-]/g, '')
  const scroller = useRef<HTMLDivElement | null>(null)
  const tree = useRef<HTMLUListElement | null>(null)
  const [view, setView] = useState({ top: 0, height: 320 })
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(() => new Map())
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('all')
  const [focusId, setFocusState] = useState<string | null>(null)
  // read by the key handler: a held arrow key fires faster than React renders
  const focusRef = useRef<string | null>(null)
  const setFocusId = useCallback((next: string | null | ((f: string | null) => string | null)) => {
    const value = typeof next === 'function' ? next(focusRef.current) : next
    focusRef.current = value
    setFocusState(value)
  }, [])
  const [anchorId, setAnchorId] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [treeFocused, setTreeFocused] = useState(false)
  const [message, setMessage] = useState({ text: '', n: 0 })
  const [drag, setDrag] = useState<DragState | null>(null)
  const dragRef = useRef<DragState | null>(null)
  dragRef.current = drag
  const suppressClick = useRef(false)

  const say = useCallback((text: string) => setMessage((m) => ({ text, n: m.n + 1 })), [])

  const index = useMemo(() => {
    const byId = new Map<string, number>()
    items.forEach((it, i) => byId.set(it.id, i))
    return byId
  }, [items])

  // position among siblings, in the panel's order, for aria-posinset/setsize
  const siblings = useMemo(() => {
    const counts = new Map<string | null, number>()
    const pos = new Int32Array(items.length)
    items.forEach((it, i) => {
      const n = (counts.get(it.parentId) ?? 0) + 1
      counts.set(it.parentId, n)
      pos[i] = n
    })
    return { counts, pos }
  }, [items])

  const isExpanded = useCallback((it: LayerTreeItem) => overrides.get(it.id) ?? it.defaultExpanded, [overrides])
  const filtering = query.trim() !== '' || kind !== 'all'

  // the rows on show, as indices into `items`; while filtering, the matches
  // and what contains them, opened
  const { rows, matched } = useMemo(() => {
    const out: number[] = []
    const hit = new Uint8Array(items.length)
    if (filtering) {
      const q = query.trim().toLocaleLowerCase()
      const match = (it: LayerTreeItem) =>
        (!q || it.name.toLocaleLowerCase().includes(q)) &&
        (kind === 'all' ||
          (kind === 'hidden' ? it.hidden || it.hiddenByParent : kind === 'locked' ? it.locked || it.lockedByParent : it.kind === kind))
      const keep = new Uint8Array(items.length)
      const needed = new Set<string>()
      // pre-order: every descendant comes after its ancestors, so walking back
      // meets a match before the containers it needs
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i]
        const m = match(it)
        if (m) hit[i] = 1
        if (m || needed.has(it.id)) {
          keep[i] = 1
          if (it.parentId) needed.add(it.parentId)
        }
      }
      for (let i = 0; i < items.length; i++) if (keep[i]) out.push(i)
    } else {
      let skipBelow = Infinity
      for (let i = 0; i < items.length; i++) {
        const it = items[i]
        if (it.depth > skipBelow) continue
        skipBelow = Infinity
        out.push(i)
        if (it.container && !isExpanded(it)) skipBelow = it.depth
      }
    }
    return { rows: out, matched: hit }
  }, [items, filtering, query, kind, isExpanded])

  const rowOf = useMemo(() => {
    const m = new Map<string, number>()
    rows.forEach((itemIndex, r) => m.set(items[itemIndex].id, r))
    return m
  }, [rows, items])

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const update = () => setView({ top: el.scrollTop, height: el.clientHeight || 320 })
    update()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const scrollToRow = useCallback((r: number) => {
    const el = scroller.current
    if (!el || r < 0) return
    const top = r * TREE_ROW
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + TREE_ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + TREE_ROW - el.clientHeight
    setView({ top: el.scrollTop, height: el.clientHeight || 320 })
  }, [])

  // something selected elsewhere — on the canvas — is revealed here: what
  // contains it opens, and its row scrolls into view
  const lastSelected = useMemo(() => {
    let last: string | null = null
    for (const id of selected) last = id
    return last
  }, [selected])
  const revealed = useRef('')
  useEffect(() => {
    if (!lastSelected) revealed.current = ''
    if (!lastSelected || filtering) return
    const i = index.get(lastSelected)
    if (i === undefined) return
    const open: string[] = []
    let parent = items[i].parentId
    while (parent) {
      const pi = index.get(parent)
      if (pi === undefined) break
      if (!isExpanded(items[pi])) open.push(parent)
      parent = items[pi].parentId
    }
    if (open.length) {
      setOverrides((m) => {
        const next = new Map(m)
        for (const id of open) next.set(id, true)
        return next
      })
      return
    }
    const r = rowOf.get(lastSelected)
    // where it was: the rows were only made again, and to look would have the browser lay the page out at every key
    const at = `${lastSelected}:${r}`
    if (r !== undefined && at !== revealed.current) {
      revealed.current = at
      setFocusId((f) => (f && selected.has(f) ? f : lastSelected))
      scrollToRow(r)
    }
    // reveal on a change of selection, not on every expansion
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastSelected, rowOf])

  const nameOf = (ids: readonly string[]) => {
    if (ids.length === 1) {
      const i = index.get(ids[0])
      return i === undefined ? '' : items[i].name
    }
    return s.count(ids.length)
  }

  /** The rows an action on `id` means: the selection when `id` is in it, else `id`. */
  const targetsFor = (id: string) => (selected.has(id) ? [...selected].filter((x) => index.has(x)) : [id])

  const setExpanded = (id: string, open: boolean) =>
    setOverrides((m) => {
      const next = new Map(m)
      next.set(id, open)
      return next
    })

  const select = (id: string, mode: 'replace' | 'toggle' | 'range') => {
    if (mode === 'range' && anchorId && rowOf.has(anchorId) && rowOf.has(id)) {
      const a = rowOf.get(anchorId)!
      const b = rowOf.get(id)!
      const ids = rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((i) => items[i].id)
      props.onSelect(ids)
      say(s.selected(ids.length))
    } else if (mode === 'toggle') {
      const next = selected.has(id) ? [...selected].filter((x) => x !== id) : [...selected, id]
      props.onSelect(next)
      setAnchorId(id)
      say(s.selected(next.length))
    } else {
      props.onSelect([id])
      setAnchorId(id)
    }
    setFocusId(id)
  }

  const toggleHidden = (id: string) => {
    if (readOnly || !props.onToggleHidden) return
    const i = index.get(id)
    if (i === undefined) return
    const ids = targetsFor(id)
    const hide = !items[i].hidden
    props.onToggleHidden(ids, hide)
    say(hide ? s.hidden(nameOf(ids)) : s.shown(nameOf(ids)))
  }

  const toggleLocked = (id: string) => {
    if (readOnly || !props.onToggleLocked) return
    const i = index.get(id)
    if (i === undefined) return
    const ids = targetsFor(id)
    const lock = !items[i].locked
    props.onToggleLocked(ids, lock)
    say(lock ? s.locked(nameOf(ids)) : s.unlocked(nameOf(ids)))
  }

  const nudge = (direction: TreeNudge) => {
    const focused = focusRef.current
    if (readOnly || !props.onNudge || !focused) return
    const ids = targetsFor(focused)
    const ok = props.onNudge(ids, direction)
    say(ok ? s.moved(nameOf(ids)) : s.cannotMove)
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLUListElement>) => {
    if (renaming) return
    if (!rows.length) return
    const focused = focusRef.current
    const current = focused !== null && rowOf.has(focused) ? rowOf.get(focused)! : -1
    const it = current >= 0 ? items[rows[current]] : null
    const mod = e.ctrlKey || e.metaKey
    const go = (r: number, extend: boolean) => {
      const clamped = Math.max(0, Math.min(rows.length - 1, r))
      const id = items[rows[clamped]].id
      setFocusId(id)
      scrollToRow(clamped)
      if (extend) select(id, 'range')
    }
    let handled = true
    if (e.altKey && e.key.startsWith('Arrow')) {
      nudge(e.key === 'ArrowUp' ? 'up' : e.key === 'ArrowDown' ? 'down' : e.key === 'ArrowLeft' ? 'out' : 'in')
    } else if (e.key === 'ArrowDown') go(current + 1, e.shiftKey)
    else if (e.key === 'ArrowUp') go(current < 0 ? 0 : current - 1, e.shiftKey)
    else if (e.key === 'Home') go(0, e.shiftKey)
    else if (e.key === 'End') go(rows.length - 1, e.shiftKey)
    else if (e.key === 'PageDown') go(current + Math.max(1, Math.floor(view.height / TREE_ROW) - 1), e.shiftKey)
    else if (e.key === 'PageUp') go(current - Math.max(1, Math.floor(view.height / TREE_ROW) - 1), e.shiftKey)
    else if (e.key === 'ArrowRight' && it) {
      if (it.container && !filtering && !isExpanded(it)) setExpanded(it.id, true)
      else if (it.container && current + 1 < rows.length && items[rows[current + 1]].parentId === it.id) go(current + 1, false)
    } else if (e.key === 'ArrowLeft' && it) {
      if (it.container && !filtering && isExpanded(it)) setExpanded(it.id, false)
      else if (it.parentId && rowOf.has(it.parentId)) go(rowOf.get(it.parentId)!, false)
    } else if ((e.key === ' ' || e.key === 'Enter') && it) {
      select(it.id, mod ? 'toggle' : 'replace')
      if (e.key === 'Enter' && props.onActivate) props.onActivate(it.id, document.getElementById(`${base}-${safeId(it.id)}`))
    }
    else if (e.key === 'F2' && it && props.onRename && !readOnly) setRenaming(it.id)
    else if (!mod && !e.altKey && (e.key === 'h' || e.key === 'H') && it) toggleHidden(it.id)
    else if (!mod && !e.altKey && (e.key === 'l' || e.key === 'L') && it) toggleLocked(it.id)
    else if (e.key === 'Escape' && dragRef.current) setDrag(null)
    else handled = false
    if (handled) {
      e.preventDefault()
      // the tree's keys are the tree's: the canvas and the shell must not act on them too
      e.stopPropagation()
    }
  }

  /* ---------------------------------------------------------------- */
  /* Dragging                                                          */
  /* ---------------------------------------------------------------- */

  const dropAt = useCallback(
    (clientY: number, ids: string[]): DragState['over'] => {
      const el = scroller.current
      if (!el || !rows.length) return null
      const rect = el.getBoundingClientRect()
      const y = clientY - rect.top + el.scrollTop
      const r = Math.max(0, Math.min(rows.length - 1, Math.floor(y / TREE_ROW)))
      const it = items[rows[r]]
      const f = (y - r * TREE_ROW) / TREE_ROW
      const position: TreeDrop = it.container && f > 0.25 && f < 0.75 ? 'inside' : f < 0.5 ? 'before' : 'after'
      const valid = !ids.includes(it.id) && (props.canDrop ? props.canDrop(ids, it.id, position) : true)
      return { targetId: it.id, position, valid }
    },
    [rows, items, props],
  )

  const onRowPointerDown = (e: ReactPointerEvent, id: string) => {
    if (readOnly || !props.onDrop || e.button !== 0) return
    if ((e.target as HTMLElement).closest('button, input, select')) return
    setDrag({ ids: targetsFor(id), pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, active: false, over: null })
  }

  useEffect(() => {
    if (!drag) return
    // a pointer that says which it is must be the one that pressed
    const other = (e: PointerEvent, d: DragState) => e.pointerId !== undefined && d.pointerId !== undefined && e.pointerId !== d.pointerId
    const move = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d || other(e, d)) return
      if (!d.active && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < DRAG_THRESHOLD) return
      const el = scroller.current
      const rect = el?.getBoundingClientRect()
      if (el && rect && rect.height > EDGE * 3) {
        // near an edge, the list scrolls under the pointer
        if (e.clientY < rect.top + EDGE) el.scrollTop -= 8
        else if (e.clientY > rect.bottom - EDGE) el.scrollTop += 8
      }
      const over = dropAt(e.clientY, d.ids)
      if (!d.active) say(s.dragging(d.ids.length))
      setDrag({ ...d, active: true, over })
    }
    const up = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d || other(e, d)) return
      setDrag(null)
      if (!d.active) return
      suppressClick.current = true
      if (d.over?.valid && props.onDrop) {
        const ok = props.onDrop(d.ids, d.over.targetId, d.over.position)
        say(ok ? s.moved(nameOf(d.ids)) : s.cannotMove)
      } else say(s.cannotMove)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrag(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('keydown', key)
    }
    // one listener set per drag
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag !== null])

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  const first = Math.max(0, Math.floor(view.top / TREE_ROW) - OVERSCAN)
  const last = Math.min(rows.length, Math.ceil((view.top + view.height) / TREE_ROW) + OVERSCAN)
  const shown: number[] = []
  for (let r = first; r < last; r++) shown.push(r)
  // the focused row is always in the DOM: it is what aria-activedescendant names
  const focusRow = focusId !== null ? rowOf.get(focusId) : undefined
  if (focusRow !== undefined && (focusRow < first || focusRow >= last)) shown.push(focusRow)
  const activeRow = focusRow ?? (rows.length ? 0 : undefined)
  const over = drag?.active ? drag.over : null
  const overRow = over ? rowOf.get(over.targetId) : undefined

  const kindOptions = [{ id: 'all', label: s.all }, ...kinds, { id: 'hidden', label: s.hiddenOnly }, { id: 'locked', label: s.lockedOnly }]

  return (
    <div className="flex h-full min-h-40 flex-col gap-2">
      <div className="flex items-center gap-1">
        <label className="flex min-w-0 flex-1 items-center gap-1 rounded border border-bord bg-panel px-1">
          <CreativeIcon id="ui.search" size={11} className="text-muted" />
          <span className="sr-only">{s.search}</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={s.search}
            className="h-6 min-w-0 flex-1 bg-transparent text-[11px] text-ink outline-none"
          />
        </label>
        <label className="flex items-center gap-1 text-[10px] text-muted">
          <span className="sr-only">{s.filter}</span>
          <select value={kind} onChange={(e) => setKind(e.target.value)} className="h-6 rounded border border-bord bg-panel text-[11px] text-ink">
            {kindOptions.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div
        ref={scroller}
        className="relative min-h-0 flex-1 overflow-y-auto"
        onScroll={(e) => setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight || 320 })}
      >
        {!rows.length ? (
          <p className="p-1 text-[11px] text-muted">{filtering ? s.noMatch : t.creative.panel.empty}</p>
        ) : (
          <ul
            ref={tree}
            role="tree"
            aria-label={label}
            aria-multiselectable
            aria-activedescendant={activeRow !== undefined ? `${base}-${safeId(items[rows[activeRow]].id)}` : undefined}
            aria-describedby={`${base}-keys`}
            tabIndex={0}
            onKeyDown={onKeyDown}
            onFocus={() => {
              setTreeFocused(true)
              if (focusId === null && rows.length) setFocusId(items[rows[0]].id)
            }}
            onBlur={() => setTreeFocused(false)}
            className="relative outline-none"
            style={{ height: rows.length * TREE_ROW }}
          >
            {shown.map((r) => {
              const it = items[rows[r]]
              const i = rows[r]
              const isSelected = selected.has(it.id)
              const isFocused = treeFocused && r === activeRow
              const expanded = it.container && (filtering || isExpanded(it))
              const hiddenAny = it.hidden || it.hiddenByParent
              const lockedAny = it.locked || it.lockedByParent
              const state = [
                it.kindLabel,
                ...(it.badges ?? []),
                it.colorName ?? '',
                it.hidden ? s.hiddenState : it.hiddenByParent ? s.hiddenByParent : '',
                it.locked ? s.lockedState : it.lockedByParent ? s.lockedByParent : '',
              ].filter(Boolean)
              return (
                <li
                  key={it.id}
                  id={`${base}-${safeId(it.id)}`}
                  role="treeitem"
                  aria-label={`${it.name}, ${state.join(', ')}`}
                  aria-level={it.depth + 1}
                  aria-setsize={siblings.counts.get(it.parentId) ?? 1}
                  aria-posinset={siblings.pos[i]}
                  aria-selected={isSelected}
                  aria-expanded={it.container ? expanded : undefined}
                  className={`absolute right-0 left-0 flex items-center gap-1 rounded border pr-1 text-[11px] text-ink select-none ${
                    isSelected ? 'border-accent/60 bg-[var(--accent-soft)]' : it.depth === 0 ? 'border-bord bg-panel2' : 'border-bord bg-panel'
                  } ${isFocused ? 'ring-2 ring-accent ring-inset' : ''} ${
                    overRow === r && over?.position === 'inside' ? (over.valid ? 'outline-2 outline-accent outline-dashed' : '') : ''
                  }`}
                  style={{ top: r * TREE_ROW, height: TREE_ROW, paddingLeft: 2 + it.depth * 12 }}
                  onPointerDown={(e) => onRowPointerDown(e, it.id)}
                  onClick={(e) => {
                    if (suppressClick.current) {
                      suppressClick.current = false
                      return
                    }
                    if ((e.target as HTMLElement).closest('button, input, select')) return
                    select(it.id, e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'replace')
                    tree.current?.focus()
                  }}
                  onDoubleClick={(e) => {
                    if ((e.target as HTMLElement).closest('button, input, select')) return
                    if (props.onActivate) props.onActivate(it.id, e.currentTarget)
                    else if ((e.target as HTMLElement).closest('[data-name]') && props.onRename && !readOnly) setRenaming(it.id)
                    else if (it.container && props.onOpen) props.onOpen(it.id)
                  }}
                >
                  {/* selection is a bar as well as a background */}
                  <span aria-hidden className={`absolute top-1 bottom-1 left-0 w-0.5 rounded ${isSelected ? 'bg-accent' : ''}`} />
                  {it.container ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label={expanded ? s.collapse(it.name) : s.expand(it.name)}
                      disabled={filtering}
                      onClick={() => setExpanded(it.id, !expanded)}
                      className="flex h-6 w-6 flex-none cursor-pointer items-center justify-center rounded hover:bg-panel"
                    >
                      <CreativeIcon id={expanded ? 'ui.chevronDown' : 'ui.chevronRight'} size={10} />
                    </button>
                  ) : (
                    <span className="w-6 flex-none" />
                  )}
                  {it.color && (
                    <span aria-hidden title={it.colorName} className="h-2.5 w-1 flex-none rounded-sm" style={{ background: it.color }} />
                  )}
                  <CreativeIcon id={it.iconId} size={12} className="flex-none" />
                  {renaming === it.id ? (
                    <RenameField
                      name={it.name}
                      label={s.renameField(it.name)}
                      onDone={(name) => {
                        setRenaming(null)
                        tree.current?.focus()
                        if (name !== null && name.trim() && name !== it.name) {
                          props.onRename?.(it.id, name)
                          say(s.renamed(name.trim()))
                        }
                      }}
                    />
                  ) : (
                    <span
                      data-name
                      className={`min-w-0 flex-1 truncate ${hiddenAny ? 'text-muted italic' : ''} ${filtering && matched[i] ? 'font-semibold text-ink' : ''}`}
                    >
                      {it.name}
                    </span>
                  )}
                  {(it.badges ?? []).map((b) => (
                    <span key={b} className="flex-none rounded border border-bord px-1 text-[9px] leading-3 text-muted">
                      {b}
                    </span>
                  ))}
                  {props.rowExtra?.(it)}
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-pressed={!hiddenAny}
                    aria-label={it.hidden ? s.show(it.name) : s.hide(it.name)}
                    title={it.hiddenByParent && !it.hidden ? s.hiddenByParent : it.hidden ? s.show(it.name) : s.hide(it.name)}
                    disabled={readOnly || !props.onToggleHidden}
                    onClick={() => toggleHidden(it.id)}
                    className={`flex h-6 w-6 flex-none cursor-pointer items-center justify-center rounded hover:bg-panel ${it.hiddenByParent && !it.hidden ? 'opacity-40' : ''}`}
                  >
                    <CreativeIcon id={hiddenAny ? 'ui.hidden' : 'ui.visible'} size={11} />
                  </button>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-pressed={lockedAny}
                    aria-label={it.locked ? s.unlock(it.name) : s.lock(it.name)}
                    title={it.lockedByParent && !it.locked ? s.lockedByParent : it.locked ? s.unlock(it.name) : s.lock(it.name)}
                    disabled={readOnly || !props.onToggleLocked}
                    onClick={() => toggleLocked(it.id)}
                    className={`flex h-6 w-6 flex-none cursor-pointer items-center justify-center rounded hover:bg-panel ${
                      lockedAny ? (it.locked ? '' : 'opacity-40') : 'opacity-35 hover:opacity-100'
                    }`}
                  >
                    <CreativeIcon id={lockedAny ? 'ui.locked' : 'ui.unlocked'} size={11} />
                  </button>
                </li>
              )
            })}
            {over && overRow !== undefined && over.position !== 'inside' && over.valid && (
              // the drop line: where the rows will land, with a knob at its start
              <li
                aria-hidden
                role="presentation"
                className="pointer-events-none absolute right-1 h-0.5 rounded bg-accent"
                style={{
                  top: overRow * TREE_ROW + (over.position === 'after' ? TREE_ROW : 0) - 1,
                  left: 2 + items[rows[overRow]].depth * 12,
                }}
              >
                <span className="absolute -top-1 -left-1 h-2.5 w-2.5 rounded-full border-2 border-accent bg-panel" />
              </li>
            )}
          </ul>
        )}
      </div>
      <p id={`${base}-keys`} className="sr-only">
        {s.keys}
      </p>
      <div role="status" aria-live="polite" className="sr-only">
        {message.text}
      </div>
      {drag?.active && over && (
        <p className="text-[10px] text-muted" aria-hidden>
          {!over.valid
            ? s.cannotMove
            : over.position === 'inside'
              ? s.dropInto(nameOf([over.targetId]))
              : over.position === 'before'
                ? s.dropAbove(nameOf([over.targetId]))
                : s.dropBelow(nameOf([over.targetId]))}
        </p>
      )}
    </div>
  )
})

function RenameField({ name, label, onDone }: { name: string; label: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(name)
  const ref = useRef<HTMLInputElement | null>(null)
  const done = useRef(false)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const finish = (v: string | null) => {
    if (done.current) return
    done.current = true
    onDone(v)
  }
  return (
    <input
      ref={ref}
      value={value}
      aria-label={label}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(value)
        else if (e.key === 'Escape') finish(null)
      }}
      onBlur={() => finish(value)}
      className="h-5 min-w-0 flex-1 rounded border border-accent bg-panel px-1 text-[11px] text-ink outline-none"
    />
  )
}
