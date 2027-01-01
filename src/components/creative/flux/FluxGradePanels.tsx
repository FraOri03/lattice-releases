import { useState, type PointerEvent } from 'react'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { effectTargets, grade, gradeOf } from '@/lib/creative/modes/flux/editor/motion'
import { effectSpec, hexOf, isSwitch, numberOf, type EffectKind, type Param } from '@/lib/creative/modes/flux/model/look'
import { colourOf, wheelOf } from '@/lib/creative/modes/flux/render/scopes'
import { FOCUS, Glyph, Heading, Nothing, Num, Toggle } from './fluxFields'
import { Colour, KeyButtons, useProperty } from './fluxKeys'
import { CurveEditor } from './gradeCurve'
import { useFlux, useFluxText } from './useFlux'

/** Correcting colour (30.8): wheels, curves, hues and a part picked by its colour. Each puts its effect on the clip by being used. */

const MODES = ['primaries', 'log', 'curves', 'hues', 'qualifier', 'film'] as const
type Mode = (typeof MODES)[number]
/** What is under each beside its wheels or its curve. */
const SLIDERS: Readonly<Record<Mode, readonly EffectKind[]>> = { primaries: ['colour'], log: ['logWheels', 'splitTone'], curves: [], hues: ['hueMixer'], qualifier: ['qualifier'], film: ['film', 'clarity', 'bleach'] }
const WHEELS: Partial<Readonly<Record<Mode, readonly [EffectKind, readonly string[]]>>> = { primaries: ['wheels', ['lift', 'gamma', 'gain']], log: ['logWheels', ['shadow', 'midtone', 'highlight', 'offset']] }

export function FluxWheelsPanel({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFlux(editor)
  const text = useFluxText()
  const w = text.colour
  const [mode, setMode] = useState<Mode>('primaries')
  const [id] = effectTargets(editor, 'video')
  if (!id) return <Nothing title={w.primaries} body={w.choose} />
  const off = readOnly || editor.selection().some((c) => editor.isLocked(c.parentId!))
  const wheels = WHEELS[mode]
  const name = (param: string) => (w.wheels as Record<string, string>)[param] ?? text.effects.params[param]
  return (
    <div className="flex h-full min-w-0 gap-4 p-2 text-[12px] text-ink">
      <div role="radiogroup" aria-label={w.tools} className="flex w-32 flex-none flex-col gap-0.5">
        {MODES.map((m) => (
          <button key={m} type="button" role="radio" aria-checked={m === mode} className={`h-7 cursor-pointer truncate rounded-md px-2 text-left hover:bg-panel2 ${m === mode ? 'bg-panel2 font-medium text-ink' : 'text-muted'} ${FOCUS}`} onClick={() => setMode(m)}>
            {w.modes[m]}
          </button>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 gap-6 overflow-auto">
        {wheels?.[1].map((param) => (
          <Wheel key={`${wheels[0]}.${param}`} editor={editor} id={id} kind={wheels[0]} param={param} name={name(param)} off={off} />
        ))}
        {mode === 'curves' && <CurveEditor editor={editor} id={id} off={off} tall />}
        {SLIDERS[mode].map((kind) => {
          const params = effectSpec(kind).params.filter((p) => !wheels || wheels[0] !== kind || !p.color)
          return (
            <section key={kind} aria-label={text.effects.kinds[kind]} className="flex min-w-72 flex-1 flex-col gap-1.5">
              <Heading>{text.effects.kinds[kind]}</Heading>
              <div className={`grid gap-x-4 gap-y-1.5 ${kind === 'hueMixer' ? 'grid-cols-[repeat(6,minmax(104px,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(170px,1fr))]'}`}>
                {params.map((p) => (
                  <Grade key={p.id} editor={editor} id={id} kind={kind} p={p} off={off} />
                ))}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}

function Grade({ editor, id, kind, p, off }: { editor: FluxEditor; id: string; kind: EffectKind; p: Param; off: boolean }) {
  const w = useFluxText().effects
  const fx = gradeOf(editor, id, kind)
  const state = useProperty(editor, [id], fx ? `fx.${fx.id}.${p.id}` : '')
  const value = fx ? (state.value ?? p.default) : p.default
  const label = w.params[p.id] ?? p.id
  const set = (v: number) => grade(editor, id, kind, { [p.id]: v })
  const keys = fx && <KeyButtons editor={editor} ids={[id]} name={`fx.${fx.id}.${p.id}`} label={label} disabled={off} state={state} />
  if (isSwitch(p)) return <Toggle label={label} on={value > 0.5} disabled={off} onChange={(on) => set(on ? 1 : 0)} />
  if (p.color)
    return (
      <div className="flex h-8 items-center gap-2 self-end">
        <span className="min-w-0 flex-1 truncate text-[11px] text-muted">{label}</span>
        <Colour editor={editor} label={label} value={hexOf(value)} disabled={off} onChange={(hex) => set(numberOf(hex))} />
        {keys}
      </div>
    )
  return (
    <div className="flex flex-col gap-0.5">
      <span className="flex items-end gap-0.5">
        <span className="min-w-0 flex-1">
          <Num label={label} suffix={p.unit} min={p.min} max={p.max} step={p.step} value={value} disabled={off} onCommit={set} />
        </span>
        {keys && <span className="flex h-8 items-center">{keys}</span>}
      </span>
      <input type="range" min={p.min} max={p.max} step={p.step} value={value} disabled={off} aria-label={label} onChange={(e) => set(Number(e.currentTarget.value))} onDoubleClick={() => set(p.default)} className={`-my-1 h-6 w-full cursor-pointer accent-[var(--accent)] ${FOCUS}`} />
    </div>
  )
}

/* ----------------------------------- wheels ----------------------------------- */

const GREY = 0x808080
const HUES = 'conic-gradient(from 90deg, #f33, #f3f, #33f, #3ff, #3f3, #ff3, #f33)'

function Wheel({ editor, id, kind, param, name, off }: { editor: FluxEditor; id: string; kind: EffectKind; param: string; name: string; off: boolean }) {
  const text = useFluxText()
  const w = text.colour
  const fx = gradeOf(editor, id, kind)
  const property = fx ? `fx.${fx.id}.${param}` : ''
  const state = useProperty(editor, [id], property)
  const value = fx ? (state.value ?? GREY) : GREY
  const { x, y, level } = wheelOf(value)
  const set = (to: { x?: number; y?: number; level?: number }) => grade(editor, id, kind, { [param]: colourOf(to.x ?? x, to.y ?? y, to.level ?? level) })
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const b = e.currentTarget.getBoundingClientRect()
    set({ x: ((e.clientX - b.left) / b.width) * 2 - 1, y: 1 - ((e.clientY - b.top) / b.height) * 2 })
  }
  return (
    <section aria-label={name} className="flex w-36 flex-none flex-col items-center gap-2">
      <header className="flex w-full items-center">
        <h3 className="min-w-0 flex-1 truncate font-medium">{name}</h3>
        {fx && <KeyButtons editor={editor} ids={[id]} name={property} label={name} disabled={off} state={state} />}
        <Glyph small icon="flux.loop" label={w.reset(name)} disabled={off || value === GREY} onClick={() => grade(editor, id, kind, { [param]: GREY })} />
      </header>
      <div
        role="slider"
        tabIndex={off ? -1 : 0}
        aria-label={name}
        aria-valuenow={Math.round(Math.hypot(x, y) * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuetext={`${Math.round(x * 100)}, ${Math.round(y * 100)}`}
        className={`relative aspect-square w-32 cursor-crosshair touch-none rounded-full ${FOCUS}`}
        style={{ background: `radial-gradient(circle, var(--panel) 0%, transparent 72%), ${HUES}` }}
        onPointerDown={(e) => {
          if (off || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag(e)
        }}
        onPointerMove={(e) => !off && e.buttons === 1 && drag(e)}
        onDoubleClick={() => !off && set({ x: 0, y: 0 })}
        onKeyDown={(e) => {
          const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]
          if (!way || off) return
          e.preventDefault()
          e.stopPropagation()
          const by = e.shiftKey ? 0.1 : 0.02
          set({ x: x + way[0] * by, y: y + way[1] * by })
        }}
      >
        <span aria-hidden className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-black/40 shadow" style={{ left: `${(x + 1) * 50}%`, top: `${(1 - y) * 50}%` }} />
      </div>
      <input type="range" min={-1} max={1} step={0.01} value={level} disabled={off} aria-label={`${name}: ${text.effects.params.light}`} onChange={(e) => set({ level: Number(e.currentTarget.value) })} className={`-my-1 h-6 w-full cursor-pointer accent-[var(--accent)] ${FOCUS}`} />
    </section>
  )
}
