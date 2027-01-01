import { useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { useI18n } from '@/lib/i18n'
import { registerTypeCatalogue, typeText, type TypeCatalog } from '@/lib/creative/services/typeMessages'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import {
  OPENTYPE_FEATURES,
  type CharacterAttributes,
  type CharacterStyle,
  type ParagraphAttributes,
  type ParagraphStyle,
} from '@/lib/creative/services/typeStyles'

/**
 * The type panels of the suite (26.8): Character, OpenType, Paragraph, the
 * text styles, Glyphs and Fonts.
 *
 * #152: "Character and Paragraph panels are the shared panels, identical to
 * Folio's." So they know nothing of any environment: they are given values —
 * the attributes of what is selected, with the keys that differ across it —
 * and hand back changes. Trace fills them from its text; Folio (29.4) will
 * from its frames.
 *
 * Every control is labelled, numbers step with the arrow keys (shift for
 * ten), Enter or leaving a field applies it as one step and Escape puts back
 * what it showed; a mixed value says "Mixed", never the first object's.
 *
 * ## As the v4 frame draws them (37.5)
 *
 * The owner's Typography v4 frame makes each section a card — the panel's
 * second fill, a hairline, 8 px corners, its title in small capitals — and
 * every control in it a 28 px box in the panel's own fill with 6 px corners:
 * fields with their name above and their unit inside at the right, buttons
 * with their words muted until they are the one that is on, which then takes
 * the card's fill and ink. OpenType is a card of its own, its features framed
 * toggles two to a row; a quick preview opens the panel.
 */

registerTypeCatalogue()

const FIELD =
  'h-7 w-full min-w-0 rounded-md border border-bord bg-panel px-2 text-[11px] text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'
/** A number with its unit drawn inside the field, at the right, where the frame sets it. */
const FIELD_UNIT = FIELD.replace('px-2', 'pl-2 pr-6')
const SELECT = 'h-7 w-full min-w-0 rounded-md border border-bord bg-panel px-1.5 text-[11px] text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'
const BUTTON =
  'flex h-7 min-w-0 cursor-pointer items-center justify-center rounded-md border border-bord bg-panel px-2 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'
/** A button that is on or off: on, it takes the card's fill and ink. */
const SEGMENT = `${BUTTON} aria-pressed:bg-panel2 aria-pressed:text-ink aria-checked:bg-panel2 aria-checked:text-ink`
/** …whose words may take a second line, the box growing to hold them: the alignments, in Italian. */
const SEGMENT_WRAPS = `${SEGMENT.replace('h-7 ', 'min-h-7 ')} py-1 text-center leading-tight`
/** A style's own actions, beside it: a square of the same box. */
const SQUARE = BUTTON.replace('min-w-0', 'w-7 flex-none').replace('px-2', 'px-0')
/** A special character to insert: the frame's 24 px chip, its width the grid's. */
const CHIP = BUTTON.replace('h-7', 'h-6').replace('px-2', 'px-0')

export function useTypeText(): TypeCatalog {
  return typeText(useI18n())
}

/** A section of the panel: a card, titled (37.5). `tight` for the two the frame spaces 8 px, not 10. */
export function TypeSection({ title, tight = false, children }: { title: string; tight?: boolean; children: ReactNode }) {
  return (
    <section aria-label={title} className={`flex flex-col rounded-lg border border-bord bg-panel2 p-3 ${tight ? 'gap-2' : 'gap-2.5'}`}>
      <h3 className="text-[10px] font-semibold tracking-wide text-muted uppercase">{title}</h3>
      {children}
    </section>
  )
}

/**
 * A setting that is on or off, as the frame draws one (37.5): the box framed
 * with its words, which are ink while it is on. One that cannot change — not
 * in this font, or the panel read only — is drawn at the frame's 40 %.
 */
export function TypeCheck({
  label,
  checked,
  mixed = false,
  disabled,
  title,
  level = false,
  onChange,
}: {
  label: string
  checked: boolean
  mixed?: boolean
  disabled?: boolean
  title?: string
  /** Level with the field beside it: the field's 28 px, not the height its words need. */
  level?: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label
      title={title}
      className={`flex min-w-0 items-center gap-2 rounded-md border border-bord bg-panel px-2.5 text-[11px] leading-snug ${level ? 'h-7' : 'py-2'} ${
        checked && !mixed ? 'text-ink' : 'text-muted'
      } ${disabled ? 'cursor-not-allowed opacity-40' : 'cursor-pointer'}`}
    >
      <input
        type="checkbox"
        className="check"
        checked={checked}
        disabled={disabled}
        ref={(el) => {
          if (el) el.indeterminate = mixed
        }}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="min-w-0">{label}</span>
    </label>
  )
}

/** A number, typed or stepped; `null` shows the mixed state. */
export function TypeNumber({
  label,
  value,
  step = 1,
  min,
  suffix,
  disabled,
  onCommit,
  allowAuto,
  autoLabel,
}: {
  label: string
  value: number | 'auto' | null
  step?: number
  min?: number
  suffix?: string
  disabled?: boolean
  onCommit: (value: number | 'auto') => void
  allowAuto?: boolean
  autoLabel?: string
}) {
  const t = useTypeText()
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const shown = value === null ? '' : value === 'auto' ? (autoLabel ?? t.auto) : String(Math.round(value * 100) / 100)
  const commit = (text: string) => {
    setDraft(null)
    const trimmed = text.trim()
    if (allowAuto && (trimmed === '' || trimmed.toLowerCase() === (autoLabel ?? t.auto).toLowerCase())) return onCommit('auto')
    const n = Number(trimmed.replace(',', '.'))
    if (!Number.isFinite(n)) return
    onCommit(min !== undefined ? Math.max(min, n) : n)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      commit(draft ?? shown)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setDraft(null)
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const base = typeof value === 'number' ? value : 0
      const next = base + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1)
      setDraft(null)
      onCommit(min !== undefined ? Math.max(min, next) : next)
    }
  }
  return (
    // justify-end: a name that wraps — Italian's are longer — lifts itself, not its field
    <label htmlFor={id} className="flex min-w-0 flex-col justify-end gap-1">
      <span className="text-[10px] text-muted">{label}</span>
      <span className="relative flex min-w-0">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          spellCheck={false}
          autoComplete="off"
          disabled={disabled}
          placeholder={value === null ? t.mixed : undefined}
          aria-label={suffix ? `${label} (${suffix})` : label}
          className={`${suffix ? FIELD_UNIT : FIELD} tabular-nums`}
          value={draft ?? shown}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onBlur={() => draft !== null && commit(draft)}
          onKeyDown={onKeyDown}
        />
        {suffix && (
          <span aria-hidden className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[10px] text-muted">
            {suffix}
          </span>
        )}
      </span>
    </label>
  )
}

export function TypeSelect<T extends string | number>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string
  value: T | null
  options: readonly { value: T; label: string }[]
  disabled?: boolean
  onChange: (value: T) => void
}) {
  const t = useTypeText()
  const id = useId()
  return (
    <label htmlFor={id} className="flex min-w-0 flex-col justify-end gap-1">
      <span className="text-[10px] text-muted">{label}</span>
      <select
        id={id}
        className={SELECT}
        disabled={disabled}
        value={value === null ? '' : String(value)}
        onChange={(e) => {
          const o = options.find((x) => String(x.value) === e.target.value)
          if (o) onChange(o.value)
        }}
      >
        {value === null && (
          <option value="" disabled>
            {t.mixed}
          </option>
        )}
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}

export interface FontChoice {
  family: string
  weights: readonly [number, number]
  hasItalic: boolean
  missing?: boolean
}

export type CharacterChange = { [K in keyof CharacterAttributes]?: CharacterAttributes[K] | null }

/* ------------------------------------------------------------------ */
/* Character                                                           */
/* ------------------------------------------------------------------ */

export function CharacterPanel({
  value,
  mixed,
  fonts,
  features,
  readOnly,
  onChange,
  title,
}: {
  value: CharacterAttributes
  mixed: ReadonlySet<string>
  fonts: readonly FontChoice[]
  /** The OpenType features the current face implements. */
  features: ReadonlySet<string>
  readOnly?: boolean
  onChange: (change: CharacterChange) => void
  title?: string
}) {
  const t = useTypeText()
  const m = (k: keyof CharacterAttributes) => mixed.has(k)
  const font = fonts.find((f) => f.family === value.family)
  const weights = [100, 200, 300, 400, 500, 600, 700, 800, 900].filter((w) => !font || (w >= font.weights[0] && w <= font.weights[1]) || w === value.weight)
  const families = useMemo(() => {
    const list = [...fonts]
    if (!list.some((f) => f.family === value.family)) list.unshift({ family: value.family, weights: [value.weight, value.weight], hasItalic: false, missing: true })
    return list
  }, [fonts, value.family, value.weight])
  return (
    <>
      <TypeSection title={title ?? t.character}>
        {/* 37.5: the frame's pairs, row by row — font and weight, italic and kerning, size and leading… */}
        <div className="grid grid-cols-2 gap-x-2 gap-y-2.5">
          <TypeSelect
            label={t.font}
            value={m('family') ? null : value.family}
            disabled={readOnly}
            options={families.map((f) => ({ value: f.family, label: f.missing ? `${f.family} — ${t.missingFonts}` : f.family }))}
            onChange={(family) => onChange({ family })}
          />
          <TypeSelect
            label={t.weight}
            value={m('weight') ? null : value.weight}
            disabled={readOnly}
            options={weights.map((w) => ({ value: w, label: t.weights[w] ?? String(w) }))}
            onChange={(weight) => onChange({ weight })}
          />
          <div className="flex min-w-0 flex-col justify-end gap-1">
            <span className="text-[10px] text-muted" aria-hidden>
              {t.italic}
            </span>
            <button
              type="button"
              className={SEGMENT}
              aria-pressed={m('italic') ? 'mixed' : value.italic}
              disabled={readOnly}
              onClick={() => onChange({ italic: !value.italic })}
            >
              <span className="italic">{t.italic}</span>
            </button>
          </div>
          <TypeSelect
            label={t.kerning}
            value={m('kerning') ? null : value.kerning}
            disabled={readOnly}
            options={(['metrics', 'optical', 'none'] as const).map((k) => ({ value: k, label: t.kernings[k] }))}
            onChange={(kerning) => onChange({ kerning })}
          />
          <TypeNumber label={t.size} value={m('size') ? null : value.size} min={0.5} suffix="pt" disabled={readOnly} onCommit={(v) => v !== 'auto' && onChange({ size: v })} />
          <TypeNumber
            label={t.leading}
            value={m('leading') ? null : value.leading}
            min={0}
            suffix="pt"
            allowAuto
            disabled={readOnly}
            onCommit={(v) => onChange({ leading: v })}
          />
          <TypeNumber label={t.tracking} value={m('tracking') ? null : value.tracking} step={10} suffix="‰" disabled={readOnly} onCommit={(v) => v !== 'auto' && onChange({ tracking: v })} />
          <TypeNumber label={t.baselineShift} value={m('baselineShift') ? null : value.baselineShift} step={0.5} suffix="pt" disabled={readOnly} onCommit={(v) => v !== 'auto' && onChange({ baselineShift: v })} />
          <TypeNumber label={t.scaleX} value={m('scaleX') ? null : Math.round(value.scaleX * 100)} min={1} suffix="%" disabled={readOnly} onCommit={(v) => v !== 'auto' && onChange({ scaleX: v / 100 })} />
          <TypeNumber label={t.scaleY} value={m('scaleY') ? null : Math.round(value.scaleY * 100)} min={1} suffix="%" disabled={readOnly} onCommit={(v) => v !== 'auto' && onChange({ scaleY: v / 100 })} />
          <TypeSelect
            label={t.case}
            value={m('case') ? null : value.case}
            disabled={readOnly}
            options={(['none', 'upper', 'lower', 'title', 'smallCaps', 'allSmallCaps'] as const).map((c) => ({ value: c, label: t.cases[c] }))}
            onChange={(c) => onChange({ case: c })}
          />
          <TypeSelect
            label={t.position}
            value={m('position') ? null : value.position}
            disabled={readOnly}
            options={(['normal', 'superscript', 'subscript'] as const).map((p) => ({ value: p, label: t.positions[p] }))}
            onChange={(position) => onChange({ position })}
          />
          <div className="col-span-2">
            <TypeSelect
              label={t.language}
              value={m('language') ? null : value.language}
              disabled={readOnly}
              options={LANGUAGES.map((l) => ({ value: l.code, label: l.name }))}
              onChange={(language) => onChange({ language })}
            />
          </div>
        </div>
        {(value.case === 'smallCaps' || value.case === 'allSmallCaps') && !features.has('smcp') && <p className="text-[10px] text-muted">{t.synthesised}</p>}
      </TypeSection>
      {/* 37.5: OpenType is a card of its own */}
      <OpenTypeSection value={value} mixed={mixed} features={features} readOnly={readOnly} onChange={onChange} />
    </>
  )
}

/**
 * What the text will look like, at a glance (37.5): the font, set in itself,
 * and the four things that change it most — size, weight, scale, direction.
 * The font is named as the Font field names it, missing ones included; a value
 * that differs across the selection says "Mixed".
 */
export function TypePreview({
  character,
  characterMixed,
  paragraph,
  paragraphMixed,
  fonts,
  sampleStyle,
}: {
  character: CharacterAttributes
  characterMixed: ReadonlySet<string>
  paragraph: ParagraphAttributes
  paragraphMixed: ReadonlySet<string>
  fonts: readonly FontChoice[]
  /** How to draw the sample in the face itself — its registered family — when the environment has it loaded. */
  sampleStyle?: CSSProperties
}) {
  const t = useTypeText()
  const m = (k: string) => characterMixed.has(k)
  const missing = !fonts.some((f) => f.family === character.family)
  const sample = m('family') ? t.mixed : missing ? `${character.family} — ${t.missingFonts}` : character.family
  const sx = Math.round(character.scaleX * 100)
  const sy = Math.round(character.scaleY * 100)
  const facts = [
    m('size') ? t.mixed : `${Math.round(character.size * 100) / 100} pt`,
    m('weight') ? t.mixed : (t.weights[character.weight] ?? String(character.weight)),
    m('scaleX') || m('scaleY') ? t.mixed : sx === sy ? `${sx}%` : `${sx}% × ${sy}%`,
    paragraphMixed.has('direction') ? t.mixed : t.directions[paragraph.direction],
  ]
  return (
    <TypeSection title={t.quickPreview} tight>
      <p className="text-[24px] leading-[30px] break-words text-ink" style={sampleStyle}>
        {sample}
      </p>
      <p className="text-[11px] text-muted">{facts.join(' · ')}</p>
    </TypeSection>
  )
}

/** Languages named in themselves: a person looks for their own language's name. */
const LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'en-GB', name: 'English (UK)' },
  { code: 'it', name: 'Italiano' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'es', name: 'Español' },
  { code: 'pt', name: 'Português' },
  { code: 'nl', name: 'Nederlands' },
  { code: 'tr', name: 'Türkçe' },
  { code: 'ar', name: 'العربية' },
  { code: 'he', name: 'עברית' },
] as const

function OpenTypeSection({
  value,
  mixed,
  features,
  readOnly,
  onChange,
}: {
  value: CharacterAttributes
  mixed: ReadonlySet<string>
  features: ReadonlySet<string>
  readOnly?: boolean
  onChange: (change: CharacterChange) => void
}) {
  const t = useTypeText()
  // on by default in every shaper; everything else off unless asked
  const defaultsOn = new Set(['liga', 'calt', 'kern'])
  const listed = OPENTYPE_FEATURES.filter((tag) => !tag.startsWith('ss') || features.has(tag))
  return (
    <TypeSection title={t.opentype}>
      {/* a feature this font does not implement cannot be turned on: it says so, and is drawn at 40 % */}
      <div className="grid grid-cols-2 gap-x-2 gap-y-2.5">
        {listed.map((tag) => {
          const available = features.has(tag)
          const setting = value.features[tag]
          const on = setting === undefined ? defaultsOn.has(tag) : setting > 0
          const label = tag.startsWith('ss') ? t.stylisticSet(Number(tag.slice(2))) : (t.features[tag] ?? tag)
          return (
            <TypeCheck
              key={tag}
              label={label}
              title={available ? tag : `${tag} — ${t.notInFont}`}
              checked={on}
              mixed={mixed.has('features')}
              disabled={readOnly || !available}
              onChange={(checked) => onChange({ features: { ...value.features, [tag]: checked ? 1 : 0 } })}
            />
          )
        })}
      </div>
    </TypeSection>
  )
}

/* ------------------------------------------------------------------ */
/* Paragraph                                                           */
/* ------------------------------------------------------------------ */

export function ParagraphPanel({
  value,
  mixed,
  readOnly,
  onChange,
}: {
  value: ParagraphAttributes
  mixed: ReadonlySet<string>
  readOnly?: boolean
  onChange: (change: Partial<ParagraphAttributes>) => void
}) {
  const t = useTypeText()
  const m = (k: keyof ParagraphAttributes) => mixed.has(k)
  const align = (a: ParagraphAttributes['align'], place: string) => (
    <button
      key={a}
      type="button"
      role="radio"
      aria-checked={!m('align') && value.align === a}
      className={`${SEGMENT_WRAPS} ${place}`}
      disabled={readOnly}
      onClick={() => onChange({ align: a })}
    >
      {t.aligns[a]}
    </button>
  )
  return (
    <TypeSection title={t.paragraph}>
      {/*
        37.5: the frame's four across, then Justify all lines the width of the
        card. Four across needs ~18 rem in English, so a dock narrower than the
        frame's 352 px — the default 280 is — sets them two by two; Italian's
        longer words take a second line rather than leave their box.
      */}
      <div className="@container">
        <div role="radiogroup" aria-label={t.align} className="grid grid-cols-2 gap-1.5 @min-[18.25rem]:grid-cols-4">
          {(['start', 'center', 'end', 'justify'] as const).map((a) => align(a, ''))}
          {align('justifyAll', 'col-span-full mt-1')}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-x-2 gap-y-2.5">
        <TypeNumber label={t.firstIndent} value={m('firstIndent') ? null : value.firstIndent} suffix="pt" disabled={readOnly} onCommit={(v) => v !== 'auto' && onChange({ firstIndent: v })} />
        <TypeNumber label={t.startIndent} value={m('startIndent') ? null : value.startIndent} suffix="pt" disabled={readOnly} onCommit={(v) => v !== 'auto' && onChange({ startIndent: v })} />
        <TypeNumber label={t.endIndent} value={m('endIndent') ? null : value.endIndent} suffix="pt" disabled={readOnly} onCommit={(v) => v !== 'auto' && onChange({ endIndent: v })} />
        <TypeNumber label={t.spaceBefore} value={m('spaceBefore') ? null : value.spaceBefore} min={0} suffix="pt" disabled={readOnly} onCommit={(v) => v !== 'auto' && onChange({ spaceBefore: v })} />
        <TypeNumber label={t.spaceAfter} value={m('spaceAfter') ? null : value.spaceAfter} min={0} suffix="pt" disabled={readOnly} onCommit={(v) => v !== 'auto' && onChange({ spaceAfter: v })} />
        <TypeSelect
          label={t.direction}
          value={m('direction') ? null : value.direction}
          disabled={readOnly}
          options={(['ltr', 'rtl'] as const).map((d) => ({ value: d, label: t.directions[d] }))}
          onChange={(direction) => onChange({ direction })}
        />
        <TypeSelect
          label={t.composer}
          value={m('composer') ? null : value.composer}
          disabled={readOnly}
          options={(['single', 'paragraph'] as const).map((c) => ({ value: c, label: t.composers[c] }))}
          onChange={(composer) => onChange({ composer })}
        />
        {/* the frame's toggle, its bottom on the Composer field's */}
        <div className="flex min-w-0 flex-col justify-end">
          <TypeCheck label={t.hyphenate} level checked={value.hyphenate} mixed={m('hyphenate')} disabled={readOnly} onChange={(hyphenate) => onChange({ hyphenate })} />
        </div>
      </div>
      <p className="text-[10px] leading-snug text-muted">{t.composerHint}</p>
    </TypeSection>
  )
}

/* ------------------------------------------------------------------ */
/* Styles                                                              */
/* ------------------------------------------------------------------ */

export function TypeStylesSection({
  paragraphStyles,
  characterStyles,
  currentParagraph,
  currentCharacter,
  readOnly,
  onApply,
  onCreate,
  onRedefine,
  onDelete,
}: {
  paragraphStyles: readonly ParagraphStyle[]
  characterStyles: readonly CharacterStyle[]
  /** The style of what is selected: an id, null for none, undefined when mixed. */
  currentParagraph: string | null | undefined
  currentCharacter: string | null | undefined
  readOnly?: boolean
  onApply: (kind: 'paragraph' | 'character', id: string | null) => void
  onCreate: (kind: 'paragraph' | 'character') => void
  onRedefine: (kind: 'paragraph' | 'character', id: string) => void
  onDelete: (kind: 'paragraph' | 'character', id: string) => void
}) {
  const t = useTypeText()
  const list = (kind: 'paragraph' | 'character', styles: readonly { id: string; name: string }[], current: string | null | undefined) => (
    <div className="flex flex-col gap-1">
      <h4 className="text-[10px] text-muted">{kind === 'paragraph' ? t.paragraphStyles : t.characterStyles}</h4>
      <ul aria-label={kind === 'paragraph' ? t.paragraphStyles : t.characterStyles} className="flex flex-col gap-1">
        {[{ id: null as string | null, name: t.noStyle }, ...styles].map((s) => {
          const selected = current === s.id
          return (
            <li key={s.id ?? '∅'} className="flex items-center gap-1">
              {/* the style in use as the frame draws it: the card's fill, ticked, in ink */}
              <button
                type="button"
                aria-pressed={selected}
                disabled={readOnly}
                onClick={() => onApply(kind, s.id)}
                className={`flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md border border-bord px-2 text-left text-[11px] focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${selected ? 'bg-panel2 text-ink' : 'bg-panel text-muted hover:text-ink'}`}
              >
                <span aria-hidden className="w-2.5 flex-none">
                  {selected && <CreativeIcon id="ui.check" size={10} />}
                </span>
                <span className="truncate">{s.name}</span>
              </button>
              {s.id && !readOnly && (
                <>
                  <button type="button" className={SQUARE} title={t.redefine} aria-label={`${t.redefine}: ${s.name}`} onClick={() => onRedefine(kind, s.id!)}>
                    <CreativeIcon id="ui.reset" size={12} />
                  </button>
                  <button type="button" className={SQUARE} title={t.deleteStyle} aria-label={`${t.deleteStyle}: ${s.name}`} onClick={() => onDelete(kind, s.id!)}>
                    <CreativeIcon id="ui.close" size={12} />
                  </button>
                </>
              )}
            </li>
          )
        })}
      </ul>
      <button type="button" className={`${BUTTON} w-full`} disabled={readOnly} onClick={() => onCreate(kind)}>
        {t.newStyle}
      </button>
    </div>
  )
  return (
    <TypeSection title={t.styles}>
      {list('paragraph', paragraphStyles, currentParagraph)}
      {list('character', characterStyles, currentCharacter)}
    </TypeSection>
  )
}

/* ------------------------------------------------------------------ */
/* Glyphs                                                              */
/* ------------------------------------------------------------------ */

const SPECIALS: readonly { key: keyof TypeCatalog['specials']; ch: string }[] = [
  { key: 'emDash', ch: '—' },
  { key: 'enDash', ch: '–' },
  { key: 'ellipsis', ch: '…' },
  { key: 'nbsp', ch: ' ' },
  { key: 'softHyphen', ch: '­' },
  { key: 'bullet', ch: '•' },
  { key: 'copyright', ch: '©' },
  { key: 'registered', ch: '®' },
  { key: 'trademark', ch: '™' },
  { key: 'section', ch: '§' },
  { key: 'pilcrow', ch: '¶' },
  { key: 'degree', ch: '°' },
]

const CELL = 30
const COLUMNS = 8

/**
 * The glyphs of the current font, to insert by clicking — and the special
 * characters every editor keeps at hand. The grid is virtualised: a face has
 * thousands of glyphs. `cssFamily` is the face registered with the page, so
 * the cells show the font's own drawings.
 */
export function GlyphsSection({
  codePoints,
  cssFamily,
  disabled,
  onInsert,
}: {
  codePoints: readonly number[]
  cssFamily: string | null
  disabled?: boolean
  onInsert: (text: string) => void
}) {
  const t = useTypeText()
  const [query, setQuery] = useState('')
  const [top, setTop] = useState(0)
  const scroller = useRef<HTMLDivElement | null>(null)
  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return codePoints.filter((cp) => cp > 32 && (cp < 0x7f || cp > 0x9f))
    const hex = q.replace(/^u\+/, '')
    return codePoints.filter((cp) => String.fromCodePoint(cp).toLowerCase() === q || cp.toString(16) === hex || cp.toString(16).startsWith(hex))
  }, [codePoints, query])
  const rows = Math.ceil(list.length / COLUMNS)
  const height = 6 * CELL
  const first = Math.max(0, Math.floor(top / CELL) - 2)
  const last = Math.min(rows, Math.ceil((top + height) / CELL) + 2)
  const hexOf = (cp: number) => `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`
  return (
    <TypeSection title={t.glyphs}>
      {/*
        37.5: the frame's 24 px chips in one row. Twelve at 24 px need 321 px
        and the frame's card has 298, so a chip gives up to 2 px of its width
        before the row breaks — at the dock's 280 px, nine and three.
      */}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(22px,1fr))] gap-[3px]" role="group" aria-label={t.special}>
        {SPECIALS.map((s) => (
          <button key={s.key} type="button" className={CHIP} disabled={disabled} title={t.specials[s.key]} aria-label={t.insert(t.specials[s.key])} onClick={() => onInsert(s.ch)}>
            {s.key === 'nbsp' ? '⍽' : s.key === 'softHyphen' ? '¬' : s.ch}
          </button>
        ))}
      </div>
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.glyphSearch} aria-label={t.glyphSearch} className={FIELD} />
      <div
        ref={scroller}
        // with nothing to press in it — no text being edited — the grid is still scrolled from the keyboard
        tabIndex={disabled ? 0 : undefined}
        role="group"
        aria-label={t.glyphs}
        className="relative overflow-y-auto rounded-md border border-bord bg-panel focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        style={{ height }}
        onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      >
        <div role="grid" aria-label={t.glyphs} aria-rowcount={rows} className="relative" style={{ height: rows * CELL }}>
          {Array.from({ length: Math.max(0, last - first) }, (_, i) => first + i).map((r) => (
            // 37.5: the eight columns share the box's width, as the frame's grid fills its card
            <div key={r} role="row" aria-rowindex={r + 1} className="absolute inset-x-0 flex" style={{ top: r * CELL }}>
              {list.slice(r * COLUMNS, r * COLUMNS + COLUMNS).map((cp) => {
                const ch = String.fromCodePoint(cp)
                return (
                  <button
                    key={cp}
                    type="button"
                    role="gridcell"
                    disabled={disabled}
                    title={hexOf(cp)}
                    aria-label={t.insert(`${ch} ${hexOf(cp)}`)}
                    onClick={() => onInsert(ch)}
                    className="flex cursor-pointer items-center justify-center text-[16px] text-ink hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                    style={{ width: `${100 / COLUMNS}%`, height: CELL, fontFamily: cssFamily ?? undefined }}
                  >
                    {ch}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </TypeSection>
  )
}

/* ------------------------------------------------------------------ */
/* Fonts                                                               */
/* ------------------------------------------------------------------ */

export function FontsSection({
  missing,
  families,
  readOnly,
  message,
  onReplace,
  onAdd,
}: {
  missing: readonly { family: string; count: number }[]
  families: readonly string[]
  readOnly?: boolean
  message?: string | null
  onReplace: (from: string, to: string) => void
  onAdd: (file: File) => void
}) {
  const t = useTypeText()
  const input = useRef<HTMLInputElement | null>(null)
  return (
    <TypeSection title={t.fonts} tight>
      {missing.length > 0 && (
        <div role="group" aria-label={t.missingFonts} className="flex flex-col gap-1.5 rounded-md border border-red-500/60 bg-panel p-2">
          <p className="text-[11px] font-medium text-ink">{t.missingFonts}</p>
          <p className="text-[10px] leading-snug text-muted">{t.missingHint}</p>
          {missing.map((f) => (
            <MissingFontRow key={f.family} family={f.family} families={families} readOnly={readOnly} onReplace={onReplace} />
          ))}
        </div>
      )}
      <button type="button" className={`${BUTTON} w-full`} disabled={readOnly} onClick={() => input.current?.click()} title={t.addFontHint}>
        {t.addFont}
      </button>
      <input
        ref={input}
        type="file"
        accept=".ttf,.otf,font/ttf,font/otf"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) onAdd(file)
          e.target.value = ''
        }}
      />
      {message && (
        <p role="status" className="text-[10px] text-muted">
          {message}
        </p>
      )}
    </TypeSection>
  )
}

function MissingFontRow({ family, families, readOnly, onReplace }: { family: string; families: readonly string[]; readOnly?: boolean; onReplace: (from: string, to: string) => void }) {
  const t = useTypeText()
  const [to, setTo] = useState(families[0] ?? '')
  const id = useId()
  return (
    <div className="flex items-end gap-1">
      <label htmlFor={id} className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-[11px] text-ink">{family}</span>
        <select id={id} className={SELECT} value={to} disabled={readOnly} aria-label={`${t.replaceWith}: ${family}`} onChange={(e) => setTo(e.target.value)}>
          {families.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className={`${BUTTON} flex-none`} disabled={readOnly || !to} onClick={() => onReplace(family, to)}>
        {t.replace}
      </button>
    </div>
  )
}
