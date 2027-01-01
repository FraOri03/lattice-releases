import { useId, useState, type CSSProperties, type ReactNode } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'

/**
 * The controls Forge's panels are made of (28.0), from the owner's frames:
 * the Photoplanner field, slider and toggle the design reuses (its own
 * component descriptions say "shared Photoplanner component, bound to Lattice
 * tokens"), drawn here with the same tokens — `panel2`, `bord`, `ink`,
 * `muted`, `accent` — so they follow the theme like everything else.
 *
 * They hold nothing themselves: a value comes in, a change goes out.
 */

const LABEL = 'text-[10px] leading-[14px] font-medium text-muted'
const BOX = 'flex h-8 items-center gap-1 rounded-md border border-bord bg-panel2 px-2 text-[13px] text-ink focus-within:border-accent'

/** A panel body: 12 px of padding and 12 px between sections, as drawn. */
export function PanelBody({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="flex flex-col gap-3" role="group" aria-label={label}>
      {children}
    </div>
  )
}

export function Row({ children }: { children: ReactNode }) {
  return <div className="flex items-end gap-3 [&>*]:min-w-0 [&>*]:flex-1">{children}</div>
}

export function NumberField({ label, value, unit, onChange, min, max, disabled }: { label: string; value: number; unit?: string; onChange: (v: number) => void; min?: number; max?: number; disabled?: boolean }) {
  const id = useId()
  return (
    <div className={`flex flex-col gap-1 ${disabled ? 'opacity-50' : ''}`}>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <div className={BOX}>
        <input
          id={id}
          type="number"
          value={value}
          min={min}
          max={max}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
          className="min-w-0 flex-1 self-stretch bg-transparent text-[13px] text-ink outline-none disabled:cursor-not-allowed"
        />
        {unit && (
          <span className="text-[10px] text-muted" aria-hidden>
            {unit}
          </span>
        )}
      </div>
    </div>
  )
}

/**
 * A number that acts when it is finished — Enter, or leaving the field — and not
 * at every digit: what resamples pixels must not do it for "5" on the way to
 * "500". Escape puts it back; the arrows act at once.
 */
export function CommitField({ label, value, unit, min, max, disabled, onCommit }: { label: string; value: number; unit?: string; min?: number; max?: number; disabled?: boolean; onCommit: (v: number) => void }) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const put = (v: number) => {
    const n = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v))
    if (Number.isFinite(n) && n !== value) onCommit(n)
  }
  const commit = () => {
    if (draft === null) return
    setDraft(null)
    if (draft.trim()) put(Number(draft.replace(',', '.')))
  }
  return (
    <div className={`flex flex-col gap-1 ${disabled ? 'opacity-50' : ''}`}>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <div className={BOX}>
        <input
          id={id}
          type="text"
          inputMode="decimal"
          value={draft ?? String(value)}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
            else if (e.key === 'Escape' && draft !== null) {
              e.stopPropagation()
              setDraft(null)
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              setDraft(null)
              put(value + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1))
            }
          }}
          className="min-w-0 flex-1 self-stretch bg-transparent text-[13px] text-ink tabular-nums outline-none disabled:cursor-not-allowed"
        />
        {unit && (
          <span className="text-[10px] text-muted" aria-hidden>
            {unit}
          </span>
        )}
      </div>
    </div>
  )
}

export function SelectField({ label, value, options, onChange }: { label: string; value: string; options: readonly { value: string; label: string }[]; onChange: (v: string) => void }) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <div className={BOX}>
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="min-w-0 flex-1 cursor-pointer self-stretch bg-transparent text-[13px] text-ink outline-none">
          {options.map((o) => (
            <option key={o.value} value={o.value} className="bg-panel text-ink">
              {o.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}

/**
 * The slider of the owner's sheet "Pannelli contestuali" (2026-12-31): a thin track,
 * filled in ink from where the value starts — the left, or zero when the range
 * has two sides — and a small white dot. `track` paints the track instead (a
 * hue, a temperature), and then nothing is filled: the colour is the scale.
 */
const RANGE =
  'forge-range -my-1 block h-6 w-full cursor-pointer appearance-none rounded bg-transparent disabled:cursor-not-allowed disabled:opacity-40 ' +
  '[&::-webkit-slider-runnable-track]:h-[3px] [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:[background:var(--track)] ' +
  '[&::-moz-range-track]:h-[3px] [&::-moz-range-track]:rounded-full [&::-moz-range-track]:[background:var(--track)] ' +
  '[&::-webkit-slider-thumb]:-mt-[4px] [&::-webkit-slider-thumb]:h-[11px] [&::-webkit-slider-thumb]:w-[11px] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-black/50 [&::-webkit-slider-thumb]:bg-white ' +
  '[&::-moz-range-thumb]:h-[9px] [&::-moz-range-thumb]:w-[9px] [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-black/50 [&::-moz-range-thumb]:bg-white'

/** The track's paint: filled from where the value starts to where it is. */
export function trackFill(value: number, min: number, max: number, from = min < 0 && max > 0 ? 0 : min): string {
  const at = (v: number) => (max > min ? Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100)) : 0)
  const [lo, hi] = [at(from), at(value)].sort((a, b) => a - b)
  return `linear-gradient(to right, var(--bord) ${lo}%, var(--ink) ${lo}%, var(--ink) ${hi}%, var(--bord) ${hi}%)`
}

export interface RangeProps {
  id?: string
  label?: string
  value: number
  min?: number
  max?: number
  step?: number
  track?: string
  disabled?: boolean
  onChange: (v: number) => void
  /** The pointer or the key was let go: a preview may be committed. */
  onSettle?: () => void
}

export function Range({ id, label, value, min = 0, max = 100, step = 1, track, disabled, onChange, onSettle }: RangeProps) {
  return (
    <input
      id={id}
      type="range"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(Number(e.target.value))}
      onPointerUp={onSettle}
      onKeyUp={onSettle}
      onBlur={onSettle}
      className={RANGE}
      style={{ '--track': track ?? trackFill(value, min, max) } as CSSProperties}
    />
  )
}

export function SliderField({ label, value, min = 0, max = 100, step = 1, track, format, disabled, onChange, onSettle }: Omit<RangeProps, 'id' | 'label'> & { label: string; format?: (v: number) => string }) {
  const id = useId()
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center justify-between gap-2 text-[12px] leading-[18px]">
        <label htmlFor={id} className="min-w-0 truncate text-ink">
          {label}
        </label>
        <span className="flex-none font-medium text-muted tabular-nums">{format ? format(value) : `${value}%`}</span>
      </div>
      <Range id={id} value={value} min={min} max={max} step={step} track={track} disabled={disabled} onChange={onChange} onSettle={onSettle} />
    </div>
  )
}

/** One of a few, as the sheet draws it: a row of cells, the chosen one ringed in the accent. */
export function Segmented<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: readonly { value: T; label: string; icon?: string; color?: string }[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1">
      {options.map((o) => {
        const on = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={`flex h-8 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-1.5 text-[11px] font-medium focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${on ? 'border-accent bg-panel2 text-ink' : 'border-transparent bg-panel2 text-muted hover:text-ink'}`}
          >
            {o.icon && <CreativeIcon id={o.icon} size={14} className={`flex-none ${on ? 'text-accent' : ''}`} />}
            {o.color && <span aria-hidden className="h-2 w-2 flex-none rounded-full" style={{ background: o.color }} />}
            <span className="truncate">{o.label}</span>
          </button>
        )
      })}
    </div>
  )
}

/** A row of square icon buttons: actions, or switches when an entry says `on`. */
export function IconButtons({ label, items }: { label: string; items: readonly { id: string; icon: string; label: string; on?: boolean; disabled?: boolean; onClick: () => void }[] }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1">
      {items.map((i) => (
        <button
          key={i.id}
          type="button"
          title={i.label}
          aria-label={i.label}
          aria-pressed={i.on}
          disabled={i.disabled}
          onClick={i.onClick}
          className={`flex h-8 min-w-8 flex-1 cursor-pointer items-center justify-center rounded-md border bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${i.on ? 'border-accent text-accent' : 'border-transparent text-muted hover:text-ink'}`}
        >
          <CreativeIcon id={i.icon} size={16} />
        </button>
      ))}
    </div>
  )
}

/** Labelled switches side by side, each an icon over its word: what a layer protects. */
export function IconToggles({ label, items, disabled }: { label: string; disabled?: boolean; items: readonly { id: string; icon: string; label: string; on: boolean; onChange: (on: boolean) => void }[] }) {
  return (
    <div role="group" aria-label={label} className="flex gap-1">
      {items.map((i) => (
        <button
          key={i.id}
          type="button"
          role="switch"
          aria-checked={i.on}
          disabled={disabled}
          onClick={() => i.onChange(!i.on)}
          className={`flex h-12 min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-md border bg-panel2 px-1 text-[10px] font-medium focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${i.on ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink'}`}
        >
          <CreativeIcon id={i.icon} size={16} className={i.on ? 'text-accent' : ''} />
          <span className="max-w-full truncate">{i.label}</span>
        </button>
      ))}
    </div>
  )
}

/** What a panel is about, at its top: a picture of it, its name, and what it is. */
export function SubjectRow({ picture, icon, name, kind, children }: { picture?: ReactNode; icon: string; name: string; kind: string; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-2 text-[12px] text-ink">
      {picture ?? (
        <span className="flex h-8 w-8 flex-none items-center justify-center rounded-md bg-panel2 text-muted">
          <CreativeIcon id={icon} size={16} />
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{name}</span>
        <span className="flex items-center gap-1 text-[11px] text-muted">
          {picture && <CreativeIcon id={icon} size={11} />}
          <span className="truncate">{kind}</span>
        </span>
      </span>
      {children}
    </div>
  )
}

/** Nothing to show yet, said with a picture and what to do about it. */
export function EmptyState({ icon, title, body, children }: { icon: string; title: string; body: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-2 py-5 text-center">
      <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-panel2 text-muted">
        <CreativeIcon id={icon} size={20} />
      </span>
      <p className="text-[12px] font-medium text-ink">{title}</p>
      <p className="text-[11px] leading-snug text-muted">{body}</p>
      {children}
    </div>
  )
}

export function ToggleRow({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-2 text-[12px] leading-[18px] text-ink">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        onClick={() => onChange(!on)}
        className="flex h-6 w-8 flex-none cursor-pointer items-center rounded-full focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        <span className={`relative h-[18px] w-full rounded-full transition-colors ${on ? 'bg-[var(--active-fill)]' : 'bg-muted'}`}>
          <span className={`absolute top-[3px] left-[3px] h-3 w-3 rounded-full bg-white transition-transform ${on ? 'translate-x-3.5' : ''}`} />
        </span>
      </button>
    </div>
  )
}

/** A quiet button with an icon and a label, as the panels' footers draw them. */
export function ActionButton({ icon, label, onClick, pressed, disabled }: { icon?: ReactNode; label: string; onClick?: () => void; pressed?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      disabled={disabled}
      className="flex h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-[12px] font-medium text-ink hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
    >
      {icon}
      {label}
    </button>
  )
}

export function Divider() {
  return <div className="h-px w-full bg-bord" role="separator" />
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="text-[10px] font-semibold tracking-widest text-muted uppercase">{children}</h3>
}
