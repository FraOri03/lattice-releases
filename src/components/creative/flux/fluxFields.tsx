import { useId, useState, type KeyboardEvent, type ReactNode } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { parseMeasure, trimNumber } from '@/lib/creative/services/measure'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import type { FluxIcon } from '@/lib/creative/modes/flux/icons'
import { formatTime, parseTime } from '@/lib/creative/modes/flux/model/time'
import { useFluxText } from './useFlux'

/** The controls Flux's panels are made of, as the frames draw them: a small name over a filled 32 px field with its unit in it. */

const LABEL = 'truncate text-[10px] leading-[14px] text-muted'
const BOX = 'flex h-8 min-w-0 items-center gap-1 rounded-md border border-bord bg-panel2 px-2 text-[12px] text-ink focus-within:border-accent'
export const FOCUS = 'focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'

export const Panel = ({ children }: { children: ReactNode }) => <div className="flex min-w-0 flex-col gap-3 p-1 text-[12px] text-ink">{children}</div>
export const Pair = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-2 items-end gap-2">{children}</div>
export const Note = ({ children }: { children: ReactNode }) => <p className="text-[11px] leading-relaxed whitespace-pre-line text-muted">{children}</p>

export const Heading = ({ children }: { children: ReactNode }) => (
  <h3 className="flex items-center gap-2 text-[10px] font-semibold tracking-widest text-muted uppercase after:h-px after:flex-1 after:bg-bord after:content-['']">{children}</h3>
)

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={title}>
      <Heading>{title}</Heading>
      {children}
    </section>
  )
}

export function Nothing({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex flex-col items-center gap-1 px-4 py-10 text-center">
      <p className="text-[12px] font-medium text-ink">{title}</p>
      <p className="max-w-60 text-[11px] leading-relaxed text-muted">{body}</p>
    </div>
  )
}

interface EntryProps {
  label: string
  shown: string
  suffix?: string
  disabled?: boolean
  placeholder?: string
  hideLabel?: boolean
  accent?: boolean
  onText: (text: string) => void
  onStep?: (by: number) => void
}

export function Entry({ label, shown, suffix, disabled, placeholder, hideLabel, accent, onText, onStep }: EntryProps) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft !== null && draft !== shown) onText(draft)
    setDraft(null)
  }
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.preventDefault(), commit(), e.currentTarget.select()
    else if (e.key === 'Escape' && draft !== null) e.stopPropagation(), setDraft(null)
    else if (onStep && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      setDraft(null)
      onStep((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1))
    }
  }
  const input = (
    <input
      id={id}
      type="text"
      spellCheck={false}
      autoComplete="off"
      disabled={disabled}
      value={draft ?? shown}
      placeholder={placeholder}
      aria-label={hideLabel || suffix ? (suffix ? `${label} (${suffix})` : label) : undefined}
      title={hideLabel ? label : undefined}
      className={`w-full min-w-0 self-stretch bg-transparent tabular-nums outline-none disabled:cursor-not-allowed ${accent ? 'text-accent' : ''}`}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={commit}
      onKeyDown={key}
    />
  )
  if (hideLabel) return input
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${disabled ? 'opacity-50' : ''}`}>
      <label htmlFor={id} className={LABEL} title={label}>
        {label}
      </label>
      <div className={BOX}>
        {input}
        {suffix && (
          <span aria-hidden className="text-[10px] text-muted">
            {suffix}
          </span>
        )}
      </div>
    </div>
  )
}

const clamp = (v: number, min = -Infinity, max = Infinity) => Math.min(max, Math.max(min, v))

interface NumProps {
  label: string
  /** `null`: the things selected differ. */
  value: number | null
  disabled?: boolean
  min?: number
  max?: number
  step?: number
  whole?: boolean
  suffix?: string
  onCommit: (value: number) => void
}

export function Num({ label, value, min, max, step = 1, whole, suffix, disabled, onCommit }: NumProps) {
  const { mixed } = useFluxText().common
  const give = (v: number) => onCommit(clamp(whole ? Math.round(v) : v, min, max))
  return (
    <Entry
      label={label}
      suffix={suffix}
      disabled={disabled}
      placeholder={value === null ? mixed : undefined}
      shown={value === null ? '' : trimNumber(value, 2)}
      onText={(s) => {
        // sums are read by the suite's own parser, whose unit is of no matter to a plain number
        const r = parseMeasure(s.replace(/[%°]|dB|px/gi, '').replace('−', '-'), { unit: 'pt' })
        if (r.ok) give(r.value)
      }}
      onStep={(by) => value !== null && give(value + by * step)}
    />
  )
}

/** A time, as this person reads them; any way of writing one is understood, and `+12` goes on from where it is. */
export function Time({ editor, label, value, moment, min = 0, disabled, hideLabel, accent, onCommit }: { editor: FluxEditor; label: string; value: number | null; moment?: boolean; min?: number; disabled?: boolean; hideLabel?: boolean; accent?: boolean; onCommit: (frames: number) => void }) {
  const { mixed } = useFluxText().common
  const s = editor.sequence?.domain
  if (!s) return null
  const { timeFormat } = editor.preferences
  // a moment is read from where the sequence says it begins
  const base = moment && timeFormat === 'timecode' ? s.startAt : 0
  return (
    <Entry
      label={label}
      hideLabel={hideLabel}
      accent={accent}
      disabled={disabled}
      placeholder={value === null ? mixed : undefined}
      shown={value === null ? '' : formatTime(value + base, s.rate, s.dropFrame, timeFormat)}
      onText={(text) => {
        const t = parseTime(text, s.rate, s.dropFrame, timeFormat)
        if (t) onCommit(Math.max(min, t.relative ? (value ?? 0) + t.frames : t.frames - base))
      }}
      onStep={(by) => value !== null && onCommit(Math.max(min, value + by))}
    />
  )
}

export function Words({ label, value, disabled, placeholder, onCommit }: { label: string; value: string; disabled?: boolean; placeholder?: string; onCommit: (value: string) => void }) {
  return <Entry label={label} shown={value} disabled={disabled} placeholder={placeholder} onText={onCommit} />
}

export function Select<T extends string>({ label, value, options, disabled, bare, onChange }: { label: string; value: T | null; options: readonly { value: T; label: string }[]; disabled?: boolean; bare?: boolean; onChange: (value: T) => void }) {
  const id = useId()
  const { mixed } = useFluxText().common
  const select = (
    <select id={id} disabled={disabled} value={value ?? ''} aria-label={bare ? label : undefined} title={bare ? label : undefined} onChange={(e) => onChange(e.target.value as T)} className={bare ? `h-7 min-w-0 cursor-pointer rounded-md bg-transparent px-1 text-[11px] text-ink hover:bg-panel2 ${FOCUS}` : 'w-full min-w-0 cursor-pointer bg-transparent text-ink outline-none disabled:cursor-not-allowed'}>
      {value === null && (
        <option value="" disabled>
          {mixed}
        </option>
      )}
      {options.map((o) => (
        <option key={o.value} value={o.value} className="bg-panel text-ink">
          {o.label}
        </option>
      ))}
    </select>
  )
  if (bare) return select
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${disabled ? 'opacity-50' : ''}`}>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <div className={BOX}>{select}</div>
    </div>
  )
}

export function Toggle({ label, on, disabled, onChange }: { label: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)} className={`flex min-h-6 w-full cursor-pointer items-center justify-between gap-2 rounded text-left disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`}>
      <span>{label}</span>
      <span aria-hidden className={`relative h-4 w-7 flex-none rounded-full transition-colors ${on ? 'bg-accent' : 'bg-bord'}`}>
        <span className={`absolute top-[2px] left-[2px] h-3 w-3 rounded-full bg-white transition-transform ${on ? 'translate-x-3' : ''}`} />
      </span>
    </button>
  )
}

export function Action({ icon, label, hideLabel, disabled, danger, onClick }: { icon?: FluxIcon; label: string; hideLabel?: boolean; disabled?: boolean; danger?: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} title={label} aria-label={hideLabel ? label : undefined} onClick={onClick} className={`flex h-7 min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 text-left font-medium hover:bg-panel2 disabled:cursor-not-allowed disabled:opacity-40 ${danger ? 'text-danger' : 'text-ink'} ${FOCUS}`}>
      {icon && <CreativeIcon id={icon} size={14} className="flex-none text-muted" />}
      {!hideLabel && <span className="truncate">{label}</span>}
    </button>
  )
}

/** A square button of a bar: 32 px, or 24 in a track's header. Pressed, it is outlined in the accent. */
export function Glyph({ icon, label, shortcut, pressed, disabled, small, haspopup, onClick }: { icon: FluxIcon; label: string; shortcut?: string; pressed?: boolean; disabled?: boolean; small?: boolean; haspopup?: boolean; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      aria-haspopup={haspopup ? 'menu' : undefined}
      title={shortcut ? `${label} (${shortcut})` : label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`flex flex-none cursor-pointer items-center justify-center rounded-md border hover:bg-panel2 disabled:cursor-not-allowed disabled:opacity-40 ${small ? 'size-6' : 'size-8'} ${pressed ? 'border-accent text-accent' : 'border-transparent text-ink'} ${FOCUS}`}
    >
      <CreativeIcon id={icon} size={small ? 14 : 16} />
    </button>
  )
}

/** The one thing a panel is for. */
export function Primary({ label, icon, disabled, wide, onClick }: { label: string; icon?: FluxIcon; disabled?: boolean; wide?: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={`btn flex h-8 items-center justify-center gap-2 px-3 text-[12px] disabled:cursor-not-allowed disabled:opacity-40 ${wide ? 'w-full' : ''}`}>
      {icon && <CreativeIcon id={icon} size={14} />}
      {label}
    </button>
  )
}
