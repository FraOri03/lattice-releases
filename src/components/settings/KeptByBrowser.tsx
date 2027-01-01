import { useEffect, useState } from 'react'
import { askBrowserToKeep, keptByBrowser, type Kept } from '@/lib/storage/keepData'
import { useLocale } from '@/lib/i18n'
import { vaultSafetyCopy } from '@/lib/i18n/vaultSafetyMessages'

/** Settings → Storage: did the browser agree to keep this vault? (40.9) */
export default function KeptByBrowser() {
  const t = vaultSafetyCopy[useLocale()]
  const [kept, setKept] = useState<Kept | null>(null)
  useEffect(() => {
    void keptByBrowser().then(setKept)
  }, [])
  if (!kept) return null
  return (
    <div className="mt-2 border-t border-line pt-2 text-[12px]">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1">{t.keptLabel}</span>
        <span className="text-muted" role="status">
          {t[kept]}
        </span>
        {kept === 'not-kept' && (
          <button className="btn" onClick={() => void askBrowserToKeep().then(setKept)}>
            {t.ask}
          </button>
        )}
      </div>
      <p className="mt-1 text-[11px] text-muted">{t.keptWhy}</p>
    </div>
  )
}
