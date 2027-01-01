import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { create } from 'zustand'
import { useI18n } from '@/lib/i18n'
import { useStore } from '@/store/useStore'
import { defaultConfig, defaultGeometrize, withPreset, type ConstructionConfig, type ConstructionHost, type GeometrizeSettings, type HostFailure, type Skipped } from '@/lib/creative/services/construction'
import { constructionText, registerConstructionCatalogue, type ConstructionCatalog } from '@/lib/creative/services/constructionMessages'

registerConstructionCatalogue()

/**
 * What Construction's two panels share (26.21): their settings, their controls
 * and how they say what happened.
 *
 * The settings live for the session, not the mount: closing a panel or moving
 * it to another dock keeps them, and the copy the Geometrize panel makes is
 * drawn with the shapes and colors chosen in the Construction panel.
 */

interface ConstructionSettings {
  cfg: ConstructionConfig
  geometrize: GeometrizeSettings
}

export const useSettings = create<ConstructionSettings & { set: (patch: Partial<ConstructionSettings>) => void }>((set) => ({
  cfg: withPreset(defaultConfig(), 'logo'),
  geometrize: defaultGeometrize(),
  set: (patch) => set(patch),
}))

export type Status = { kind: 'busy' | 'ok' | 'error'; message: string; details: string[] } | null

export const BUTTON =
  'flex min-h-6 cursor-pointer items-center justify-center gap-1 rounded-md border border-bord bg-panel px-2 py-0.5 text-[11px] text-ink hover:border-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'
export const PRIMARY =
  'flex min-h-7 w-full cursor-pointer items-center justify-center rounded-md bg-[var(--active-fill)] px-2 py-1 text-[11px] font-semibold text-[var(--on-active-fill)] hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'
export const HINT = 'text-[10px] leading-snug text-muted'
export const LABEL = 'text-[10px] font-semibold text-muted'

/** The host and its words, and one operation at a time with a line that says so. */
export function useConstruction(host: ConstructionHost, readOnly: boolean) {
  const c = constructionText(useI18n())
  const locale = useStore((s) => s.locale)
  const [status, setStatus] = useState<Status>(null)
  const [busy, setBusy] = useState(false)
  const subscribe = useCallback((fn: () => void) => host.subscribe(fn), [host])
  const version = useCallback(() => host.version(), [host])
  useSyncExternalStore(subscribe, version)

  /** Run an operation after the busy line has had a frame to show. */
  const run = async (message: string, op: () => void) => {
    setBusy(true)
    setStatus({ kind: 'busy', message, details: [] })
    await new Promise((r) => setTimeout(r, 16))
    try {
      op()
    } finally {
      setBusy(false)
    }
  }
  const ok = (message: string, details: string[] = []) => setStatus({ kind: 'ok', message, details })
  const fail = (f: HostFailure) => setStatus({ kind: 'error', message: c.status.errors[f.code], details: skippedLines(c, f.skipped) })
  return { c, count: (n: number) => new Intl.NumberFormat(locale).format(n), status, setStatus, ok, fail, run, blocked: busy || readOnly }
}

export function StatusLine({ status }: { status: Status }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={
        status
          ? `rounded-md border p-2 ${status.kind === 'error' ? 'border-red-500/60 bg-red-500/5' : status.kind === 'busy' ? 'border-bord bg-panel' : 'border-accent/50 bg-accent/5'}`
          : 'sr-only'
      }
    >
      {status ? (
        <>
          <p className="font-semibold text-ink">{status.message}</p>
          {status.details.map((d, i) => (
            <p key={i} className={HINT}>
              {d}
            </p>
          ))}
        </>
      ) : null}
    </div>
  )
}

/** Run `then` a moment after `key` last changed; never for the first. */
export function useAfterChange(key: string, then: () => void): void {
  const last = useRef(key)
  const latest = useRef(then)
  useEffect(() => {
    latest.current = then
  })
  useEffect(() => {
    if (last.current === key) return
    const timer = setTimeout(() => {
      last.current = key
      latest.current()
    }, 120)
    return () => clearTimeout(timer)
  }, [key])
}

export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string
  value: T
  options: readonly { value: T; label: string; disabled?: boolean }[]
  onChange: (v: T) => void
  disabled?: boolean
}) {
  const id = useId()
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const index = options.findIndex((o) => o.value === value)
  const move = (from: number, by: 1 | -1) => {
    // arrows walk the choices that can be chosen, round the ends
    for (let k = 1; k <= options.length; k++) {
      const next = (from + by * k + options.length * 2) % options.length
      if (options[next].disabled) continue
      onChange(options[next].value)
      refs.current[next]?.focus()
      return
    }
  }
  return (
    <div className="flex flex-col gap-1">
      <span id={id} className={LABEL}>
        {label}
      </span>
      <div role="radiogroup" aria-labelledby={id} className="flex flex-wrap gap-1">
        {options.map((o, i) => (
          <button
            key={String(o.value)}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            tabIndex={i === (index < 0 ? 0 : index) ? 0 : -1}
            disabled={disabled || o.disabled}
            className={`${BUTTON} flex-1 ${o.value === value ? 'border-accent bg-accent/10 font-semibold' : 'text-muted'}`}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                e.preventDefault()
                move(i, 1)
              } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                e.preventDefault()
                move(i, -1)
              }
            }}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

export function Check({ checked, onChange, children, aside, disabled }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; /** At the end of the row, said with the name. */ aside?: string; disabled?: boolean }) {
  return (
    <label className="flex min-h-6 items-center gap-1.5 text-[11px] text-ink">
      <input type="checkbox" className="shrink-0" checked={checked} disabled={disabled} onChange={(e) => onChange(e.currentTarget.checked)} />
      <span className="min-w-0 flex-1 leading-tight">{children}</span>
      {aside ? <span className={`shrink-0 text-[10px] tabular-nums ${aside === '0' ? 'text-muted opacity-60' : 'text-muted'}`}>{aside}</span> : null}
    </label>
  )
}

export function skippedLines(c: ConstructionCatalog, skipped: Skipped | undefined): string[] {
  if (!skipped) return []
  const s = c.status.skipped
  const lines: string[] = []
  if (skipped.text) lines.push(s.text(skipped.text))
  if (skipped.symbol) lines.push(s.symbol(skipped.symbol))
  if (skipped.raster) lines.push(s.raster(skipped.raster))
  const other = skipped.other + skipped.plugin + skipped.mesh + skipped.graph
  if (other) lines.push(s.other(other))
  return lines.length ? [s.title, ...lines] : []
}

export function Range({
  label,
  min,
  max,
  step,
  value,
  text,
  hint,
  onChange,
}: {
  label: string
  min: number
  max: number
  step: number
  value: number
  text: string
  hint?: string
  onChange: (v: number) => void
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-0.5">
      <label htmlFor={id} className="flex items-center justify-between gap-2 text-[11px] text-ink">
        <span>{label}</span>
        <span className="text-muted tabular-nums">{text}</span>
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={text}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => onChange(Number(e.currentTarget.value))}
      />
      {hint ? (
        <p id={`${id}-hint`} className={HINT}>
          {hint}
        </p>
      ) : null}
    </div>
  )
}
