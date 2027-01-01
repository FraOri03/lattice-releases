import { useEffect, useRef, useState } from 'react'
import { hostOf } from '@/lib/creative/modes/flux/editor/commands'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { measure as measured } from '@/lib/creative/modes/flux/render/scopesClient'
import { SCOPE, type Reading } from '@/lib/creative/modes/flux/render/scopes'
import { Facts } from './FluxMotionPanels'
import { Note, Panel, Section } from './fluxFields'
import { useFluxText } from './useFlux'

/** Measuring colour (30.8); correcting it is `FluxGradePanels.tsx`. */

const COLUMNS = 192
const ROWS = 108

export function FluxScopesPanel({ editor }: { editor: FluxEditor }) {
  const w = useFluxText().colour
  const player = hostOf(editor)?.program
  const [levels, setLevels] = useState<{ least: number; most: number } | null>(null)
  const wave = useRef<HTMLCanvasElement>(null)
  const parade = useRef<HTMLCanvasElement>(null)
  const vector = useRef<HTMLCanvasElement>(null)
  const histogram = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!player) return
    const small = document.createElement('canvas')
    small.width = COLUMNS
    small.height = ROWS
    const ctx = small.getContext('2d', { willReadFrequently: true })
    let raf = 0
    let last = 0
    let [busy, again, gone] = [false, false, false]
    const measure = () => {
      raf = 0
      const from = player.surface
      if (!ctx || !from?.width || player.shown < 0) return setLevels(null)
      // the picture first: while it plays, ten times a second is often enough to follow
      if (player.state.playing && performance.now() - last < 100) return
      // one at a time: the next is of what is there when this one is done
      if (busy) return void (again = true)
      last = performance.now()
      ctx.drawImage(from, 0, 0, COLUMNS, ROWS)
      busy = true
      void measured(ctx.getImageData(0, 0, COLUMNS, ROWS).data, COLUMNS, ROWS).then((r) => {
      busy = false
      if (gone) return
      if (again) (again = false), later()
      paintWave(wave.current, r, [[r.luma, [190, 230, 255]]])
      paintParade(parade.current, r)
      paintVector(vector.current, r)
      paintHistogram(histogram.current, r)
      setLevels((was) => (was && Math.abs(was.least - r.least) < 0.5 && Math.abs(was.most - r.most) < 0.5 ? was : { least: r.least, most: r.most }))
      })
    }
    const later = () => void (raf ||= requestAnimationFrame(measure))
    later()
    const off = player.onDrawn(later)
    return () => {
      gone = true
      off()
      cancelAnimationFrame(raf)
    }
  }, [player])
  const scope = (ref: typeof wave, label: string, className = 'h-32 w-full') => (
    <Section title={label}>
      <canvas ref={ref} role="img" aria-label={label} className={`rounded-md bg-black ${className}`} />
    </Section>
  )
  return (
    <Panel>
      {!levels && <Note>{w.nothing}</Note>}
      {scope(wave, w.waveform)}
      {levels && (
        <Facts
          rows={[
            [w.most, `${levels.most.toFixed(1)} IRE`],
            [w.least, `${levels.least.toFixed(1)} IRE`],
          ]}
        />
      )}
      {scope(parade, w.parade)}
      {scope(vector, w.vectorscope, 'mx-auto aspect-square w-48')}
      {scope(histogram, w.histogram, 'h-20 w-full')}
    </Panel>
  )
}

const surfaceOf = (c: HTMLCanvasElement | null, width: number, height: number) => {
  if (!c) return null
  if (c.width !== width) c.width = width
  if (c.height !== height) c.height = height
  return c.getContext('2d')
}

/** Points that pile up are brighter, and one alone is seen too. */
const glow = (n: number) => (n ? Math.min(1, 0.25 + n / 6) : 0)

function plot(image: ImageData, left: number, r: Reading, counts: Uint32Array, [red, green, blue]: readonly number[]): void {
  for (let x = 0; x < r.columns; x++)
    for (let l = 0; l < SCOPE; l++) {
      const a = glow(counts[x * SCOPE + l])
      if (!a) continue
      const i = ((SCOPE - 1 - l) * image.width + left + x) * 4
      image.data[i] = red * a
      image.data[i + 1] = green * a
      image.data[i + 2] = blue * a
      image.data[i + 3] = 255
    }
}

function lines(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.fillStyle = 'rgba(255,255,255,0.14)'
  for (let i = 0; i <= 4; i++) ctx.fillRect(0, Math.min(height - 1, Math.round((height * i) / 4)), width, 1)
}

function paintWave(c: HTMLCanvasElement | null, r: Reading, of: readonly (readonly [Uint32Array, readonly number[]])[]): void {
  const ctx = surfaceOf(c, r.columns, SCOPE)
  if (!ctx) return
  const image = ctx.createImageData(r.columns, SCOPE)
  for (const [counts, ink] of of) plot(image, 0, r, counts, ink)
  ctx.putImageData(image, 0, 0)
  lines(ctx, r.columns, SCOPE)
}

function paintParade(c: HTMLCanvasElement | null, r: Reading): void {
  const ctx = surfaceOf(c, r.columns * 3 + 8, SCOPE)
  if (!ctx) return
  const image = ctx.createImageData(r.columns * 3 + 8, SCOPE)
  plot(image, 0, r, r.red, [255, 90, 90])
  plot(image, r.columns + 4, r, r.green, [90, 255, 110])
  plot(image, r.columns * 2 + 8, r, r.blue, [110, 140, 255])
  ctx.putImageData(image, 0, 0)
  lines(ctx, r.columns * 3 + 8, SCOPE)
}

function paintVector(c: HTMLCanvasElement | null, r: Reading): void {
  const ctx = surfaceOf(c, SCOPE, SCOPE)
  if (!ctx) return
  const image = ctx.createImageData(SCOPE, SCOPE)
  for (let i = 0; i < r.chroma.length; i++) {
    const a = glow(r.chroma[i])
    if (!a) continue
    // each point in the colour it stands for
    const [cb, cr] = [(i % SCOPE) - 128, 127 - Math.floor(i / SCOPE)]
    image.data[i * 4] = Math.min(255, Math.max(40, 150 + 1.5748 * cr)) * a
    image.data[i * 4 + 1] = Math.min(255, Math.max(40, 150 - 0.1873 * cb - 0.4681 * cr)) * a
    image.data[i * 4 + 2] = Math.min(255, Math.max(40, 150 + 1.8556 * cb)) * a
    image.data[i * 4 + 3] = 255
  }
  ctx.putImageData(image, 0, 0)
  ctx.strokeStyle = 'rgba(255,255,255,0.2)'
  ctx.beginPath()
  ctx.arc(128, 128, 112, 0, Math.PI * 2)
  ctx.moveTo(16, 128)
  ctx.lineTo(240, 128)
  ctx.moveTo(128, 16)
  ctx.lineTo(128, 240)
  // the line faces of any skin lie along
  ctx.moveTo(128, 128)
  ctx.lineTo(128 - Math.cos((57 * Math.PI) / 180) * 112, 128 - Math.sin((57 * Math.PI) / 180) * 112)
  ctx.stroke()
}

function paintHistogram(c: HTMLCanvasElement | null, r: Reading): void {
  const ctx = surfaceOf(c, SCOPE, 100)
  if (!ctx) return
  ctx.clearRect(0, 0, SCOPE, 100)
  ctx.globalCompositeOperation = 'lighter'
  const all = [r.histogram.red, r.histogram.green, r.histogram.blue]
  // black and white bars are not let flatten the rest
  const most = Math.max(1, ...all.map((h) => Math.max(...h.subarray(2, 254))))
  all.forEach((h, i) => {
    ctx.fillStyle = ['#c33', '#3b3', '#36d'][i]
    for (let l = 0; l < SCOPE; l++) if (h[l]) ctx.fillRect(l, 100 - Math.min(100, (h[l] / most) * 96), 1, 100)
  })
  ctx.globalCompositeOperation = 'source-over'
}
