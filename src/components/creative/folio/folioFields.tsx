import { useId, useState, type KeyboardEvent, type ReactNode } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { ColorPickerDialog } from '../paint/ColorPickerDialog'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { BLACK, toHex, type CreativeColor } from '@/lib/creative/services/color'
import { formatInUnit, parseAngle, parseMeasure, trimNumber } from '@/lib/creative/services/measure'
import type { SpatialUnit } from '@/lib/creative/services/rulers'
import { useFolioColours } from './folioColour'
import { useFolioText } from './useFolioText'

/** The controls Folio's panels are made of, as the frames draw them: a small name over a filled 28 px field with its unit in it. */

const LABEL = 'truncate text-[10px] leading-[14px] text-muted'
const BOX = 'flex h-7 min-w-0 items-center gap-1 rounded-md border border-bord bg-panel2 px-2 text-[12px] text-ink focus-within:border-accent'
const FOCUS = 'focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'

export const Panel = ({ children }: { children: ReactNode }) => <div className="flex min-w-0 flex-col gap-3 text-[12px] text-ink">{children}</div>
export const Pair = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-2 items-end gap-2">{children}</div>
export const Rule = () => <div role="separator" className="h-px w-full bg-bord" />
export const Note = ({ children }: { children: ReactNode }) => <p className="text-[11px] leading-relaxed text-muted">{children}</p>

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2 border-t border-bord pt-3" aria-label={title}>
      <h3 className="text-[10px] font-semibold tracking-widest text-muted uppercase">{title}</h3>
      {children}
    </section>
  )
}

interface FieldProps {
  label: string
  /** `null`: the things selected differ. */
  value: number | null
  disabled?: boolean
  min?: number
  max?: number
  onCommit: (value: number) => void
}

function Entry({ label, shown, suffix, disabled, placeholder, onText, onStep }: { label: string; shown: string; suffix?: string; disabled?: boolean; placeholder?: string; onText: (text: string) => void; onStep?: (by: number) => void }) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft !== null && draft !== shown) onText(draft)
    setDraft(null)
  }
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.preventDefault(), commit()
    else if (e.key === 'Escape' && draft !== null) e.stopPropagation(), setDraft(null)
    else if (onStep && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      setDraft(null)
      onStep((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1))
    }
  }
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${disabled ? 'opacity-50' : ''}`}>
      <label htmlFor={id} className={LABEL} title={label}>
        {label}
      </label>
      <div className={BOX}>
        <input
          id={id}
          type="text"
          spellCheck={false}
          autoComplete="off"
          disabled={disabled}
          value={draft ?? shown}
          placeholder={placeholder}
          aria-label={suffix ? `${label} (${suffix})` : label}
          className="w-full min-w-0 self-stretch bg-transparent tabular-nums outline-none disabled:cursor-not-allowed"
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onBlur={commit}
          onKeyDown={key}
        />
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

/** A length, in the document's unit; any other unit, or a sum, can be typed. */
export function Measure({ unit, value, min, max, onCommit, label, disabled }: FieldProps & { unit: SpatialUnit }) {
  const { mixed } = useFolioText().common
  const step = unit === 'in' || unit === 'cm' ? 0.1 : 1
  return (
    <Entry
      label={label}
      suffix={unit}
      disabled={disabled}
      placeholder={mixed}
      shown={value === null ? '' : formatInUnit(value, unit, 2)}
      onText={(s) => {
        const r = parseMeasure(s, { unit })
        if (r.ok) onCommit(clamp(r.value, min, max))
      }}
      onStep={(by) => {
        const one = parseMeasure(String(step), { unit })
        if (value !== null && one.ok) onCommit(clamp(value + by * one.value, min, max))
      }}
    />
  )
}

export function Num({ label, value, min, max, step = 1, suffix, disabled, onCommit, angle }: FieldProps & { step?: number; suffix?: string; angle?: boolean }) {
  const { mixed } = useFolioText().common
  return (
    <Entry
      label={label}
      suffix={suffix}
      disabled={disabled}
      placeholder={mixed}
      shown={value === null ? '' : trimNumber(value, 2)}
      onText={(s) => {
        const r = angle ? parseAngle(s) : parseMeasure(s.replace('%', ''), { unit: 'pt' })
        if (r.ok) onCommit(clamp(r.value, min, max))
      }}
      onStep={(by) => value !== null && onCommit(clamp(value + by * step, min, max))}
    />
  )
}

export function Words({ label, value, disabled, placeholder, onCommit }: { label: string; value: string; disabled?: boolean; placeholder?: string; onCommit: (value: string) => void }) {
  return <Entry label={label} shown={value} disabled={disabled} placeholder={placeholder} onText={onCommit} />
}

export function Select<T extends string>({ label, value, options, disabled, onChange }: { label: string; value: T | null; options: readonly { value: T; label: string }[]; disabled?: boolean; onChange: (value: T) => void }) {
  const id = useId()
  const { mixed } = useFolioText().common
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${disabled ? 'opacity-50' : ''}`}>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <div className={BOX}>
        <select id={id} disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value as T)} className="w-full min-w-0 cursor-pointer self-stretch bg-transparent text-ink outline-none disabled:cursor-not-allowed">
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
      </div>
    </div>
  )
}

export const optionsOf = <T extends string>(names: Readonly<Record<T, string>>): { value: T; label: string }[] => (Object.keys(names) as T[]).map((value) => ({ value, label: names[value] }))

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

/** A quiet button: an icon and words, as at the foot of the frames' panels. */
export function Action({ icon, label, hideLabel, disabled, danger, onClick }: { icon?: string; label: string; hideLabel?: boolean; disabled?: boolean; danger?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      title={label}
      aria-label={hideLabel ? label : undefined}
      onClick={onClick}
      className={`flex h-7 min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 text-left font-medium hover:bg-panel2 disabled:cursor-not-allowed disabled:opacity-40 ${danger ? 'text-danger' : 'text-ink'} ${FOCUS}`}
    >
      {icon && <CreativeIcon id={icon} size={14} className="flex-none text-muted" />}
      {!hideLabel && <span className="truncate">{label}</span>}
    </button>
  )
}

/** A colour, or none: a swatch that opens the picker, its value, and a way to take it off. */
/** A colour said in short: an ink of its own by its name, a mix of the four by how much of each, any other by its hex. */
export function colorWords(c: CreativeColor): string {
  const percent = (v: number) => Math.round(v * 100)
  if (c.spot) return c.spot.tint < 1 ? `${c.spot.name} ${percent(c.spot.tint)}%` : c.spot.name
  if (c.space !== 'cmyk') return toHex(c)
  return ['C', 'M', 'Y', 'K'].map((ink, i) => `${ink}${percent(c.components[i])}`).join(' ')
}

export function Paint({ editor, label, color, disabled, onChange }: { editor: FolioEditor; label: string; color: CreativeColor | null; disabled?: boolean; onChange: (color: CreativeColor | null) => void }) {
  const text = useFolioText()
  const [open, setOpen] = useState(false)
  // through the publication's profiles: a mix of inks has no colour on a screen without them
  const manager = useFolioColours(editor)
  return (
    <div className="flex items-center gap-2">
      <button type="button" disabled={disabled} aria-haspopup="dialog" aria-label={color ? `${label}: ${colorWords(color)}` : `${label}: ${text.common.none}`} onClick={() => setOpen(true)} className={`flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md border border-bord bg-panel2 px-2 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`}>
        <span aria-hidden className="h-4 w-4 flex-none rounded-sm border border-bord" style={color ? { background: manager.css(color) } : { background: 'linear-gradient(to top right, transparent 46%, #f24822 46%, #f24822 54%, transparent 54%)' }} />
        <span className="truncate">{label}</span>
        <span className="ml-auto text-[10px] text-muted">{color ? colorWords(color) : text.common.none}</span>
      </button>
      {color && <Action icon="folio.delete" label={text.frame.removeFill} hideLabel disabled={disabled} onClick={() => onChange(null)} />}
      {open && (
        <ColorPickerDialog
          color={color ?? BLACK}
          label={label}
          manager={manager}
          onPreview={() => {}}
          onCommit={(c) => {
            onChange(c)
            setOpen(false)
          }}
          onCancel={() => setOpen(false)}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  )
}

/** The one thing a panel is for. */
export function Primary({ label, disabled, onClick }: { label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="btn h-7 px-3 text-[12px] disabled:cursor-not-allowed disabled:opacity-40">
      {label}
    </button>
  )
}
