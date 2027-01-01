import { useId, useRef, useState } from 'react'
import { useI18n } from '@/lib/i18n'
import {
  convert,
  fromHex,
  outOfGamut,
  requiresProfile,
  toCss,
  toHex,
  type ColorSpace,
  type CreativeColor,
} from '@/lib/creative/services/color'
import { paintText } from '@/lib/creative/services/paintMessages'
import type { Swatch } from '@/lib/creative/services/swatches'
import { ColorPickerDialog, type ColorCardRequest } from './ColorPickerDialog'

/**
 * The colour editor of the shared Colors panel (26.5).
 *
 * One component for every environment, so a colour is picked the same way in
 * all four: a hex field, the space the numbers are shown in, a slider and a
 * number per component, and opacity. The space is a *view* — choosing Lab
 * shows the same colour in Lab — until a number is changed, when the new
 * colour is stored in the space it was edited in, with nothing lost to a
 * conversion nobody asked for.
 *
 * Dragging a slider previews; letting go commits. Typing commits on Enter or
 * blur, and Escape puts the field back.
 */

export const EDIT_SPACES: readonly ColorSpace[] = ['srgb', 'display-p3', 'lab', 'oklab', 'cmyk', 'gray']

/**
 * A document's colour management, as the editor uses it (26.11): conversions
 * through the document's profiles — so CMYK can be edited in Lab and back —
 * the colour as the screen shows it, and whether it prints as it looks.
 * Without one, the Core's exact conversions, and CMYK only approximately.
 */
export interface ColorManager {
  convert(color: CreativeColor, space: ColorSpace): CreativeColor
  css(color: CreativeColor): string
  /** Converted exactly — not a CMYK colour without its profile. */
  managed(color: CreativeColor): boolean
  /** The document has a CMYK profile: anything can be made CMYK. */
  cmyk: boolean
  /** Outside what the document's press prints; null when there is no press to ask. */
  outOfPrint(color: CreativeColor): boolean | null
}

interface Scale {
  min: number
  max: number
  /** Stored value × factor = the number shown. */
  factor: number
  digits: number
}

function scalesFor(space: ColorSpace): Scale[] {
  switch (space) {
    case 'lab':
      return [
        { min: 0, max: 100, factor: 1, digits: 1 },
        { min: -128, max: 127, factor: 1, digits: 1 },
        { min: -128, max: 127, factor: 1, digits: 1 },
      ]
    case 'oklab':
      return [
        { min: 0, max: 100, factor: 100, digits: 1 },
        { min: -40, max: 40, factor: 100, digits: 1 },
        { min: -40, max: 40, factor: 100, digits: 1 },
      ]
    case 'cmyk':
      return [0, 1, 2, 3].map(() => ({ min: 0, max: 100, factor: 100, digits: 0 }))
    case 'gray':
      return [{ min: 0, max: 100, factor: 100, digits: 0 }]
    case 'xyz':
      return [0, 1, 2].map(() => ({ min: 0, max: 110, factor: 100, digits: 1 }))
    default:
      return [0, 1, 2].map(() => ({ min: 0, max: 255, factor: 255, digits: 0 }))
  }
}

function round(v: number, digits: number): string {
  const f = Math.pow(10, digits)
  return String(Math.round(v * f) / f)
}

/** The colour shown in `space`, or null when it cannot be (CMYK without a profile). */
function inSpace(color: CreativeColor, space: ColorSpace, manager?: ColorManager): CreativeColor | null {
  if (color.space === space) return color
  if (manager) {
    try {
      return manager.convert(color, space)
    } catch {
      return null
    }
  }
  if (requiresProfile(space) || requiresProfile(color.space)) return null
  return convert(color, space)
}

const FIELD =
  'h-6 min-w-0 rounded border border-bord bg-panel px-1.5 text-[11px] text-ink tabular-nums focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50'
/** The Colors panel's larger fields (37.4): the hex and its space 32 px, rounded as the panel's chips. */
const FIELD_LARGE = FIELD.replace('h-6 ', 'h-8 ').replace(' rounded ', ' rounded-lg ').replace('px-1.5', 'px-2.5')
/** A component's number box in the larger editor: 24 px, a little more room inside. */
const FIELD_NUMBER_LARGE = FIELD.replace(' rounded ', ' rounded-md ').replace('px-1.5', 'px-2')

function NumberBox({
  label,
  value,
  disabled,
  large,
  onCommit,
}: {
  label: string
  value: string
  disabled?: boolean
  large?: boolean
  onCommit: (text: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft !== null) onCommit(draft)
    setDraft(null)
  }
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={label}
      disabled={disabled}
      className={`${large ? FIELD_NUMBER_LARGE : FIELD} w-12`}
      value={draft ?? value}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') setDraft(null)
      }}
    />
  )
}

export interface ColorEditorProps {
  /** Null when the selection's colours differ. */
  color: CreativeColor | null
  /** What is being edited, for assistive technology: "Fill", "Stop 2, at 40%". */
  label: string
  disabled?: boolean
  onPreview?: (color: CreativeColor) => void
  onCommit: (color: CreativeColor) => void
  /** A drag let go without a change, or Escape: put the preview back. */
  onCancel?: () => void
  /** The document's colour management (26.11). */
  manager?: ColorManager
  /** The space a new colour is made in: the document's colour mode's. */
  defaultSpace?: ColorSpace
  /** The project's swatches and libraries, for the picker's nearest match (26.16). */
  swatches?: readonly Swatch[]
  /** The environment places a colour card from the picker (26.16). */
  onInsertCard?: (card: ColorCardRequest) => void
  /**
   * `large`: the Colors panel's (37.4) — the chip, the hex and its space as
   * the v3 frame draws them. The editor inside a gradient stop, an effect or
   * an override keeps the compact size.
   */
  size?: 'regular' | 'large'
}

export function ColorEditor({ color, label, disabled, onPreview, onCommit, onCancel, manager, defaultSpace, swatches, onInsertCard, size = 'regular' }: ColorEditorProps) {
  const large = size === 'large'
  const t = useI18n()
  const pt = paintText(t)
  const id = useId()
  // the picker (26.16): every parameter of this colour, opened from its chip
  const [picking, setPicking] = useState(false)
  const base = color ?? { space: 'srgb' as const, components: [0.5, 0.5, 0.5], alpha: 1 }
  const [view, setView] = useState<ColorSpace>(() => (color && EDIT_SPACES.includes(base.space) ? base.space : (defaultSpace ?? 'srgb')))
  const shown = inSpace(base, view, manager) ?? base
  const space = inSpace(base, view, manager) ? view : base.space
  const scales = scalesFor(space)
  const pending = useRef<CreativeColor | null>(null)
  const [hexDraft, setHexDraft] = useState<string | null>(null)
  const names = pt.color.components[space as keyof typeof pt.color.components] ?? pt.color.components.srgb
  let hex = ''
  try {
    hex = manager && manager.managed(base) ? toHex(manager.convert(base, 'srgb')) : requiresProfile(base.space) ? '' : toHex(base)
  } catch {
    hex = ''
  }

  const withComponent = (k: number, stored: number): CreativeColor => {
    const components = [...shown.components]
    components[k] = stored
    return { space, components, alpha: shown.alpha }
  }
  const preview = (c: CreativeColor) => {
    pending.current = c
    onPreview?.(c)
  }
  const settle = () => {
    const c = pending.current
    pending.current = null
    if (c) onCommit(c)
  }

  const commitHex = () => {
    if (hexDraft === null) return
    const parsed = fromHex(hexDraft)
    setHexDraft(null)
    if (parsed) onCommit({ ...parsed, alpha: base.alpha })
  }

  const approximate = requiresProfile(base.space) && !manager?.managed(base)
  let clipped = false
  try {
    clipped = !approximate && outOfGamut(manager ? manager.convert(base, 'srgb') : convert(base, 'srgb'))
  } catch {
    clipped = false
  }
  // whether it prints as it looks: the document's press, asked (26.11)
  const unprintable = !!color && !!manager && manager.outOfPrint(base) === true

  return (
    <div className={`flex flex-col ${large ? 'gap-2' : 'gap-1.5'}`} role="group" aria-label={label}>
      <div className={`flex items-center ${large ? 'mb-0.5 gap-2' : 'gap-1.5'}`}>
        <button
          type="button"
          aria-label={pt.picker.open(label)}
          title={pt.picker.openHint}
          aria-haspopup="dialog"
          /* never disabled: where the color cannot change, the picker opens
             read-only — its values are still worth reading */
          className={`h-6 w-6 shrink-0 cursor-pointer border border-bord focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${large ? 'rounded-md' : 'rounded'}`}
          style={{ background: color ? (manager ? manager.css(color) : toCss(color)) : 'transparent' }}
          onDoubleClick={() => setPicking(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              setPicking(true)
            }
          }}
        />
        <input
          type="text"
          aria-label={pt.color.hex}
          disabled={disabled || approximate}
          className={`${large ? FIELD_LARGE : FIELD} flex-1 font-mono`}
          value={hexDraft ?? (color ? hex : '')}
          placeholder={color ? undefined : pt.mixed}
          onChange={(e) => setHexDraft(e.currentTarget.value)}
          onBlur={commitHex}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitHex()
            if (e.key === 'Escape') setHexDraft(null)
          }}
        />
        <label htmlFor={`${id}-space`} className="sr-only">
          {pt.color.space}
        </label>
        <select
          id={`${id}-space`}
          disabled={disabled}
          className={`${large ? FIELD_LARGE : FIELD} w-24`}
          value={space}
          onChange={(e) => setView(e.currentTarget.value as ColorSpace)}
        >
          {EDIT_SPACES.map((s) => (
            <option key={s} value={s} disabled={s === 'cmyk' && base.space !== 'cmyk' && !manager?.cmyk}>
              {pt.color.spaces[s as keyof typeof pt.color.spaces]}
            </option>
          ))}
        </select>
      </div>
      {scales.map((sc, k) => {
        const shownValue = (shown.components[k] ?? 0) * sc.factor
        return (
          <div key={`${space}-${k}`} className="grid grid-cols-[4.5rem_1fr_3rem] items-center gap-1.5">
            <span className="truncate text-[10px] text-muted">{names[k]}</span>
            <input
              type="range"
              aria-label={names[k]}
              disabled={disabled || !color}
              min={sc.min}
              max={sc.max}
              step={sc.digits ? 1 / Math.pow(10, sc.digits) : 1}
              value={Math.min(sc.max, Math.max(sc.min, shownValue))}
              className="h-6 w-full accent-accent"
              onChange={(e) => preview(withComponent(k, Number(e.currentTarget.value) / sc.factor))}
              onPointerUp={settle}
              onKeyUp={settle}
              onBlur={() => {
                if (pending.current) settle()
                else onCancel?.()
              }}
            />
            <NumberBox
              large={large}
              label={names[k]}
              disabled={disabled || !color}
              value={color ? round(shownValue, sc.digits) : ''}
              onCommit={(text) => {
                const n = Number(text.replace(',', '.'))
                if (Number.isFinite(n)) onCommit(withComponent(k, Math.min(sc.max, Math.max(sc.min, n)) / sc.factor))
              }}
            />
          </div>
        )
      })}
      <div className="grid grid-cols-[4.5rem_1fr_3rem] items-center gap-1.5">
        <span className="text-[10px] text-muted">{pt.color.alpha}</span>
        <input
          type="range"
          aria-label={pt.color.alpha}
          disabled={disabled || !color}
          min={0}
          max={100}
          step={1}
          value={Math.round(shown.alpha * 100)}
          className="h-6 w-full accent-accent"
          onChange={(e) => preview({ ...shown, space, alpha: Number(e.currentTarget.value) / 100 })}
          onPointerUp={settle}
          onKeyUp={settle}
        />
        <NumberBox
          large={large}
          label={pt.color.alpha}
          disabled={disabled || !color}
          value={color ? String(Math.round(shown.alpha * 100)) : ''}
          onCommit={(text) => {
            const n = Number(text.replace(',', '.').replace('%', ''))
            if (Number.isFinite(n)) onCommit({ ...shown, space, alpha: Math.min(1, Math.max(0, n / 100)) })
          }}
        />
      </div>
      {picking ? (
        <ColorPickerDialog
          color={color}
          label={label}
          manager={manager}
          swatches={swatches}
          disabled={disabled}
          onPreview={onPreview}
          onCommit={onCommit}
          onCancel={onCancel}
          onClose={() => setPicking(false)}
          onInsertCard={onInsertCard}
        />
      ) : null}
      {approximate ? <p className="text-[10px] text-muted">{pt.color.approximate}</p> : null}
      {clipped ? <p className="text-[10px] text-muted">{pt.color.outOfGamut}</p> : null}
      {unprintable ? (
        <p role="status" className="text-[10px] text-ink">
          {pt.color.outOfPrint}
        </p>
      ) : null}
    </div>
  )
}
