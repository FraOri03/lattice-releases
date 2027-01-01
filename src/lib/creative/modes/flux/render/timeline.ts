import type { FluxEditor } from '../editor/editor'
import { clipsOf, endOf, firstEnding, sourceOf } from '../model/document'
import { formatTime, framesToSeconds, nominal, type Rate, type TimeFormat } from '../model/time'
import { easeName, type Ease } from '../model/animate'
import { isClip, isMedia, isSequence, isTwin, type ClipObject, type FluxTree, type MarkerColor, type SequenceObject } from '../model/types'
import { gainOf } from '../model/sounds'
import { isRemapped, propertyAt } from '../model/properties'
import { PEAKS_PER_SECOND } from '../media/heights'
import { paintPictures } from './clipPictures'
import { frameAt, RULER, xOf, type Row } from './layout'

/**
 * The timeline drawn (30.3): only what is in its window, however many clips the
 * sequence has. Colours are the theme's, read from the page.
 */

export interface Palette {
  bg: string
  panel: string
  panel2: string
  line: string
  ink: string
  muted: string
  accent: string
  /** What is selected: the environment's own pink. */
  chosen: string
  font: string
}

export function paletteOf(el: Element): Palette {
  const s = getComputedStyle(el)
  const v = (name: string) => s.getPropertyValue(name).trim()
  return { bg: v('--bg'), panel: v('--panel'), panel2: v('--panel2'), line: v('--bord'), ink: v('--ink'), muted: v('--muted'), accent: v('--accent'), chosen: v('--lattice-brand-flux'), font: s.fontFamily }
}

/** The labels' colours, of the kinds the app already names, and the red of what is deleted. */
export const MARKER_INK: Readonly<Record<MarkerColor, string>> = { blue: 'var(--kind-doc)', green: 'var(--kind-sheet)', amber: 'var(--kind-present)', red: '#f24822', violet: 'var(--kind-code)' }

/** What the pointer adds to what is drawn. */
export interface Over {
  clipId?: string | null
  marquee?: { x: number; y: number; width: number; height: number } | null
  /** Something carried in from a panel: where it would go. */
  drop?: { row: Row; at: number; duration: number } | null
}

const RADIUS = 6
const PAD = 3

/* --------------------------------- the ruler --------------------------------- */

/** How many frames apart the labels are, for them to have room: whole seconds, or whole parts of one. */
export function rulerStep(rate: Rate, scale: number, room = 92): number {
  const n = nominal(rate)
  const parts = [1, 2, 5, 10].filter((f) => f < n && n % f === 0)
  const seconds = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200].map((s) => s * n)
  return [...parts, ...seconds].find((f) => f * scale >= room) ?? Math.ceil(room / scale / (3600 * n)) * 3600 * n
}

/** A time as the ruler says it: without the hours there are none of, and without the frames when it counts seconds. */
export function rulerLabel(frame: number, s: SequenceObject['domain'], format: TimeFormat, step: number): string {
  if (format === 'frames') return String(frame)
  if (format === 'seconds') return framesToSeconds(frame, s.rate).toFixed(step >= nominal(s.rate) ? 0 : 2)
  const full = formatTime(frame + s.startAt, s.rate, s.dropFrame)
  const short = full.replace(/^00:/, '')
  // drop-frame labels are not on the round second after the first minute: the frames say so
  return step >= nominal(s.rate) && /[:;]00$/.test(short) ? short.slice(0, -3) : short
}

export function paintRuler(ctx: CanvasRenderingContext2D, e: FluxEditor, width: number, c: Palette, inks: Readonly<Record<MarkerColor, string>>): void {
  const s = e.sequence
  ctx.fillStyle = c.bg
  ctx.fillRect(0, 0, width, RULER)
  ctx.fillStyle = c.line
  ctx.fillRect(0, RULER - 1, width, 1)
  if (!s) return
  const { range, markers, rate } = s.domain
  if (range.in !== null || range.out !== null) {
    const a = Math.max(0, xOf(e, range.in ?? 0))
    const b = Math.min(width, xOf(e, range.out ?? Math.max(e.length, (range.in ?? 0) + 1)))
    if (b > a) {
      ctx.globalAlpha = 0.25
      ctx.fillStyle = c.accent
      ctx.fillRect(a, 0, b - a, RULER - 1)
      ctx.globalAlpha = 1
    }
    ctx.fillStyle = c.accent
    if (range.in !== null) ctx.fillRect(xOf(e, range.in), 0, 2, RULER - 1)
    if (range.out !== null) ctx.fillRect(xOf(e, range.out) - 2, 0, 2, RULER - 1)
  }
  const step = rulerStep(rate, e.view.scale)
  ctx.font = `10px ${c.font}`
  ctx.textBaseline = 'middle'
  const small = step % 5 === 0 ? step / 5 : step % 2 === 0 ? step / 2 : step
  for (let f = Math.max(0, Math.floor(e.view.left / small) * small); xOf(e, f) < width; f += small) {
    const x = Math.round(xOf(e, f))
    const whole = f % step === 0
    ctx.fillStyle = c.line
    ctx.fillRect(x, whole ? 14 : 21, 1, whole ? 13 : 6)
    if (!whole) continue
    ctx.fillStyle = c.muted
    ctx.fillText(rulerLabel(f, s.domain, e.preferences.timeFormat, step), x + 5, 10)
  }
  for (const m of markers) {
    const x = xOf(e, m.at)
    if (x < -8 || x > width + 8) continue
    ctx.fillStyle = inks[m.color]
    ctx.beginPath()
    ctx.moveTo(x - 4, 14)
    ctx.lineTo(x + 5, 14)
    ctx.lineTo(x + 5, 21)
    ctx.lineTo(x + 0.5, 26)
    ctx.lineTo(x - 4, 21)
    ctx.closePath()
    ctx.fill()
  }
}

/* --------------------------------- the lanes --------------------------------- */

export interface LanesPaint {
  rows: readonly Row[]
  width: number
  height: number
  /** How far down the lanes are scrolled. */
  top: number
  over: Over
  offline: ReadonlySet<string>
  words: { offline: string }
}

export function paintLanes(ctx: CanvasRenderingContext2D, e: FluxEditor, p: LanesPaint, c: Palette): void {
  ctx.fillStyle = c.bg
  ctx.fillRect(0, 0, p.width, p.height)
  const tree = e.shown?.tree
  if (!tree) return
  const from = frameAt(e, 0)
  const to = frameAt(e, p.width)
  ctx.font = `12px ${c.font}`
  ctx.textBaseline = 'middle'
  for (const row of p.rows) {
    const y = row.y - p.top
    if (y + row.height < 0 || y > p.height) continue
    if (row.property) {
      paintKeys(ctx, e, tree, row, y, p, c)
      continue
    }
    if (e.gap?.trackId === row.track.id) paintGap(ctx, e, tree, row, y, c)
    const clips = clipsOf(tree, row.track.id)
    for (let i = firstEnding(clips, from - 1); i < clips.length && clips[i].domain.start <= to; i++) paintClip(ctx, e, tree, clips[i], row, y, p, c)
    if (row.track.flags.locked) {
      ctx.globalAlpha = 0.35
      ctx.fillStyle = c.bg
      ctx.fillRect(0, y, p.width, row.height)
      ctx.globalAlpha = 1
    }
    ctx.fillStyle = c.line
    ctx.fillRect(0, y + row.height - 1, p.width, 1)
  }
  const { drop, marquee } = p.over
  if (drop) {
    ctx.globalAlpha = 0.3
    ctx.fillStyle = c.accent
    box(ctx, xOf(e, drop.at), drop.row.y - p.top + PAD, Math.max(4, drop.duration * e.view.scale), drop.row.height - PAD * 2 - 1)
    ctx.fill()
    ctx.globalAlpha = 1
  }
  if (e.snappedAt !== null) {
    ctx.fillStyle = c.chosen
    ctx.fillRect(Math.round(xOf(e, e.snappedAt)), 0, 1, p.height)
  }
  if (marquee) {
    ctx.fillStyle = c.accent
    ctx.strokeStyle = c.accent
    ctx.globalAlpha = 0.15
    ctx.fillRect(marquee.x, marquee.y - p.top, marquee.width, marquee.height)
    ctx.globalAlpha = 1
    ctx.strokeRect(marquee.x + 0.5, marquee.y - p.top + 0.5, marquee.width, marquee.height)
  }
}

function box(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.beginPath()
  ctx.roundRect(x, y, Math.max(1, w), h, Math.min(RADIUS, w / 2))
}

function paintGap(ctx: CanvasRenderingContext2D, e: FluxEditor, tree: FluxTree, row: Row, y: number, c: Palette): void {
  let from = 0
  for (const clip of clipsOf(tree, row.track.id)) {
    if (clip.domain.start > e.gap!.frame) {
      ctx.strokeStyle = c.chosen
      ctx.setLineDash([4, 3])
      box(ctx, xOf(e, from) + 0.5, y + PAD + 0.5, (clip.domain.start - from) * e.view.scale - 1, row.height - PAD * 2 - 2)
      ctx.stroke()
      ctx.setLineDash([])
      return
    }
    from = endOf(clip)
  }
}

function paintClip(ctx: CanvasRenderingContext2D, e: FluxEditor, tree: FluxTree, clip: ClipObject, row: Row, y: number, p: LanesPaint, c: Palette): void {
  const x = xOf(e, clip.domain.start)
  // a hair between two that touch
  const w = Math.max(1, clip.domain.duration * e.view.scale - 1)
  const top = y + PAD
  const h = row.height - PAD * 2 - 1
  const chosen = e.selected.has(clip.id)
  const over = p.over.clipId === clip.id
  const off = !clip.domain.enabled || row.track.flags.hidden || (row.track.domain.kind === 'audio' && row.track.domain.muted)
  // thinner than a line can be seen: a block of colour, and nothing in it
  if (w < 3) {
    ctx.fillStyle = chosen ? c.chosen : off ? c.line : c.accent
    ctx.fillRect(x, top, w, h)
    return
  }
  ctx.save()
  box(ctx, x, top, w, h)
  ctx.fillStyle = over && !chosen ? c.bg : c.panel2
  ctx.fill()
  ctx.clip()
  const source = sourceOf(tree, clip.domain.source)
  const gone = isMedia(source) && p.offline.has(source.id)
  const pictured = row.track.domain.kind === 'video' && isMedia(source) && !gone && !off && paintPictures(ctx, e, clip, source, x, top, w, h, p.width)
  if (row.track.domain.kind === 'audio' && isMedia(source) && !gone) paintSound(ctx, e, clip, source.domain.file, x, top, w, h, p.width, off ? c.muted : c.accent)
  if (gone) {
    ctx.strokeStyle = c.line
    ctx.lineWidth = 4
    ctx.beginPath()
    for (let i = Math.max(x, 0) - ((Math.max(x, 0) - x) % 12) - h; i < Math.min(x + w, p.width); i += 12) {
      ctx.moveTo(i, top + h)
      ctx.lineTo(i + h, top)
    }
    ctx.stroke()
    ctx.lineWidth = 1
  }
  const { enter, leave, keys, effects } = clip.domain
  if (enter) paintPassage(ctx, x, top, enter.duration * e.view.scale, h, 'enter', c)
  if (leave) paintPassage(ctx, x + w - leave.duration * e.view.scale, top, leave.duration * e.view.scale, h, 'leave', c)
  if (keys && w > 12) {
    // its keys, small, along the bottom: that it moves, and when
    const marks = new Set(Object.values(keys).flatMap((list) => list.map((k) => k.at)))
    ctx.fillStyle = chosen ? c.chosen : c.muted
    for (const at of marks) {
      const kx = x + at * e.view.scale
      if (at < 0 || at > clip.domain.duration || kx < -4 || kx > p.width + 4) continue
      ctx.beginPath()
      ctx.moveTo(kx, top + h - 7)
      ctx.lineTo(kx + 3, top + h - 4)
      ctx.lineTo(kx, top + h - 1)
      ctx.lineTo(kx - 3, top + h - 4)
      ctx.fill()
    }
  }
  if (w > 26) {
    // the name stays in sight while its clip runs off the left
    const left = Math.max(x, 0) + 9
    const { num, den } = clip.domain.speed
    const speed = isRemapped(clip.domain) ? ' ⏱' : num !== den || clip.domain.reversed ? ` ${clip.domain.reversed ? '−' : ''}${Math.round((num / den) * 100)}%` : ''
    const name = `${isSequence(source) ? '▤ ' : isTwin(source) ? '⧉ ' : ''}${clip.name}${speed}${effects?.some((f) => f.on) ? ' · fx' : ''}${gone ? ` · ${p.words.offline}` : ''}`
    if (pictured) {
      // on a pane of its own, or it could not be read over them
      ctx.globalAlpha = 0.82
      ctx.fillStyle = c.panel2
      ctx.fillRect(left - 9, top, Math.min(w, ctx.measureText(name).width + 18), 18)
      ctx.globalAlpha = 1
    }
    ctx.fillStyle = off || gone ? c.muted : c.ink
    if (row.track.domain.kind === 'audio' && !gone) {
      ctx.shadowColor = c.panel2
      ctx.shadowBlur = 4
    }
    ctx.fillText(name, left, pictured ? top + 9.5 : top + h / 2 + 0.5)
    ctx.shadowBlur = 0
  }
  ctx.restore()
  ctx.strokeStyle = chosen ? c.chosen : off ? c.line : over ? c.ink : c.accent
  ctx.lineWidth = chosen ? 2 : 1
  const inset = chosen ? 1 : 0.5
  box(ctx, x + inset, top + inset, w - inset * 2, h - inset * 2)
  ctx.stroke()
  ctx.lineWidth = 1
  const at = e.editPoint
  if (at?.clipId === clip.id && w > 8) {
    // the edge the numbers are about
    ctx.fillStyle = c.chosen
    ctx.fillRect(at.edge === 'head' ? x : x + w - 4, top, 4, h)
  }
}

/** The mark of a key says how the value goes on from it, as the frames draw them. */
function keyMark(ctx: CanvasRenderingContext2D, x: number, y: number, ease: Ease, r: number): void {
  const name = easeName(ease)
  ctx.beginPath()
  if (name === 'hold') ctx.rect(x - r + 1, y - r + 1, r * 2 - 2, r * 2 - 2)
  else if (name === 'linear') {
    ctx.moveTo(x, y - r)
    ctx.lineTo(x + r, y)
    ctx.lineTo(x, y + r)
    ctx.lineTo(x - r, y)
    ctx.closePath()
  } else if (name === 'easeIn' || name === 'easeOut') {
    const s = name === 'easeIn' ? 1 : -1
    ctx.moveTo(x - r * 0.7 * s, y - r)
    ctx.lineTo(x + r * 0.2 * s, y - r)
    ctx.lineTo(x + r * 0.9 * s, y)
    ctx.lineTo(x + r * 0.2 * s, y + r)
    ctx.lineTo(x - r * 0.7 * s, y + r)
    ctx.lineTo(x, y)
    ctx.closePath()
  } else if (typeof ease === 'string') ctx.arc(x, y, r - 0.5, 0, Math.PI * 2)
  else {
    ctx.moveTo(x - r * 0.8, y - r)
    ctx.lineTo(x + r * 0.8, y - r)
    ctx.lineTo(x + r * 0.25, y)
    ctx.lineTo(x + r * 0.8, y + r)
    ctx.lineTo(x - r * 0.8, y + r)
    ctx.lineTo(x - r * 0.25, y)
    ctx.closePath()
  }
  ctx.fill()
}

function paintKeys(ctx: CanvasRenderingContext2D, e: FluxEditor, tree: FluxTree, row: Row, y: number, p: LanesPaint, c: Palette): void {
  const { clipId, name } = row.property!
  const clip = tree.objects[clipId]
  if (!isClip(clip)) return
  const middle = y + row.height / 2
  const [a, b] = [Math.max(0, xOf(e, clip.domain.start)), Math.min(p.width, xOf(e, endOf(clip)))]
  if (b > a) {
    ctx.fillStyle = c.panel
    ctx.fillRect(a, y, b - a, row.height - 1)
  }
  const keys = clip.domain.keys?.[name] ?? []
  const xs = keys.map((k) => {
    const chosen = e.keys.some((r) => r.clipId === clipId && r.name === name && r.at === k.at)
    return { x: xOf(e, clip.domain.start + k.at + (chosen ? e.keyDrag : 0)), chosen, ease: k.ease }
  })
  ctx.fillStyle = c.line
  if (xs.length > 1) ctx.fillRect(xs[0].x, middle - 0.5, xs[xs.length - 1].x - xs[0].x, 1)
  for (const k of xs) {
    if (k.x < -8 || k.x > p.width + 8) continue
    ctx.fillStyle = k.chosen ? c.accent : c.ink
    keyMark(ctx, k.x, middle, k.ease, 5)
  }
  ctx.fillStyle = c.line
  ctx.fillRect(0, y + row.height - 1, p.width, 1)
}

/** A transition: a wedge at the edge it is on, as long as it lasts. */
function paintPassage(ctx: CanvasRenderingContext2D, x: number, top: number, w: number, h: number, how: 'enter' | 'leave', c: Palette): void {
  const [a, b] = how === 'enter' ? [x, x + w] : [x + w, x]
  ctx.globalAlpha = 0.28
  ctx.fillStyle = c.accent
  ctx.fillRect(x, top, w, h)
  ctx.globalAlpha = 1
  ctx.strokeStyle = c.accent
  ctx.beginPath()
  ctx.moveTo(a, top + h)
  ctx.lineTo(b, top)
  ctx.stroke()
}

function paintSound(ctx: CanvasRenderingContext2D, e: FluxEditor, clip: ClipObject, file: Parameters<FluxEditor['media']['loudness']>[0], x: number, top: number, w: number, h: number, width: number, ink: string): void {
  const peaks = e.media.loudness(file)
  const s = e.sequence
  if (!peaks || !s) return
  const { gain } = clip.domain
  const perFrame = framesToSeconds(1, s.domain.rate) * PEAKS_PER_SECOND
  const at = (px: number) => {
    return propertyAt(clip.domain, 'time', (px - x) / e.view.scale) * perFrame
  }
  const loud = gainOf(gain) / 255
  const middle = top + h / 2
  ctx.fillStyle = ink
  ctx.globalAlpha = 0.55
  for (let px = Math.max(0, Math.floor(x)); px < Math.min(width, x + w); px++) {
    const [a, b] = [at(px), at(px + 1)]
    let most = 0
    for (let i = Math.max(0, Math.floor(Math.min(a, b))); i <= Math.max(a, b) && i < peaks.length; i++) if (peaks[i] > most) most = peaks[i]
    const half = Math.min(1, most * loud) * (h / 2 - 2)
    ctx.fillRect(px, middle - half, 1, Math.max(1, half * 2))
  }
  ctx.globalAlpha = 1
}
