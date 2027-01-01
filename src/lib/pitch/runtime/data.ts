import type { ChartComponent, MetricComponent } from '../model'
import type { ChartData } from '@/lib/present/sheetRange'
import type { ResolvedComponent } from '../steps'
import { el, type LiveNode } from './dom'
import type { RenderContext } from './render'

/**
 * Charts and metrics (43.6, after 43).
 *
 * A chart is SVG drawn from its numbers, in one of nine kinds. Both follow
 * the deck's steps without being redrawn from scratch: a step that reveals a
 * chart can grow it — bars rise, lines draw, rings sweep — and one that
 * changes its numbers morphs the old ones into the new; a metric counts up to
 * its value and from one value to the next, with a ring, a bar or a gauge
 * that fills as it counts. `pitchPose` stands the drawing `t` of the way
 * along: the player calls it every frame, the timeline's scrub at the
 * playhead, so the two can not disagree.
 */

const SVG = 'http://www.w3.org/2000/svg'
const W = 1000
const H = 600

type Attrs = Record<string, string | number>

/** The numbers `t` of the way from one set to the next, by position; what one lacks counts as 0. */
export function lerpData(a: ChartData, b: ChartData, t: number): ChartData {
  if (t >= 1) return b
  return {
    categories: b.categories,
    series: b.series.map((s, i) => ({
      name: s.name,
      values: s.values.map((v, k) => {
        const from = a.series[i]?.values[k] ?? 0
        return from + (v - from) * t
      }),
    })),
  }
}

const shortNumber = (v: number) => (Math.abs(v) >= 100 || Number.isInteger(v) ? String(Math.round(v)) : String(Math.round(v * 10) / 10))

/** Draw one chart into its SVG: `grow` is how far it has come in (1 = whole). */
function drawChart(svg: SVGSVGElement, kind: string, data: ChartData, grow: number, highlight: number | undefined, c: ChartComponent, ctx: RenderContext): void {
  const { theme } = ctx.body
  const doc = ctx.doc
  svg.replaceChildren()
  const add = (tag: string, attrs: Attrs, text?: string, parent: Element = svg) => {
    const node = doc.createElementNS(SVG, tag)
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
    if (text !== undefined) node.textContent = text
    parent.append(node)
    return node
  }
  const colour = (i: number) => theme.chartPalette[i % theme.chartPalette.length] ?? theme.accent
  const g = Math.max(0, Math.min(1, grow))
  const lit = (k: number) => (highlight === undefined || highlight < 0 || highlight === k ? 1 : 0.28)
  const cats = data.categories
  const n = Math.max(1, cats.length)
  const series = data.series.length ? data.series : [{ name: '', values: [] }]
  const values = series.flatMap((s) => s.values.map((v) => Math.max(0, v)))
  const label = (attrs: Attrs, text: string) => add('text', { fill: theme.textMuted, 'font-size': 26, ...attrs }, text)
  const baseline = (x1: number, y1: number, x2: number, y2: number) =>
    add('line', { x1, y1, x2, y2, stroke: theme.textMuted, 'stroke-opacity': 0.35, 'stroke-width': 2 })

  if (kind === 'donut' || kind === 'pie' || kind === 'waffle') {
    // one series, its categories as the parts of a whole
    const parts = cats.map((_, k) => Math.max(0, series[0].values[k] ?? 0))
    const total = parts.reduce((a, b) => a + b, 0) || 1
    if (kind === 'waffle') {
      const size = Math.min(W, H) - 40
      const cell = size / 10
      const left = (W - size) / 2
      let cursor = 0
      const owner: number[] = []
      parts.forEach((p, k) => {
        const cells = Math.round((p / total) * 100)
        for (let i = 0; i < cells && cursor < 100; i++, cursor++) owner[cursor] = k
      })
      const filled = Math.round(100 * g)
      for (let i = 0; i < 100; i++) {
        // filled from the bottom row up, as a glass fills
        const row = 9 - Math.floor(i / 10)
        const col = i % 10
        const k = owner[i]
        add('rect', {
          x: left + col * cell + 4,
          y: 20 + row * cell + 4,
          width: cell - 8,
          height: cell - 8,
          rx: 8,
          fill: k === undefined || i >= filled ? theme.textMuted : colour(k),
          'fill-opacity': k === undefined || i >= filled ? 0.15 : lit(k),
        })
      }
      return
    }
    const cx = W / 2
    const cy = H / 2
    const r = H / 2 - 24
    const inner = kind === 'donut' ? r * 0.58 : 0
    const sweep = Math.PI * 2 * g
    let a0 = -Math.PI / 2
    const point = (rad: number, a: number) => `${cx + rad * Math.cos(a)},${cy + rad * Math.sin(a)}`
    parts.forEach((p, k) => {
      const share = (p / total) * sweep
      if (share <= 0) return
      const a1 = a0 + Math.min(share, Math.PI * 2 - 1e-4)
      const large = a1 - a0 > Math.PI ? 1 : 0
      const d = inner
        ? `M${point(r, a0)}A${r},${r} 0 ${large} 1 ${point(r, a1)}L${point(inner, a1)}A${inner},${inner} 0 ${large} 0 ${point(inner, a0)}Z`
        : `M${cx},${cy}L${point(r, a0)}A${r},${r} 0 ${large} 1 ${point(r, a1)}Z`
      add('path', { d, fill: colour(k), 'fill-opacity': lit(k), stroke: theme.bg, 'stroke-width': 4 })
      if (c.showValues && g >= 1 && p / total > 0.04) {
        const mid = (a0 + a1) / 2
        const at = inner ? (r + inner) / 2 : r * 0.62
        add('text', { x: cx + at * Math.cos(mid), y: cy + at * Math.sin(mid) + 9, 'text-anchor': 'middle', fill: '#fff', 'font-size': 26, 'font-weight': 600 }, `${Math.round((p / total) * 100)}%`)
      }
      a0 = a1
    })
    if (inner) {
      const k = highlight !== undefined && highlight >= 0 ? highlight : -1
      const shown = k >= 0 ? (parts[k] ?? 0) * g : total * g
      add('text', { x: cx, y: cy + 22, 'text-anchor': 'middle', fill: theme.text, 'font-size': 64, 'font-weight': 700 }, shortNumber(shown))
      if (k >= 0 && cats[k]) add('text', { x: cx, y: cy + 62, 'text-anchor': 'middle', fill: theme.textMuted, 'font-size': 24 }, cats[k])
    }
    return
  }

  if (kind === 'radar') {
    const cx = W / 2
    const cy = H / 2 + 10
    const r = H / 2 - 50
    const max = Math.max(1, ...values)
    const angle = (k: number) => -Math.PI / 2 + (k / n) * Math.PI * 2
    for (const ring of [0.25, 0.5, 0.75, 1]) {
      add('polygon', { points: cats.map((_, k) => `${cx + r * ring * Math.cos(angle(k))},${cy + r * ring * Math.sin(angle(k))}`).join(' '), fill: 'none', stroke: theme.textMuted, 'stroke-opacity': 0.25, 'stroke-width': 2 })
    }
    cats.forEach((cat, k) => {
      const a = angle(k)
      add('line', { x1: cx, y1: cy, x2: cx + r * Math.cos(a), y2: cy + r * Math.sin(a), stroke: theme.textMuted, 'stroke-opacity': 0.25, 'stroke-width': 2 })
      label({ x: cx + (r + 28) * Math.cos(a), y: cy + (r + 28) * Math.sin(a) + 9, 'text-anchor': Math.abs(Math.cos(a)) < 0.2 ? 'middle' : Math.cos(a) > 0 ? 'start' : 'end', 'fill-opacity': lit(k) }, cat)
    })
    series.forEach((s, si) => {
      const pts = cats.map((_, k) => {
        const rad = (Math.max(0, s.values[k] ?? 0) / max) * r * g
        return `${cx + rad * Math.cos(angle(k))},${cy + rad * Math.sin(angle(k))}`
      })
      add('polygon', { points: pts.join(' '), fill: colour(si), 'fill-opacity': 0.22, stroke: colour(si), 'stroke-width': 5, 'stroke-linejoin': 'round' })
    })
    return
  }

  if (kind === 'hbar') {
    const left = 200
    const plotW = W - left - 60
    const max = Math.max(1, ...values)
    const group = H / n
    const bh = (group * 0.7) / series.length
    cats.forEach((cat, k) => label({ x: left - 16, y: k * group + group / 2 + 9, 'text-anchor': 'end', 'fill-opacity': lit(k) }, cat))
    series.forEach((s, si) =>
      s.values.forEach((v, k) => {
        const w = (Math.max(0, v) / max) * plotW * g
        const y = k * group + group * 0.15 + si * bh
        add('rect', { x: left, y, width: w, height: bh, fill: colour(si), 'fill-opacity': lit(k), rx: 6 })
        if (c.showValues && g > 0) add('text', { x: left + w + 10, y: y + bh / 2 + 9, fill: theme.text, 'font-size': 24, 'fill-opacity': lit(k) }, shortNumber(v * g))
      }),
    )
    baseline(left, 0, left, H)
    return
  }

  // the kinds on a category axis: bars, stacked bars, lines and areas
  const plotH = H - 60
  const top = 20
  const stacked = kind === 'stacked'
  const max = stacked ? Math.max(1, ...cats.map((_, k) => series.reduce((a, s) => a + Math.max(0, s.values[k] ?? 0), 0))) : Math.max(1, ...values)
  const yOf = (v: number) => plotH - (Math.max(0, v) / max) * (plotH - top)
  cats.forEach((cat, k) => label({ x: ((k + 0.5) * W) / n, y: H - 16, 'text-anchor': 'middle', 'fill-opacity': lit(k) }, cat))
  baseline(0, plotH, W, plotH)
  if (kind === 'line' || kind === 'area') {
    series.forEach((s, si) => {
      const pts = cats.map((_, k) => [((k + 0.5) * W) / n, plotH - (plotH - yOf(s.values[k] ?? 0)) * (kind === 'area' ? g : 1)] as const)
      if (!pts.length) return
      const line = pts.map(([x, y]) => `${x},${y}`).join(' ')
      if (kind === 'area') add('polygon', { points: `${pts[0][0]},${plotH} ${line} ${pts[pts.length - 1][0]},${plotH}`, fill: colour(si), 'fill-opacity': 0.22 })
      // a line draws itself from the left as it grows
      add('polyline', { points: line, fill: 'none', stroke: colour(si), 'stroke-width': 6, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', pathLength: 1, 'stroke-dasharray': kind === 'line' && g < 1 ? `${g} 1` : 'none' })
      pts.forEach(([x, y], k) => {
        if (kind === 'line' && (k + 0.5) / n > g + 1e-6) return
        add('circle', { cx: x, cy: y, r: highlight === k ? 14 : 9, fill: colour(si), 'fill-opacity': lit(k), stroke: theme.bg, 'stroke-width': 3 })
        if (c.showValues) add('text', { x, y: y - 22, 'text-anchor': 'middle', fill: theme.text, 'font-size': 24, 'fill-opacity': lit(k) }, shortNumber(s.values[k] ?? 0))
      })
    })
    return
  }
  const group = W / n
  if (stacked) {
    const bw = group * 0.56
    cats.forEach((_, k) => {
      let y = plotH
      series.forEach((s, si) => {
        const h = (plotH - yOf(s.values[k] ?? 0)) * g
        y -= h
        add('rect', { x: k * group + (group - bw) / 2, y, width: bw, height: h, fill: colour(si), 'fill-opacity': lit(k) })
      })
      if (c.showValues && g > 0) add('text', { x: k * group + group / 2, y: y - 10, 'text-anchor': 'middle', fill: theme.text, 'font-size': 24, 'fill-opacity': lit(k) }, shortNumber(series.reduce((a, s) => a + (s.values[k] ?? 0), 0) * g))
    })
    return
  }
  const bw = (group * 0.7) / series.length
  series.forEach((s, si) =>
    s.values.forEach((v, k) => {
      const h = (plotH - yOf(v)) * g
      const x = k * group + group * 0.15 + si * bw
      add('rect', { x, y: plotH - h, width: bw, height: h, fill: colour(si), 'fill-opacity': lit(k), rx: 6 })
      if (c.showValues && g > 0) add('text', { x: x + bw / 2, y: plotH - h - 10, 'text-anchor': 'middle', fill: theme.text, 'font-size': 24, 'fill-opacity': lit(k) }, shortNumber(v * g))
    }),
  )
}

/** The legend: series for most kinds, the parts of the whole for a donut, a pie or a waffle. */
function legendItems(c: ChartComponent): string[] {
  return c.chart === 'donut' || c.chart === 'pie' || c.chart === 'waffle' ? c.data.categories : c.data.series.map((s) => s.name)
}

export function renderChart(c: ChartComponent, ctx: RenderContext): HTMLElement {
  const { theme } = ctx.body
  const box = el(ctx.doc, 'div', `pch pch-${c.chart}`) as LiveNode
  // a step may retitle the chart ("2023" in a bar race), so the title is kept to write into
  const title = el(ctx.doc, 'div', 'pch-title', c.title ?? '')
  if (c.title) box.append(title)
  const retitle = (text: string | undefined) => {
    title.textContent = text ?? ''
    if (text && !title.isConnected) box.prepend(title)
    else if (!text) title.remove()
  }
  const svg = ctx.doc.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`)
  svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', c.title || 'Chart')
  // -1 is "no highlight": an absent one must not fall back to the step's own
  const draw = (s: ChartComponent, data: ChartData, grow: number, highlight: number | undefined = s.highlight) => drawChart(svg, s.chart, data, grow, highlight, s, ctx)
  draw(c, c.data, 1)
  box.append(svg)
  if (c.showLegend) {
    const legend = el(ctx.doc, 'div', 'pch-legend')
    legendItems(c).forEach((name, i) => {
      const item = el(ctx.doc, 'span', undefined, name)
      item.style.setProperty('--swatch', theme.chartPalette[i % theme.chartPalette.length] ?? theme.accent)
      legend.append(item)
    })
    box.append(legend)
  }
  if (ctx.still) return box
  // the state last drawn, so a redraw of the same step does nothing
  let drawn = JSON.stringify([c.data, c.highlight, c.title])
  box.pitchUpdate = (s) => {
    const next = s as ResolvedComponent & ChartComponent
    const key = JSON.stringify([next.data, next.highlight, next.title])
    if (key === drawn) return
    drawn = key
    retitle(next.title)
    draw(next, next.data, 1)
  }
  box.pitchPose = (from, to, t) => {
    const a = from as ResolvedComponent & ChartComponent
    const b = to as ResolvedComponent & ChartComponent
    drawn = ''
    retitle(t < 0.5 ? a.title : b.title)
    if (a.hidden && !b.hidden) draw(b, b.data, b.grow ? t : 1)
    else draw(b, lerpData(a.data, b.data, t), 1, (t < 0.5 ? a.highlight : b.highlight) ?? -1)
  }
  return box
}

/* ---------------- metrics ---------------- */

export interface NumberParts {
  prefix: string
  value: number
  suffix: string
  decimals: number
  /** the thousands separator the value was written with, if any */
  group: string
  /** the decimal mark */
  mark: '.' | ','
}

/**
 * The number in a metric's words, and how it was written: "€1.2M", "42%",
 * "1,200", "3,5 kg". Null when there is none to count.
 */
export function numberParts(text: string): NumberParts | null {
  // grouped thousands ("1,200", "1.234,5", "12 000") or a plain number ("42", "3,5")
  const m = /-?(?:\d{1,3}(?:([.,\u00a0' ])\d{3})+(?:([.,])(\d+))?|\d+(?:([.,])(\d+))?)/.exec(text)
  if (!m) return null
  let group = m[1] ?? ''
  let mark: '.' | ',' = (m[2] ?? m[4] ?? (group === '.' ? ',' : '.')) as '.' | ','
  let frac = m[3] ?? m[5] ?? ''
  let int = m[0].replace(/^-/, '')
  if (frac) int = int.slice(0, int.length - frac.length - 1)
  // "0,125" is a fraction, not thousands
  if (group && /^0[.,]\d{3}$/.test(int) && group !== ' ') {
    mark = group as '.' | ','
    frac = int.slice(2)
    int = '0'
    group = ''
  }
  const value = Number(`${m[0].startsWith('-') ? '-' : ''}${group ? int.split(group).join('') : int}${frac ? `.${frac}` : ''}`)
  if (!Number.isFinite(value)) return null
  return { prefix: text.slice(0, m.index), value, suffix: text.slice(m.index + m[0].length), decimals: frac.length, group, mark }
}

/** A number written the way `like` was. */
export function formatLike(value: number, like: NumberParts, decimals = like.decimals): string {
  const fixed = Math.abs(value).toFixed(decimals)
  const [int, frac] = fixed.split('.')
  const grouped = like.group ? int.replace(/\B(?=(\d{3})+(?!\d))/g, like.group) : int
  return `${like.prefix}${value < 0 ? '-' : ''}${grouped}${frac ? like.mark + frac : ''}${like.suffix}`
}

/** What a metric shows `t` of the way from one value to the next; the words as they are when they hold no number. */
export function countedValue(from: string, to: string, t: number, fromZero: boolean): string {
  const b = numberParts(to)
  if (!b || t >= 1) return to
  const a = fromZero ? { ...b, value: 0 } : numberParts(from)
  if (!a) return t > 0 ? to : from
  return formatLike(a.value + (b.value - a.value) * t, b, Math.max(a.decimals, b.decimals))
}

/** A metric's share of its meter, 0..1. */
const shareOf = (value: string, max: number | undefined) => {
  const n = numberParts(value)
  return n ? Math.max(0, Math.min(1, n.value / (max && max > 0 ? max : 100))) : 0
}

function meterNode(ctx: RenderContext, kind: MetricComponent['meter']): { node: Element; set: (share: number) => void } {
  const svg = ctx.doc.createElementNS(SVG, 'svg')
  svg.setAttribute('class', `pm-meter pm-${kind}`)
  svg.setAttribute('aria-hidden', 'true')
  const path = (attrs: Attrs) => {
    const p = ctx.doc.createElementNS(SVG, 'path')
    for (const [k, v] of Object.entries(attrs)) p.setAttribute(k, String(v))
    p.setAttribute('pathLength', '1')
    svg.append(p)
    return p
  }
  const d =
    kind === 'bar' ? 'M10,20 H390'
    : kind === 'gauge' ? 'M30,190 A170,170 0 0 1 370,190'
    : 'M200,20 A180,180 0 1 1 199.99,20'
  svg.setAttribute('viewBox', kind === 'bar' ? '0 0 400 40' : kind === 'gauge' ? '0 0 400 210' : '0 0 400 400')
  path({ d, class: 'pm-track' })
  const fill = path({ d, class: 'pm-fill' })
  return {
    node: svg,
    set: (share) => {
      fill.setAttribute('stroke-dasharray', `${share} 1`)
      // a round cap would draw a dot for nothing
      fill.style.opacity = share > 0 ? '' : '0'
    },
  }
}

export function renderMetric(c: MetricComponent, ctx: RenderContext): HTMLElement {
  const box = el(ctx.doc, 'div', `pm${c.meter ? ` pm-has-${c.meter}` : ''}`) as LiveNode
  const value = el(ctx.doc, 'div', 'pm-value', c.value)
  const meter = c.meter ? meterNode(ctx, c.meter) : null
  const words = el(ctx.doc, 'div', 'pm-words')
  words.append(el(ctx.doc, 'div', 'pm-label', c.label), value)
  if (c.context) words.append(el(ctx.doc, 'div', 'pm-context', c.context))
  if (c.source) words.append(el(ctx.doc, 'div', 'pm-source', c.source))
  if (meter) {
    const dial = el(ctx.doc, 'div', 'pm-dial')
    dial.append(meter.node)
    box.append(dial)
    meter.set(shareOf(c.value, c.max))
  }
  box.append(words)
  if (ctx.still) return box
  const show = (text: string, s: MetricComponent) => {
    value.textContent = text
    meter?.set(shareOf(text, s.max))
  }
  let drawn = c.value
  box.pitchUpdate = (s) => {
    const m = s as ResolvedComponent & MetricComponent
    if (m.value === drawn) return
    drawn = m.value
    show(m.value, m)
  }
  box.pitchPose = (from, to, t) => {
    const a = from as ResolvedComponent & MetricComponent
    const b = to as ResolvedComponent & MetricComponent
    drawn = ''
    const reveal = !!a.hidden && !b.hidden
    if (!b.count) show(t > 0 || reveal ? b.value : a.value, b)
    else show(countedValue(a.value, b.value, t, reveal), b)
  }
  return box
}
