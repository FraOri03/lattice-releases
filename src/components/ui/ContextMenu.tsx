import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { AnchoredPopover } from './AnchoredPopover'
import { IcCheck, IcChevronRight } from '@/components/Icons'

/**
 * The context menu (24.2) — one component, two triggers.
 *
 * Lattice had none. `onContextMenu` appeared once in `src/`, in
 * `PresenterView`, and there it *suppresses* a menu rather than offering one;
 * `ProjectCard` documented an overflow control that was never built. So every
 * project action that is not *open* or *star* had no route from the dashboard
 * at all, and the phase that adds those actions had nowhere to put them.
 *
 * Three decisions, each of them the reason this is one file rather than five:
 *
 * - **Two triggers, one menu.** Right-click opens it at the pointer, the `⋯`
 *   button opens the same list anchored to itself. A menu that differs by how
 *   it was opened is two menus, and the touch user gets the worse one.
 * - **The items are data.** An array of {@link MenuEntry}, not markup, which
 *   is what lets a surface's menu be asserted in a test, rendered identically
 *   from both triggers, and read by anything else that later needs to know
 *   what a project can do.
 * - **Keyboard and screen-reader behaviour belong here, not to the callers.**
 *   Roving focus, Home/End, type-ahead, the platform menu key, focus returned
 *   to the trigger on every exit. A caller that has to remember any of that is
 *   a caller that will forget it.
 *
 * Positioning and dismissal are not reimplemented: `AnchoredPopover` already
 * portals out of every `overflow` ancestor and flips when it runs out of room,
 * and `useDismissLayer` already owns the outside-pointer / Escape /
 * topmost-layer contract that lets a submenu nest inside its parent without
 * the two arguing over whose click it was. What 24.2 added to the popover is
 * the geometry a menu needs and a panel under a top bar does not: a left-edge
 * alignment, so the menu grows away from the point that was clicked, and a
 * side placement, so a submenu opens beside its row instead of over it.
 */

/** An icon as this app draws them. */
type IconComponent = ComponentType<{ size?: number; className?: string }>

export interface MenuItem {
  id: string
  label: string
  icon?: IconComponent
  /** Destructive — drawn in the app's `#f24822`, never merely worded that way. */
  danger?: boolean
  /**
   * Shown, focusable, and inert. Hiding an action the user cannot take
   * answers a different question than the one they asked, so 24.3's rule is
   * that it stays visible and says why.
   */
  disabled?: boolean
  /** Why it is disabled. Rendered under the label, so it is read out with it. */
  disabledReason?: string
  /** Marks the item as the current value of a choice (a radio, semantically). */
  checked?: boolean
  /**
   * `checked` is a setting of its own, on or off — rulers shown, guides locked
   * — rather than the current value of a choice: a checkbox, semantically
   * (26.20). A screen reader says "checked", not "one of".
   */
  toggle?: boolean
  /**
   * The key that does the same, shown beside the label as a desktop menu shows
   * it (26.20) — and read out with it, since it is text in the row.
   */
  shortcut?: string
  submenu?: MenuEntry[]
  /**
   * A menu of this row's own, opened by right-clicking it (24.6).
   *
   * Distinct from `submenu`, which is part of choosing this item — *Move to
   * workspace* leads into a list of workspaces. This is a menu *about* the
   * row: right-clicking a workspace in the switcher offers Rename, Archive
   * and Delete, none of which is a way of switching to it. Same flyout
   * machinery, opened by a different gesture, so the rule that every gesture
   * has a menu equivalent keeps holding.
   */
  contextMenu?: MenuEntry[]
  /**
   * Marks this row as somewhere a drag can be let go (24.8).
   *
   * The value is written to `data-drop-target`, which is how the drag finds
   * it: pointer capture keeps every event on the card being dragged, so a
   * target cannot listen for the pointer itself and is hit-tested instead.
   */
  dropTarget?: string
  onSelect?: () => void
}

/** A rule between groups. Its own entry, so the list stays a flat array. */
export interface MenuSeparator {
  id: string
  separator: true
}

export type MenuEntry = MenuItem | MenuSeparator

export function isSeparator(entry: MenuEntry): entry is MenuSeparator {
  return 'separator' in entry
}

/** The items of a menu without its separators — what a test usually means. */
export function menuItems(entries: MenuEntry[]): MenuItem[] {
  return entries.filter((e): e is MenuItem => !isSeparator(e))
}

/** Where the menu was opened from: a pointer coordinate, or a control. */
type MenuAnchor = { x: number; y: number } | HTMLElement

/**
 * Whether a `contextmenu` came from the keyboard's menu key rather than from
 * a pointer (36.17).
 *
 * Chromium dispatches `contextmenu` as a `PointerEvent`, and its `detail` is
 * 0 for a mouse's right click too — so the `detail === 0` this used to rest
 * on took every right click for the menu key, and anchored the menu to the
 * whole surface: on Trace's canvas it opened at the top of the window, and,
 * the anchor counting as inside it, no press on the canvas closed it. What
 * the event says about its pointer is asked first: a pointer type (mouse,
 * pen, touch) or a pressed right button is a pointer; only an event that
 * says neither is judged by `detail` and its coordinates.
 */
export function openedByKeyboard(e: {
  detail: number
  button: number
  clientX: number
  clientY: number
  nativeEvent?: Event
}): boolean {
  const native = (e.nativeEvent ?? e) as { pointerType?: unknown }
  if (typeof native.pointerType === 'string' && native.pointerType !== '') return false
  if (e.button === 2) return false
  return e.detail === 0 || (e.clientX === 0 && e.clientY === 0)
}

/** Taller than this, a surface is not a row: a menu opened on it by key does not hang from its edge. */
const ROW_HEIGHT_MAX = 240

/**
 * Where a menu opened by the menu key goes: under the row it was opened on —
 * or, on a surface larger than a row (a canvas, a whole shell), under its
 * focused control, else at the middle of what is visible of it. Anchoring
 * to a canvas's edge flips the menu above it, out of the window.
 */
function keyboardAnchor(surface: HTMLElement): MenuAnchor {
  const r = surface.getBoundingClientRect()
  if (r.height <= ROW_HEIGHT_MAX) return surface
  const focused = document.activeElement
  if (
    focused instanceof HTMLElement &&
    focused !== surface &&
    surface.contains(focused) &&
    focused.getBoundingClientRect().height <= ROW_HEIGHT_MAX
  ) {
    return focused
  }
  const left = Math.max(r.left, 0)
  const right = Math.min(r.right, window.innerWidth)
  const top = Math.max(r.top, 0)
  const bottom = Math.min(r.bottom, window.innerHeight)
  return { x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) }
}

export interface MenuController {
  open: boolean
  anchor: MenuAnchor | null
  /** Put this on the `⋯` button. */
  triggerRef: RefObject<HTMLButtonElement | null>
  /** Put this on the surface the menu belongs to. */
  onContextMenu: (e: ReactMouseEvent) => void
  /** `onClick` for the `⋯` button. */
  toggle: () => void
  close: () => void
}

/**
 * The open/closed state of one menu, and the two triggers that own it.
 *
 * A hook rather than props on the component, because both triggers live on the
 * caller's own markup — the surface that is right-clicked, and the button in
 * its chrome — and the two have to agree about which menu they are opening.
 */
export function useMenu(): MenuController {
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  /** Where focus goes when the menu closes. Captured at open, not at close. */
  const returnTo = useRef<HTMLElement | null>(null)

  const close = useCallback(() => {
    setAnchor(null)
    const back = returnTo.current
    returnTo.current = null
    // after the panel has unmounted, or focus lands on a node about to die
    if (back?.isConnected) requestAnimationFrame(() => back.focus())
  }, [])

  const onContextMenu = useCallback((e: ReactMouseEvent) => {
    /*
     * The browser's own menu is suppressed HERE and nowhere else — on the
     * surfaces that offer a replacement. A global handler would take the
     * browser menu away from text, links and images, which Lattice has no
     * business replacing.
     */
    e.preventDefault()
    e.stopPropagation()
    const surface = e.currentTarget as HTMLElement
    /*
     * The platform context-menu key fires this same event with no pointer
     * behind it, and coordinates that are either zero or the element's.
     * Anchoring that to a coordinate opens the menu in the corner of the
     * screen, so a keyboard-opened menu anchors to its row instead — and
     * telling the two apart is `openedByKeyboard`'s job, not `detail`'s
     * (36.17).
     */
    const fromKeyboard = openedByKeyboard(e)
    const active = document.activeElement
    returnTo.current =
      active instanceof HTMLElement && active !== document.body ? active : surface
    setAnchor(fromKeyboard ? keyboardAnchor(surface) : { x: e.clientX, y: e.clientY })
  }, [])

  const toggle = useCallback(() => {
    setAnchor((current) => {
      if (current) {
        returnTo.current = null
        return null
      }
      returnTo.current = triggerRef.current
      return triggerRef.current
    })
  }, [])

  return { open: anchor !== null, anchor, triggerRef, onContextMenu, toggle, close }
}

/** The props a `⋯` button needs in order to be a proper menu trigger. */
export function menuTriggerProps(menu: MenuController) {
  return {
    ref: menu.triggerRef,
    onClick: menu.toggle,
    'aria-haspopup': 'menu' as const,
    'aria-expanded': menu.open,
  }
}

/* ---------------- the panel ---------------- */

const TYPEAHEAD_MS = 500
/** Long enough that crossing a row on the way elsewhere does not open it. */
const SUBMENU_INTENT_MS = 180

/**
 * The next focusable row from `from`, walking in `step`.
 *
 * A disabled item is focusable on purpose: it carries the reason it is
 * disabled, and a row a keyboard user cannot reach is a row that never gives
 * that reason.
 */
function nextRow(entries: MenuEntry[], from: number, step: 1 | -1): number {
  for (let i = from; i >= 0 && i < entries.length; i += step) {
    if (!isSeparator(entries[i])) return i
  }
  return -1
}

function MenuPanel({
  entries,
  anchorRef,
  label,
  placement,
  onClose,
  onDone,
}: {
  entries: MenuEntry[]
  anchorRef: RefObject<HTMLElement | null>
  label: string
  placement: 'anchor' | 'side' | 'point'
  /** Close this panel only — Escape, or a pointer outside it. */
  onClose: () => void
  /** An item was chosen: the whole stack closes. */
  onDone: () => void
}) {
  const [active, setActive] = useState(() => nextRow(entries, 0, 1))
  /** Which row has a flyout open, and which of its two lists it is showing. */
  const [subFor, setSubFor] = useState<{ id: string; kind: 'submenu' | 'context' } | null>(null)
  const rows = useRef(new Map<string, HTMLButtonElement>())
  const typed = useRef({ buffer: '', at: 0 })
  const intent = useRef(0)
  const subAnchor = useRef<HTMLElement | null>(null)

  const focusRow = useCallback(
    (index: number) => {
      const entry = entries[index]
      if (!entry) return
      setActive(index)
      rows.current.get(entry.id)?.focus()
    },
    [entries],
  )

  /*
   * Opening moves focus into the menu, which is what makes "Escape returns
   * focus to the trigger" a promise worth making. Deferred by a tick because
   * the rows are registered by their refs during the same commit.
   */
  useEffect(() => {
    const t = window.setTimeout(() => focusRow(nextRow(entries, 0, 1)), 0)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => () => window.clearTimeout(intent.current), [])

  const openSub = (item: MenuItem, el: HTMLElement, kind: 'submenu' | 'context' = 'submenu') => {
    subAnchor.current = el
    setSubFor({ id: item.id, kind })
  }

  const closeSub = () => {
    window.clearTimeout(intent.current)
    setSubFor(null)
    subAnchor.current?.focus()
  }

  const choose = (item: MenuItem, el: HTMLElement) => {
    if (item.disabled) return
    if (item.submenu) {
      openSub(item, el)
      return
    }
    // closed first: an action that opens a dialog must not be racing a panel
    // that is still on screen for the focus it is about to take
    onDone()
    item.onSelect?.()
  }

  const onKeyDown = (e: ReactKeyboardEvent) => {
    const step = (dir: 1 | -1) => {
      e.preventDefault()
      const ahead = nextRow(entries, active + dir, dir)
      focusRow(ahead !== -1 ? ahead : nextRow(entries, dir === 1 ? 0 : entries.length - 1, dir))
    }
    if (e.key === 'ArrowDown') return step(1)
    if (e.key === 'ArrowUp') return step(-1)
    if (e.key === 'Home') {
      e.preventDefault()
      return focusRow(nextRow(entries, 0, 1))
    }
    if (e.key === 'End') {
      e.preventDefault()
      return focusRow(nextRow(entries, entries.length - 1, -1))
    }
    const entry = entries[active]
    const item = entry && !isSeparator(entry) ? entry : null
    if (e.key === 'ArrowRight' && item && !item.disabled && (item.submenu || item.contextMenu)) {
      e.preventDefault()
      const el = rows.current.get(item.id)
      // a row whose only flyout is its context menu opens it here too, or the
      // gesture would be pointer-only — which is the thing 24.2 forbids
      if (el) openSub(item, el, item.submenu ? 'submenu' : 'context')
      return
    }
    if (e.key === 'ArrowLeft' && placement === 'side') {
      e.preventDefault()
      return onClose()
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      const el = item && rows.current.get(item.id)
      if (item && el) choose(item, el)
      return
    }
    // type-ahead: one printable character jumps to the next label starting
    // with it, several in quick succession match the whole prefix
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const now = Date.now()
      typed.current.buffer =
        now - typed.current.at > TYPEAHEAD_MS ? e.key : typed.current.buffer + e.key
      typed.current.at = now
      const needle = typed.current.buffer.toLowerCase()
      for (let i = 0; i < entries.length; i++) {
        const candidate = entries[(active + 1 + i) % entries.length]
        if (isSeparator(candidate)) continue
        if (candidate.label.toLowerCase().startsWith(needle)) {
          e.preventDefault()
          focusRow(entries.indexOf(candidate))
          return
        }
      }
    }
  }

  const openItem = subFor ? (menuItems(entries).find((i) => i.id === subFor.id) ?? null) : null
  const flyout = openItem && (subFor?.kind === 'context' ? openItem.contextMenu : openItem.submenu)

  return (
    <AnchoredPopover
      anchorRef={anchorRef}
      open
      onClose={onClose}
      align="start"
      placement={placement}
      tier="above-modal"
      className="min-w-[212px] overflow-y-auto p-1.5"
    >
      <div role="menu" aria-label={label} onKeyDown={onKeyDown} className="flex flex-col">
        {entries.map((entry, index) => {
          if (isSeparator(entry)) {
            return <div key={entry.id} role="separator" className="mx-2.5 my-1.5 h-px bg-bord" />
          }
          const Icon = entry.icon
          const subOpen = subFor?.id === entry.id
          return (
            <button
              key={entry.id}
              ref={(el) => {
                if (el) rows.current.set(entry.id, el)
                else rows.current.delete(entry.id)
              }}
              type="button"
              role={entry.checked === undefined ? 'menuitem' : entry.toggle ? 'menuitemcheckbox' : 'menuitemradio'}
              aria-checked={entry.checked}
              /* `aria-disabled`, never the `disabled` attribute: the item has
                 to stay focusable to be able to say why it is off */
              aria-disabled={entry.disabled || undefined}
              aria-haspopup={entry.submenu ? 'menu' : undefined}
              aria-expanded={entry.submenu ? subOpen : undefined}
              data-drop-target={entry.dropTarget}
              tabIndex={index === active ? 0 : -1}
              onFocus={() => setActive(index)}
              onMouseEnter={(e) => {
                const el = e.currentTarget
                window.clearTimeout(intent.current)
                setActive(index)
                if (entry.submenu && !entry.disabled) {
                  intent.current = window.setTimeout(() => openSub(entry, el), SUBMENU_INTENT_MS)
                } else if (subFor) {
                  intent.current = window.setTimeout(() => setSubFor(null), SUBMENU_INTENT_MS)
                }
              }}
              onClick={(e) => choose(entry, e.currentTarget)}
              onContextMenu={
                entry.contextMenu
                  ? (e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      openSub(entry, e.currentTarget, 'context')
                    }
                  : undefined
              }
              className={`flex w-full cursor-pointer items-start gap-2.5 rounded-xl px-2.5 py-[7px] text-left text-[13px] leading-[18px] font-medium ${
                entry.disabled
                  ? 'cursor-default text-muted opacity-60'
                  : entry.danger
                    ? 'text-danger hover:bg-[#f2482214]'
                    : 'text-ink hover:bg-panel2'
              }`}
            >
              <span className="mt-0.5 flex h-3.5 w-3.5 flex-none items-center justify-center">
                {entry.checked ? (
                  <IcCheck size={12} aria-hidden />
                ) : Icon ? (
                  <Icon size={12} aria-hidden />
                ) : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{entry.label}</span>
                {/* the reason travels with the label rather than in a tooltip:
                    a disabled item that cannot say why is a dead end */}
                {entry.disabled && entry.disabledReason && (
                  <span className="mt-0.5 block text-[10.5px] leading-snug text-muted">
                    {entry.disabledReason}
                  </span>
                )}
              </span>
              {entry.shortcut && !entry.submenu && (
                <span className="mt-[1px] flex-none pl-3 text-[11px] text-muted tabular-nums">{entry.shortcut}</span>
              )}
              {entry.submenu && (
                <IcChevronRight size={12} className="mt-[1px] flex-none" aria-hidden />
              )}
            </button>
          )
        })}
      </div>

      {flyout && subAnchor.current && (
        <SubMenu
          entries={flyout}
          anchor={subAnchor.current}
          label={openItem.label}
          onClose={closeSub}
          onDone={onDone}
        />
      )}
    </AnchoredPopover>
  )
}

function SubMenu({
  entries,
  anchor,
  label,
  onClose,
  onDone,
}: {
  entries: MenuEntry[]
  anchor: HTMLElement
  label: string
  onClose: () => void
  onDone: () => void
}) {
  const anchorRef = useMemo(() => ({ current: anchor as HTMLElement | null }), [anchor])
  if (!entries.length) return null
  return (
    <MenuPanel
      entries={entries}
      anchorRef={anchorRef}
      label={label}
      placement="side"
      onClose={onClose}
      onDone={onDone}
    />
  )
}

/**
 * The menu itself. Render it once per surface, beside the surface's markup.
 *
 * The pointer case gets a real, zero-sized anchor pinned to the viewport at
 * the coordinate that was clicked, rather than a synthetic rect: everything
 * downstream — the flip when there is no room below, the clamp to the gutters,
 * the dismiss layer's `contains()` — already works on elements, and a point is
 * an element with no width.
 */
export function ContextMenu({
  menu,
  entries,
  label,
}: {
  menu: MenuController
  entries: MenuEntry[]
  label: string
}): ReactNode {
  const [pin, setPin] = useState<HTMLSpanElement | null>(null)
  const point = menu.anchor && !(menu.anchor instanceof HTMLElement) ? menu.anchor : null
  const element = menu.anchor instanceof HTMLElement ? menu.anchor : null
  const pinRef = useMemo(() => ({ current: pin as HTMLElement | null }), [pin])
  const elementRef = useMemo(() => ({ current: element }), [element])

  if (!menu.open || !entries.length) return null

  return (
    <>
      {/* in <body>, beside the menu it anchors: `fixed` is the viewport's only
          while no ancestor has a transform, and a panel that floats has one */}
      {point &&
        createPortal(
          <span
            ref={setPin}
            aria-hidden
            className="pointer-events-none fixed"
            style={{ left: point.x, top: point.y, width: 0, height: 0 }}
          />,
          document.body,
        )}
      <MenuPanel
        entries={entries}
        anchorRef={point ? pinRef : elementRef}
        label={label}
        placement={point ? 'point' : 'anchor'}
        onClose={menu.close}
        onDone={menu.close}
      />
    </>
  )
}
