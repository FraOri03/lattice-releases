import type { AssetDoc } from '@/types/model'
import { keptReasonOf } from '@/lib/convert/ConversionService'
import { useI18n, useLocale } from '@/lib/i18n'
import { importCopy } from '@/lib/i18n/importMessages'

/** What the inspector says of a file: its kind, and why it is kept without opening. Fetched with the first file selected. */
export default function AssetWords({ asset, what }: { asset: AssetDoc; what: 'card' | 'kind' | 'kept' }) {
  const t = useI18n().inspector.card
  const w = importCopy[useLocale()]
  if (what === 'card') return t.assetCardOf(w.kind[asset.kind])
  if (what === 'kind') return w.kind[asset.kind]
  const kept = keptReasonOf(asset)
  return (
    kept && (
      <p className="mt-1.5 rounded-md border border-bord bg-panel2 px-2 py-1.5 text-[11px] leading-relaxed text-muted">
        {w.kept[kept]}
      </p>
    )
  )
}
