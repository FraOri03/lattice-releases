import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react'
import { IcAlert, IcCheck, IcChevronRight, IcCloud, IcSearch, IcShield } from '@/components/Icons'
import { ContextMenu, useMenu, type MenuEntry } from '@/components/ui/ContextMenu'

/**
 * The Remote storage frames' components (39.2): *Storage/Button, Badge,
 * Search, Metric, Notice, Empty state* and the shared table, card, row and
 * meter — drawn once here so the six pages cannot drift apart.
 *
 * Every colour is a project token (`--panel`, `--bord`, `--tool-active`,
 * `--kind-sheet`…), so the light theme and high contrast come with them; the
 * frames' sizes are kept as they are measured: 34 px buttons, 24 px badges,
 * 56 px rows, 12 px card corners.
 */

type Tone = 'neutral' | 'success' | 'warning' | 'active'

const TONE_TEXT: Record<Tone, string> = {
  neutral: 'text-muted',
  success: 'text-[var(--kind-sheet)]',
  warning: 'text-[var(--kind-present)]',
  active: 'text-accent',
}

export function PageHeading({ title, intro, action }: { title: string; intro: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h1 className="lk-title text-[26px] leading-[34px] font-semibold text-ink">{title}</h1>
        <p className="lk-lead max-w-[940px] text-[13px] leading-5 text-muted">{intro}</p>
      </div>
      {action}
    </div>
  )
}

export function Button({
  variant = 'secondary',
  icon,
  children,
  className = '',
  ...rest
}: {
  variant?: 'primary' | 'secondary'
  icon?: ReactNode
  /** A menu's trigger: React 19 hands a function component its `ref` as a prop, and the spread puts it on the button. */
  ref?: Ref<HTMLButtonElement>
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      data-variant={variant}
      className={`lk-btn flex h-[34px] flex-none cursor-pointer items-center gap-2 rounded-md border border-bord px-3 text-[13px] leading-5 font-medium whitespace-nowrap focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${
        variant === 'primary'
          ? 'bg-[var(--tool-active)] text-[var(--on-tool-active)] hover:brightness-110'
          : 'bg-panel2 text-ink hover:bg-panel'
      } ${className}`}
      {...rest}
    >
      {icon && (
        <span aria-hidden className="flex size-3.5 items-center justify-center">
          {icon}
        </span>
      )}
      {children}
    </button>
  )
}

/** A *Storage/Button* that opens a menu: the admin frames' *Project actions*, *Infrastructure commands*… */
export function MenuButton({ label, icon, entries }: { label: string; icon?: ReactNode; entries: MenuEntry[] }) {
  const menu = useMenu()
  return (
    <>
      <Button ref={menu.triggerRef} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} icon={icon}>
        {label}
      </Button>
      <ContextMenu menu={menu} entries={entries} label={label} />
    </>
  )
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      data-tone={tone}
      className={`lk-badge inline-flex h-6 flex-none items-center rounded-md bg-panel2 px-2 text-[11px] leading-4 whitespace-nowrap ${TONE_TEXT[tone]}`}
    >
      {children}
    </span>
  )
}

/** A badge that is a filter: pressed, it is the frames' active badge. */
export function FilterBadge({
  pressed,
  tone = 'neutral',
  onClick,
  children,
}: {
  pressed: boolean
  tone?: Tone
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`lk-filter inline-flex h-6 flex-none cursor-pointer items-center rounded-md bg-panel2 px-2 text-[11px] leading-4 whitespace-nowrap focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
        pressed ? `${TONE_TEXT.active} ring-1 ring-accent/40` : TONE_TEXT[tone]
      }`}
    >
      {children}
    </button>
  )
}

export function SearchField({
  value,
  onChange,
  placeholder,
  width = 'max-w-[390px]',
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  /** The frame's width as a maximum: 390 px on the storage pages, 600 px over the admin projects. */
  width?: string
}) {
  return (
    <label className={`lk-search flex h-9 w-full min-w-48 items-center gap-2 rounded-md border border-bord bg-panel px-3 focus-within:border-accent ${width}`}>
      <IcSearch size={16} className="flex-none text-muted" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="min-w-0 flex-1 bg-transparent text-[13px] leading-5 text-ink outline-none placeholder:text-muted"
      />
    </label>
  )
}

/** A native select drawn as the frames' filter button, so the keyboard and the screen reader get a real control. */
export function SelectButton<T extends string>({
  label,
  value,
  options,
  onChange,
  icon,
}: {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
  icon?: ReactNode
}) {
  return (
    <label className="lk-btn relative flex h-[34px] flex-none items-center gap-2 rounded-md border border-bord bg-panel2 px-3 text-[13px] leading-5 font-medium text-ink focus-within:ring-2 focus-within:ring-accent hover:bg-panel">
      {icon && (
        <span aria-hidden className="flex size-3.5 items-center justify-center text-muted">
          {icon}
        </span>
      )}
      <span className="whitespace-nowrap">{options.find((o) => o.value === value)?.label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="absolute inset-0 cursor-pointer opacity-0"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}

/**
 * The admin frames' labelled select (39.3): the label above, the value in a
 * field with a chevron. A native select lies over the field, as in
 * {@link SelectButton}, and carries the label as its name.
 */
export function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <div className="flex w-full max-w-[280px] min-w-40 flex-col gap-1.5">
      <span aria-hidden className="text-[11px] leading-4 text-muted">
        {label}
      </span>
      <span className="relative flex h-[34px] items-center gap-2 rounded-md border border-bord bg-panel2 px-2 text-[13px] leading-5 text-ink focus-within:ring-2 focus-within:ring-accent hover:bg-panel">
        <span className="min-w-0 flex-1 truncate">{options.find((o) => o.value === value)?.label}</span>
        <IcChevronRight size={12} className="flex-none text-muted" />
        <select
          aria-label={label}
          value={value}
          onChange={(e) => onChange(e.target.value as T)}
          className="absolute inset-0 cursor-pointer opacity-0"
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </span>
    </div>
  )
}

/** *Storage/Checkbox*: a native checkbox drawn as the frames' 20 px box, so it keeps its role and keyboard. */
export function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <span className="relative inline-flex size-5 flex-none">
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        onChange={onChange}
        className="peer size-5 cursor-pointer appearance-none rounded-[28%] border border-bord bg-panel2 checked:bg-[var(--tool-active)] focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      />
      <IcCheck
        size={12}
        aria-hidden
        className="pointer-events-none absolute top-1 left-1 hidden text-[var(--on-tool-active)] peer-checked:block"
      />
    </span>
  )
}

export function Card({
  title,
  children,
  className = '',
  padded = 'p-5',
  as: As = 'section',
}: {
  title?: ReactNode
  children: ReactNode
  className?: string
  padded?: string
  as?: 'section' | 'div'
}) {
  return (
    <As className={`lk-card flex min-w-0 flex-col gap-4 rounded-xl border border-bord bg-panel ${padded} ${className}`}>
      {title && <h2 className="lk-card-title text-[13px] leading-5 font-medium text-ink">{title}</h2>}
      {children}
    </As>
  )
}

export function KeyValue({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-3 text-[13px] leading-5">
      <span className="flex-none text-muted">{label}</span>
      <span className="flex-1" />
      <span className="min-w-0 truncate text-right font-medium text-ink">{value}</span>
    </div>
  )
}

const METER_FILL = {
  accent: 'bg-accent',
  success: 'bg-[var(--kind-sheet)]',
  warning: 'bg-[var(--kind-present)]',
} as const

export function Meter({
  label,
  value,
  fraction,
  tone = 'accent',
}: {
  label: ReactNode
  value: ReactNode
  /** 0–1, or null when nothing measured it. */
  fraction: number | null
  tone?: keyof typeof METER_FILL
}) {
  const pct = fraction === null ? 0 : Math.max(0, Math.min(1, fraction)) * 100
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center text-[13px] leading-5 text-ink">
        <span>{label}</span>
        <span className="flex-1" />
        <span className="font-medium">{value}</span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-[3px] bg-panel2"
        role="meter"
        aria-label={typeof label === 'string' ? label : undefined}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
      >
        <div className={`h-1.5 rounded-[3px] ${METER_FILL[tone]}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

export function Metric({ label, value, detail }: { label: string; value: ReactNode; detail: ReactNode }) {
  return (
    <div className="lk-metric flex h-[108px] min-w-0 flex-col justify-center gap-1 rounded-xl border border-bord bg-panel py-4 pr-3 pl-5">
      <span className="truncate text-[11px] leading-4 text-muted">{label}</span>
      <span className="lk-metric-value truncate text-[28px] leading-9 font-semibold text-ink">{value}</span>
      <span className="truncate text-[11px] leading-4 text-muted">{detail}</span>
    </div>
  )
}

export function Notice({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'warning'
  title: string
  children: ReactNode
}) {
  return (
    <div
      role={tone === 'warning' ? 'alert' : 'note'}
      className="lk-notice flex min-h-[84px] items-center gap-3 rounded-md border border-bord bg-panel px-4 py-3"
    >
      {tone === 'warning' ? (
        <IcAlert size={20} className="flex-none text-[var(--kind-present)]" />
      ) : (
        <IcShield size={20} className="flex-none text-muted" />
      )}
      <div className="flex min-w-0 flex-col gap-1 text-[13px] leading-5">
        <span className={`font-medium ${tone === 'warning' ? 'text-[var(--kind-present)]' : 'text-ink'}`}>{title}</span>
        <span className="text-muted">{children}</span>
      </div>
    </div>
  )
}

export function EmptyState({
  title,
  body,
  actions,
  icon = <IcCloud size={40} />,
}: {
  title: string
  body: string
  actions?: ReactNode
  icon?: ReactNode
}) {
  return (
    <div className="lk-empty mx-auto flex w-full max-w-[900px] flex-col items-center gap-4 rounded-xl border border-bord bg-panel px-6 py-12 text-center">
      <span aria-hidden className="text-muted">
        {icon}
      </span>
      <h2 className="lk-empty-title text-[26px] leading-[34px] font-semibold text-ink">{title}</h2>
      <p className="max-w-[720px] text-[13px] leading-5 text-muted">{body}</p>
      {actions && <div className="flex flex-wrap justify-center gap-2">{actions}</div>}
    </div>
  )
}

export function Caption({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <p className={`text-[11px] leading-4 text-muted ${className}`}>{children}</p>
}

export function Divider() {
  return <div aria-hidden className="h-px bg-bord" />
}

export interface Column<R> {
  readonly key: string
  readonly label: string
  /** The frame's width, as a CSS grid track (`270px`, `1fr`…). */
  readonly width: string
  readonly cell: (row: R) => ReactNode
}

/**
 * The frames' table: a 38 px header and 56 px rows split by a hairline, the
 * selected row in the tool-active fill.
 *
 * A real table to assistive technology. A row is selectable from its first
 * cell's button — the keyboard's way in — and the whole row takes the click.
 * Text on the selected row is the fill's own text colour: the frame draws the
 * row's muted words on the blue, which falls under 4.5:1.
 */
export function DataTable<R>({
  label,
  columns,
  rows,
  rowKey,
  selected,
  onSelect,
  empty,
  dense = false,
}: {
  label: string
  columns: readonly Column<R>[]
  rows: readonly R[]
  rowKey: (row: R) => string
  selected?: string | null
  onSelect?: (row: R) => void
  empty?: ReactNode
  /** The admin console's rhythm (39.3): a 36 px header and 52 px rows. */
  dense?: boolean
}) {
  const template = columns.map((c) => c.width).join(' ')
  return (
    <div className="lk-table min-w-0 overflow-x-auto rounded-md border border-bord bg-panel">
      <table role="table" aria-label={label} className="w-full min-w-max border-collapse text-left">
        <thead role="rowgroup">
          <tr role="row" className={`grid ${dense ? 'h-9' : 'h-[38px]'} items-center bg-panel2 pl-4`} style={{ gridTemplateColumns: template }}>
            {columns.map((c) => (
              <th key={c.key} role="columnheader" scope="col" className="truncate pr-3 text-[11px] leading-4 font-normal text-muted">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.length === 0 && empty ? (
            <tr role="row">
              <td role="cell" className="px-4 py-6 text-[13px] text-muted" colSpan={columns.length}>
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((row) => {
              const key = rowKey(row)
              const isSelected = selected === key
              return (
                <tr
                  role="row"
                  key={key}
                  aria-selected={onSelect ? isSelected : undefined}
                  onClick={onSelect ? () => onSelect(row) : undefined}
                  className={`grid ${dense ? 'h-[52px]' : 'h-14'} items-center border-t border-bord pl-4 first:border-t-0 ${
                    onSelect ? 'cursor-pointer' : ''
                  } ${
                    isSelected
                      ? 'bg-[var(--tool-active)] text-[var(--on-tool-active)] [&_.cell-muted]:text-[var(--on-tool-active)]'
                      : 'hover:bg-panel2/60'
                  }`}
                  style={{ gridTemplateColumns: template }}
                >
                  {columns.map((c) => (
                    <td key={c.key} role="cell" className="min-w-0 pr-3">
                      {c.cell(row)}
                    </td>
                  ))}
                </tr>
              )
            })
          )}
        </tbody>
      </table>
    </div>
  )
}

/** A table's name cell: its icon and its name, the button a keyboard selects the row with. */
export function NameCell({
  icon,
  name,
  onSelect,
}: {
  icon: ReactNode
  name: string
  onSelect?: () => void
}) {
  const content = (
    <>
      <span aria-hidden className="flex size-4 flex-none items-center justify-center">
        {icon}
      </span>
      <span className="min-w-0 truncate text-[13px] leading-5 font-medium">{name}</span>
    </>
  )
  return onSelect ? (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onSelect()
      }}
      className="flex w-full min-w-0 cursor-pointer items-center gap-2 text-left focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      title={name}
    >
      {content}
    </button>
  ) : (
    <span className="flex min-w-0 items-center gap-2" title={name}>
      {content}
    </span>
  )
}

/** A table's plain cell, muted as the frames draw them. */
export function TextCell({ children }: { children: ReactNode }) {
  return <span className="cell-muted block truncate text-[13px] leading-5 text-muted">{children}</span>
}
