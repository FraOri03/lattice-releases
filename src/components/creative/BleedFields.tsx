import { useId, useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { BLEED_PRESETS_MM, bleedFromMm, isUniform, presetOf, setBleedSide, type Bleed } from '@/lib/creative/services/bleed'
import { trimNumber } from '@/lib/creative/services/measure'

/**
 * The bleed's four margins — "pagina al vivo" — one control for every
 * environment (Trace's document setup and artboards, Forge's image, Folio's
 * pages when they come): the amounts a print shop asks for as presets, the
 * four sides linked by default (a bleed is nearly always the same all round)
 * and unlinked with one click, in millimetres, the unit bleed is spoken in.
 *
 * It takes and gives the bleed in the environment's document units, with the
 * units per millimetre to convert by, so it never needs to know whose
 * document it is.
 */

const FIELD =
  'h-7 w-full min-w-0 rounded-md border border-bord bg-panel px-1.5 text-[11px] text-ink tabular-nums focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50'

export function BleedFields({
  value,
  unitsPerMm,
  onChange,
  disabled,
  label,
}: {
  value: Bleed
  unitsPerMm: number
  onChange: (bleed: Bleed) => void
  disabled?: boolean
  /** The legend; the shared word when absent. */
  label?: string
}) {
  const t = useI18n().creative.bleed
  const id = useId()
  const [linked, setLinked] = useState(() => isUniform(value))
  const [drafts, setDrafts] = useState<Record<number, string>>({})
  const preset = presetOf(value, unitsPerMm)
  const mm = (v: number) => trimNumber(v / unitsPerMm, 2)
  const commit = (side: 0 | 1 | 2 | 3) => {
    const raw = drafts[side]
    if (raw === undefined) return
    setDrafts((d) => {
      const { [side]: _, ...rest } = d
      return rest
    })
    const n = Number(raw.replace(',', '.').replace(/mm$/i, '').trim())
    if (!Number.isFinite(n) || n < 0) return
    onChange(setBleedSide(value, side, n * unitsPerMm, linked))
  }
  const sides = linked ? ([0] as const) : ([0, 1, 2, 3] as const)
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={`${id}-hint`}>
      <legend className="flex items-center gap-1 text-[10px] text-muted">
        <CreativeIcon id="ui.bleed" size={11} />
        {label ?? t.title}
      </legend>
      <div className="flex items-center gap-1">
        <select
          aria-label={t.presets}
          disabled={disabled}
          className={`${FIELD} flex-1`}
          value={preset ?? 'custom'}
          onChange={(e) => {
            const p = BLEED_PRESETS_MM.find((x) => x.id === e.currentTarget.value)
            if (!p) return
            setLinked(true)
            onChange(bleedFromMm(p.mm, unitsPerMm))
          }}
        >
          {BLEED_PRESETS_MM.map((p) => (
            <option key={p.id} value={p.id}>
              {t.preset[p.id as keyof typeof t.preset]}
            </option>
          ))}
          {preset === null && <option value="custom">{t.custom}</option>}
        </select>
        <button
          type="button"
          aria-pressed={linked}
          disabled={disabled}
          title={linked ? t.unlink : t.link}
          aria-label={linked ? t.unlink : t.link}
          onClick={() => {
            if (linked) setLinked(false)
            else {
              setLinked(true)
              onChange(setBleedSide(value, 0, value[0], true))
            }
          }}
          className={`flex h-7 w-7 flex-none cursor-pointer items-center justify-center rounded-md border focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50 ${linked ? 'border-accent text-accent' : 'border-bord text-muted hover:text-ink'}`}
        >
          <CreativeIcon id="ui.links" size={12} />
        </button>
      </div>
      <div className={`grid gap-1 ${linked ? 'grid-cols-1' : 'grid-cols-4'}`}>
        {sides.map((side) => (
          <label key={side} className="flex min-w-0 flex-col gap-0.5">
            <span className="text-[9px] text-muted">{linked ? t.allSides : t.sides[side]}</span>
            <span className="flex items-center gap-1">
              <input
                type="text"
                inputMode="decimal"
                disabled={disabled}
                aria-label={linked ? `${label ?? t.title} — ${t.allSides}` : `${label ?? t.title} — ${t.sides[side]}`}
                className={FIELD}
                value={drafts[side] ?? mm(value[side])}
                onChange={(e) => {
                  const v = e.currentTarget.value
                  setDrafts((d) => ({ ...d, [side]: v }))
                }}
                onBlur={() => commit(side)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commit(side)
                  if (e.key === 'Escape')
                    setDrafts((d) => {
                      const { [side]: _, ...rest } = d
                      return rest
                    })
                }}
              />
              <span aria-hidden className="text-[10px] text-muted">
                mm
              </span>
            </span>
          </label>
        ))}
      </div>
      <p id={`${id}-hint`} className="text-[10px] leading-snug text-muted">
        {t.hint}
      </p>
    </fieldset>
  )
}
