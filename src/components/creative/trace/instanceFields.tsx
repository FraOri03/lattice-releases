import { useState, type ReactNode } from 'react'

/**
 * The fields the instance card (37.11) and the component card (37.12) share:
 * Properties' 24 px controls, a value framed in the accent where an instance
 * sets it, a field applied on Enter or on leaving it, and a labelled line.
 */

export const FIELD =
  'h-6 w-full min-w-0 rounded border border-bord bg-panel px-1.5 text-[11px] text-ink tabular-nums focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50'
/** A field whose value this instance sets: framed in the accent. */
export const FIELD_SET = FIELD.replace('border-bord', 'border-accent')
export const SELECT = `${FIELD} pr-1`
export const SELECT_SET = `${FIELD_SET} pr-1`
export const BUTTON =
  'flex h-6 cursor-pointer items-center justify-center gap-1 rounded-md border border-bord bg-panel px-1.5 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'
export const ICON_BUTTON = BUTTON.replace('px-1.5', 'w-6 px-0')
/** The component's own row: its name in the chooser, on the box Properties frames its tools in (37.3). */
export const CHOOSER = 'h-7 w-full min-w-0 rounded-md border border-bord bg-panel px-1.5 text-[11px] font-medium text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50'

/** A value typed in, applied on Enter or on leaving the field; Escape puts back what it showed. */
export function DraftField({ label, value, set, disabled, suffix, onCommit }: { label: string; value: string; set: boolean; disabled: boolean; suffix?: string; onCommit: (text: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft)
    setDraft(null)
  }
  return (
    <span className="relative flex min-w-0 flex-1">
      <input
        type="text"
        aria-label={label}
        title={label}
        disabled={disabled}
        className={`${set ? FIELD_SET : FIELD} ${suffix ? 'pr-5' : ''}`}
        value={draft ?? value}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur()
          if (e.key === 'Escape') setDraft(null)
        }}
      />
      {suffix ? (
        <span aria-hidden className="pointer-events-none absolute top-1/2 right-1.5 -translate-y-1/2 text-[10px] text-muted">
          {suffix}
        </span>
      ) : null}
    </span>
  )
}

export function parseNumber(text: string): number | null {
  const n = Number(text.trim().replace(',', '.'))
  return text.trim() && Number.isFinite(n) ? n : null
}

export const round = (n: number, places = 2) => String(Math.round(n * 10 ** places) / 10 ** places)

/** A labelled line of the expanded row: the name at the left, the control, and its reset when the instance sets it. */
export function Line({ label, children, reset }: { label: string; children: ReactNode; reset?: ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-1">
      <span className="truncate text-[10px] text-muted">{label}</span>
      <div className="flex min-w-0 items-center gap-1">{children}</div>
      <div className="flex min-w-6 justify-end">{reset}</div>
    </div>
  )
}
