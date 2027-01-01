import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { toast } from '@/components/ui/Toaster'
import { useLocale } from '@/lib/i18n'
import { prefersReducedMotion } from '@/lib/theme/animateTheme'
import { applyToPoint } from '@/lib/creative/object/transform'
import type { AgentRole } from '@/lib/creative/modes/flux/agent/show'
import type { AgentCursor } from '@/lib/creative/modes/flux/editor/agent'
import { hostOf } from '@/lib/creative/modes/flux/editor/commands'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { endOf } from '@/lib/creative/modes/flux/model/document'
import { clipMatrix, sizeOf } from '@/lib/creative/modes/flux/model/evaluate'
import { isClip } from '@/lib/creative/modes/flux/model/types'
import { xOf, type Row } from '@/lib/creative/modes/flux/render/layout'
import { Action } from './fluxFields'
import { useFlux, useFluxLive, useFluxText } from './useFlux'
import { filmOn } from './frameGrips'

/**
 * An agent at work, seen (30.15): its cursors on the timeline and on the picture,
 * and what it did with one click to take it back. Nothing of it takes a click
 * meant for the film.
 */

const INK: Record<AgentRole, string> = { cut: '#0b63c4', titles: '#7a35d6', motion: '#b8500f', look: '#b0325a', sound: '#1c7447' }

/** The room a cursor's label takes to its right and under it. */
const LABEL = { width: 130, height: 36 }

interface Spot {
  x: number
  y: number
  /** What is being worked on, outlined. */
  box?: { x: number; y: number; width: number; height: number }
}

function Cursors({ editor, className = '', only, place }: { editor: FluxEditor; className?: string; only?: (c: AgentCursor) => boolean; place: (c: AgentCursor, layer: HTMLElement) => Spot | null }) {
  useFluxLive(editor)
  const text = useFluxText().agent
  const layer = useRef<HTMLDivElement>(null)
  const { playing } = editor.agent
  const list = playing?.cursors.filter((c) => !only || only(c)) ?? []
  // where things are is the page's to say, and is asked once it is laid out
  useLayoutEffect(() => {
    const el = layer.current
    if (!el) return
    list.forEach((c, i) => {
      const [box, hand] = [el.children[i * 2], el.children[i * 2 + 1]] as HTMLElement[]
      const at = place(c, el)
      hand.style.opacity = at ? '1' : '0'
      box.style.opacity = at?.box && !c.there ? '1' : '0'
      if (!at) return
      if (!hand.style.transform) {
        // it comes in from beside its first place, and not from the corner
        const { transition } = hand.style
        hand.style.transition = 'none'
        hand.style.transform = `translate(${at.x + 90}px, ${at.y + 50}px)`
        void hand.offsetWidth
        hand.style.transition = transition
      }
      hand.style.transform = `translate(${at.x}px, ${at.y}px)`
      if (at.box) Object.assign(box.style, { transform: `translate(${at.box.x}px, ${at.box.y}px)`, width: `${at.box.width}px`, height: `${at.box.height}px` })
    })
  })
  if (!playing) return null
  return (
    <div ref={layer} aria-hidden data-testid="flux-agent" className={`pointer-events-none absolute inset-0 z-10 overflow-hidden ${className}`}>
      {list.flatMap((c) => {
        const ms = Math.max(90, c.ms - 40)
        return [
          <span key={`${c.role}.box`} className="absolute top-0 left-0 rounded-sm border-2 opacity-0" style={{ borderColor: INK[c.role], transition: 'opacity 160ms' }} />,
          <span key={c.role} className="absolute top-0 left-0 opacity-0" style={{ transition: `transform ${ms}ms cubic-bezier(.3,.1,.2,1), opacity 160ms` }}>
            <span className="block h-3 w-3 rounded-full rounded-tl-none border-2 border-white shadow" style={{ background: INK[c.role] }} />
            <span className="mt-0.5 ml-2.5 block rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-white shadow" style={{ background: INK[c.role] }}>
              {playing.by} · {text.role[c.role]}
            </span>
          </span>,
        ]
      })}
    </div>
  )
}

/** On the tracks: each cursor at the clip it is on, or at the edge it is past. */
export function TimelineCursors({ editor, rows, scroller, left }: { editor: FluxEditor; rows: readonly Row[]; scroller: RefObject<HTMLElement | null>; left: number }) {
  return (
    <div className="pointer-events-none absolute inset-y-0 right-0" style={{ left }}>
      <Cursors
        editor={editor}
        place={({ clip }, layer) => {
          const row = rows.find((r) => r.track.id === clip.parentId && !r.property)
          if (!row) return null
          const [x, to] = [xOf(editor, clip.domain.start), xOf(editor, endOf(clip))]
          const y = row.y - (scroller.current?.scrollTop ?? 0)
          const within = (n: number, most: number) => Math.min(Math.max(4, n), Math.max(4, most))
          return { x: within(x + Math.min((to - x) / 2, 60), layer.clientWidth - LABEL.width), y: within(y + row.height / 2 - 4, layer.clientHeight - LABEL.height), box: { x, y: y + 1, width: Math.max(3, to - x), height: row.height - 2 } }
        }}
      />
    </div>
  )
}

/** On the picture: the ones whose clip is in the frame shown. */
export function PictureCursors({ editor, canvas }: { editor: FluxEditor; canvas: RefObject<HTMLCanvasElement | null> }) {
  return (
    <Cursors
      editor={editor}
      only={(c) => c.role !== 'sound'}
      place={({ clip }, layer) => {
        const tree = editor.shown?.tree
        const s = editor.sequence?.domain
        const film = filmOn(canvas.current)
        if (!tree || !s || !film || clip.domain.start > editor.frame || endOf(clip) <= editor.frame) return null
        const now = tree.objects[clip.id]
        const size = sizeOf(tree, clip.domain.source, s)
        const m = size && clipMatrix(tree, isClip(now) ? now : clip, editor.frame, s)
        if (!m) return null
        const p = applyToPoint(m, { x: size.width / 2, y: size.height / 2 })
        const on = layer.getBoundingClientRect()
        const k = film.width / s.width
        const inside = (n: number, most: number) => Math.min(Math.max(8, n), most)
        return { x: inside(film.left - on.left + p.x * k, on.width - LABEL.width), y: inside(film.top - on.top + p.y * k, on.height - LABEL.height) }
      }}
    />
  )
}

const KEY = 'lattice:flux-agent'
/** Work this recent is shown when its film is opened: an agent has just made it. */
const FRESH_MS = 3 * 60_000
/** Somebody who has just touched something is not taken elsewhere. */
const IDLE_MS = 4000

/** What this device has been shown, and what it was told to hide. */
function remembered(): { shown?: string; hidden?: string } {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as object
  } catch {
    return {}
  }
}
function remember(what: { shown?: string; hidden?: string }): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...remembered(), ...what }))
  } catch {
    // private mode: it is asked again next time
  }
}

export function FluxAgentStrip({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFlux(editor)
  const text = useFluxText().agent
  const locale = useLocale()
  const [hidden, setHidden] = useState(() => remembered().hidden)
  const { agent } = editor
  const { work, playing } = agent
  const mark = work ? `${editor.documentId}:${work.id}:${work.lastAt}` : null

  useEffect(() => {
    let last = -Infinity
    const touched = () => (last = performance.now())
    const skip = () => {
      touched()
      agent.skip()
    }
    // first of all: what is pressed is done to the film as it is, not as it was being shown
    window.addEventListener('pointerdown', skip, true)
    window.addEventListener('keydown', skip, true)
    window.addEventListener('wheel', touched, { capture: true, passive: true })
    agent.mayShow = () => !prefersReducedMotion() && document.visibilityState === 'visible'
    agent.mayFollow = () => performance.now() - last > IDLE_MS && !hostOf(editor)?.program?.state.playing
    return () => {
      agent.mayShow = () => false
      window.removeEventListener('pointerdown', skip, true)
      window.removeEventListener('keydown', skip, true)
      window.removeEventListener('wheel', touched, true)
      agent.skip()
    }
  }, [agent, editor])

  // a film an agent has just made is seen being made, once
  useEffect(() => {
    if (!mark || !work || remembered().shown === mark) return
    remember({ shown: mark })
    if (!work.undone && !agent.playing && Date.now() - work.lastAt < FRESH_MS && agent.mayShow()) agent.watch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mark])

  if (!work || hidden === mark) return null
  const when = new Date(work.lastAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  return (
    <section aria-label={text.region} className="flex h-9 flex-none items-center gap-1.5 border-b border-bord bg-panel2 px-3 text-[11.5px] text-ink">
      <span className="min-w-0 flex-1 truncate" role="status">
        {work.undone ? text.undone(work.by) : text.did(work.by, work.objects.filter((id) => editor.payload?.tree.objects[id]?.domain.type !== 'track').length, when)}
      </span>
      {playing ? <span className="text-muted">{text.playing}</span> : !work.undone && !prefersReducedMotion() && <Action label={text.watch} onClick={() => agent.watch()} />}
      {!readOnly && <Action label={work.undone ? text.redo : text.undo} onClick={() => agent.swap() === 0 && !work.undone && toast.info(text.nothing)} />}
      <button
        type="button"
        className="icon-btn"
        aria-label={text.hide}
        title={text.hide}
        onClick={() => {
          remember({ hidden: mark! })
          setHidden(mark!)
        }}
      >
        ×
      </button>
    </section>
  )
}
