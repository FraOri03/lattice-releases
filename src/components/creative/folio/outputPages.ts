import type { Rect } from '@/lib/creative/object/bounds'
import { compositeSeparations, coverageStats, plateImage, totalInk } from '@/lib/creative/services/separations'
import type { SeparationResult } from '@/lib/creative/modes/trace/render/separations'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { engineOf, flatAreasOf, marksOf, outputKey, planOf, plateSteps } from '@/lib/creative/modes/folio/editor/output'
import { pageContent } from '@/lib/creative/modes/folio/render/page'
import type { FlatArea } from '@/lib/creative/modes/folio/render/printList'
import type { PlacedPage } from '@/lib/creative/modes/folio/model/spreads'

/**
 * Pages as their plates print, over the pages as they are drawn (29.12): made a
 * page at a time while nothing else is going on, and shown until the page changes
 * — then still shown, where it was, until the new one is made.
 */

/** The most pixels a page's plates are made at: past it they are coarser than the screen, and the preview says so. */
const MOST = 900_000
/** Pages kept, and more when more are on screen: each is a field of numbers for every ink. */
const PAGES = 4
const WAIT_MS = 140
/** What a page is first shown at, in pixels to a point. */
const COARSE = 0.5

interface Kept {
  key: string
  from: readonly unknown[]
  scale: number
  region: Rect
  sep: SeparationResult
  areas: readonly FlatArea[] | null
  look: string
  image: HTMLCanvasElement | null
}

export class OutputPages {
  private readonly pages = new Map<string, Kept>()
  private seen: ReadonlySet<string> = new Set()
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly editor: FolioEditor,
    private readonly redraw: () => void,
  ) {}

  /** What is on screen: the page worked on is made first, and none of them is let go for another. */
  want(pages: readonly PlacedPage[], scale: number): void {
    this.seen = new Set(pages.map((p) => p.page.id))
    const now = this.editor.currentPage?.page.id
    const next = [...pages].sort((a, b) => Number(b.page.id === now) - Number(a.page.id === now)).find((p) => !this.current(this.pages.get(p.page.id), p, scale))
    if (next) this.make(next, scale)
  }

  /** Draw the plates of a page, whose corner is at the origin of `ctx`; `scale` is pixels to a point. */
  paint(ctx: CanvasRenderingContext2D, placed: PlacedPage, scale: number): void {
    const { output } = this.editor
    const have = this.pages.get(placed.page.id)
    if (!have) return
    const shown = have.sep.inks.map((i) => !output.hidden.includes(i.name))
    const plates = output.mode === 'separations' ? shown : undefined
    const look = `${output.mode}|${plates?.join() ?? ''}|${output.grey}|${output.highlight}|${this.editor.shown?.print.limit}`
    if (have.look !== look || !have.image) {
      have.image = this.compose(have, plates)
      have.look = look
    }
    const { region } = have
    if (have.image) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, placed.width, placed.height)
      ctx.clip()
      ctx.drawImage(have.image, region.x, region.y, have.sep.width / have.scale, have.sep.height / have.scale)
      ctx.restore()
    }
    if (output.mode === 'flattened') this.hatch(ctx, (have.areas ??= flatAreasOf(this.editor, placed)), scale)
  }

  /** What a page looks like now is what these plates are of. */
  private fresh(have: Kept | undefined, placed: PlacedPage): boolean {
    if (!have || have.key !== outputKey(this.editor)) return false
    const from = pageContent(this.editor.layout, placed, 1).from
    return from.length === have.from.length && from.every((x, i) => x === have.from[i])
  }

  private finest = (placed: PlacedPage, scale: number) => Math.min(scale, Math.sqrt(MOST / Math.max(1, placed.width * placed.height)))

  private current(have: Kept | undefined, placed: PlacedPage, scale: number): boolean {
    const best = this.finest(placed, scale)
    return this.fresh(have, placed) && have!.scale >= best * 0.8 && have!.scale <= best * 2.5
  }

  /**
   * Send for a page's plates: a plate at a time, letting go of the window between
   * them, and coarse before fine, so that something true is there at once. Given
   * up as soon as the page is no longer what they are being made of.
   */
  private make(placed: PlacedPage, scale: number): void {
    if (this.timer) return
    const { editor } = this
    const id = placed.page.id
    let steps: Generator<void, SeparationResult> | null = null
    let at = { key: '', from: [] as readonly unknown[], scale: 0, placed }
    const gone = () => editor.isDisposed || editor.output.mode === 'off' || !editor.shown || !editor.layout.pages.byId.has(id)
    const turn = () => {
      this.timer = null
      if (gone()) return
      const now = editor.layout.pages.byId.get(id)!
      if (!steps) {
        const best = this.finest(now, scale)
        const have = this.pages.get(id)
        const first = best > COARSE && !this.fresh(have, now)
        at = { key: outputKey(editor), from: pageContent(editor.layout, now, 1).from, scale: first ? COARSE : best, placed: now }
        steps = plateSteps(editor, now, at.scale, { x: 0, y: 0, width: now.width, height: now.height })
      }
      const from = pageContent(editor.layout, now, 1).from
      if (from.length !== at.from.length || !from.every((x, i) => x === at.from[i])) return this.redraw()
      const step = steps.next()
      if (!step.done) {
        this.timer = setTimeout(turn)
        return
      }
      this.take(at, step.value, at.scale < scale * 0.99 && at.scale >= this.finest(now, scale) * 0.99)
    }
    this.timer = setTimeout(turn, WAIT_MS)
  }

  private take(at: { key: string; from: readonly unknown[]; scale: number; placed: PlacedPage }, sep: SeparationResult, reduced: boolean): void {
    const { editor } = this
    const { placed } = at
    const { id } = placed.page
    this.pages.delete(id)
    this.pages.set(id, { key: at.key, from: at.from, scale: at.scale, region: { x: 0, y: 0, width: placed.width, height: placed.height }, sep, areas: null, look: '', image: null })
    for (const old of this.pages.keys()) {
      if (this.pages.size <= PAGES) break
      if (this.seen.has(old) || old === id) continue
      this.pages.delete(old)
      editor.pageInk.delete(old)
    }
    const shown = sep.inks.map((i) => editor.output.mode !== 'separations' || !editor.output.hidden.includes(i.name))
    const ink = coverageStats(totalInk(sep, shown), editor.shown!.print.limit)
    editor.pageInk.set(id, { max: ink.max, overShare: ink.overShare, approximate: sep.approximate, reduced })
    editor.touch()
    this.redraw()
  }

  private compose(have: Kept, plates: readonly boolean[] | undefined): HTMLCanvasElement | null {
    const { sep } = have
    const { output, shown } = this.editor
    if (!shown) return null
    const engine = engineOf(shown)
    const only = plates && plates.filter(Boolean).length === 1 ? plates.indexOf(true) : -1
    const pixels = only >= 0 ? plateImage(sep, only, engine, output.grey) : compositeSeparations(sep, engine, plates)
    if (output.highlight && output.mode !== 'flattened') {
      const total = totalInk(sep, plates)
      const over = shown.print.limit + 0.005
      // stripes and not a colour: a page has every colour of its own
      for (let i = 0; i < total.length; i++) {
        if (total[i] <= over) continue
        const stripe = ((i % sep.width) + Math.floor(i / sep.width)) % 6
        if (stripe < 3) pixels.fill(stripe === 0 ? 255 : 0, i * 4, i * 4 + 3)
      }
    }
    const canvas = document.createElement('canvas')
    canvas.width = sep.width
    canvas.height = sep.height
    canvas.getContext('2d')?.putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, sep.width, sep.height), 0, 0)
    return canvas
  }

  /** What is drawn into pictures, outlined and struck through. */
  private hatch(ctx: CanvasRenderingContext2D, areas: readonly FlatArea[], scale: number): void {
    const px = 1 / scale
    for (const { area } of areas) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(area.x, area.y, area.width, area.height)
      ctx.clip()
      ctx.lineWidth = px * 2
      const step = 14 * px
      for (const [color, off] of [
        ['#000', 0],
        ['#fff', px * 2],
      ] as const) {
        ctx.strokeStyle = color
        ctx.beginPath()
        for (let x = area.x - area.height; x < area.x + area.width; x += step) {
          ctx.moveTo(x + off, area.y + area.height)
          ctx.lineTo(x + off + area.height, area.y)
        }
        ctx.stroke()
      }
      ctx.restore()
      ctx.strokeStyle = '#000'
      ctx.lineWidth = px * 2
      ctx.strokeRect(area.x, area.y, area.width, area.height)
    }
  }

  clear(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.pages.clear()
  }
}

/** The paper the marks of a page are on, under it. */
export function drawPrintPaper(ctx: CanvasRenderingContext2D, editor: FolioEditor, placed: PlacedPage): void {
  if (!editor.shown) return
  const { box } = marksOf(editor.shown, placed, 0)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(box.x, box.y, box.width, box.height)
}

/** The marks round a page, whose corner is at the origin of `ctx`: outside every other page of its spread, though it is printed alone. */
export function drawPrintMarks(ctx: CanvasRenderingContext2D, editor: FolioEditor, placed: PlacedPage, scale: number, info: string): void {
  const p = editor.shown
  if (!p) return
  const plan = planOf(p, editor)
  const css = pageContent(editor.layout, placed, 1).css
  const m = marksOf(p, placed, plan.inks.length)
  ctx.save()
  ctx.beginPath()
  ctx.rect(m.box.x, m.box.y, m.box.width, m.box.height)
  for (const o of editor.layout.pages.spreads[placed.spread].pages) ctx.rect(o.x - placed.x, o.y - placed.y, o.width, o.height)
  ctx.clip('evenodd')
  ctx.strokeStyle = '#000000'
  ctx.lineWidth = Math.max(p.print.marks.weight, 0.75 / scale)
  ctx.beginPath()
  for (const x of m.lines) {
    ctx.moveTo(x.x1, x.y1)
    ctx.lineTo(x.x2, x.y2)
  }
  for (const c of m.circles) {
    ctx.moveTo(c.x + c.r, c.y)
    ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2)
  }
  ctx.stroke()
  for (const q of m.patches) {
    const { appearance } = plan.inks[q.ink]
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(q.x, q.y, q.width, q.height)
    ctx.fillStyle = css({ ...appearance, alpha: q.tint })
    ctx.fillRect(q.x, q.y, q.width, q.height)
  }
  if (m.info && info) {
    ctx.fillStyle = '#000000'
    ctx.font = `${m.info.size}px system-ui, sans-serif`
    ctx.fillText(info, m.info.x, m.info.y, Math.max(1, placed.width / 2 - 20))
  }
  ctx.restore()
}
