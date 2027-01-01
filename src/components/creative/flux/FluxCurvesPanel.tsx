import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { applyMotion, chooseKeys, easeChosenKeys, effectTargets, setKeyValue, type KeyRef } from '@/lib/creative/modes/flux/editor/motion'
import { easeName, EASE_NAMES, EASES, valueAt, type Curve, type Ease } from '@/lib/creative/modes/flux/model/animate'
import { propertyName } from '@/lib/creative/modes/flux/i18n/tools'
import { MOTION_NAMES } from '@/lib/creative/modes/flux/model/presets'
import { keysOf, propertyOf } from '@/lib/creative/modes/flux/model/properties'
import { fpsOf } from '@/lib/creative/modes/flux/model/time'
import { isClip, type ClipObject } from '@/lib/creative/modes/flux/model/types'
import { paletteOf } from '@/lib/creative/modes/flux/render/timeline'
import { Entry, FOCUS, Heading, Note, Nothing, Num, Pair, Section, Time } from './fluxFields'
import { KeySpacing, OwnEases } from './FluxShaping'
import { useFlux, useFluxText } from './useFlux'

/** How a value goes from a key to the next, drawn and bent by hand (30.6). Whatever the hand does here the fields at the side do too. */

type Shown = 'value' | 'velocity'
/** What is taken hold of: a key, or a handle of the curve that leaves one. */
type Grip = { at: number; part: 'key' | 'out' | 'in' }

const asCurve = (e: Ease): Curve => (typeof e === 'string' ? (e === 'linear' ? [0.33, 0.33, 0.67, 0.67] : [0.42, 0, 0.58, 1]) : e)
/** What a number is shown as: a part of one as a percentage. */
const percent = (name: string) => ['scale', 'stretch', 'opacity'].includes(name)

export function FluxCurvesPanel({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFlux(editor)
  const text = useFluxText()
  const w = text.motion
  const [picked, setPicked] = useState<string | null>(null)
  const [shown, setShown] = useState<Shown>('value')
  const clip = editor.selection().find((c) => c.domain.keys) ?? editor.selection()[0]
  const names = Object.keys(clip?.domain.keys ?? {}).sort()
  // the property of the key chosen, else the one picked here
  const name = editor.keys.find((k) => k.clipId === clip?.id)?.name ?? (picked && names.includes(picked) ? picked : names[0])
  const label = (n: string) => propertyName(text, n, (id) => clip?.domain.effects?.find((x) => x.id === id)?.kind)
  const off = readOnly || !clip || editor.isLocked(clip.parentId!)
  return (
    <div className="flex min-h-0 flex-1 bg-panel text-[12px] text-ink">
      <div className="flex w-[220px] flex-none flex-col gap-2 overflow-y-auto border-r border-bord p-2">
        <Heading>{w.channels}</Heading>
        <ul className="flex flex-col gap-0.5">
          {names.map((n) => (
            <li key={n}>
              <button
                type="button"
                aria-pressed={n === name}
                onClick={() => {
                  setPicked(n)
                  chooseKeys(editor, [])
                }}
                className={`flex h-7 w-full cursor-pointer items-center gap-2 rounded-md border px-2 text-left ${n === name ? 'border-accent bg-panel2' : 'border-transparent hover:bg-panel2'} ${FOCUS}`}
              >
                <CreativeIcon id="flux.keyframes" size={14} className="flex-none text-muted" />
                <span className="min-w-0 flex-1 truncate">{label(n)}</span>
              </button>
            </li>
          ))}
        </ul>
        {names.length > 0 && (
          <Section title={w.view}>
            {(['value', 'velocity'] as const).map((v) => (
              <button key={v} type="button" aria-pressed={shown === v} onClick={() => setShown(v)} className={`h-7 cursor-pointer rounded-md border px-2 text-left ${shown === v ? 'border-accent text-accent' : 'border-transparent hover:bg-panel2'} ${FOCUS}`}>
                {w[v]}
              </button>
            ))}
          </Section>
        )}
      </div>
      {clip && name ? <Graph key={`${clip.id}.${name}`} editor={editor} clip={clip} name={name} label={w.graph(label(name))} shown={shown} off={off} /> : <div className="flex min-w-0 flex-1 items-center justify-center"><Nothing title={w.noChannels} body={w.noChannelsBody} /></div>}
      <div className="flex w-[280px] flex-none flex-col gap-3 overflow-y-auto border-l border-bord p-2">
        <KeyFields editor={editor} label={label} off={off} />
        <KeySpacing editor={editor} off={off} />
        <Section title={w.presets}>
          <div className="grid grid-cols-2 gap-1">
            {MOTION_NAMES.map((m) => (
              <button key={m} type="button" disabled={off} onClick={() => void applyMotion(editor, m, effectTargets(editor, 'video'))} className={`h-7 cursor-pointer truncate rounded-md px-2 text-left text-[11px] hover:bg-panel2 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`} title={w.moves[m]}>
                {w.moves[m]}
              </button>
            ))}
          </div>
        </Section>
      </div>
    </div>
  )
}

/** The key chosen, in numbers. */
function KeyFields({ editor, label, off }: { editor: FluxEditor; label: (name: string) => string; off: boolean }) {
  const w = useFluxText().motion
  const [ref] = editor.keys
  const clip = ref && editor.payload?.tree.objects[ref.clipId]
  const key = isClip(clip) ? keysOf(clip.domain, ref.name).find((k) => k.at === ref.at) : undefined
  if (!ref || !isClip(clip) || !key) return <Note>{w.noKey}</Note>
  const by = percent(ref.name) ? 100 : 1
  const p = propertyOf(clip.domain, ref.name)
  const now = easeName(key.ease)
  return (
    <Section title={w.keySelected}>
      <p className="flex justify-between gap-2">
        <span className="text-muted">{w.property}</span>
        <span className="truncate">{label(ref.name)}</span>
      </p>
      <Pair>
        <Time editor={editor} label={w.time} moment value={clip.domain.start + key.at} disabled={off} onCommit={(f) => void setKeyValue(editor, ref, { at: f - clip.domain.start })} />
        <Num label={w.valueAt} suffix={by === 100 ? '%' : p?.unit} value={key.v * by} step={(p?.step ?? 1) * by} disabled={off} onCommit={(v) => void setKeyValue(editor, ref, { v: v / by }, `key.${ref.name}.${ref.at}`)} />
      </Pair>
      <div role="group" aria-label={w.interpolation} className="grid grid-cols-2 gap-1">
        {EASE_NAMES.map((n) => (
          <button key={n} type="button" aria-pressed={now === n} disabled={off} onClick={() => void easeChosenKeys(editor, EASES[n])} className={`h-7 cursor-pointer truncate rounded-md border px-2 text-left text-[11px] disabled:opacity-40 ${now === n ? 'border-accent text-accent' : 'border-transparent hover:bg-panel2'} ${FOCUS}`} title={w.easings[n]}>
            {w.easings[n]}
          </button>
        ))}
      </div>
      <Entry
        label={w.curve}
        shown={typeof key.ease === 'string' ? w.easings[now ?? 'linear'] : key.ease.map((n) => Math.round(n * 100) / 100).join(', ')}
        disabled={off}
        onText={(s) => {
          const n = s.split(/[,;\s]+/).filter(Boolean).map(Number)
          if (n.length === 4 && n.every(Number.isFinite)) easeChosenKeys(editor, [Math.min(1, Math.max(0, n[0])), n[1], Math.min(1, Math.max(0, n[2])), n[3]])
        }}
      />
      <Note>{w.curveNote}</Note>
      <OwnEases editor={editor} ease={key.ease} off={off} />
    </Section>
  )
}

const PAD = { left: 52, right: 16, top: 14, bottom: 22 }

function Graph({ editor, clip, name, label, shown, off }: { editor: FluxEditor; clip: ClipObject; name: string; label: string; shown: Shown; off: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const grip = useRef<Grip | null>(null)
  // while the hand moves, the project is left alone and this is drawn; it is written when the hand lets go
  const draft = useRef<{ keys: ReturnType<typeof keysOf> } | null>(null)
  const keys = keysOf(clip.domain, name)
  const by = percent(name) ? 100 : 1
  const fps = fpsOf(editor.sequence!.domain.rate)
  const frame = useMemo(() => {
    const from = Math.min(0, keys[0]?.at ?? 0)
    const to = Math.max(clip.domain.duration, (keys[keys.length - 1]?.at ?? 0) + 1)
    const values: number[] = []
    for (let i = 0; i <= 200; i++) values.push(valueAt(keys, from + ((to - from) * i) / 200))
    for (const k of keys) values.push(k.v)
    let [lo, hi] = [Math.min(...values), Math.max(...values)]
    if (hi - lo < 1e-6) [lo, hi] = [lo - 1 / by, hi + 1 / by]
    const room = (hi - lo) * 0.12
    return { from, to, lo: lo - room, hi: hi + room }
  }, [keys, clip.domain.duration, by])
  const place = (c: HTMLCanvasElement) => {
    const [width, height] = [c.clientWidth - PAD.left - PAD.right, c.clientHeight - PAD.top - PAD.bottom]
    return {
      width,
      height,
      x: (at: number) => PAD.left + ((at - frame.from) / (frame.to - frame.from)) * width,
      y: (v: number) => PAD.top + (1 - (v - frame.lo) / (frame.hi - frame.lo)) * height,
      at: (x: number) => frame.from + ((x - PAD.left) / width) * (frame.to - frame.from),
      v: (y: number) => frame.lo + (1 - (y - PAD.top) / height) * (frame.hi - frame.lo),
    }
  }
  const drawn = useRef<() => void>(() => {})
  drawn.current = () => {
    const c = ref.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    const dpr = window.devicePixelRatio || 1
    const [cw, ch] = [Math.round(c.clientWidth * dpr), Math.round(c.clientHeight * dpr)]
    if (c.width !== cw) c.width = cw
    if (c.height !== ch) c.height = ch
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const ink = paletteOf(c)
    const p = place(c)
    ctx.fillStyle = ink.bg
    ctx.fillRect(0, 0, c.clientWidth, c.clientHeight)
    if (p.width <= 0 || p.height <= 0) return
    const now = draft.current?.keys ?? keys
    ctx.font = `10px ${ink.font}`
    ctx.textBaseline = 'middle'
    // speed has its own scale, about nought
    const speed = (at: number) => (valueAt(now, at + 0.5) - valueAt(now, at - 0.5)) * fps * by
    const samples = Math.max(2, Math.floor(p.width / 2))
    let most = 0
    if (shown === 'velocity') for (let i = 0; i <= samples; i++) most = Math.max(most, Math.abs(speed(frame.from + ((frame.to - frame.from) * i) / samples)))
    for (let i = 0; i <= 4; i++) {
      const y = PAD.top + (p.height * i) / 4
      ctx.fillStyle = ink.line
      ctx.fillRect(PAD.left, Math.round(y), p.width, 1)
      ctx.fillStyle = ink.muted
      ctx.textAlign = 'right'
      const v = shown === 'value' ? p.v(y) * by : most * (1 - i / 2)
      ctx.fillText(Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1), PAD.left - 6, y)
    }
    ctx.textAlign = 'center'
    for (let i = 0; i <= 8; i++) {
      const at = frame.from + ((frame.to - frame.from) * i) / 8
      ctx.fillStyle = ink.line
      ctx.fillRect(Math.round(p.x(at)), PAD.top, 1, p.height)
      ctx.fillStyle = ink.muted
      ctx.fillText(`${(at / fps).toFixed(2)} s`, p.x(at), c.clientHeight - 10)
    }
    ctx.strokeStyle = ink.accent
    ctx.lineWidth = 2
    ctx.beginPath()
    for (let i = 0; i <= samples; i++) {
      const at = frame.from + ((frame.to - frame.from) * i) / samples
      const y = shown === 'value' ? p.y(valueAt(now, at)) : PAD.top + p.height / 2 - (most ? (speed(at) / most) * (p.height / 2) : 0)
      if (i) ctx.lineTo(p.x(at), y)
      else ctx.moveTo(p.x(at), y)
    }
    ctx.stroke()
    ctx.lineWidth = 1
    ctx.fillStyle = ink.chosen
    const here = p.x(editor.frame - clip.domain.start)
    if (here >= PAD.left && here <= PAD.left + p.width) ctx.fillRect(here, PAD.top, 1, p.height)
    if (shown !== 'value') return
    now.forEach((k, i) => {
      const next = now[i + 1]
      const chosen = editor.keys.some((r) => r.clipId === clip.id && r.name === name && r.at === keys[i]?.at)
      if (next && chosen && typeof k.ease !== 'string') {
        const [x1, y1, x2, y2] = k.ease
        const h = (tx: number, ty: number) => [p.x(k.at + (next.at - k.at) * tx), p.y(k.v + (next.v - k.v) * ty)] as const
        for (const [from, to] of [[[p.x(k.at), p.y(k.v)], h(x1, y1)], [[p.x(next.at), p.y(next.v)], h(x2, y2)]] as const) {
          ctx.setLineDash([3, 3])
          ctx.beginPath()
          ctx.moveTo(from[0], from[1])
          ctx.lineTo(to[0], to[1])
          ctx.stroke()
          ctx.setLineDash([])
          ctx.fillStyle = ink.bg
          ctx.beginPath()
          ctx.arc(to[0], to[1], 4, 0, Math.PI * 2)
          ctx.fill()
          ctx.stroke()
        }
      }
      ctx.fillStyle = chosen ? ink.accent : ink.bg
      ctx.beginPath()
      ctx.arc(p.x(k.at), p.y(k.v), 4.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    })
  }
  useEffect(() => {
    let raf = 0
    const later = () => void (raf ||= requestAnimationFrame(() => ((raf = 0), drawn.current())))
    const off = editor.subscribe(later)
    const size = new ResizeObserver(later)
    size.observe(ref.current!)
    return () => {
      off()
      size.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [editor])
  useEffect(() => drawn.current())

  const point = (e: PointerEvent) => {
    const b = ref.current!.getBoundingClientRect()
    return { x: e.clientX - b.left, y: e.clientY - b.top }
  }
  const under = ({ x, y }: { x: number; y: number }): Grip | null => {
    const p = place(ref.current!)
    const near = (a: number, b: number) => Math.hypot(a - x, b - y) < 9
    for (const [i, k] of keys.entries()) {
      const next = keys[i + 1]
      if (!next || typeof k.ease === 'string' || !editor.keys.some((r) => r.clipId === clip.id && r.name === name && r.at === k.at)) continue
      const [x1, y1, x2, y2] = k.ease
      if (near(p.x(k.at + (next.at - k.at) * x1), p.y(k.v + (next.v - k.v) * y1))) return { at: k.at, part: 'out' }
      if (near(p.x(k.at + (next.at - k.at) * x2), p.y(k.v + (next.v - k.v) * y2))) return { at: k.at, part: 'in' }
    }
    const k = keys.find((one) => near(p.x(one.at), p.y(one.v)))
    return k ? { at: k.at, part: 'key' } : null
  }
  const refOf = (at: number): KeyRef => ({ clipId: clip.id, name, at })
  const last = useRef<{ at: number; v?: number; ease?: Ease } | null>(null)
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={label}
      className="h-full min-w-0 flex-1 touch-none"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        const at = point(e)
        if (shown !== 'value') return
        grip.current = under(at)
        if (!grip.current) return chooseKeys(editor, [])
        e.currentTarget.setPointerCapture(e.pointerId)
        if (grip.current.part === 'key') chooseKeys(editor, [refOf(grip.current.at)])
        last.current = null
      }}
      onPointerMove={(e) => {
        const g = grip.current
        const at = point(e)
        if (!g) {
          e.currentTarget.style.cursor = shown === 'value' && under(at) ? 'grab' : 'default'
          return
        }
        if (off) return
        const p = place(ref.current!)
        const i = keys.findIndex((k) => k.at === g.at)
        const k = keys[i]
        const next = keys[i + 1]
        if (!k) return
        if (g.part === 'key') {
          // between its neighbours: a key dragged past another would take its place
          const to = Math.min((next?.at ?? Infinity) - 1, Math.max((keys[i - 1]?.at ?? -Infinity) + 1, Math.round(p.at(at.x))))
          last.current = { at: e.shiftKey ? k.at : to, v: p.v(at.y) }
          draft.current = { keys: keys.map((one) => (one === k ? { ...one, at: last.current!.at, v: last.current!.v! } : one)) }
        } else if (next) {
          const tx = Math.min(1, Math.max(0, (p.at(at.x) - k.at) / (next.at - k.at)))
          // of two keys at one value there is no height to pull by: the handle is flat
          const ty = Math.abs(next.v - k.v) < 1e-9 ? 0 : (p.v(at.y) - k.v) / (next.v - k.v)
          const c = asCurve(k.ease)
          const ease: Curve = g.part === 'out' ? [tx, ty, e.shiftKey ? 1 - tx : c[2], e.shiftKey ? 1 - ty : c[3]] : [e.shiftKey ? 1 - tx : c[0], e.shiftKey ? 1 - ty : c[1], tx, ty]
          last.current = { at: k.at, ease }
          draft.current = { keys: keys.map((one) => (one === k ? { ...one, ease } : one)) }
        }
        drawn.current()
      }}
      onPointerUp={() => {
        const g = grip.current
        const to = last.current
        grip.current = null
        draft.current = null
        last.current = null
        if (!g || !to || off) return
        if (to.ease) easeChosenKeys(editor, to.ease)
        else setKeyValue(editor, refOf(g.at), { at: to.at, v: to.v })
      }}
      onPointerCancel={() => {
        grip.current = null
        draft.current = null
        last.current = null
        drawn.current()
      }}
    />
  )
}
