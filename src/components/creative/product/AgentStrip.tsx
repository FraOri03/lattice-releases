import { useState } from 'react'
import { toast } from '@/components/ui/Toaster'
import { useLocale } from '@/lib/i18n'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { LiveProduct } from '@/lib/product3d/live'
import type { AgentWork } from '@/lib/creative/services/agentRecords'
import { FOCUS } from './kit'
import { useProductWords } from './words'

const KEY = 'lattice:product-agent'
const lastHidden = (): string | null => {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

/** What an agent did to this product, and taking it back (28.18). Until it is put away, on this device. */
export function AgentStrip({ live, work, readOnly }: { live: LiveProduct; work: AgentWork | null; readOnly: boolean }) {
  const w = useProductWords().agent
  const locale = useLocale()
  const [hidden, setHidden] = useState(lastHidden)
  const mark = work && `${live.id}:${work.id}:${work.lastAt}`
  if (!work || hidden === mark) return null
  // what it made whole has nothing to go back to
  const made = work.objects.includes('version')
  const when = new Date(work.lastAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  const button = `flex-none cursor-pointer rounded-md px-2 py-1 text-ink hover:bg-panel2 ${FOCUS}`
  return (
    <section aria-label={w.region} className="flex h-9 flex-none items-center gap-2 border-b border-bord bg-panel px-3 text-[12px] text-ink">
      <CreativeIcon id="product.mockup" size={14} className="flex-none text-accent" />
      <span role="status" className="min-w-0 flex-1 truncate">
        {work.undone ? w.undone(work.by) : made ? w.made(work.by, when) : w.did(work.by, when)}
      </span>
      {!readOnly && !made && (
        <button type="button" className={button} onClick={() => live.swapAgent() === 0 && toast.info(w.nothing)}>
          {work.undone ? w.redo : w.undo}
        </button>
      )}
      <button
        type="button"
        className={button}
        onClick={() => {
          setHidden(mark)
          try {
            localStorage.setItem(KEY, mark!)
          } catch {
            // private mode: it is said again next time
          }
        }}
      >
        {w.hide}
      </button>
    </section>
  )
}
