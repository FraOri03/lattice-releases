import type { FluxEditor } from '../editor/editor'
import { clipsOf } from '../model/document'
import { propertyAt } from '../model/properties'
import { framesToSeconds } from '../model/time'
import type { ClipObject, MediaObject } from '../model/types'
import { xOf, type Row } from './layout'
import type { Palette } from './timeline'

/** What a clip shows of its own film on the timeline, and the whole sequence in little under it (30.3). */

/** Narrower than this there is nothing to see in one. */
const NARROWEST = 36

/** Pictures of the film along a clip, each where it is; whether there were any. */
export function paintPictures(ctx: CanvasRenderingContext2D, e: FluxEditor, clip: ClipObject, media: MediaObject, x: number, top: number, w: number, h: number, width: number): boolean {
  const { file, kind } = media.domain
  const s = e.sequence
  if (!s || kind === 'audio' || w < NARROWEST || h < 16 || !e.preferences.thumbnails) return false
  const strip = e.media.strip(file, media.name)
  if (!strip) return false
  const tile = strip.width * (h / strip.height)
  // counted from where the clip begins, so that they stay where they are while the timeline is scrolled
  for (let px = x + Math.floor((Math.max(0, x) - x) / tile) * tile; px < Math.min(width, x + w); px += tile) {
    const seconds = framesToSeconds(propertyAt(clip.domain, 'time', Math.min(clip.domain.duration - 1, (px - x + tile / 2) / e.view.scale)), s.domain.rate)
    const i = Math.min(strip.count - 1, Math.max(0, Math.floor(seconds / strip.every)))
    ctx.drawImage(strip.picture, i * strip.width, 0, strip.width, strip.height, px, top, tile, h)
  }
  return true
}

/** All of the sequence at once: a line to a track, and what is on each. */
export function paintMap(ctx: CanvasRenderingContext2D, e: FluxEditor, rows: readonly Row[], width: number, height: number, whole: number, c: Palette): void {
  ctx.fillStyle = c.bg
  ctx.fillRect(0, 0, width, height)
  const tree = e.shown?.tree
  const tracks = rows.filter((r) => !r.property)
  if (!tree || !tracks.length) return
  const each = Math.min(4, (height - 2) / tracks.length)
  const from = (height - each * tracks.length) / 2
  tracks.forEach((r, i) => {
    // one after another and as close as a pixel, they are one line: no more is drawn than can be seen
    let end = -1
    for (const clip of clipsOf(tree, r.track.id)) {
      const a = Math.max(end, Math.floor((clip.domain.start / whole) * width))
      const b = Math.ceil(((clip.domain.start + clip.domain.duration) / whole) * width)
      if (b <= a) continue
      ctx.fillStyle = e.selected.has(clip.id) ? c.chosen : clip.domain.enabled ? c.accent : c.line
      ctx.fillRect(a, from + i * each, Math.max(1, b - a), Math.max(1, each - 1))
      end = b
    }
  })
}

/** The frames that are heavy to draw, along the ruler: green is drawn already. */
export function paintReady(ctx: CanvasRenderingContext2D, e: FluxEditor, stretches: readonly { from: number; to: number; ready: boolean }[], width: number, y: number): void {
  for (const s of stretches) {
    const [a, b] = [Math.max(0, xOf(e, s.from)), Math.min(width, xOf(e, s.to))]
    if (b <= a) continue
    ctx.fillStyle = s.ready ? '#1f9d63' : '#d99a1c'
    ctx.fillRect(a, y, Math.max(1, b - a), 2)
  }
}

/** Where people have said something: a ring at the moment, a line along the stretch. */
export function paintRemarks(ctx: CanvasRenderingContext2D, e: FluxEditor, remarks: readonly { at: number; to: number; sequenceId: string | null }[], width: number, c: Palette): void {
  for (const r of remarks) {
    if (r.sequenceId && r.sequenceId !== e.sequenceId) continue
    const x = xOf(e, r.at)
    const to = xOf(e, r.to)
    if (to < -6 || x > width + 6) continue
    ctx.fillStyle = c.chosen
    if (to > x) ctx.fillRect(Math.max(0, x), 5, Math.min(width, to) - Math.max(0, x), 2)
    ctx.beginPath()
    ctx.arc(x, 6, 4, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = c.bg
    ctx.beginPath()
    ctx.arc(x, 6, 1.5, 0, Math.PI * 2)
    ctx.fill()
  }
}
