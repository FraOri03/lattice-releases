import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useDismissLayer } from '@/lib/ui/dismissLayer'
import { IcCheck, IcChevronDown } from '@/components/Icons'
import { ToolbarDivider } from '@/components/ui/ToolbarDivider'
import { TOOLBAR_CONTROL_ATTR, useRovingFocus } from './useRovingFocus'

/**
 * Toolbar primitives (Phase 11.1.2a).
 *
 * One behaviour, several densities. The audit found three grammars that
 * disagreed on roles, names, pressed state and keyboard model; these
 * components fix the BEHAVIOUR and leave the look to two orthogonal axes —
 * `size` (sm | md) and `content` (icon | icon-label) — so the board can keep
 * its labelled tools while a formatting strip stays compact.
 *
 * Nothing here invents a tool. The primitives render what a mode passes them.
 */

export type ToolbarSize = 'sm' | 'md'
/**
 * `icon` — icon only, named by aria-label.
 * `icon-text` — icon and text side by side (compact bars).
 * `icon-label` — text under the icon (wide canvases, discovery matters).
 */
export type ToolbarContent = 'icon' | 'icon-text' | 'icon-label'

interface ToolbarCtx {
  size: ToolbarSize
  content: ToolbarContent
}
const ToolbarContext = createContext<ToolbarCtx>({ size: 'md', content: 'icon' })

/* ------------------------------------------------------------------ root */

export function ToolbarRoot({
  label,
  orientation = 'horizontal',
  size = 'md',
  content = 'icon',
  preserveFocus = false,
  className = '',
  children,
}: {
  /** accessible name — required: an unnamed toolbar is a toolbar you cannot find */
  label: string
  orientation?: 'horizontal' | 'vertical'
  size?: ToolbarSize
  content?: ToolbarContent
  /**
   * Clicking a control must not pull focus away from whatever has it — what a
   * formatting bar needs, so the caret and the visible selection stay in the
   * editor. Off by default: on a canvas toolbar, taking focus is correct.
   */
  preserveFocus?: boolean
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const roving = useRovingFocus(ref, orientation)
  return (
    <ToolbarContext.Provider value={{ size, content }}>
      <div
        ref={ref}
        role="toolbar"
        aria-label={label}
        aria-orientation={orientation}
        className={`flex ${orientation === 'vertical' ? 'flex-col' : 'flex-row'} items-center ${className}`}
        onKeyDown={roving.onKeyDown}
        onFocus={roving.onFocus}
        onMouseDown={
          preserveFocus
            ? (e) => {
                const control = (e.target as HTMLElement).closest(
                  `[${TOOLBAR_CONTROL_ATTR}]`,
                )
                // a native select still needs its own mousedown to open
                if (control && control.tagName !== 'SELECT') e.preventDefault()
              }
            : undefined
        }
      >
        {children}
      </div>
    </ToolbarContext.Provider>
  )
}

export function ToolbarGroup({
  label,
  className = '',
  children,
}: {
  label: string
  className?: string
  children: ReactNode
}) {
  // a caller that spaces its controls itself (the board's families, 36.28)
  // says so with its own gap, which two competing gap utilities would not
  const gap = /(^|\s)gap-/.test(className) ? '' : 'gap-0.5'
  return (
    // flex-none: a group never squashes its own controls. Without it a bar
    // narrower than its content shrinks the groups while the controls keep
    // their size, and they paint outside the toolbar's background.
    <div
      role="group"
      aria-label={label}
      className={`flex flex-none items-center ${gap} ${className}`}
    >
      {children}
    </div>
  )
}

/** The separator every family already shared — re-exported, not re-invented. */
export const ToolbarSeparator = ToolbarDivider

/* --------------------------------------------------------------- controls */

interface ControlProps {
  /**
   * Optional: some controls are a word, not a picture ("Write", "+Row"). When
   * there is no icon, `content: 'icon-text'` renders the label alone — and the
   * visible text is then the accessible name, which is the honest result.
   */
  icon?: ReactNode
  /** the accessible name, always required */
  label: string
  /** longer tooltip; falls back to the label */
  description?: string
  shortcut?: string
  size?: ToolbarSize
  content?: ToolbarContent
  disabled?: boolean
  /** shown instead of the tooltip when disabled — never invented */
  disabledReason?: string
  className?: string
  /**
   * Classes for the label span — the one legitimate use is hiding the text at
   * narrow widths (`hidden lg:inline`). Passing it keeps `aria-label` on the
   * button, because a label that can disappear cannot be the accessible name.
   */
  labelClassName?: string
  /**
   * For a control that opens something. `expanded` without `haspopup` is
   * meaningless, so they travel together — a disclosure announces both what it
   * opens and whether it is open.
   */
  haspopup?: 'menu' | 'dialog' | 'listbox'
  expanded?: boolean
  onRun: () => void
}

function tooltipOf(p: {
  label: string
  description?: string
  shortcut?: string
  disabled?: boolean
  disabledReason?: string
}): string {
  if (p.disabled && p.disabledReason) return p.disabledReason
  const base = p.description ?? p.label
  return p.shortcut ? `${base} (${p.shortcut})` : base
}

function controlClass(size: ToolbarSize, content: ToolbarContent, extra = '') {
  return [
    'toolbar-control',
    `toolbar-control--${size}`,
    content === 'icon' ? '' : `toolbar-control--${content}`,
    extra,
  ]
    .filter(Boolean)
    .join(' ')
}

/**
 * The picture beside the name, and never part of it. Some are letters — B, U,
 * A→Z, .0→ — and a screen reader read those out, while speech control took them
 * for the word to say. `contents` leaves the drawing where it was.
 */
function Picture({ children }: { children: ReactNode }) {
  if (children == null) return null
  return (
    <span aria-hidden className="contents">
      {children}
    </span>
  )
}

/** The visible text, plus whether the button still needs an aria-label. */
function labelParts(
  content: ToolbarContent,
  label: string,
  labelClassName?: string,
): { text: ReactNode; ariaLabel?: string } {
  if (content === 'icon') return { text: null, ariaLabel: label }
  return {
    text: (
      <span className={`toolbar-control__label ${labelClassName ?? ''}`}>{label}</span>
    ),
    // a label that can be hidden by a breakpoint cannot carry the name alone
    ariaLabel: labelClassName ? label : undefined,
  }
}

/**
 * A plain action. `content: 'icon-label'` shows the label under the icon —
 * then the visible text IS the accessible name (WCAG 2.5.3), so no
 * `aria-label` is added on top of it.
 */
export function ToolbarAction({
  icon,
  label,
  description,
  shortcut,
  size,
  content,
  disabled,
  disabledReason,
  className,
  labelClassName,
  haspopup,
  expanded,
  onRun,
}: ControlProps) {
  const ctx = useContext(ToolbarContext)
  const s = size ?? ctx.size
  const c = content ?? ctx.content
  const { text, ariaLabel } = labelParts(c, label, labelClassName)
  return (
    <button
      type="button"
      {...{ [TOOLBAR_CONTROL_ATTR]: '' }}
      className={controlClass(s, c, className)}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-haspopup={haspopup}
      aria-expanded={haspopup ? !!expanded : undefined}
      title={tooltipOf({ label, description, shortcut, disabled, disabledReason })}
      onClick={onRun}
    >
      <Picture>{icon}</Picture>
      {text}
    </button>
  )
}

/** A two-state control. State reaches AT through `aria-pressed`, and the eye
 *  through an underline as well as a colour (the sheet toolbar used colour
 *  alone). */
export function ToolbarToggle({
  pressed,
  ...rest
}: ControlProps & { pressed: boolean }) {
  const ctx = useContext(ToolbarContext)
  const s = rest.size ?? ctx.size
  const c = rest.content ?? ctx.content
  const { text, ariaLabel } = labelParts(c, rest.label, rest.labelClassName)
  return (
    <button
      type="button"
      {...{ [TOOLBAR_CONTROL_ATTR]: '' }}
      className={controlClass(s, c, rest.className)}
      disabled={rest.disabled}
      aria-pressed={pressed}
      aria-label={ariaLabel}
      title={tooltipOf(rest)}
      onClick={rest.onRun}
    >
      <Picture>{rest.icon}</Picture>
      {text}
    </button>
  )
}

/**
 * A native `<select>` wearing the toolbar skin — for the handful of controls
 * that are a choice among many rather than a button (block type, number
 * format). It joins the roving order so the toolbar keeps ONE tab stop, but
 * the arrows belong to the select itself while it has focus (that is what
 * arrows mean in a native select); Tab is how you leave it.
 */
export function ToolbarSelect({
  label,
  value,
  options,
  onChange,
  size,
  className = '',
}: {
  label: string
  value: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
  size?: ToolbarSize
  className?: string
}) {
  const ctx = useContext(ToolbarContext)
  return (
    <select
      {...{ [TOOLBAR_CONTROL_ATTR]: '' }}
      className={controlClass(size ?? ctx.size, 'icon', `toolbar-control--select ${className}`)}
      aria-label={label}
      title={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

/* ------------------------------------------------------------------ menu */

export interface ToolbarMenuItem {
  id: string
  label: string
  /** tooltip when this item is the split control's primary ("Add note") */
  description?: string
  icon?: ReactNode
  shortcut?: string
  /** a rule above this row, between two groups of a menu */
  separatorBefore?: boolean
  /**
   * The row is there and off: it is drawn, it can be reached by the arrow keys
   * and read, and it does nothing. `disabledReason` is its tooltip — "Coming
   * soon" is a reason; a silent grey row is not.
   */
  disabled?: boolean
  disabledReason?: string
  run: () => void
}

/**
 * The popover half of a menu control: a roving `role="menu"` (arrows,
 * Home/End), Escape returns focus to its trigger, Tab closes it, and a click
 * outside dismisses it.
 *
 * With `currentId` the rows are a choice — `menuitemradio`, a check on the
 * current one, and focus starting there — as a family of tools is (36.28).
 * `density: 'compact'` is that family's menu: rows 24 px tall, as wide as
 * their longest name and never under 151 px. A shortcut is shown at the end
 * of its row and announced through `aria-keyshortcuts`, not read as part of
 * the name.
 */
export function ToolbarMenu({
  label,
  items,
  onClose,
  onRun,
  currentId,
  density = 'regular',
  className = '',
}: {
  label: string
  items: ToolbarMenuItem[]
  /** close, optionally returning focus to the trigger */
  onClose: (focusTrigger?: boolean) => void
  onRun: (item: ToolbarMenuItem) => void
  /** the tool the family holds: its row is checked, and focused first */
  currentId?: string
  density?: 'regular' | 'compact'
  className?: string
}) {
  const itemsRef = useRef<(HTMLButtonElement | null)[]>([])
  const choice = currentId !== undefined
  const compact = density === 'compact'

  useEffect(() => {
    const start = Math.max(0, items.findIndex((i) => i.id === currentId))
    requestAnimationFrame(() => itemsRef.current[start]?.focus())
    // the first focus only: a menu does not chase its trigger's choice while open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onItemKeyDown = (e: React.KeyboardEvent, index: number) => {
    const last = items.length - 1
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      itemsRef.current[index === last ? 0 : index + 1]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      itemsRef.current[index === 0 ? last : index - 1]?.focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      itemsRef.current[0]?.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      itemsRef.current[last]?.focus()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose(true)
    } else if (e.key === 'Tab') {
      onClose(false)
    }
  }

  return (
    <div
      role="menu"
      aria-label={label}
      // compact: the family sits 8 px inside a 48 px pill, so 16 px lifts the menu clear of the pill
      className={`popover-in-up absolute bottom-full left-0 z-50 border border-bord bg-panel p-1 shadow-xl ${compact ? 'mb-4 w-max min-w-[280px] rounded-md' : 'mb-2 w-48 rounded-xl'} ${className}`}
    >
      {items.map((item, i) => {
        const checked = choice && item.id === currentId
        const off = !!item.disabled
        return (
          <Fragment key={item.id}>
            {item.separatorBefore && i > 0 && <div role="separator" className="mx-1 my-1 h-px bg-bord" />}
            <button
              ref={(el) => {
                itemsRef.current[i] = el
              }}
              role={choice ? 'menuitemradio' : 'menuitem'}
              aria-checked={choice ? checked : undefined}
              aria-disabled={off || undefined}
              aria-keyshortcuts={item.shortcut}
              title={off ? item.disabledReason : undefined}
              tabIndex={-1}
              className={
                compact
                  ? `flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] whitespace-nowrap text-ink focus:outline-none ${off ? 'cursor-default opacity-40' : 'cursor-pointer hover:bg-panel2 focus:bg-panel2'} ${checked ? 'bg-panel2' : ''}`
                  : 'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-muted hover:bg-panel2 hover:text-ink focus:bg-panel2 focus:text-ink focus:outline-none'
              }
              onClick={() => {
                // an off row is read and reached, and does nothing
                if (!off) onRun(item)
              }}
              onKeyDown={(e) => onItemKeyDown(e, i)}
            >
              {item.icon && <span className="flex flex-none text-muted">{item.icon}</span>}
              <span className="flex-1">{item.label}</span>
              {item.shortcut && (
                <kbd aria-hidden className={compact ? 'ml-6 flex-none font-sans text-[11px] text-muted' : 'flex-none text-[10px] text-muted'}>
                  {item.shortcut}
                </kbd>
              )}
              {choice && (
                <span aria-hidden className="flex w-4 flex-none justify-center">
                  {checked ? <IcCheck size={14} /> : null}
                </span>
              )}
            </button>
          </Fragment>
        )
      })}
    </div>
  )
}

/**
 * The trigger for whatever did not fit. Pair it with `useToolbarOverflow`,
 * which decides how many items are visible; this only renders the tail.
 */
export function ToolbarOverflow({
  label,
  items,
  size,
  density = 'regular',
  className = '',
}: {
  label: string
  items: ToolbarMenuItem[]
  size?: ToolbarSize
  /** `compact`: a family bar's 32 px button and its menu (36.28) */
  density?: 'regular' | 'compact'
  className?: string
}) {
  const ctx = useContext(ToolbarContext)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  // Escape is handled on the menu itself, which also returns focus to the
  // trigger; this covers the pointer and the topmost-layer rule.
  useDismissLayer({ open, onDismiss: () => setOpen(false), surface: rootRef })

  if (!items.length) return null

  const close = (focusTrigger = true) => {
    setOpen(false)
    if (focusTrigger) requestAnimationFrame(() => triggerRef.current?.focus())
  }

  return (
    <div className={`relative ${className}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        {...{ [TOOLBAR_CONTROL_ATTR]: '' }}
        className={
          density === 'compact'
            ? 'toolbar-control toolbar-control--tool'
            : controlClass(size ?? ctx.size, 'icon')
        }
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen((v) => !v)}
      >
        <span aria-hidden className="text-[15px] leading-none">···</span>
      </button>
      {open && (
        <ToolbarMenu
          label={label}
          items={items}
          density={density}
          onClose={close}
          onRun={(item) => {
            setOpen(false)
            item.run()
          }}
        />
      )}
    </div>
  )
}

/**
 * Split control: the primary repeats the last-used tool in its family, the
 * chevron opens the alternatives. Two separate targets on purpose — merging
 * them would cost the repeat-click gesture — but both now clear the 24 px
 * floor through `.toolbar-control`, where the old chevron measured 19 px.
 */
export function ToolbarSplitButton({
  items,
  menuLabel,
  defaultItemId,
  openOnEvent,
  size,
  content,
  className = '',
}: {
  items: ToolbarMenuItem[]
  /** specific, e.g. "Open shape tools" — never a bare "More" */
  menuLabel: string
  defaultItemId?: string
  openOnEvent?: string
  size?: ToolbarSize
  content?: ToolbarContent
  className?: string
}) {
  const ctx = useContext(ToolbarContext)
  const s = size ?? ctx.size
  const c = content ?? ctx.content
  const [activeId, setActiveId] = useState(defaultItemId ?? items[0]?.id)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const chevronRef = useRef<HTMLButtonElement>(null)
  const active = items.find((i) => i.id === activeId) ?? items[0]

  // Escape is handled on the menu itself, which also returns focus to the
  // trigger; this covers the pointer and the topmost-layer rule.
  useDismissLayer({ open, onDismiss: () => setOpen(false), surface: rootRef })

  useEffect(() => {
    if (!openOnEvent) return
    const onOpen = () => setOpen(true)
    window.addEventListener(openOnEvent, onOpen)
    return () => window.removeEventListener(openOnEvent, onOpen)
  }, [openOnEvent])

  if (!active) return null

  const close = (focusTrigger = true) => {
    setOpen(false)
    if (focusTrigger) requestAnimationFrame(() => chevronRef.current?.focus())
  }

  const run = (item: ToolbarMenuItem) => {
    setActiveId(item.id)
    setOpen(false)
    item.run()
  }

  return (
    <div className={`toolbar-split relative ${className}`} ref={rootRef}>
      <button
        type="button"
        {...{ [TOOLBAR_CONTROL_ATTR]: '' }}
        className={controlClass(s, c)}
        aria-label={labelParts(c, active.label).ariaLabel}
        title={tooltipOf({
          label: active.label,
          description: active.description,
          shortcut: active.shortcut,
        })}
        onClick={() => run(active)}
      >
        {active.icon}
        {labelParts(c, active.label).text}
      </button>
      <button
        ref={chevronRef}
        type="button"
        {...{ [TOOLBAR_CONTROL_ATTR]: '' }}
        className={controlClass(s, 'icon')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={menuLabel}
        title={menuLabel}
        onClick={() => setOpen((v) => !v)}
      >
        <IcChevronDown size={11} />
      </button>
      {open && (
        <ToolbarMenu label={menuLabel} items={items} onClose={close} onRun={run} />
      )}
    </div>
  )
}

/* ---------------------------------------------------------------- family */

/**
 * What each family last ran, for the session: a family that remounts —
 * another board, back from a document — still shows the tool it was left on.
 */
const lastToolOf = new Map<string, string>()

/** Every family back to its default tool: a new session's bar, and a test's. */
export function forgetLastTools(): void {
  lastToolOf.clear()
}

/** A press this long on a family's button opens the family, as the creative tool rail's does. */
export const FAMILY_HOLD_MS = 380

/**
 * A family of tools, as a compact canvas bar has them (36.28, after Figma's):
 * a 32 px icon button that shows the tool last used from the family and runs
 * it again, and — when the family has more than one — a chevron that opens
 * the rest, each row with a check on the current tool, its icon, its name and
 * its shortcut. A family of one is its button alone.
 *
 * The name and the shortcut are the button's tooltip and accessible name; the
 * bar shows icons only. The chevron is drawn narrow and measured wide — 24 px,
 * the floor every target here keeps (WCAG 2.2 SC 2.5.8), where Figma's is 16.
 *
 * `pressed` marks the family that holds the active tool, filled with the
 * accent; a family of one-shot tools leaves it out and is a plain button.
 * `currentId` is for a family whose current tool is owned elsewhere, as the
 * board's pointer is.
 *
 * Holding the button opens the family too (Pitch's Insert bar, after the
 * creative rail), and so does a right click: a click is still the last tool,
 * one click away. A bar too narrow for chevrons passes `chevron={false}`; the
 * button then carries the corner mark every vector editor draws on a grouped
 * tool, and ArrowDown opens the family from the keyboard.
 */
export function ToolbarFamily({
  id,
  items,
  menuLabel,
  currentId,
  defaultItemId,
  pressed,
  openOnEvent,
  menuOnly,
  chevron,
  trigger,
  disabled,
  disabledReason,
  className = '',
}: {
  /** names the family, so the tool it was left on outlives a remount */
  id: string
  items: ToolbarMenuItem[]
  /** specific, e.g. "Open card tools" — never a bare "More"; unused by a family of one */
  menuLabel: string
  currentId?: string
  defaultItemId?: string
  pressed?: boolean
  openOnEvent?: string
  /**
   * A tool that is its menu (the frames' Sections, Comments, References): one
   * 32 px button with no chevron, which opens the menu. Its glyph and name are
   * its own — `trigger` — not the last row's, and its rows are actions, not a
   * choice, so none is checked.
   */
  menuOnly?: boolean
  /**
   * draw the chevron beside a menu-only tool, as the frames' Media has one; a
   * family has it by default, and `false` leaves it out for a corner mark
   */
  chevron?: boolean
  trigger?: { icon: ReactNode; label: string; description?: string; shortcut?: string }
  /** the whole tool is off, drawn, and says why in its tooltip */
  disabled?: boolean
  disabledReason?: string
  className?: string
}) {
  const [lastId, setLastId] = useState(() => lastToolOf.get(id) ?? defaultItemId ?? items[0]?.id)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const chevronRef = useRef<HTMLButtonElement>(null)
  const hasMenu = !disabled && (menuOnly ? items.length > 0 : items.length > 1)
  const showChevron = menuOnly ? !!chevron : chevron !== false && (items.length > 1 || (!!disabled && !!chevron))
  // a family whose button also opens it: by holding, a right click, or ArrowDown when it has no chevron
  const holds = hasMenu && !menuOnly
  const corner = holds && !showChevron
  const holdTimer = useRef<number | null>(null)
  const held = useRef(false)
  const stopHold = () => {
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current)
    holdTimer.current = null
  }
  useEffect(() => stopHold, [])

  // Escape is handled on the menu itself, which also returns focus to the
  // chevron; this covers the pointer and the topmost-layer rule.
  useDismissLayer({ open, onDismiss: () => setOpen(false), surface: rootRef })

  useEffect(() => {
    if (!openOnEvent || !hasMenu) return
    const onOpen = () => setOpen(true)
    window.addEventListener(openOnEvent, onOpen)
    return () => window.removeEventListener(openOnEvent, onOpen)
  }, [openOnEvent, hasMenu])

  const current = items.find((i) => i.id === (currentId ?? lastId)) ?? items[0]
  if (!current && !(menuOnly && trigger)) return null
  const face = (menuOnly && trigger ? trigger : current) as NonNullable<typeof trigger> & Partial<ToolbarMenuItem>

  const close = (focusTrigger = true) => {
    setOpen(false)
    // a family with no chevron gives focus back to its button
    const back = showChevron || menuOnly ? chevronRef : buttonRef
    if (focusTrigger) requestAnimationFrame(() => back.current?.focus())
  }

  const run = (item: ToolbarMenuItem) => {
    setLastId(item.id)
    lastToolOf.set(id, item.id)
    setOpen(false)
    item.run()
  }

  return (
    <div className={`toolbar-family relative ${className}`} ref={rootRef}>
      <button
        ref={(el) => {
          buttonRef.current = el
          if (menuOnly) chevronRef.current = el
        }}
        type="button"
        {...{ [TOOLBAR_CONTROL_ATTR]: '' }}
        className="toolbar-control toolbar-control--tool"
        aria-label={face.label}
        aria-keyshortcuts={face.shortcut}
        aria-pressed={pressed}
        aria-haspopup={(menuOnly && hasMenu) || corner ? 'menu' : undefined}
        aria-expanded={(menuOnly && hasMenu) || corner ? open : undefined}
        aria-disabled={disabled || undefined}
        data-soon={disabled || undefined}
        title={tooltipOf({
          label: face.label,
          description: face.description,
          shortcut: face.shortcut,
          disabled,
          disabledReason,
        })}
        onPointerDown={(e) => {
          held.current = false
          if (!holds || e.button !== 0) return
          stopHold()
          // a long press opens the family; a plain click never does, so the last tool stays one click away
          holdTimer.current = window.setTimeout(() => {
            holdTimer.current = null
            held.current = true
            setOpen(true)
          }, FAMILY_HOLD_MS)
        }}
        onPointerUp={stopHold}
        onPointerLeave={stopHold}
        onPointerCancel={stopHold}
        onContextMenu={(e) => {
          if (!holds) return
          e.preventDefault()
          stopHold()
          setOpen(true)
        }}
        onKeyDown={(e) => {
          if (corner && e.key === 'ArrowDown') {
            e.preventDefault()
            e.stopPropagation()
            setOpen(true)
          }
        }}
        onClick={() => {
          if (held.current) {
            // the press that opened the menu is not also a click on the tool
            held.current = false
            return
          }
          if (disabled) return
          if (menuOnly) setOpen((v) => !v)
          else if (current) run(current)
        }}
      >
        {face.icon}
        {corner && <span aria-hidden className="toolbar-family__corner" />}
      </button>
      {showChevron && (
        <button
          ref={menuOnly ? undefined : chevronRef}
          type="button"
          {...{ [TOOLBAR_CONTROL_ATTR]: '' }}
          className="toolbar-control toolbar-family__chevron"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={menuLabel}
          aria-disabled={disabled || undefined}
          data-soon={disabled || undefined}
          title={disabled && disabledReason ? disabledReason : menuLabel}
          onClick={() => {
            if (!disabled) setOpen((v) => !v)
          }}
        >
          <IcChevronDown size={16} />
        </button>
      )}
      {open && hasMenu && (
        <ToolbarMenu
          label={menuLabel}
          items={items}
          currentId={menuOnly ? undefined : current?.id}
          density="compact"
          onClose={close}
          onRun={run}
        />
      )}
    </div>
  )
}
