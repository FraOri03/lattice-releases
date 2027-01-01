import { useLocale } from '@/lib/i18n'
import { optimizeCardCopy } from '@/lib/i18n/pitchOptimizeCardMessages'
import { localEndpointConfigured } from '@/lib/ai/localSettings'

/** "Lighter HTML slides" (43.16, frame 609:118263): the way into the optimizer, from export and from AI mode. */
export function OptimizeCard({ onOpen, className = '' }: { onOpen: () => void; className?: string }) {
  const tx = optimizeCardCopy[useLocale()]
  return (
    <div className={`rounded-xl border border-bord bg-panel p-4 ${className}`}>
      <p className="text-[10.5px] font-semibold tracking-[0.06em] text-pitch">{tx.cardEyebrow}</p>
      <p className="mt-2 text-[15px] font-semibold">{tx.cardTitle}</p>
      <p className="mt-2 text-[12px] text-muted">{localEndpointConfigured() ? tx.cardBody : tx.cardBodyBrowser}</p>
      <button className="btn mt-3 w-full justify-center" onClick={onOpen}>{tx.cardOpen}</button>
    </div>
  )
}
