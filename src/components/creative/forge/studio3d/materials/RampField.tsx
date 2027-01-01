import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { linearToHex, sampleCurve, sampleRamp, type CurveSet, type GraphNode, type NodeValue, type RampStop, type Vec2 } from '@/lib/studio3d/material'
import { useMaterialEditor } from './editorContext'
import { ColorChip, NumberChip, SelectChip } from './fields'
import { CurvePlot } from './cables'
import { formatHex, formatNumber, rampStops } from './library'

/**
 * The inspector's editors for the two values that are drawn rather than
 * typed (28.16.13): a colour ramp's stops along the ramp, an RGB curve's
 * points on its plot. Click empty space to add one, drag or use the arrows to
 * move it (a drag is one undo step), Delete to remove it. A stop or a point
 * stops at its neighbours, so their order never changes under the pointer.
 */

const MAX_STOPS = 32
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))
const round = (n: number) => Math.round(n * 1000) / 1000

/** Follow a pointer until it is let go; false when the gesture was taken away. */
function follow(event: PointerEvent<HTMLElement>, move: (e: globalThis.PointerEvent) => void, end: (commit: boolean) => void) {
  const element = event.currentTarget
  element.setPointerCapture(event.pointerId)
  const stop = (commit: boolean) => () => {
    element.removeEventListener('pointermove', move)
    element.removeEventListener('pointerup', up)
    element.removeEventListener('pointercancel', cancel)
    end(commit)
  }
  const up = stop(true)
  const cancel = stop(false)
  element.addEventListener('pointermove', move)
  element.addEventListener('pointerup', up)
  element.addEventListener('pointercancel', cancel)
}

/** A value moved by a pointer: shown live, one undo step when it is let go, none when it did not move. */
function useDrag(node: GraphNode, key: string) {
  const { preview } = useMaterialEditor()
  return (event: PointerEvent<HTMLElement>, value: (e: globalThis.PointerEvent) => NodeValue) => {
    let moved = false
    const { clientX, clientY } = event
    follow(
      event,
      (e) => {
        if (!moved) {
          if (Math.hypot(e.clientX - clientX, e.clientY - clientY) < 2) return
          moved = true
          preview.start()
        }
        preview.set(node.id, key, value(e))
      },
      (commit) => {
        if (moved) preview.end(commit)
      },
    )
  }
}

export function RampField({ node }: { node: GraphNode }) {
  const api = useMaterialEditor()
  const { editor, locale, readOnly } = api
  const stops = rampStops(node.values.ramp)
  const interpolation = typeof node.values.interpolation === 'string' ? node.values.interpolation : 'linear'
  const [picked, setPicked] = useState(0)
  const index = Math.min(picked, stops.length - 1)
  const bar = useRef<HTMLDivElement>(null)
  const drag = useDrag(node, 'ramp')
  const set = (next: RampStop[]) => api.setValue(node.id, 'ramp', next)
  const patch = (i: number, change: Partial<RampStop>) => stops.map((s, j) => (j === i ? { ...s, ...change } : s))
  const between = (i: number, at: number) => round(clamp(at, stops[i - 1]?.position ?? 0, stops[i + 1]?.position ?? 1))
  const at = (clientX: number) => {
    const box = bar.current?.getBoundingClientRect()
    return box && box.width > 0 ? clamp((clientX - box.left) / box.width, 0, 1) : 0
  }
  const add = (position: number) => {
    if (readOnly || stops.length >= MAX_STOPS) return
    const sample = sampleRamp(stops, interpolation, position)
    const before = stops.filter((s) => s.position <= position).length
    set([...stops.slice(0, before), { position: round(position), color: linearToHex(sample.color), alpha: round(sample.alpha) }, ...stops.slice(before)])
    setPicked(before)
  }
  const addBeside = () => {
    const other = index < stops.length - 1 ? index + 1 : index - 1
    add(stops[other] ? (stops[index].position + stops[other].position) / 2 : stops[index].position < 0.5 ? 1 : 0)
  }
  const remove = (i: number) => {
    if (readOnly || stops.length < 2) return
    set(stops.filter((_, j) => j !== i))
    setPicked(Math.max(0, i - 1))
  }
  const onKey = (event: KeyboardEvent, i: number) => {
    const step = event.shiftKey ? 0.1 : 0.01
    const direction = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 0
    if (direction && !readOnly) set(patch(i, { position: between(i, stops[i].position + direction * step) }))
    else if (event.key === 'Delete' || event.key === 'Backspace') remove(i)
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  const stop = stops[index]
  if (!stop) return null
  const gradient = Array.from({ length: 33 }, (_, i) => linearToHex(sampleRamp(stops, interpolation, i / 32).color))
  const label = editor.stop(index + 1)
  return (
    <div className="space-y-[8px]">
      <div className="px-[6px]">
        <div ref={bar} className="relative h-[24px] rounded-[4px] border border-bord" style={{ background: `linear-gradient(to right, ${gradient.join(', ')})` }} title={editor.rampHint} onPointerDown={(event) => event.target === event.currentTarget && event.button === 0 && add(at(event.clientX))}>
          {stops.map((s, i) => (
            <div
              key={i}
              role="slider"
              tabIndex={0}
              aria-label={editor.stop(i + 1)}
              aria-valuemin={0}
              aria-valuemax={1}
              aria-valuenow={s.position}
              aria-disabled={readOnly || undefined}
              className={`absolute -top-[3px] -bottom-[3px] w-[10px] -translate-x-1/2 touch-none rounded-[3px] border-2 shadow focus-visible:outline-2 focus-visible:outline-accent ${i === index ? 'z-[1] border-white' : 'border-[#8a8a94]'} ${readOnly ? '' : 'cursor-ew-resize'}`}
              style={{ left: `${s.position * 100}%`, background: s.color }}
              onFocus={() => setPicked(i)}
              onKeyDown={(event) => onKey(event, i)}
              onPointerDown={(event) => {
                if (event.button !== 0) return
                setPicked(i)
                if (!readOnly) drag(event, (e) => patch(i, { position: between(i, at(e.clientX)) }))
              }}
            />
          ))}
        </div>
      </div>
      <div className="flex items-center gap-[6px]">
        <ColorChip size="param" label={label} value={stop.color} display={formatHex(stop.color)} disabled={readOnly} onCommit={(color) => set(patch(index, { color }))} onPreviewStart={api.preview.start} onPreview={(color) => api.preview.set(node.id, 'ramp', patch(index, { color }))} onPreviewEnd={api.preview.end} className="min-w-0 flex-1" />
        <NumberChip size="param" label={`${label} · ${editor.position}`} value={stop.position} display={formatNumber(stop.position, locale)} min={0} max={1} step={0.01} disabled={readOnly} onCommit={(v) => set(patch(index, { position: between(index, v) }))} className="w-[52px]" />
        <NumberChip size="param" label={`${label} · ${editor.opacity}`} value={stop.alpha} display={formatNumber(stop.alpha, locale)} min={0} max={1} step={0.01} disabled={readOnly} onCommit={(alpha) => set(patch(index, { alpha }))} className="w-[52px]" />
        <button type="button" aria-label={editor.addStop} title={editor.addStop} disabled={readOnly || stops.length >= MAX_STOPS} className="grid size-[27px] flex-none place-items-center rounded-[4px] text-muted hover:bg-panel2 hover:text-ink disabled:opacity-40" onClick={addBeside}>
          <CreativeIcon id="studio3d.mat.plus" size={14} />
        </button>
        <button type="button" aria-label={editor.removeStop} title={editor.removeStop} disabled={readOnly || stops.length < 2} className="grid size-[27px] flex-none place-items-center rounded-[4px] text-muted hover:bg-panel2 hover:text-ink disabled:opacity-40" onClick={() => remove(index)}>
          <CreativeIcon id="studio3d.mat.close" size={14} />
        </button>
      </div>
    </div>
  )
}

type Channel = keyof CurveSet
const CHANNEL_COLORS: Record<Channel, string> = { c: '#d6d6dc', r: '#e5736b', g: '#68cca4', b: '#6f9bf0' }

export function CurveField({ node }: { node: GraphNode }) {
  const api = useMaterialEditor()
  const { editor, readOnly } = api
  const [channel, setChannel] = useState<Channel>('c')
  const curves = node.values.curves as CurveSet
  const plot = useRef<HTMLDivElement>(null)
  const drag = useDrag(node, 'curves')
  const points = curves?.[channel]
  if (!points) return null
  const withPoints = (next: Vec2[]): CurveSet => ({ ...curves, [channel]: next })
  const set = (next: Vec2[]) => api.setValue(node.id, 'curves', withPoints(next))
  const at = (e: { clientX: number; clientY: number }): Vec2 => {
    const box = plot.current?.getBoundingClientRect()
    if (!box || box.width <= 0 || box.height <= 0) return [0, 0]
    return [clamp((e.clientX - box.left) / box.width, 0, 1), clamp(1 - (e.clientY - box.top) / box.height, 0, 1)]
  }
  /** Point `i` of `list` moved, kept between its neighbours. */
  const moved = (list: readonly Vec2[], i: number, [x, y]: Vec2): Vec2[] =>
    list.map((p, j): Vec2 => (j === i ? [round(clamp(x, (list[i - 1]?.[0] ?? -0.001) + 0.001, (list[i + 1]?.[0] ?? 1.001) - 0.001)), round(clamp(y, 0, 1))] : p))
  const add = ([x, y]: Vec2) => {
    if (readOnly || points.some((p) => Math.abs(p[0] - x) < 0.005)) return
    set([...points, [round(x), round(y)] as Vec2].sort((a, b) => a[0] - b[0]))
  }
  const addMiddle = () => {
    // the widest gap, on the curve: adding a point changes nothing until it is moved
    let widest = 0
    for (let i = 1; i < points.length - 1; i++) if (points[i + 1][0] - points[i][0] > points[widest + 1][0] - points[widest][0]) widest = i
    const x = (points[widest][0] + points[widest + 1][0]) / 2
    add([x, sampleCurve(points, x)])
  }
  const remove = (i: number) => {
    if (!readOnly && points.length > 2) set(points.filter((_, j) => j !== i))
  }
  const onKey = (event: KeyboardEvent, i: number) => {
    const step = event.shiftKey ? 0.1 : 0.01
    const by: Record<string, Vec2> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }
    const delta = by[event.key]
    if (delta && !readOnly) set(moved(points, i, [points[i][0] + delta[0], points[i][1] + delta[1]]))
    else if (event.key === 'Delete' || event.key === 'Backspace') remove(i)
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  return (
    <div className="space-y-[8px]">
      <div className="flex items-center justify-between gap-2">
        <SelectChip size="param" label={editor.channel} value={channel} options={(['c', 'r', 'g', 'b'] as const).map((value) => ({ value, label: editor.channels[value] }))} onChange={(value) => setChannel(value as Channel)} className="w-[149px]" />
        <button type="button" aria-label={editor.addPoint} title={editor.addPoint} disabled={readOnly} className="grid size-[27px] place-items-center rounded-[4px] text-muted hover:bg-panel2 hover:text-ink disabled:opacity-40" onClick={addMiddle}>
          <CreativeIcon id="studio3d.mat.plus" size={14} />
        </button>
      </div>
      <div className="px-[6px] py-[4px]">
        <div ref={plot} title={editor.curveHint} className="relative h-[180px] touch-none rounded-[4px] border border-bord bg-panel2" onPointerDown={(event) => event.target === event.currentTarget && event.button === 0 && add(at(event))}>
          <CurvePlot color={CHANNEL_COLORS[channel]} values={Array.from({ length: 65 }, (_, i) => sampleCurve(points, i / 64))} />
          {points.map((point, i) => (
            <div
              key={i}
              role="slider"
              tabIndex={0}
              aria-label={editor.point(i + 1)}
              aria-valuemin={0}
              aria-valuemax={1}
              aria-valuenow={point[1]}
              aria-valuetext={`${point[0]} → ${point[1]}`}
              aria-disabled={readOnly || undefined}
              className={`absolute size-[11px] -translate-x-1/2 translate-y-1/2 touch-none rounded-full border-2 border-panel focus-visible:outline-2 focus-visible:outline-accent ${readOnly ? '' : 'cursor-move'}`}
              style={{ left: `${point[0] * 100}%`, bottom: `${point[1] * 100}%`, background: CHANNEL_COLORS[channel] }}
              onKeyDown={(event) => onKey(event, i)}
              onDoubleClick={() => remove(i)}
              onPointerDown={(event) => {
                if (event.button === 0 && !readOnly) drag(event, (e) => withPoints(moved(points, i, at(e))))
              }}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
