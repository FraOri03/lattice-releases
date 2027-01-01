import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocale } from '@/lib/i18n'
import { agentCopy } from '@/lib/i18n/pitchAgentMessages'
import { ROLES, planShow, type AgentRole, type Beat, type Veil } from '@/lib/pitch/agentShow'
import type { PitchBody } from '@/lib/pitch/model'

/**
 * An agent's change coming in on the slide in view, with its cursors (44.6).
 *
 * Nothing here is in the way: the layer takes no clicks, and the first key or
 * click anywhere ends the show with everything in its place. The deck underneath
 * is already the new one, so what a person does meanwhile lands on it.
 */

const COLOURS: Record<AgentRole, string> = { words: '#0b63c4', numbers: '#7a35d6', pictures: '#b0325a', layout: '#1c7447' }
/** After the last element, before the cursors go. */
const REST_MS = 700

export interface AgentShowProps {
  by: string
  before: PitchBody
  after: PitchBody
  sceneId: string
  scale: number
  onVeil: (veil: Veil | null) => void
  /** `skipped` when a person ended it */
  onDone: (skipped: boolean) => void
}

export default function AgentShow({ by, before, after, sceneId, scale, onVeil, onDone }: AgentShowProps) {
  const c = agentCopy[useLocale()]
  // the change as it was when the show began: an edit made during it does not start it again
  const beats = useMemo(() => planShow(before, after, sceneId), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [seen, setSeen] = useState(0)
  const calls = useRef({ onVeil, onDone })
  calls.current = { onVeil, onDone }

  useEffect(() => {
    let over = false
    const end = (skipped: boolean) => {
      if (over) return
      over = true
      calls.current.onVeil(null)
      calls.current.onDone(skipped)
    }
    const skip = () => end(true)
    const veilAfter = (n: number): Veil => new Map(beats.slice(n).map((b) => [b.id, b.was]))
    calls.current.onVeil(veilAfter(0))
    const timers = beats.map((b, i) =>
      window.setTimeout(() => {
        if (over) return
        setSeen(i + 1)
        calls.current.onVeil(veilAfter(i + 1))
      }, b.at),
    )
    timers.push(window.setTimeout(() => end(false), (beats.at(-1)?.at ?? 0) + REST_MS))
    window.addEventListener('keydown', skip, true)
    window.addEventListener('pointerdown', skip, true)
    return () => {
      over = true
      timers.forEach((t) => window.clearTimeout(t))
      window.removeEventListener('keydown', skip, true)
      window.removeEventListener('pointerdown', skip, true)
      calls.current.onVeil(null)
    }
  }, [beats])

  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" aria-hidden data-testid="agent-show">
      {ROLES.filter((r) => beats.some((b) => b.role === r)).map((role) => {
        const mine = beats.filter((b) => b.role === role)
        const done = beats.slice(0, seen).filter((b) => b.role === role).length
        // on its way to the next one, or resting on the last
        const to: Beat = mine[Math.min(done, mine.length - 1)]
        const since = done ? mine[done - 1].at : 0
        return <Cursor key={role} label={`${by} · ${c.role[role]}`} colour={COLOURS[role]} x={to.x * scale} y={to.y * scale} ms={Math.max(120, to.at - since)} />
      })}
    </div>
  )
}

function Cursor({ label, colour, x, y, ms }: { label: string; colour: string; x: number; y: number; ms: number }) {
  // the first one comes in from the corner of the slide
  const [here, setHere] = useState({ x: 0, y: 0 })
  useEffect(() => {
    const id = window.setTimeout(() => setHere({ x, y }), 20)
    return () => window.clearTimeout(id)
  }, [x, y])
  return (
    <div className="absolute top-0 left-0" style={{ transform: `translate(${here.x}px, ${here.y}px)`, transition: `transform ${ms - 20}ms cubic-bezier(.3,.1,.2,1)` }}>
      <span className="block h-3 w-3 rounded-full rounded-tl-none border-2 border-white shadow" style={{ background: colour }} />
      <span className="mt-0.5 ml-2.5 block rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-white shadow" style={{ background: colour }}>{label}</span>
    </div>
  )
}
