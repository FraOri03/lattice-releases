import { placeLabels, type LabelBox } from '@/lib/graph/graphGeometry'
import type { SceneTheme } from './engine'

const FONT = 'Inter, system-ui, sans-serif'
const TITLE = `600 12px ${FONT}`
const NOTE = `400 10.5px ${FONT}`
const PLAIN = `500 11px ${FONT}`
const MARK = `500 10.5px ${FONT}`
const ROW = 36
/** Narrower than this there is no margin to write in: names go beside their items. */
export const MARGIN_MIN_WIDTH = 720

/** An item to name in the margin, with a hairline to where it is. */
export interface Callout {
  readonly id: string
  readonly title: string
  readonly note: string
  readonly color: string
  readonly x: number
  readonly y: number
  /** The item's own radius on screen: the line starts at its edge. */
  readonly r: number
}

/** A name written where the thing is. */
export interface Caption {
  readonly text: string
  readonly x: number
  readonly y: number
  readonly mark: boolean
}

interface Standing extends Callout {
  side: -1 | 1
  at: number
  want: number
  alpha: number
  live: boolean
}

export const shorten = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)

/** Rows at least `gap` apart, as near as they can be to where each wants to be. In place, sorted by `want`. */
export function spreadRows(rows: { want: number }[], gap: number, top: number, bottom: number): void {
  rows.sort((a, b) => a.want - b.want)
  for (let i = 0; i < rows.length; i++) rows[i].want = Math.max(rows[i].want, i ? rows[i - 1].want + gap : top)
  for (let i = rows.length - 1; i >= 0; i--) rows[i].want = Math.min(rows[i].want, i === rows.length - 1 ? bottom : rows[i + 1].want - gap)
}

/**
 * The words around a form, drawn on the canvas over it.
 *
 * A body covered in names is unreadable and hides itself, so its few names
 * stand in the margins like the plate of an atlas, each with a hairline to what
 * it names. They glide to their row and fade as the body turns.
 */
export class Annotations {
  private readonly standing = new Map<string, Standing>()

  constructor(private readonly ctx: CanvasRenderingContext2D) {}

  reset(): void {
    this.standing.clear()
  }

  /** Whether `id` has its place already: it may keep it a little longer than a newcomer could take it. */
  has(id: string): boolean {
    return this.standing.get(id)?.live === true
  }

  /** Draws the margins. True while something is still gliding or fading. */
  callouts(
    list: readonly Callout[],
    view: {
      w: number
      h: number
      cx: number
      reach: number
      keepClear: number
    },
    theme: SceneTheme,
    dt: number,
    still: boolean,
  ): boolean {
    const { ctx, standing } = this
    for (const s of standing.values()) s.live = false
    for (const c of list) {
      const was = standing.get(c.id)
      const lean = c.x - view.cx
      const side = was && Math.abs(lean) < 30 ? was.side : lean < 0 ? -1 : 1
      // crossing over starts afresh on the other side: a name never flies across the body
      const same = was?.side === side
      standing.set(c.id, {
        ...c,
        side,
        at: same ? was!.at : NaN,
        want: c.y,
        alpha: same ? was!.alpha : 0,
        live: true,
      })
    }
    let moving = false
    for (const side of [-1, 1] as const) {
      const rows = [...standing.values()].filter((s) => s.live && s.side === side)
      spreadRows(rows, ROW, 34, view.h - Math.max(84, side < 0 ? view.keepClear + 40 : 0))
    }
    const step = still ? 1 : 1 - Math.exp(-dt * 7)
    for (const s of [...standing.values()]) {
      if (Number.isNaN(s.at)) s.at = s.want
      s.at += (s.want - s.at) * step
      s.alpha += ((s.live ? 1 : 0) - s.alpha) * step
      if (!s.live && s.alpha < 0.02) {
        standing.delete(s.id)
        continue
      }
      if (Math.abs(s.want - s.at) > 0.3 || (s.live && s.alpha < 0.98) || !s.live) moving = true
      const column = view.cx + s.side * view.reach
      const x = s.side < 0 ? Math.max(150, column) : Math.min(view.w - 150, column)
      const elbow = x - s.side * 20
      const dx = elbow - s.x
      const dy = s.at - s.y
      const l = Math.hypot(dx, dy) || 1
      ctx.globalAlpha = s.alpha * 0.55
      ctx.strokeStyle = theme.ink
      ctx.lineWidth = 0.75
      ctx.beginPath()
      ctx.moveTo(s.x + (dx / l) * (s.r + 2), s.y + (dy / l) * (s.r + 2))
      ctx.lineTo(elbow, s.at)
      ctx.lineTo(x - s.side * 6, s.at)
      ctx.stroke()
      ctx.globalAlpha = s.alpha
      ctx.textAlign = s.side < 0 ? 'right' : 'left'
      ctx.textBaseline = 'middle'
      ctx.font = TITLE
      ctx.fillStyle = theme.ink
      ctx.fillText(s.title, x, s.at)
      const width = 5
      ctx.fillStyle = s.color
      ctx.beginPath()
      ctx.arc(x + s.side * width * 0.5, s.at + 15, 2.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.font = NOTE
      ctx.fillStyle = theme.muted
      ctx.fillText(s.note, x + s.side * (width + 5), s.at + 15)
    }
    ctx.globalAlpha = 1
    return moving
  }

  /** Names in place, the first of any two that would touch. */
  captions(list: readonly Caption[], cap: number, theme: SceneTheme): void {
    const { ctx } = this
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    ctx.lineWidth = 3.5
    ctx.strokeStyle = theme.bg
    const boxed: (Caption & { box: LabelBox })[] = list.map((c) => {
      ctx.font = c.mark ? MARK : PLAIN
      const width = ctx.measureText(c.text).width
      return {
        ...c,
        box: { x: c.x - width / 2 - 6, y: c.y - 9, w: width + 12, h: 18 },
      }
    })
    for (const c of placeLabels(boxed, cap)) {
      ctx.font = c.mark ? MARK : PLAIN
      ctx.globalAlpha = 0.85
      ctx.strokeText(c.text, c.x, c.y)
      ctx.globalAlpha = 1
      ctx.fillStyle = c.mark ? theme.muted : theme.ink
      ctx.fillText(c.text, c.x, c.y)
    }
  }
}
