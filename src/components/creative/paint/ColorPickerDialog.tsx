import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IcChevronRight, IcCopy, IcX } from '@/components/Icons'
import { useI18n } from '@/lib/i18n'
import { convert, fromHex, srgb, toCss, type CreativeColor } from '@/lib/creative/services/color'
import {
  fromHsb,
  fromHsl,
  fromLch,
  fromOklch,
  hsbOf,
  nearestSwatches,
  readColor,
  textOn,
  type ColorReader,
  type ColorReading,
  type SwatchMatch,
} from '@/lib/creative/services/colorReading'
import { paintText, registerPaintCatalogue, type PaintCatalog } from '@/lib/creative/services/paintMessages'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { ChromaticityDiagram, SpectralGraph } from './colorCharts'
import type { Swatch } from '@/lib/creative/services/swatches'
import { useFocusTrap } from '@/lib/ui/focusTrap'
import { useNoPageZoom } from '../useCanvasWheel'

registerPaintCatalogue()

/**
 * The color picker (26.16) — every parameter of one color, in an overlay, for
 * every environment: a double-click (or Enter) on a color opens it.
 *
 * It is Color Picker Pro, the Illustrator panel, brought into the Core: the
 * color as a card with its values — hex, RGB, CSS, CMYK — and the libraries'
 * nearest match, its place on the CIE 1931 diagram and its spectral
 * responses; and around it what a picker needs — a saturation and brightness
 * field, hue, opacity, before and after, the screen's eyedropper — and every
 * other model Lattice reads a color in (`colorReading.ts`). What it does not
 * bring, and why — the named systems' look-alike lists, the naive CMYK — is
 * written there.
 *
 * Every change previews; OK commits once, as one step; Cancel, Escape or a
 * press outside puts the color back. A value typed in a model is kept in that
 * model's space, so nothing is lost to a conversion nobody asked for.
 */

export interface ColorCardRequest {
  color: CreativeColor
  reading: ColorReading
  matches: SwatchMatch[]
  diagram: boolean
  responses: boolean
}

export interface ColorPickerDialogProps {
  /** Null when the selection's colors differ: the picker starts from neutral grey. */
  color: CreativeColor | null
  /** What is being edited: "Fill", "Stop 2, at 40%", a swatch's name. */
  label: string
  /** The document's color management (26.11): CMYK, how the screen shows it, whether it prints. */
  manager?: ColorReader & { css?: (color: CreativeColor) => string }
  /** The project's palette and the libraries imported into it, for the nearest match. */
  swatches?: readonly Swatch[]
  disabled?: boolean
  onPreview?: (color: CreativeColor) => void
  onCommit: (color: CreativeColor) => void
  onCancel?: () => void
  onClose: () => void
  /** The environment can place a color card in the document (Trace does). */
  onInsertCard?: (card: ColorCardRequest) => void
}

const FIELD =
  'h-6 min-w-0 rounded border border-bord bg-panel px-1.5 text-[11px] text-ink tabular-nums focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50'
const BUTTON =
  'flex h-7 cursor-pointer items-center justify-center gap-1 rounded-md border border-bord bg-panel px-2 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'

const fixed = (v: number, digits: number) => {
  const s = v.toFixed(digits)
  return s === `-${(0).toFixed(digits)}` ? (0).toFixed(digits) : s
}

/** A number typed: committed on Enter or leaving the field, Escape puts it back. */
function NumberField({ label, value, digits, disabled, onCommit }: { label: string; value: number | null; digits: number; disabled?: boolean; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const n = Number(draft.replace(',', '.').replace('%', '').replace('°', ''))
    setDraft(null)
    if (Number.isFinite(n)) onCommit(n)
  }
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={label}
      disabled={disabled || value === null}
      className={`${FIELD} w-full`}
      value={draft ?? (value === null ? '' : fixed(value, digits))}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          commit()
        }
        if (e.key === 'Escape' && draft !== null) {
          e.stopPropagation()
          setDraft(null)
        }
      }}
    />
  )
}

/* ------------------------------------------------------------------ */
/* The dialog                                                          */
/* ------------------------------------------------------------------ */

type Model = 'rgb' | 'hsb' | 'hsl' | 'cmyk' | 'lab' | 'lch' | 'oklch'

const NEUTRAL = srgb(0.5, 0.5, 0.5)

/** Whether the spectrum and chromaticity were left open (36.20): a viewer's convenience, kept in this browser. */
const SPECTRUM_KEY = 'lattice.colorPicker.spectrum'

function grade(ratio: number, pt: PaintCatalog): string {
  return ratio >= 7 ? pt.picker.grades.aaa : ratio >= 4.5 ? pt.picker.grades.aa : ratio >= 3 ? pt.picker.grades.large : pt.picker.grades.fail
}

export function ColorPickerDialog({ color, label, manager, swatches, disabled, onPreview, onCommit, onCancel, onClose, onInsertCard }: ColorPickerDialogProps) {
  const t = useI18n()
  const pt = paintText(t)
  const titleId = useId()
  const hintId = useId()
  const surface = useRef<HTMLDivElement>(null)
  const backdrop = useRef<HTMLDivElement>(null)
  const fieldRef = useRef<HTMLDivElement>(null)
  useFocusTrap({ open: true, surface })
  // drawn over the page, not inside the shell: Ctrl + wheel over it is still not the page's zoom
  useNoPageZoom(backdrop)

  const before = color ?? NEUTRAL
  const [draft, setDraft] = useState<CreativeColor>(before)
  const reading = useMemo(() => readColor(draft, manager), [draft, manager])
  // hue is kept apart: a grey has none, and dragging through one must not lose it
  const [hue, setHue] = useState(() => (reading.hsb ? reading.hsb[0] : 0))
  const [copied, setCopied] = useState<string | null>(null)
  const [card, setCard] = useState({ diagram: true, responses: false })
  // the spectrum and chromaticity are folded away until asked for, and stay as they were left (36.20)
  const spectrumId = useId()
  const [spectrum, setSpectrum] = useState(() => {
    try {
      return localStorage.getItem(SPECTRUM_KEY) === 'open'
    } catch {
      return false
    }
  })
  const toggleSpectrum = () => {
    const next = !spectrum
    setSpectrum(next)
    try {
      localStorage.setItem(SPECTRUM_KEY, next ? 'open' : 'closed')
    } catch {
      // private browsing: the choice lasts as long as the picker
    }
  }
  const matches = useMemo(() => (swatches?.length ? nearestSwatches(draft, swatches, 3, manager) : []), [draft, swatches, manager])

  const change = (next: CreativeColor, keepHue = false) => {
    setDraft(next)
    if (!keepHue) {
      try {
        const [h, s] = hsbOf(convert(next, 'srgb').components)
        if (s > 0.5) setHue(h)
      } catch {
        // a CMYK color without its profile has no hue to show
      }
    }
    onPreview?.(next)
  }

  const cancel = () => {
    onCancel?.()
    onClose()
  }
  const ok = () => {
    onCommit(draft)
    onClose()
  }

  const hsb = reading.hsb ?? [hue, 0, 50]
  const sat = hsb[1]
  const bri = hsb[2]
  const setField = (s: number, b: number) => change(fromHsb(hue, Math.min(100, Math.max(0, s)), Math.min(100, Math.max(0, b)), draft.alpha), true)

  const pointerField = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const s = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 100
    const b = (1 - (event.clientY - rect.top) / Math.max(1, rect.height)) * 100
    setField(s, b)
  }

  const set = (model: Model, index: number, value: number) => {
    const r = reading
    switch (model) {
      case 'rgb': {
        if (!r.rgb255) return
        const v = [...r.rgb255]
        v[index] = Math.min(255, Math.max(0, value))
        return change(srgb(v[0] / 255, v[1] / 255, v[2] / 255, draft.alpha))
      }
      case 'hsb': {
        const v = [...(r.hsb ?? [hue, 0, 0])]
        // a grey has no hue of its own: it takes on the one kept for it, as the field does
        if (index !== 0 && v[1] === 0) v[0] = hue
        v[index] = value
        if (index === 0) setHue(((value % 360) + 360) % 360)
        return change(fromHsb(v[0], v[1], v[2], draft.alpha), index === 0)
      }
      case 'hsl': {
        const v = [...(r.hsl ?? [hue, 0, 0])]
        if (index !== 0 && v[1] === 0) v[0] = hue
        v[index] = value
        if (index === 0) setHue(((value % 360) + 360) % 360)
        return change(fromHsl(v[0], v[1], v[2], draft.alpha), index === 0)
      }
      case 'cmyk': {
        if (!r.cmyk) return
        const v = [...r.cmyk]
        v[index] = Math.min(100, Math.max(0, value))
        return change({ space: 'cmyk', components: v.map((c) => c / 100), alpha: draft.alpha })
      }
      case 'lab': {
        if (!r.lab) return
        const v = [...r.lab]
        v[index] = value
        return change({ space: 'lab', components: v, alpha: draft.alpha })
      }
      case 'lch': {
        if (!r.lch) return
        const v = [...r.lch]
        v[index] = value
        return change(fromLch(v[0], v[1], v[2], draft.alpha))
      }
      case 'oklch': {
        if (!r.oklch) return
        const v = [...r.oklch]
        v[index] = value
        return change(fromOklch(v[0], v[1], v[2], draft.alpha))
      }
    }
  }

  const copy = (what: string, text: string | null) => {
    if (!text) return
    void navigator.clipboard?.writeText(text).then(
      () => setCopied(what),
      () => setCopied(null),
    )
  }

  const eyedropper = typeof window !== 'undefined' && 'EyeDropper' in window
  const pick = async () => {
    try {
      const EyeDropper = (window as unknown as { EyeDropper: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper
      const result = await new EyeDropper().open()
      const parsed = fromHex(result.sRGBHex)
      if (parsed) change({ ...parsed, alpha: draft.alpha })
    } catch {
      // the person pressed Escape: nothing picked
    }
  }

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(null), 1600)
    return () => clearTimeout(timer)
  }, [copied])

  const css = (c: CreativeColor) => {
    try {
      return manager?.css ? manager.css(c) : toCss(c)
    } catch {
      return 'transparent'
    }
  }
  const ink = textOn(reading) === 'black' ? '#000000' : '#ffffff'
  const rows: { model: Model; digits: number[]; values: readonly number[] | null }[] = [
    { model: 'rgb', digits: [0, 0, 0], values: reading.rgb255 },
    { model: 'hsb', digits: [0, 0, 0], values: reading.hsb },
    { model: 'hsl', digits: [0, 0, 0], values: reading.hsl },
    { model: 'cmyk', digits: [0, 0, 0, 0], values: reading.cmyk },
    { model: 'lab', digits: [1, 1, 1], values: reading.lab },
    { model: 'lch', digits: [1, 1, 1], values: reading.lch },
    { model: 'oklch', digits: [3, 3, 1], values: reading.oklch },
  ]

  // over the whole page, not inside what opened it: a panel floating, or a column of
  // icons, is a layer of its own, and a dialog inside one is drawn under the next
  return createPortal(
    <div
      ref={backdrop}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) cancel()
      }}
    >
      <div
        ref={surface}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex max-h-[92vh] w-[564px] max-w-full flex-col rounded-lg border border-bord bg-panel shadow-xl"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            cancel()
          }
        }}
      >
        <header className="flex items-center gap-2 border-b border-bord px-3 py-1.5">
          <h2 id={titleId} className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">
            {pt.picker.title(label)}
          </h2>
          <button type="button" className="cursor-pointer rounded p-1 text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none" aria-label={pt.picker.close} title={pt.picker.close} onClick={cancel}>
            <IcX size={14} />
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-3">
          {/* 36.20: the owner's compact layout — the field's column (240 px) beside the values' (286 px) */}
          <div data-picker-columns className="flex flex-col gap-[11px] sm:flex-row sm:items-start">
            <div data-picker-column="field" className="flex w-full flex-none flex-col gap-2 sm:w-[240px]">
              <div
                ref={fieldRef}
                role="slider"
                tabIndex={disabled ? -1 : 0}
                aria-label={pt.picker.field}
                aria-describedby={hintId}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(sat)}
                aria-valuetext={pt.picker.fieldValue(Math.round(sat), Math.round(bri))}
                aria-disabled={disabled || undefined}
                className="relative h-[176px] w-full cursor-crosshair touch-none rounded border border-bord focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hue} 100% 50%))` }}
                onPointerDown={(e) => {
                  if (disabled || e.button !== 0) return
                  e.currentTarget.setPointerCapture?.(e.pointerId)
                  pointerField(e)
                }}
                onPointerMove={(e) => {
                  if (disabled || !(e.buttons & 1)) return
                  pointerField(e)
                }}
                onKeyDown={(e) => {
                  if (disabled) return
                  const step = e.shiftKey ? 10 : 1
                  if (e.key === 'ArrowRight') setField(sat + step, bri)
                  else if (e.key === 'ArrowLeft') setField(sat - step, bri)
                  else if (e.key === 'ArrowUp') setField(sat, bri + step)
                  else if (e.key === 'ArrowDown') setField(sat, bri - step)
                  else return
                  e.preventDefault()
                }}
              >
                <span
                  aria-hidden
                  className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,.6)]"
                  style={{ left: `${sat}%`, bottom: `${bri}%` }}
                />
              </div>
              <p id={hintId} className="sr-only">
                {pt.picker.fieldHint}
              </p>
              <label className="flex flex-col gap-0.5 text-[10px] text-muted">
                {pt.picker.hue}
                <input
                  type="range"
                  min={0}
                  max={359}
                  step={1}
                  disabled={disabled}
                  value={Math.round(hue)}
                  className="h-3 w-full cursor-pointer appearance-none rounded"
                  style={{ background: 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)' }}
                  onChange={(e) => {
                    const h = Number(e.currentTarget.value)
                    setHue(h)
                    change(fromHsb(h, sat, bri, draft.alpha), true)
                  }}
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] text-muted">
                {pt.picker.alpha}
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  disabled={disabled}
                  value={Math.round(draft.alpha * 100)}
                  className="h-3 w-full cursor-pointer"
                  onChange={(e) => change({ ...draft, alpha: Number(e.currentTarget.value) / 100 }, true)}
                />
              </label>
              <div className="flex items-stretch gap-1">
                <button
                  type="button"
                  className="flex h-7 flex-1 cursor-pointer flex-col items-start justify-end rounded-l border border-bord px-1 text-[9px] focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                  style={{ background: css(before), color: textOn(readColor(before, manager)) === 'black' ? '#000' : '#fff' }}
                  aria-label={pt.picker.revert}
                  title={pt.picker.revert}
                  onClick={() => change(before)}
                >
                  {pt.picker.before}
                </button>
                <div className="flex h-7 flex-1 flex-col items-start justify-end rounded-r border border-bord px-1 text-[9px]" style={{ background: css(draft), color: ink }}>
                  {pt.picker.now}
                </div>
                {eyedropper ? (
                  <button type="button" className={BUTTON} aria-label={pt.picker.eyedropper} title={pt.picker.eyedropper} disabled={disabled} onClick={() => void pick()}>
                    <CreativeIcon id="tool.eyedropper" size={14} />
                  </button>
                ) : null}
              </div>
            </div>

            <div data-picker-column="values" className="flex w-full min-w-0 flex-none flex-col gap-[5px] sm:w-[286px]">
              <section className="flex flex-col gap-0.5 rounded-md border border-bord px-3 py-3" style={{ background: css(draft), color: ink }} aria-label={pt.picker.card.primary}>
                <div className="flex min-w-0 items-baseline gap-3">
                  <span className="font-mono text-lg leading-7 font-semibold">{reading.hex ?? '—'}</span>
                  <span className="min-w-0 truncate text-[11px] opacity-80">{reading.css ?? ''}</span>
                </div>
                {matches[0] ? <span className="truncate text-[11px] opacity-90">{`${matches[0].swatch.name} · ${pt.picker.deltaE(fixed(matches[0].deltaE, 1))}`}</span> : null}
              </section>

              <div className="grid grid-cols-[56px_minmax(0,1fr)] items-center gap-x-2 gap-y-1" role="group" aria-label={pt.picker.values}>
                <span className="text-[10px] font-semibold text-muted">{pt.picker.models.hex}</span>
                <HexField hex={reading.hex} disabled={disabled} label={pt.picker.models.hex} onCommit={(c) => change({ ...c, alpha: draft.alpha })} />
                {rows.map((row) => (
                  <ModelRow key={row.model} row={row} pt={pt} disabled={disabled} onSet={set} />
                ))}
                {!reading.cmyk ? <p className="col-start-2 text-[10px] leading-tight text-muted">{pt.picker.cmykNeedsProfile}</p> : null}
                <span className="text-[10px] font-semibold text-muted">{pt.picker.models.xyz}</span>
                <span className="text-[11px] text-ink tabular-nums">{reading.xyz ? reading.xyz.map((v) => fixed(v, 2)).join('  ') : '—'}</span>
                <span className="text-[10px] font-semibold text-muted">{pt.picker.models.xy}</span>
                <span className="text-[11px] text-ink tabular-nums">{reading.xy ? reading.xy.map((v) => fixed(v, 4)).join('  ') : '—'}</span>
                <span className="text-[10px] font-semibold text-muted">{pt.picker.models.css}</span>
                <span className="flex min-w-0 items-center gap-1">
                  <code className="min-w-0 flex-1 truncate text-[11px] text-ink">{reading.css ?? '—'}</code>
                  <button type="button" className="cursor-pointer rounded p-0.5 text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none" aria-label={pt.picker.copy(pt.picker.models.css)} title={copied === 'css' ? pt.picker.copied : pt.picker.copy(pt.picker.models.css)} onClick={() => copy('css', reading.css)}>
                    <IcCopy size={11} />
                  </button>
                </span>
                <span className="text-[10px] font-semibold text-muted">{pt.picker.contrast}</span>
                <span className="flex flex-col text-[11px] text-ink">
                  {reading.contrast ? (
                    <>
                      <span>{pt.picker.contrastOn(fixed(reading.contrast.white, 2), pt.picker.onWhite, grade(reading.contrast.white, pt))}</span>
                      <span>{pt.picker.contrastOn(fixed(reading.contrast.black, 2), pt.picker.onBlack, grade(reading.contrast.black, pt))}</span>
                    </>
                  ) : (
                    '—'
                  )}
                </span>
                <span className="text-[10px] font-semibold text-muted">{pt.picker.gamut}</span>
                <span className="flex flex-wrap gap-x-2 text-[11px] text-ink">
                  {reading.inside ? (
                    <>
                      <span>{reading.inside.srgb ? pt.picker.inside('sRGB') : pt.picker.outside('sRGB')}</span>
                      <span>{reading.inside.p3 ? pt.picker.inside('Display P3') : pt.picker.outside('Display P3')}</span>
                    </>
                  ) : null}
                  {reading.printable === null ? null : <span role="status">{reading.printable ? pt.picker.prints : pt.picker.noPrint}</span>}
                </span>
              </div>
            </div>
          </div>

          {/* the libraries' nearest: one row */}
          <section className="flex flex-wrap items-center gap-1.5 border-t border-bord pt-2" aria-label={pt.picker.matches}>
            {matches.length ? <h3 className="text-[10px] font-semibold tracking-wide text-muted uppercase">{pt.picker.matches}</h3> : null}
            {matches.length ? (
              <ul className="flex flex-wrap gap-1">
                {matches.map((m) => (
                  <li key={m.swatch.id}>
                    <button type="button" className={`${BUTTON} h-6`} disabled={disabled} aria-label={pt.picker.useMatch(m.swatch.name)} onClick={() => change(m.swatch.color)}>
                      <span aria-hidden className="h-3.5 w-3.5 rounded-sm border border-bord" style={{ background: css(m.swatch.color) }} />
                      <span className="text-ink">{m.swatch.name}</span>
                      {m.swatch.group ? <span>{m.swatch.group}</span> : null}
                      <span className="tabular-nums">{pt.picker.deltaE(fixed(m.deltaE, 1))}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[10px] leading-snug text-muted">
                <span className="mr-1.5 font-semibold tracking-wide uppercase">{pt.picker.matches}</span>
                {pt.picker.matchesNone}
              </p>
            )}
          </section>

          {/* the spectrum and chromaticity, folded away: not always needed at hand (36.20) */}
          <div className="flex flex-col gap-2 border-t border-bord pt-2">
            <button
              type="button"
              aria-expanded={spectrum}
              aria-controls={spectrumId}
              className="flex cursor-pointer items-center gap-1 self-start rounded text-[10px] font-semibold tracking-wide text-muted uppercase hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              onClick={toggleSpectrum}
            >
              <IcChevronRight size={10} className={`transition-transform ${spectrum ? 'rotate-90' : ''}`} aria-hidden />
              {pt.picker.spectrum}
            </button>
            {spectrum && onInsertCard ? (
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted" role="group" aria-label={pt.picker.cardOptions}>
                <span>{pt.picker.cardOptions}</span>
                {/* the box is read in the handler, never inside the updater: React runs an
                    updater when it renders, after the event has let go of its target (36.18) */}
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={card.diagram}
                    onChange={(e) => {
                      const diagram = e.currentTarget.checked
                      setCard((c) => ({ ...c, diagram }))
                    }}
                  />
                  {pt.picker.cardDiagram}
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={card.responses}
                    onChange={(e) => {
                      const responses = e.currentTarget.checked
                      setCard((c) => ({ ...c, responses }))
                    }}
                  />
                  {pt.picker.cardResponses}
                </label>
              </div>
            ) : null}
            {spectrum ? (
              <div id={spectrumId} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <section className="flex flex-col gap-1" aria-label={pt.picker.diagram}>
                  <h3 className="text-[10px] font-semibold tracking-wide text-muted uppercase">{pt.picker.diagram}</h3>
                  <ChromaticityDiagram reading={reading} color={draft} pt={pt} />
                </section>
                <section className="flex flex-col gap-1" aria-label={pt.picker.responses}>
                  <h3 className="text-[10px] font-semibold tracking-wide text-muted uppercase">{pt.picker.responses}</h3>
                  <SpectralGraph color={draft} manager={manager} pt={pt} />
                </section>
              </div>
            ) : null}
          </div>
        </div>

        <footer className="flex flex-wrap items-center gap-2 border-t border-bord px-3 py-1.5">
          {onInsertCard ? (
            <button
              type="button"
              className={BUTTON}
              disabled={disabled}
              onClick={() => onInsertCard({ color: draft, reading, matches, diagram: card.diagram, responses: card.responses })}
            >
              {pt.picker.insertCard}
            </button>
          ) : null}
          <span className="flex-1" />
          <button type="button" className={BUTTON} onClick={cancel}>
            {pt.picker.cancel}
          </button>
          <button type="button" className={`${BUTTON} border-accent font-semibold text-ink`} disabled={disabled} onClick={ok}>
            {pt.picker.ok}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  )
}

function HexField({ hex, label, disabled, onCommit }: { hex: string | null; label: string; disabled?: boolean; onCommit: (c: CreativeColor) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const parsed = fromHex(draft)
    setDraft(null)
    if (parsed) onCommit(parsed)
  }
  return (
    <input
      type="text"
      aria-label={label}
      disabled={disabled || hex === null}
      className={`${FIELD} w-[72px] font-mono`}
      value={draft ?? hex ?? ''}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          commit()
        }
        if (e.key === 'Escape' && draft !== null) {
          e.stopPropagation()
          setDraft(null)
        }
      }}
    />
  )
}

function ModelRow({
  row,
  pt,
  disabled,
  onSet,
}: {
  row: { model: Model; digits: number[]; values: readonly number[] | null }
  pt: PaintCatalog
  disabled?: boolean
  onSet: (model: Model, index: number, value: number) => void
}) {
  const name = pt.picker.models[row.model]
  const parts = pt.picker.parts[row.model]
  return (
    <>
      <span className="text-[10px] font-semibold text-muted">{name}</span>
      <span className="grid gap-1" style={{ gridTemplateColumns: `repeat(${parts.length}, minmax(0, 1fr))` }}>
        {parts.map((part, i) => (
          <NumberField
            key={part + i}
            label={pt.picker.component(name, part)}
            value={row.values ? row.values[i] : null}
            digits={row.digits[i]}
            disabled={disabled}
            onCommit={(v) => onSet(row.model, i, v)}
          />
        ))}
      </span>
    </>
  )
}
