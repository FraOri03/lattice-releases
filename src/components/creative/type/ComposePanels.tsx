import { useRef, useState } from 'react'
import { hyphenationQuality } from '@/lib/creative/services/hyphenation'
import type { ParagraphAttributes, Range3 } from '@/lib/creative/services/typeStyles'
import { TypeCheck, TypeNumber, TypeSection, useTypeText } from './TypePanels'

/**
 * How lines are made (29.4), for every environment that sets text: what a
 * justified line may give, and which words may be divided. They are folded
 * under their titles until they are asked for, since most text never needs
 * them — but they are where the rest of the paragraph is, not in a dialog.
 */

type Change = (change: Partial<ParagraphAttributes>) => void

const ROWS = ['wordSpacing', 'letterSpacing', 'glyphScaling'] as const

/** Three numbers kept in order: moving one past another takes the other along. */
function moved(range: Range3, i: number, value: number): Range3 {
  const next = [...range] as [number, number, number]
  next[i] = value
  for (let k = i - 1; k >= 0; k--) next[k] = Math.min(next[k], next[k + 1])
  for (let k = i + 1; k < 3; k++) next[k] = Math.max(next[k], next[k - 1])
  return next
}

export function JustificationSection({ value, mixed, readOnly, onChange }: { value: ParagraphAttributes; mixed: ReadonlySet<string>; readOnly?: boolean; onChange: Change }) {
  const t = useTypeText()
  const c = t.compose
  return (
    <TypeSection title={c.justification}>
      <div className="flex flex-col gap-2">
        {ROWS.map((key) => (
          <div key={key} role="group" aria-label={c[key]} className="flex flex-col gap-1">
            <span className="text-[10px] text-ink">{c[key]}</span>
            <div className="grid grid-cols-3 gap-1.5">
              {([0, 1, 2] as const).map((i) => (
                <TypeNumber
                  key={i}
                  label={[c.least, c.wanted, c.most][i]}
                  value={mixed.has(key) ? null : Math.round(value[key][i] * 1000) / 10}
                  suffix="%"
                  min={key === 'letterSpacing' ? -100 : 10}
                  disabled={readOnly}
                  onCommit={(v) => v !== 'auto' && onChange({ [key]: moved(value[key], i, Math.min(10, v / 100)) })}
                />
              ))}
            </div>
          </div>
        ))}
        <TypeCheck label={c.optical} title={c.opticalHint} checked={value.opticalMargins} mixed={mixed.has('opticalMargins')} disabled={readOnly} onChange={(opticalMargins) => onChange({ opticalMargins })} />
      </div>
      <p className="text-[10px] leading-snug text-muted">{c.justificationHint}</p>
    </TypeSection>
  )
}

export function HyphenationSection({
  value,
  mixed,
  language,
  readOnly,
  onChange,
  words,
  onWords,
  onPatterns,
  hasPatterns = false,
}: {
  value: ParagraphAttributes
  mixed: ReadonlySet<string>
  /** The language of what is selected. */
  language: string
  readOnly?: boolean
  onChange: Change
  /** The words the document divides its own way in that language, and changing them; without, they are not offered. */
  words?: readonly string[]
  onWords?: (words: string[]) => void
  /** Add the language's patterns to the project from a file, or with `null` take them away. `false`: it holds none. */
  onPatterns?: (file: File | null) => Promise<boolean>
  hasPatterns?: boolean
}) {
  const t = useTypeText()
  const c = t.compose
  const m = (k: keyof ParagraphAttributes) => mixed.has(k)
  const input = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState('')
  const [draft, setDraft] = useState<string | null>(null)
  const quality = hyphenationQuality(language)
  const count = (key: 'hyphenMinWord' | 'hyphenMinBefore' | 'hyphenMinAfter' | 'hyphenLimit', least: number) => (
    <TypeNumber label={c[key]} value={m(key) ? null : value[key]} min={least} disabled={readOnly} onCommit={(v) => v !== 'auto' && onChange({ [key]: Math.round(v) })} />
  )
  const commit = () => {
    if (draft === null) return
    onWords?.([...new Set(draft.split(/[\s,;]+/).filter(Boolean))])
    setDraft(null)
  }
  return (
    <TypeSection title={c.hyphenation}>
      <p role="status" className="text-[10px] leading-snug text-muted">
        {c.quality[quality](new Intl.DisplayNames([t.locale], { type: 'language' }).of(language) ?? language)}
      </p>
      <div className="grid grid-cols-2 gap-x-2 gap-y-2.5">
        {count('hyphenMinWord', 2)}
        {count('hyphenLimit', 0)}
        {count('hyphenMinBefore', 1)}
        {count('hyphenMinAfter', 1)}
        <TypeNumber label={c.hyphenZone} value={m('hyphenZone') ? null : value.hyphenZone} min={0} suffix="pt" disabled={readOnly} onCommit={(v) => v !== 'auto' && onChange({ hyphenZone: v })} />
        <div className="flex min-w-0 flex-col justify-end">
          <TypeCheck label={c.capitals} level checked={value.hyphenateCapitals} mixed={m('hyphenateCapitals')} disabled={readOnly} onChange={(hyphenateCapitals) => onChange({ hyphenateCapitals })} />
        </div>
      </div>
      {onWords && (
        <label className="flex flex-col gap-1">
          <span className="text-[10px] text-muted">{c.words}</span>
          <textarea
            rows={2}
            spellCheck={false}
            disabled={readOnly}
            placeholder={c.wordsExample}
            className="w-full resize-y rounded-md border border-bord bg-panel px-2 py-1.5 text-[11px] text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            value={draft ?? (words ?? []).join(' ')}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setDraft(null)
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) commit()
            }}
          />
        </label>
      )}
      {onPatterns && (
        <div className="flex flex-wrap gap-1.5">
          <button type="button" disabled={readOnly} onClick={() => input.current?.click()} className="h-7 cursor-pointer rounded-md border border-bord bg-panel px-2 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-40">
            {c.addPatterns}
          </button>
          {hasPatterns && (
            <button type="button" disabled={readOnly} onClick={() => void onPatterns(null).then(() => setMessage(''))} className="h-7 cursor-pointer rounded-md border border-bord bg-panel px-2 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-40">
              {c.removePatterns}
            </button>
          )}
          <input
            ref={input}
            type="file"
            accept=".tex,.dic,.txt"
            className="hidden"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void onPatterns(file).then((ok) => setMessage(ok ? c.patternsAdded : c.patternsNone))
            }}
          />
          <p className="w-full text-[10px] leading-snug text-muted">{message || c.patternsHint}</p>
        </div>
      )}
    </TypeSection>
  )
}
