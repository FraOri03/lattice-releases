import { useMemo, useRef, useState, type PointerEvent } from 'react'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { grade, gradeOf, setValues } from '@/lib/creative/modes/flux/editor/motion'
import { bend } from '@/lib/creative/modes/flux/model/curve'
import { valueOf, type Effect } from '@/lib/creative/modes/flux/model/look'
import { settled } from '@/lib/creative/modes/flux/model/properties'
import { isClip } from '@/lib/creative/modes/flux/model/types'
import { FOCUS, Glyph } from './fluxFields'
import { KeyButtons, useProperty } from './fluxKeys'
import { useFluxLive, useFluxText } from './useFlux'

const CHANNELS = { m: 'var(--ink)', r: '#ef5a5a', g: '#3fb36b', b: '#5a8cf5' } as const
type Channel = keyof typeof CHANNELS
const AT = [0, 1, 2, 3, 4] as const
const straight = AT.map((i) => i * 25)
const SIDE = 100

/** The curves of a clip: five points to a colour, dragged up and down, with keys like any other number. */
export function CurveEditor({ editor, id, effect, off, tall }: { editor: FluxEditor; id: string; effect?: Effect; off: boolean; /** As tall as its panel, rather than as wide. */ tall?: boolean }) {
  useFluxLive(editor)
  const text = useFluxText()
  const w = text.colour
  const [channel, setChannel] = useState<Channel>('m')
  const held = useRef<number | null>(null)
  const c = editor.shown?.tree.objects[id]
  const fx = effect ?? gradeOf(editor, id, 'curves')
  const now = isClip(c) && fx ? settled(c.domain, editor.frame - c.domain.start).effects?.find((x) => x.id === fx.id) : undefined
  const pointsOf = (k: Channel) => (now ? AT.map((i) => valueOf(now, `${k}${i}`)) : straight)
  const points = pointsOf(channel)
  const set = (values: Readonly<Record<string, number>>) => {
    if (fx) setValues(editor, 'effect', Object.fromEntries(Object.entries(values).map(([k, v]) => [`fx.${fx.id}.${k}`, v])), [id])
    else grade(editor, id, 'curves', values)
  }
  const put = (i: number, v: number) => set({ [`${channel}${i}`]: Math.round(Math.min(100, Math.max(0, v)) * 2) / 2 })
  const drag = (e: PointerEvent<SVGSVGElement>) => {
    const b = e.currentTarget.getBoundingClientRect()
    held.current ??= Math.min(4, Math.max(0, Math.round(((e.clientX - b.left) / b.width) * 4)))
    put(held.current, (1 - (e.clientY - b.top) / b.height) * 100)
  }
  const name = (k: Channel) => (k === 'm' ? 'Master' : text.effects.params[{ r: 'red', g: 'green', b: 'blue' }[k]])
  const keyed = fx && `fx.${fx.id}.${channel}`
  return (
    <section aria-label={text.effects.kinds.curves} className={`flex min-w-56 flex-none flex-col gap-2 ${tall ? 'h-full min-h-48' : ''}`}>
      <header className="flex items-center gap-1">
        <div role="radiogroup" aria-label={w.channel} className="flex flex-1 gap-0.5">
          {(Object.keys(CHANNELS) as Channel[]).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={k === channel} className={`h-7 cursor-pointer rounded-md px-2 text-[11px] hover:bg-panel2 ${k === channel ? 'bg-panel2 font-medium' : 'text-muted'} ${FOCUS}`} onClick={() => setChannel(k)}>
              {name(k)}
            </button>
          ))}
        </div>
        <Glyph small icon="flux.loop" label={w.reset(name(channel))} disabled={off || points.every((v, i) => v === straight[i])} onClick={() => set(Object.fromEntries(AT.map((i) => [`${channel}${i}`, straight[i]])))} />
      </header>
      <svg
        viewBox={`0 0 ${SIDE} ${SIDE}`}
        className={`aspect-square touch-none ${tall ? 'min-h-0 flex-1 self-center' : 'w-full max-w-64'} overflow-visible rounded-md border border-bord bg-panel2 ${off ? '' : 'cursor-ns-resize'}`}
        onPointerDown={(e) => {
          if (off || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          held.current = null
          drag(e)
        }}
        onPointerMove={(e) => !off && e.buttons === 1 && held.current !== null && drag(e)}
        onPointerUp={() => (held.current = null)}
      >
        <path d="M25 0V100M50 0V100M75 0V100M0 25H100M0 50H100M0 75H100M0 100L100 0" fill="none" stroke="var(--bord)" strokeWidth={0.5} />
        {(Object.keys(CHANNELS) as Channel[]).filter((k) => k !== channel).map((k) => <Line key={k} points={pointsOf(k)} ink={CHANNELS[k]} faint />)}
        <Line points={points} ink={CHANNELS[channel]} />
        {points.map((v, i) => (
          <circle
            key={i}
            cx={i * 25}
            cy={SIDE - v}
            r={2.6}
            fill="var(--panel)"
            stroke={CHANNELS[channel]}
            strokeWidth={1.2}
            role="slider"
            tabIndex={off ? -1 : 0}
            aria-label={text.effects.params[`${channel}${i}`]}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={v}
            className="outline-none focus-visible:stroke-[2.4]"
            onKeyDown={(e) => {
              const by = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]
              if (!by || off) return
              e.preventDefault()
              e.stopPropagation()
              put(i, v + by * (e.shiftKey ? 5 : 0.5))
            }}
            onDoubleClick={() => !off && put(i, straight[i])}
          />
        ))}
      </svg>
      <span className="flex h-7 flex-none items-center">{keyed && <CurveKeys editor={editor} id={id} name={keyed} label={`${text.effects.kinds.curves} · ${name(channel)}`} off={off} />}</span>
    </section>
  )
}

/** Keys for the five points of a colour together: a curve moves as a curve. */
function CurveKeys({ editor, id, name, label, off }: { editor: FluxEditor; id: string; name: string; label: string; off: boolean }) {
  const states = [useProperty(editor, [id], `${name}0`), useProperty(editor, [id], `${name}2`), useProperty(editor, [id], `${name}4`)]
  const state = { value: 0, moves: states.some((s) => s.moves), here: states.some((s) => s.here) }
  return <KeyButtons editor={editor} ids={[id]} name={AT.map((i) => `${name}${i}`)} label={label} disabled={off} state={state} />
}

function Line({ points, ink, faint }: { points: readonly number[]; ink: string; faint?: boolean }) {
  const key = points.join()
  const d = useMemo(() => {
    const y = key.split(',').map(Number)
    return Array.from({ length: 49 }, (_, i) => `${i ? 'L' : 'M'}${((i / 48) * SIDE).toFixed(2)} ${(SIDE - bend(i / 48, y)).toFixed(2)}`).join('')
  }, [key])
  return <path d={d} fill="none" stroke={ink} strokeWidth={faint ? 0.6 : 1.4} opacity={faint ? 0.45 : 1} />
}
