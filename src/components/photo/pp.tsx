import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { AnchoredPopover } from '@/components/ui/AnchoredPopover'
import { useFocusTrap } from '@/lib/ui/focusTrap'
import { IcCheck } from '@/components/Icons'
import { IcCommonChevronDown } from '@/components/lattice-glyphs/common'
import { IcPanelsPanelClose } from '@/components/lattice-glyphs/panels'
import { formatNumber, parseNumber } from '@/lib/photo/room'

/**
 * The Photoplanner's shared components (frames: "Photoplanner / Masters"):
 * control, field, toggle, menu row, panel header, dialog, asset tile, scene
 * row and shot card. Colours are the app's own tokens — the frames bind to the
 * same ones — so light and dark both come for free.
 */

/* ---------------- control ---------------- */

interface ControlProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: ReactNode
  label?: string
  /** draw the chevron that says a menu opens */
  menu?: boolean
  /** the Active state of the frames: panel fill and an accent edge */
  pressed?: boolean
}

/** 32 px high; an icon alone is a 32 px square. Default, hover, active and disabled as the frames draw them. */
export const PpControl = forwardRef<HTMLButtonElement, ControlProps>(function PpControl(
  { icon, label, menu, pressed, className = '', type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-pressed={pressed}
      className={`inline-flex h-8 flex-none cursor-pointer items-center gap-2 rounded-md border p-2 text-xs font-medium whitespace-nowrap text-ink transition-colors hover:bg-panel2 focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent ${
        pressed ? 'border-accent bg-panel2' : 'border-transparent'
      } ${className}`}
      {...rest}
    >
      {icon}
      {label && <span className="min-w-0 truncate">{label}</span>}
      {menu && <IcCommonChevronDown size={12} className="flex-none" aria-hidden />}
    </button>
  )
})

/* ---------------- field ---------------- */

const FIELD_BOX =
  'flex h-8 items-center gap-1 rounded-md border border-bord bg-panel2 p-2 focus-within:border-accent'

/** The small label over every input. */
function FieldLabel({ id, children }: { id: string; children: ReactNode }) {
  return (
    <label htmlFor={id} className="text-[10px] leading-[14px] font-medium text-muted">
      {children}
    </label>
  )
}

/**
 * A measure. Shows `value` (already in the unit the field names), takes what
 * is typed with a comma or a point, and reports a number on blur or Enter; a
 * line that is not a number puts the old value back.
 */
export function PpNumberField({
  label,
  value,
  unit,
  digits = 2,
  locale,
  onCommit,
  disabled,
  className = '',
}: {
  label: string
  value: number
  unit?: string
  digits?: number
  locale: 'en' | 'it'
  onCommit: (value: number) => void
  disabled?: boolean
  className?: string
}) {
  const id = useId()
  const shown = formatNumber(value, locale, digits)
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const n = parseNumber(draft)
    setDraft(null)
    if (n !== null && n !== value) onCommit(n)
  }
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <FieldLabel id={id}>{label}</FieldLabel>
      <div className={`${FIELD_BOX} ${disabled ? 'opacity-60' : ''}`}>
        <input
          id={id}
          inputMode="decimal"
          disabled={disabled}
          value={draft ?? shown}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            // Enter leaves the field, and leaving commits. Committing here too
            // ran `commit` twice — the blur this handler causes still sees this
            // render's draft — so one edit pushed two identical undo steps and
            // the first Undo seemed to do nothing.
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') setDraft(null)
          }}
          className="min-w-0 flex-1 bg-transparent text-[13px] font-medium text-ink outline-none"
        />
        {unit && <span className="flex-none text-[10px] font-medium text-muted">{unit}</span>}
      </div>
    </div>
  )
}

/** A line of text, applied as it is typed. */
export function PpTextField({
  label,
  value,
  placeholder,
  onChange,
  readOnly,
  className = '',
}: {
  label: string
  value: string
  placeholder?: string
  onChange?: (value: string) => void
  readOnly?: boolean
  className?: string
}) {
  const id = useId()
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <FieldLabel id={id}>{label}</FieldLabel>
      <div className={`${FIELD_BOX} ${readOnly ? 'bg-bg opacity-65' : ''}`}>
        <input
          id={id}
          value={value}
          readOnly={readOnly}
          placeholder={placeholder}
          onChange={(e) => onChange?.(e.target.value)}
          className="min-w-0 flex-1 bg-transparent text-[13px] font-medium text-ink outline-none placeholder:text-muted"
        />
      </div>
    </div>
  )
}

export interface PpOption {
  value: string
  label: string
}

/** A choice: the native select, dressed as the frames' Select field so it keeps its keyboard and its a11y. */
export function PpSelectField({
  label,
  value,
  options,
  onChange,
  unit,
  disabled,
  className = '',
}: {
  label: string
  value: string
  options: PpOption[]
  onChange: (value: string) => void
  unit?: string
  disabled?: boolean
  className?: string
}) {
  const id = useId()
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <FieldLabel id={id}>{label}</FieldLabel>
      <div className={`${FIELD_BOX} relative ${disabled ? 'opacity-60' : ''}`}>
        <select
          id={id}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="min-w-0 flex-1 cursor-pointer appearance-none truncate bg-transparent pr-4 text-[13px] font-medium text-ink outline-none"
        >
          {options.map((o) => (
            <option key={o.value} value={o.value} className="bg-panel text-ink">
              {o.label}
            </option>
          ))}
        </select>
        {unit && <span className="flex-none text-[10px] font-medium text-muted">{unit}</span>}
        <IcCommonChevronDown size={12} className="pointer-events-none absolute right-2 text-muted" aria-hidden />
      </div>
    </div>
  )
}

/* ---------------- toggle ---------------- */

/** 32 × 18; on is the accent. */
export function PpToggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex h-6 w-8 flex-none cursor-pointer items-center rounded-full focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40"
    >
      <span className={`relative h-[18px] w-full rounded-full transition-colors ${checked ? 'bg-[var(--active-fill)]' : 'bg-muted'}`}>
        <span
          className={`absolute top-0.5 left-0.5 h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
            checked ? 'translate-x-3.5' : ''
          }`}
        />
      </span>
    </button>
  )
}

/** A toggle with the label beside it, as the inspector's and the dialogs' lines are drawn. */
export function PpToggleRow({
  label,
  checked,
  onChange,
  disabled,
  toggleFirst,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  toggleFirst?: boolean
}) {
  const toggle = <PpToggle checked={checked} onChange={onChange} label={label} disabled={disabled} />
  return (
    <div className={`flex h-7 items-center gap-3 ${toggleFirst ? '' : 'justify-between'}`}>
      {toggleFirst && toggle}
      <span className="text-xs text-ink">{label}</span>
      {!toggleFirst && toggle}
    </div>
  )
}

/* ---------------- menu ---------------- */

export interface PpMenuRowSpec {
  id: string
  label: string
  icon?: ReactNode
  shortcut?: string
  checked?: boolean
  disabled?: boolean
  /** why a disabled row is, as a tooltip */
  hint?: string
  submenu?: { heading: string; rows: PpMenuRowSpec[] }
  onSelect?: () => void
}

function MenuRow({ row, onPick, innerRef }: { row: PpMenuRowSpec; onPick: (row: PpMenuRowSpec, el: HTMLElement) => void; innerRef?: (el: HTMLElement | null) => void }) {
  return (
    <button
      ref={innerRef}
      type="button"
      role="menuitem"
      aria-checked={row.checked}
      disabled={row.disabled}
      title={row.disabled ? row.hint : undefined}
      onClick={(e) => onPick(row, e.currentTarget)}
      className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md p-2 text-left hover:bg-panel2 focus-visible:bg-panel2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
    >
      <span className="flex h-4 w-4 flex-none items-center justify-center text-muted">{row.icon}</span>
      <span className="min-w-0 flex-1 truncate text-xs text-ink">{row.label}</span>
      {row.checked && <IcCheck size={12} aria-hidden className="flex-none text-accent" />}
      {row.shortcut && <span className="flex-none text-[10px] font-medium text-muted">{row.shortcut}</span>}
      {row.submenu && <IcCommonChevronDown size={12} className="-rotate-90 text-muted" aria-hidden />}
    </button>
  )
}

/**
 * A menu in the frames' shape: 296 wide, a heading row, 32 px rows with an
 * icon, a label and a shortcut. A row with a `submenu` opens it beside itself.
 * Anchored under (or, near the bottom of the screen, over) its trigger.
 */
export function PpMenu({
  anchorRef,
  open,
  onClose,
  heading,
  rows,
  label,
  align = 'center',
  prefer,
}: {
  anchorRef: RefObject<HTMLElement | null>
  open: boolean
  onClose: () => void
  heading: string
  rows: PpMenuRowSpec[]
  label: string
  align?: 'start' | 'center' | 'end'
  /** open over the trigger when there is room (a bottom toolbar's menus) */
  prefer?: 'above'
}) {
  const [sub, setSub] = useState<PpMenuRowSpec | null>(null)
  const subAnchor = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!open) setSub(null)
  }, [open])
  const pick = (row: PpMenuRowSpec, el: HTMLElement) => {
    if (row.submenu) {
      subAnchor.current = el
      setSub(row)
      return
    }
    row.onSelect?.()
    onClose()
  }
  return (
    <>
      <AnchoredPopover
        anchorRef={anchorRef}
        open={open}
        onClose={onClose}
        align={align}
        prefer={prefer}
        role="menu"
        label={label}
        className="w-[296px] rounded-xl border border-bord bg-panel p-[9px] shadow-2xl"
      >
        <div className="flex h-8 items-center px-2 text-xs font-semibold text-ink">{heading}</div>
        {rows.map((row) => (
          <MenuRow key={row.id} row={row} onPick={pick} />
        ))}
      </AnchoredPopover>
      {sub?.submenu && (
        <AnchoredPopover
          anchorRef={subAnchor}
          open={open}
          onClose={() => setSub(null)}
          placement="side"
          role="menu"
          label={sub.submenu.heading}
          className="w-[296px] rounded-xl border border-bord bg-panel p-[9px] shadow-2xl"
        >
          <div className="flex h-8 items-center px-2 text-xs font-semibold text-ink">{sub.submenu.heading}</div>
          {sub.submenu.rows.map((row) => (
            <MenuRow
              key={row.id}
              row={row}
              onPick={(r) => {
                r.onSelect?.()
                setSub(null)
                onClose()
              }}
            />
          ))}
        </AnchoredPopover>
      )}
    </>
  )
}

/* ---------------- panel header ---------------- */

/** The 30 px title strip every panel of the frames carries. */
export function PpPanelHeader({ icon, title }: { icon?: ReactNode; title: string }) {
  return (
    <div className="flex h-[30px] flex-none items-center gap-2 border-b border-bord px-3 text-[11px] font-medium text-ink">
      {icon && <span className="text-muted">{icon}</span>}
      <span className="truncate">{title}</span>
    </div>
  )
}

/* ---------------- dialog ---------------- */

/**
 * The frames' dialog: a 25 px frame, a 32 px header with a 16/24 title and the
 * close button, then the body. Traps focus, closes on Escape and on a click
 * outside, and is portalled above everything the studio draws.
 */
export function PpDialog({
  title,
  width,
  onClose,
  closeLabel,
  children,
}: {
  title: string
  width: number
  onClose: () => void
  closeLabel: string
  children: ReactNode
}) {
  const surface = useRef<HTMLDivElement | null>(null)
  const titleId = useId()
  useFocusTrap({ open: true, surface })
  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={surface}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={{ width }}
        className="max-h-full max-w-full overflow-y-auto rounded-xl border border-bord bg-panel p-[25px] shadow-2xl outline-none"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            onClose()
          }
        }}
      >
        <div className="mb-4 flex h-8 items-center justify-between gap-3">
          <h2 id={titleId} className="truncate text-base leading-6 font-semibold text-ink">
            {title}
          </h2>
          <PpControl icon={<IcPanelsPanelClose size={16} />} onClick={onClose} aria-label={closeLabel} title={closeLabel} />
        </div>
        {children}
      </div>
    </div>,
    document.body,
  )
}

/** A button as the dialogs' footers draw it: the primary one filled with the accent. */
export function PpButton({
  primary,
  className = '',
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return (
    <button
      type={type}
      className={`inline-flex h-8 cursor-pointer items-center justify-center gap-2 rounded-md border px-3 text-xs font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 ${
        primary ? 'border-accent bg-[var(--active-fill)] text-[var(--on-active-fill)] hover:opacity-90' : 'border-bord bg-panel2 text-ink hover:border-muted'
      } ${className}`}
      {...rest}
    />
  )
}

/* ---------------- asset tile ---------------- */

/** A library tile: the drawing at 52 px, its name over two lines, its footprint. */
export function PpAssetTile({
  url,
  fallback,
  name,
  size,
  selected,
  badge,
  onClick,
  title,
  wide,
}: {
  url?: string
  fallback?: ReactNode
  name: string
  size: string
  selected?: boolean
  badge?: string
  onClick: () => void
  title?: string
  /** the browser's 216 px tile; the panel's is 108 */
  wide?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={selected}
      className={`group flex h-[132px] cursor-pointer flex-col items-center gap-1 rounded-md border p-2 text-left transition-colors hover:border-muted focus-visible:outline-2 focus-visible:outline-accent ${
        wide ? 'w-full' : 'w-full'
      } ${selected ? 'border-accent bg-panel2' : 'border-bord bg-panel'}`}
    >
      <div className="flex h-[52px] w-full flex-none items-center justify-center overflow-hidden">
        {url ? <img src={url} alt="" draggable={false} className="max-h-[52px] max-w-[52px] object-contain" /> : fallback}
      </div>
      <span className="line-clamp-2 min-h-9 w-full text-xs leading-[18px] text-ink">{name}</span>
      <span className="flex w-full items-center justify-between gap-1 text-[10px] leading-[14px] font-medium text-muted">
        <span>{size}</span>
        {badge && <span className="rounded bg-panel2 px-1 text-accent">{badge}</span>}
      </span>
    </button>
  )
}

/* ---------------- scene row ---------------- */

/** One object of the set: its drawing, its code and name, the eye and the lock. */
export function PpSceneRow({
  url,
  label,
  selected,
  hidden,
  locked,
  onSelect,
  onToggleHidden,
  onToggleLocked,
  hideLabel,
  showLabel,
  lockLabel,
  unlockLabel,
  fallback,
  icons,
}: {
  url?: string
  label: string
  selected?: boolean
  hidden?: boolean
  locked?: boolean
  onSelect: () => void
  onToggleHidden: () => void
  onToggleLocked: () => void
  hideLabel: string
  showLabel: string
  lockLabel: string
  unlockLabel: string
  fallback?: ReactNode
  icons: { eyeOn: ReactNode; eyeOff: ReactNode; lock: ReactNode; unlock: ReactNode }
}) {
  return (
    <div
      className={`group flex h-8 items-center gap-2 rounded-md border p-2 ${
        selected ? 'border-accent bg-panel2' : 'border-transparent hover:bg-panel2'
      } ${hidden ? 'italic opacity-75' : ''}`}
    >
      <button type="button" onClick={onSelect} className="flex min-h-6 min-w-0 flex-1 cursor-pointer items-center gap-2 text-left">
        <span className="flex h-5 w-5 flex-none items-center justify-center overflow-hidden">
          {url ? <img src={url} alt="" draggable={false} className="max-h-5 max-w-5 object-contain" /> : fallback}
        </span>
        <span className="min-w-0 flex-1 truncate text-xs text-ink">{label}</span>
      </button>
      <button
        type="button"
        onClick={onToggleLocked}
        aria-label={locked ? unlockLabel : lockLabel}
        title={locked ? unlockLabel : lockLabel}
        className={`h-6 w-6 flex-none cursor-pointer items-center justify-center text-muted hover:text-ink ${locked ? 'flex' : 'hidden group-hover:flex'}`}
      >
        {locked ? icons.lock : icons.unlock}
      </button>
      <button
        type="button"
        onClick={onToggleHidden}
        aria-label={hidden ? showLabel : hideLabel}
        title={hidden ? showLabel : hideLabel}
        className="flex h-6 w-6 flex-none cursor-pointer items-center justify-center text-muted hover:text-ink"
      >
        {hidden ? icons.eyeOff : icons.eyeOn}
      </button>
    </div>
  )
}

/* ---------------- shot card ---------------- */

/** A 240 × 120 shot: its number, status, title and the exposure of its camera. */
export function PpShotCard({
  number,
  status,
  title,
  technical,
  selected,
  onClick,
  onContextMenu,
}: {
  number: string
  status: string
  title: string
  technical: string
  selected?: boolean
  onClick: () => void
  onContextMenu?: (e: React.MouseEvent) => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      onContextMenu={onContextMenu}
      aria-pressed={selected}
      className={`flex h-[120px] w-60 flex-none cursor-pointer flex-col items-start gap-2 rounded-md border p-3 text-left transition-colors hover:border-muted focus-visible:outline-2 focus-visible:outline-accent ${
        selected ? 'border-accent bg-panel2' : 'border-bord bg-panel'
      }`}
    >
      <span className="flex h-[18px] w-full items-start gap-3 overflow-hidden">
        <span className="text-xs leading-[18px] font-medium text-accent">{number}</span>
        <span className="text-[10px] leading-[14px] font-medium text-muted">{status}</span>
      </span>
      <span className="line-clamp-2 text-xs leading-[18px] font-semibold text-ink">{title}</span>
      <span className="text-[10px] leading-[14px] font-medium text-muted">{technical}</span>
    </button>
  )
}
