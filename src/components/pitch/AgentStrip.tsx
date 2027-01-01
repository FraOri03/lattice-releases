import { useState } from 'react'
import { useLocale } from '@/lib/i18n'
import { agentCopy } from '@/lib/i18n/pitchAgentMessages'
import type { AgentSession } from '@/lib/pitch/agentSession'
import { toast } from '@/components/ui/Toaster'

/**
 * What an agent changed in this deck, with one click to take it back (44.5).
 *
 * Its writes go in at once, so the way back has to be where the change is seen
 * and not in a history somebody has to know about. Hidden, it stays hidden on
 * this device until the agent writes again.
 */

const KEY = 'lattice:pitch-agent-seen'
const markOf = (deckId: string, s: AgentSession) => `${deckId}:${s.id}:${s.lastAt}`

function hiddenMark(): string {
  try {
    return localStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

export interface AgentStripProps {
  deckId: string
  session: AgentSession
  /** the slides of the deck as it is now */
  slideIds: readonly string[]
  /** null when this person may not change the deck, or is offline */
  onSwap: (() => number) | null
  onShow: (slideId: string) => void
  /** show the change coming in again, slide by slide (44.6); null when it came before this deck was opened */
  onWatch: (() => void) | null
  playing: boolean
}

export default function AgentStrip({ deckId, session, slideIds, onSwap, onShow, onWatch, playing }: AgentStripProps) {
  const locale = useLocale()
  const c = agentCopy[locale]
  const mark = markOf(deckId, session)
  const [hidden, setHidden] = useState(hiddenMark)
  if (hidden === mark) return null
  const there = session.slides.find((id) => slideIds.includes(id))
  const when = new Date(session.lastAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  return (
    <section aria-label={c.region} className="mx-4 mt-1 flex flex-none items-center gap-2 rounded-lg border border-bord bg-panel2 px-3 py-1.5 text-[11.5px]">
      <span className="min-w-0 flex-1 truncate" role="status">{session.undone ? c.undone(session.by) : c.did(session.by, session.slides.length, when)}</span>
      {playing ? (
        <span className="text-muted">{c.playing}</span>
      ) : (
        there && !session.undone && <button className="btn !py-0.5" onClick={onWatch ?? (() => onShow(there))}>{onWatch ? c.watch : c.go}</button>
      )}
      {onSwap && (
        <button className="btn !py-0.5" onClick={() => onSwap() === 0 && !session.undone && toast.info(c.nothing)}>
          {session.undone ? c.redo : c.undo}
        </button>
      )}
      <button
        className="icon-btn"
        aria-label={c.close}
        title={c.close}
        onClick={() => {
          try {
            localStorage.setItem(KEY, mark)
          } catch {
            // private mode: hidden for this visit
          }
          setHidden(mark)
        }}
      >
        ×
      </button>
    </section>
  )
}
