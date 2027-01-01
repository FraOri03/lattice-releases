import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { fromHsb, hsbOf } from '@/lib/creative/services/colorReading'
import { convert, toCss, type CreativeColor } from '@/lib/creative/services/color'
import type { HistogramStats } from '@/lib/creative/modes/forge/adjust/histogram'
import type { Balance, HueRangeName } from '@/lib/creative/modes/forge/adjust/types'
import { balanceOf, castOf, wheelOf } from '@/lib/creative/modes/forge/adjust/toneWheel'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { knownThumbnail, layerThumbnail, thumbnailSize, type LayerThumbnail } from '@/lib/creative/modes/forge/editor/layerThumbnail'
import type { ForgeLayer } from '@/lib/creative/modes/forge/model/types'
import { Range, trackFill } from './forgeControls'

/**
 * What Forge's panels draw instead of only naming (2026-12-31), from the owner's
 * sheets "Pannelli contestuali": the histogram in its three colours, a wheel
 * for a tone's cast, a slider whose track is the colour it changes, the colour
 * field, a layer's own picture.
 *
 * Every one of them has its numbers beside it, and keys: a picture is a faster
 * way to a value, never the only one.
 */

/* ------------------------------------------------------------------ */
/* Histogram                                                           */
/* ------------------------------------------------------------------ */

const CHANNELS = [
  ['red', '#ff4d4f'],
  ['green', '#3ecf6a'],
  ['blue', '#4c8dff'],
] as const

/** Red, green and blue over one another, each see-through: where two meet reads as their mixture, as light does. */
export function drawHistogram(ctx: CanvasRenderingContext2D, stats: HistogramStats, width: number, height: number, only?: 'luminosity' | 'red' | 'green' | 'blue', plain = '#97979f'): void {
  ctx.clearRect(0, 0, width, height)
  const sets = !only ? CHANNELS.map(([k, c]) => [stats[k], c] as const) : [[stats[only], only === 'luminosity' ? plain : CHANNELS.find(([k]) => k === only)![1]] as const]
  // the end bins are the clipped pixels: a white background would flatten everything else, so they do not set the height
  let max = 0
  for (const [counts] of sets) for (let i = 1; i < 255; i++) max = Math.max(max, counts[i])
  if (!max) for (const [counts] of sets) max = Math.max(max, counts[0], counts[255])
  if (!max) return
  ctx.save()
  ctx.globalCompositeOperation = sets.length > 1 ? 'lighter' : 'source-over'
  for (const [counts, color] of sets) {
    const y = (i: number) => height - Math.min(1, Math.sqrt(counts[i] / max)) * (height - 3)
    ctx.beginPath()
    ctx.moveTo(0, height)
    for (let i = 0; i < 256; i++) ctx.lineTo((i / 255) * width, y(i))
    ctx.lineTo(width, height)
    ctx.closePath()
    ctx.fillStyle = color
    ctx.globalAlpha = sets.length > 1 ? 0.5 : 0.7
    ctx.fill()
    ctx.globalAlpha = 0.95
    ctx.strokeStyle = color
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let i = 0; i < 256; i++) ctx.lineTo((i / 255) * width, y(i))
    ctx.stroke()
  }
  ctx.restore()
}

export function HistogramGraph({ stats, channel, height = 88 }: { stats: HistogramStats | null; channel?: 'luminosity' | 'red' | 'green' | 'blue'; height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = ref.current
    const ctx = el?.getContext?.('2d')
    if (!el || !ctx) return
    if (!stats) ctx.clearRect(0, 0, el.width, el.height)
    else drawHistogram(ctx, stats, el.width, el.height, channel, getComputedStyle(el).getPropertyValue('--muted').trim() || undefined)
  }, [stats, channel])
  return (
    <div className="relative overflow-hidden rounded-md border border-bord bg-[#101013]" style={{ height }}>
      <span aria-hidden className="absolute inset-0" style={{ background: 'repeating-linear-gradient(to right, transparent 0 calc(25% - 1px), rgb(255 255 255 / 0.07) calc(25% - 1px) 25%)' }} />
      <canvas ref={ref} width={512} height={height * 2} className="relative block h-full w-full" aria-hidden />
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Colour tracks                                                       */
/* ------------------------------------------------------------------ */

/** Where each range of the mixer is on the hue circle, as the engine centres it. */
export const RANGE_HUE: Readonly<Record<HueRangeName, number>> = { reds: 0, yellows: 60, greens: 120, cyans: 180, blues: 240, magentas: 300 }

export const TRACKS = {
  temperature: 'linear-gradient(to right, #3f8cff, #cfd6e4 50%, #ffb02e)',
  tint: 'linear-gradient(to right, #35c46a, #d5d5da 50%, #e64bd0)',
  saturation: 'linear-gradient(to right, #77777f, #a98a6e 40%, #e0633f 60%, #ff2f2f)',
  vibrance: 'linear-gradient(to right, #77777f, #6f93b8 50%, #1fa3ff)',
  hue: 'linear-gradient(to right, #f00, #ff0 17%, #0f0 33%, #0ff 50%, #00f 67%, #f0f 83%, #f00)',
} as const

/** What a hue becomes along the slider that changes it: turned, greyed, darkened. */
export function mixerTrack(range: HueRangeName, what: 'hue' | 'saturation' | 'lightness'): string {
  const h = RANGE_HUE[range]
  if (what === 'saturation') return `linear-gradient(to right, hsl(${h} 0% 50%), hsl(${h} 95% 52%))`
  if (what === 'lightness') return `linear-gradient(to right, hsl(${h} 70% 8%), hsl(${h} 85% 50%), hsl(${h} 85% 92%))`
  // the engine turns by up to half a circle either way
  return `linear-gradient(to right, ${[-180, -120, -60, 0, 60, 120, 180].map((d) => `hsl(${(h + d + 360) % 360} 88% 54%)`).join(', ')})`
}

/* ------------------------------------------------------------------ */
/* A wheel                                                             */
/* ------------------------------------------------------------------ */

const WHEEL = 'conic-gradient(from 90deg, #ff3b3b, #ff3bff, #3b3bff, #3bffff, #3bff3b, #ffff3b, #ff3b3b)'

export interface WheelWords {
  help: string
  value: (hue: number, amount: number) => string
  level: string
  reset: (tone: string) => string
}

/** A tone's cast: the point is the hue it leans to and how far. Arrows move it, Home or a double-click puts it back. */
export function ToneWheel({ label, value, onChange, words, disabled, size = 84 }: { label: string; value: Balance; onChange: (v: Balance) => void; words: WheelWords; disabled?: boolean; size?: number }) {
  const at = wheelOf(value)
  const cast = castOf(at)
  const ref = useRef<HTMLDivElement>(null)
  const put = (x: number, y: number) => onChange(balanceOf({ x, y, level: at.level }))
  const pointer = (e: React.PointerEvent) => {
    const r = ref.current?.getBoundingClientRect()
    if (!r || disabled) return
    put(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2)
  }
  const step = (e: React.KeyboardEvent, dx: number, dy: number) => {
    e.preventDefault()
    e.stopPropagation()
    if (disabled) return
    const k = e.shiftKey ? 0.1 : 0.02
    put(at.x + dx * k, at.y + dy * k)
  }
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
      <span className="max-w-full truncate text-[11px] text-ink">{label}</span>
      <div
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={cast.amount}
        aria-valuetext={words.value(cast.hue, cast.amount)}
        aria-disabled={disabled || undefined}
        title={words.help}
        className="relative w-full cursor-crosshair touch-none rounded-full border border-bord focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
        style={{ maxWidth: size, aspectRatio: '1', background: `radial-gradient(circle closest-side, var(--panel2) 0%, color-mix(in srgb, var(--panel2) 55%, transparent) 55%, transparent 100%), ${WHEEL}` }}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture?.(e.pointerId)
          pointer(e)
        }}
        onPointerMove={(e) => {
          if (e.buttons & 1) pointer(e)
        }}
        onDoubleClick={() => !disabled && onChange(balanceOf({ x: 0, y: 0, level: at.level }))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') step(e, -1, 0)
          else if (e.key === 'ArrowRight') step(e, 1, 0)
          else if (e.key === 'ArrowUp') step(e, 0, 1)
          else if (e.key === 'ArrowDown') step(e, 0, -1)
          else if (e.key === 'Home') {
            e.preventDefault()
            if (!disabled) onChange(balanceOf({ x: 0, y: 0, level: at.level }))
          }
        }}
      >
        <span aria-hidden className="absolute top-1/2 left-1/2 h-[3px] w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-muted" />
        <span
          aria-hidden
          className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
          style={{ left: `${50 + Math.max(-1, Math.min(1, at.x)) * 50}%`, top: `${50 - Math.max(-1, Math.min(1, at.y)) * 50}%`, background: cast.amount ? `hsl(${cast.hue} ${cast.amount}% 55%)` : 'var(--panel2)' }}
        />
      </div>
      <span className="text-[10px] text-muted tabular-nums">{cast.amount ? `${cast.hue}° · ${cast.amount}` : '0'}</span>
      <Range label={`${label}: ${words.level}`} value={Math.round(at.level)} min={-100} max={100} disabled={disabled} onChange={(level) => onChange(balanceOf({ ...at, level }))} />
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* The colour field                                                    */
/* ------------------------------------------------------------------ */

const inSrgb = (c: CreativeColor): readonly number[] | null => {
  try {
    return c.space === 'srgb' ? c.components : convert(c, 'srgb').components
  } catch {
    return null
  }
}

/** Saturation across, brightness up, hue on the strip under it. The hue is kept while a grey has none. */
export function ColorField({ color, onChange, onSettle, words, height = 132 }: { color: CreativeColor; onChange: (c: CreativeColor) => void; onSettle?: () => void; words: { field: string; hue: string; value: (s: number, b: number) => string }; height?: number }) {
  const rgb = inSrgb(color) ?? [0, 0, 0]
  const [h, s, b] = hsbOf(rgb)
  const [kept, setKept] = useState(h)
  const hue = s > 0.5 && b > 0.5 ? h : kept
  const ref = useRef<HTMLDivElement>(null)
  const put = (sat: number, bri: number) => {
    setKept(hue)
    onChange(fromHsb(hue, Math.min(100, Math.max(0, sat)), Math.min(100, Math.max(0, bri)), color.alpha))
  }
  const pointer = (e: React.PointerEvent) => {
    const r = ref.current?.getBoundingClientRect()
    if (r) put(((e.clientX - r.left) / Math.max(1, r.width)) * 100, (1 - (e.clientY - r.top) / Math.max(1, r.height)) * 100)
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label={words.field}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(s)}
        aria-valuetext={words.value(Math.round(s), Math.round(b))}
        className="relative w-full cursor-crosshair touch-none rounded-md border border-bord focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        style={{ height, background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hue} 100% 50%))` }}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture?.(e.pointerId)
          pointer(e)
        }}
        onPointerMove={(e) => {
          if (e.buttons & 1) pointer(e)
        }}
        onPointerUp={onSettle}
        onKeyUp={onSettle}
        onKeyDown={(e) => {
          const k = e.shiftKey ? 10 : 1
          const d = { ArrowLeft: [-k, 0], ArrowRight: [k, 0], ArrowUp: [0, k], ArrowDown: [0, -k] }[e.key]
          if (!d) return
          e.preventDefault()
          e.stopPropagation()
          put(s + d[0], b + d[1])
        }}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
          style={{ left: `${s}%`, top: `${100 - b}%`, background: toCss(fromHsb(hue, s, b)) }}
        />
      </div>
      <Range
        label={words.hue}
        value={Math.round(hue)}
        min={0}
        max={360}
        track={TRACKS.hue}
        onChange={(v) => {
          setKept(v)
          // a grey keeps its place in the field; only the field's own hue turns
          onChange(fromHsb(v, s, b, color.alpha))
        }}
        onSettle={onSettle}
      />
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* A layer's picture                                                   */
/* ------------------------------------------------------------------ */

const CHECKER: CSSProperties = { background: 'repeating-conic-gradient(#c9c9ce 0 25%, #f2f2f4 0 50%) 0 0 / 8px 8px' }

/** A layer drawn small, over the checkerboard that means nothing is there. `side` is its longer side, in CSS pixels. */
export function LayerThumb({ editor, layer, side = 22 }: { editor: ForgeEditor; layer: ForgeLayer; side?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const canvas = editor.payload?.canvas ?? { width: 1, height: 1 }
  const box = thumbnailSize(canvas, side)
  const [thumb, setThumb] = useState<LayerThumbnail | null>(() => knownThumbnail(layer))
  useEffect(() => {
    let alive = true
    const known = knownThumbnail(layer)
    if (known) {
      setThumb(known)
      return
    }
    // a stroke changes the layer many times a second: the thumbnail follows once it rests
    const t = setTimeout(() => void layerThumbnail(editor, layer.id).then((made) => alive && made && setThumb(made)), 180)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [editor, layer])
  useEffect(() => {
    const el = ref.current
    const ctx = el?.getContext?.('2d')
    if (!el || !ctx || !thumb) return
    el.width = thumb.width
    el.height = thumb.height
    ctx.putImageData(new ImageData(new Uint8ClampedArray(thumb.data), thumb.width, thumb.height), 0, 0)
  }, [thumb])
  return (
    <span aria-hidden className="flex flex-none items-center justify-center" style={{ width: side, height: side }}>
      <span className="block overflow-hidden rounded-[2px] ring-1 ring-black/40" style={{ width: Math.max(4, box.width), height: Math.max(4, box.height), ...CHECKER }}>
        <canvas ref={ref} className="block h-full w-full" />
      </span>
    </span>
  )
}

/* ------------------------------------------------------------------ */
/* Rows                                                                */
/* ------------------------------------------------------------------ */

/** A row that names something and says its value at the right. */
export function ValueRow({ icon, name, value, children }: { icon?: ReactNode; name: ReactNode; value?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex h-7 items-center gap-2 text-[12px] text-ink">
      {icon}
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {value !== undefined && <span className="flex-none text-[11px] text-muted tabular-nums">{value}</span>}
      {children}
    </div>
  )
}

export { trackFill }
