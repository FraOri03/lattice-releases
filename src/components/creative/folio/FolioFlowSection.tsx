import type { ParagraphAttributes, ParagraphStart } from '@/lib/creative/services/typeStyles'
import { TypeCheck, TypeNumber, TypeSection, TypeSelect } from '../type/TypePanels'
import { useFolioText } from './useFolioText'

/** How a paragraph goes through columns and frames (29.5): how many it is set in, where it may begin, and what of it stays together. */
export function FlowSection({ value, mixed, readOnly, onChange }: { value: ParagraphAttributes; mixed: ReadonlySet<string>; readOnly?: boolean; onChange: (change: Partial<ParagraphAttributes>) => void }) {
  const t = useFolioText().flow
  const own = [2, 3, 4, 5, 6]
  if (value.across > 6) own.push(value.across)
  const lines = (key: 'orphans' | 'widows') => <TypeNumber label={t[key]} value={mixed.has(key) ? null : value[key]} min={1} disabled={readOnly} onCommit={(v) => v !== 'auto' && onChange({ [key]: Math.round(v) })} />
  const check = (key: 'keepWithNext' | 'keepTogether') => <TypeCheck label={t[key]} checked={value[key]} mixed={mixed.has(key)} disabled={readOnly} onChange={(on) => onChange({ [key]: on })} />
  return (
    <TypeSection title={t.title}>
      <TypeSelect label={t.across} disabled={readOnly} value={mixed.has('across') ? null : value.across} options={[...[0, 1].map((n) => ({ value: n, label: t.acrosses[n] })), ...own.map((n) => ({ value: n, label: t.acrossOf(n) }))]} onChange={(across) => onChange({ across })} />
      {value.across > 0 && <p className="text-[10px] leading-snug text-muted">{t.acrossHint}</p>}
      <TypeSelect label={t.startsIn} disabled={readOnly} value={mixed.has('startsIn') ? null : value.startsIn} options={(Object.keys(t.starts) as ParagraphStart[]).map((v) => ({ value: v, label: t.starts[v] }))} onChange={(startsIn) => onChange({ startsIn })} />
      <div className="grid grid-cols-2 gap-x-2 gap-y-2.5">
        {lines('orphans')}
        {lines('widows')}
      </div>
      {check('keepWithNext')}
      {check('keepTogether')}
    </TypeSection>
  )
}
