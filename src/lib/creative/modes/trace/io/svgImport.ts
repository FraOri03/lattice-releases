import { EMPTY_RECT, union, type Rect } from '../../../object/bounds'
import { createObject } from '../../../object/node'
import { applyToPoint, compose, invert, type Matrix } from '../../../object/transform'
import { srgb } from '../../../services/color'
import type { FidelityNote } from '../../../services/exportPipeline'
import { creativeImages, type ImageStore } from '../../../services/images'
import { normalizeRich, type TextSpan } from '../../../services/richText'
import type { GradientStop } from '../../../services/gradients'
import { booleanOp } from '../geometry/boolean'
import { geometryBounds, transformGeometry, type FillRule, type PathGeometry } from '../geometry/path'
import { fillItem, solid, strokeItem, NONE } from '../model/appearance'
import { imageObject, pathObject, textObject } from '../model/document'
import type { Appearance, AppearanceItem, BlendMode, Effect, GroupDomain, Paint, PatternArt, StrokeProps, TraceObject, TracePattern } from '../model/types'
import { paintBox } from '../render/paint'
import { parseCssColor } from './cssColor'
import { PathBuilder, parsePathData } from './pathIn'

/**
 * SVG into a Trace drawing (26.12) — editable artwork, with a statement of
 * what did not come across as it was.
 *
 * Every shape becomes a path in document space (its transforms applied, so
 * it edits like anything drawn here), each group a group, clip paths
 * clipping groups and masks opacity masks; gradients become Trace gradients,
 * simple patterns Trace patterns, text live text, embedded images placed
 * images. Styles are read the way a browser reads them: presentation
 * attributes, the file's own style sheet (simple selectors), inline styles,
 * inheritance.
 *
 * Said, never silently dropped: filters other than a blur or a drop shadow,
 * markers, external images, a gradient's repeat or reflect, a radial's focal
 * point, patterns this importer cannot read, `foreignObject`, animation —
 * and text, which Trace lays out again with its own engine.
 *
 * One SVG user unit is one document unit, as in every editor that imports
 * SVG for print: a 400-wide SVG is 400 points wide.
 */

export type ImportFidelity = 'exact' | 'adjusted' | 'partial'

export interface TraceImport {
  /** The new objects: one root group, named for the file, and everything in it. */
  objects: TraceObject[]
  rootId: string
  /** Patterns the artwork paints with, for the document's library. */
  patterns: TracePattern[]
  notes: FidelityNote[]
  fidelity: ImportFidelity
  /** The artwork's box in document space. */
  bounds: Rect
}

export interface SvgImportOptions {
  /** The root group's name: the file's. */
  name: string
  parentId: string
  order: string
  /** SVG user space → document, applied after the file's own viewport. */
  place?: Matrix
  images?: ImageStore
}

export class SvgImportError extends Error {
  constructor(readonly reason: 'not-svg') {
    super(reason)
    this.name = 'SvgImportError'
  }
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]
const BLENDS = new Set(['multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'])
const SKIPPED = new Set(['defs', 'style', 'title', 'desc', 'metadata', 'symbol', 'clipPath', 'mask', 'linearGradient', 'radialGradient', 'pattern', 'filter', 'marker', 'script', 'font', 'font-face'])
const ANIMATION = new Set(['animate', 'animateTransform', 'animateMotion', 'set'])
const INHERITED = [
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'color',
  'visibility',
  'clip-rule',
  'marker-start',
  'marker-mid',
  'marker-end',
] as const
const OWN = ['opacity', 'mix-blend-mode', 'isolation', 'display', 'clip-path', 'mask', 'filter', 'vector-effect', 'stop-color', 'stop-opacity', 'transform'] as const

type Style = Record<string, string>

const DEFAULT_STYLE: Style = {
  fill: 'black',
  'fill-opacity': '1',
  'fill-rule': 'nonzero',
  stroke: 'none',
  'stroke-width': '1',
  'stroke-opacity': '1',
  'stroke-linecap': 'butt',
  'stroke-linejoin': 'miter',
  'stroke-miterlimit': '4',
  'stroke-dasharray': 'none',
  'stroke-dashoffset': '0',
  'font-family': 'Inter',
  'font-size': '16',
  'font-weight': '400',
  'font-style': 'normal',
  'text-anchor': 'start',
  color: 'black',
  visibility: 'visible',
  'clip-rule': 'nonzero',
}

/** A transform attribute, as SVG writes it. */
export function parseTransform(value: string | null): Matrix {
  if (!value) return IDENTITY
  let m: Matrix = IDENTITY
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g
  let match: RegExpExecArray | null
  while ((match = re.exec(value))) {
    const a = match[2].split(/[\s,]+/).filter(Boolean).map(Number)
    let t: Matrix = IDENTITY
    switch (match[1]) {
      case 'matrix':
        if (a.length === 6) t = [a[0], a[1], a[2], a[3], a[4], a[5]]
        break
      case 'translate':
        t = [1, 0, 0, 1, a[0] ?? 0, a[1] ?? 0]
        break
      case 'scale':
        t = [a[0] ?? 1, 0, 0, a[1] ?? a[0] ?? 1, 0, 0]
        break
      case 'rotate': {
        const r = ((a[0] ?? 0) * Math.PI) / 180
        const c = Math.cos(r)
        const s = Math.sin(r)
        const cx = a[1] ?? 0
        const cy = a[2] ?? 0
        t = [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy]
        break
      }
      case 'skewX':
        t = [1, 0, Math.tan(((a[0] ?? 0) * Math.PI) / 180), 1, 0, 0]
        break
      case 'skewY':
        t = [1, Math.tan(((a[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0]
        break
    }
    m = compose(m, t)
  }
  return m
}

/** A length in user units. Percentages are of `percentOf`; `em` of the font size. */
function length(value: string | null | undefined, percentOf = 100, fontSize = 16): number | null {
  if (value === null || value === undefined) return null
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s*(px|pt|pc|mm|cm|in|em|ex|%)?\s*$/.exec(value)
  if (!m) return null
  const n = Number(m[1])
  switch (m[2]) {
    case 'pt':
      return (n * 4) / 3
    case 'pc':
      return n * 16
    case 'mm':
      return (n * 96) / 25.4
    case 'cm':
      return (n * 96) / 2.54
    case 'in':
      return n * 96
    case 'em':
      return n * fontSize
    case 'ex':
      return (n * fontSize) / 2
    case '%':
      return (n / 100) * percentOf
    default:
      return n
  }
}

const scaleOf = (m: Matrix) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]))

interface Rule {
  test: (el: Element) => boolean
  specificity: number
  order: number
  decls: Style
}

function declarations(text: string): Style {
  const out: Style = {}
  for (const part of text.split(';')) {
    const i = part.indexOf(':')
    if (i < 0) continue
    const k = part.slice(0, i).trim().toLowerCase()
    const v = part
      .slice(i + 1)
      .replace(/!important/i, '')
      .trim()
    if (k && v) out[k] = v
  }
  return out
}

/** The selectors a file's own style sheet uses, the simple ones: `*`, a tag, `.class`, `#id`, and their compounds. */
function selectorTest(sel: string): { test: (el: Element) => boolean; specificity: number } | null {
  const s = sel.trim()
  if (s === '*') return { test: () => true, specificity: 0 }
  const m = /^([a-zA-Z][\w-]*)?((?:[.#][\w-]+)*)$/.exec(s)
  if (!m || (!m[1] && !m[2])) return null
  const tag = m[1]
  const parts = m[2].match(/[.#][\w-]+/g) ?? []
  const classes = parts.filter((p) => p[0] === '.').map((p) => p.slice(1))
  const ids = parts.filter((p) => p[0] === '#').map((p) => p.slice(1))
  return {
    test: (el) => (!tag || el.localName === tag) && ids.every((id) => el.getAttribute('id') === id) && classes.every((c) => (el.getAttribute('class') ?? '').split(/\s+/).includes(c)),
    specificity: ids.length * 100 + classes.length * 10 + (tag ? 1 : 0),
  }
}

class Notes {
  private readonly counts = new Map<string, { severity: 'degrades' | 'lost'; count: number }>()
  add(key: string, severity: 'degrades' | 'lost' = 'lost'): void {
    const c = this.counts.get(key)
    if (c) c.count++
    else this.counts.set(key, { severity, count: 1 })
  }
  list(prefix: string): FidelityNote[] {
    return [...this.counts].map(([key, v]) => ({ key: `${prefix}.${key}`, severity: v.severity, count: v.count }))
  }
}

export function fidelityOf(notes: readonly FidelityNote[]): ImportFidelity {
  if (!notes.length) return 'exact'
  return notes.some((n) => n.severity === 'lost') ? 'partial' : 'adjusted'
}

class SvgReader {
  readonly objects: TraceObject[] = []
  readonly patterns: TracePattern[] = []
  readonly notes = new Notes()
  private readonly rules: Rule[] = []
  private readonly byId = new Map<string, Element>()
  private readonly patternIds = new Map<Element, string>()
  private readonly orders = new Map<string, number>()
  bounds: Rect = EMPTY_RECT
  private depth = 0

  constructor(
    readonly root: Element,
    readonly images: ImageStore,
  ) {
    for (const el of [root, ...root.querySelectorAll('*')]) {
      const id = el.getAttribute('id')
      if (id && !this.byId.has(id)) this.byId.set(id, el)
    }
    let order = 0
    for (const style of root.querySelectorAll('style')) {
      const css = (style.textContent ?? '').replace(/\/\*[\s\S]*?\*\//g, '')
      for (const m of css.matchAll(/([^{}@]+)\{([^}]*)\}/g)) {
        const decls = declarations(m[2])
        for (const sel of m[1].split(',')) {
          const t = selectorTest(sel)
          if (!t) {
            this.notes.add('cssSelectors', 'degrades')
            continue
          }
          this.rules.push({ ...t, order: order++, decls })
        }
      }
    }
  }

  private order(parentId: string): string {
    const n = this.orders.get(parentId) ?? 0
    this.orders.set(parentId, n + 1)
    return `a${String(n).padStart(5, '0')}`
  }

  /** The element's computed style: inherited properties from its parent, then attributes, the style sheet, inline style. */
  style(el: Element, inherited: Style): Style {
    const own: Style = {}
    for (const k of [...INHERITED, ...OWN]) {
      const v = el.getAttribute(k)
      if (v !== null) own[k] = v.trim()
    }
    for (const r of this.rules.filter((r) => r.test(el)).sort((a, b) => a.specificity - b.specificity || a.order - b.order)) Object.assign(own, r.decls)
    Object.assign(own, declarations(el.getAttribute('style') ?? ''))
    const out: Style = {}
    for (const k of INHERITED) out[k] = own[k] && own[k] !== 'inherit' ? own[k] : (inherited[k] ?? DEFAULT_STYLE[k])
    for (const k of OWN) if (own[k] !== undefined && own[k] !== 'inherit') out[k] = own[k]
    // currentColor
    for (const k of ['fill', 'stroke', 'stop-color']) if (out[k]?.toLowerCase() === 'currentcolor') out[k] = out.color
    return out
  }

  ref(value: string | undefined): Element | null {
    const m = value ? /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/.exec(value) : null
    return m ? (this.byId.get(m[1]) ?? null) : null
  }

  /* -------------------------------------------------------------- */
  /* Walking                                                        */
  /* -------------------------------------------------------------- */

  async children(el: Element, parentId: string, m: Matrix, style: Style): Promise<void> {
    const kids = [...el.children]
    if (el.localName === 'switch') {
      // the first child that applies; this importer applies every child it reads
      const first = kids.find((k) => !SKIPPED.has(k.localName))
      if (first) await this.element(first, parentId, m, style)
      return
    }
    for (const child of kids) await this.element(child, parentId, m, style)
  }

  async element(el: Element, parentId: string, ctm: Matrix, inherited: Style): Promise<void> {
    const tag = el.localName
    if (SKIPPED.has(tag)) return
    if (ANIMATION.has(tag)) {
      this.notes.add('animation')
      return
    }
    const style = this.style(el, inherited)
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return
    const m = compose(ctm, parseTransform(style.transform ?? null))
    if (style['marker-start'] && style['marker-start'] !== 'none') this.notes.add('markers')
    else if (style['marker-end'] && style['marker-end'] !== 'none') this.notes.add('markers')
    else if (style['marker-mid'] && style['marker-mid'] !== 'none') this.notes.add('markers')
    // a clip, a mask, opacity, a blend or an effect wraps what the element makes in a group
    const opacity = Math.min(1, Math.max(0, Number(style.opacity ?? 1)))
    const blend = (style['mix-blend-mode'] && BLENDS.has(style['mix-blend-mode']) ? style['mix-blend-mode'] : 'normal') as BlendMode
    const effects = this.effects(style.filter, m)
    const clipEl = this.ref(style['clip-path'])
    const maskEl = this.ref(style.mask)
    const isGroup = tag === 'g' || tag === 'a' || tag === 'svg' || tag === 'switch'
    let target = parentId
    // a group's own opacity, blend and effects go on the outermost group made for it; a shape keeps its own
    if (maskEl) {
      target = this.group(target, el.getAttribute('id') ?? 'Mask', { appearance: isGroup ? this.groupLook(opacity, blend, effects, style) : null, mask: { invert: false, clip: true, linked: true } })
    }
    if (clipEl) {
      target = this.group(target, el.getAttribute('id') ?? 'Clip', { appearance: isGroup && !maskEl ? this.groupLook(opacity, blend, effects, style) : null, clip: true })
    }
    const look = { opacity, blend, effects }
    if (isGroup) {
      let inner = target
      if (!clipEl && !maskEl) {
        inner = this.group(target, el.getAttribute('id') ?? (tag === 'svg' ? 'SVG' : 'Group'), { appearance: this.groupLook(opacity, blend, effects, style) })
      }
      const mm = tag === 'svg' && el !== this.root ? compose(m, this.viewport(el)) : m
      await this.children(el, inner, mm, style)
    } else if (tag === 'use') await this.use(el, target, m, style, look)
    else if (tag === 'text') await this.text(el, target, m, style, look)
    else if (tag === 'image') await this.image(el, target, m, look)
    else if (tag === 'foreignObject') this.notes.add('foreignObject')
    else if (['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'].includes(tag)) this.shape(el, target, m, style, look)
    else this.notes.add('unknownElements')
    // what clips or masks is the group's topmost child
    if (clipEl) this.clipPath(clipEl, target, m, style)
    if (maskEl) {
      const maskTarget = clipEl ? this.objects.find((o) => o.id === target)!.parentId! : target
      await this.mask(maskEl, maskTarget, m, style)
    }
  }

  private groupLook(opacity: number, blend: BlendMode, effects: Effect[], style: Style): Appearance | null {
    if (opacity >= 1 && blend === 'normal' && !effects.length && style.isolation !== 'isolate') return null
    return { items: [], opacity, blend, ...(style.isolation === 'isolate' ? { isolate: true } : {}), ...(effects.length ? { effects } : {}) }
  }

  group(parentId: string, name: string, domain: Omit<GroupDomain, 'type'>): string {
    const o = createObject({ name, parentId, order: this.order(parentId), domain: { type: 'trace.group' as const, ...domain } }) as TraceObject
    this.objects.push(o)
    return o.id
  }

  /** A nested `<svg>`'s or a symbol's viewport: its view box onto its width and height. */
  viewport(el: Element, w?: number | null, h?: number | null): Matrix {
    const x = length(el.getAttribute('x')) ?? 0
    const y = length(el.getAttribute('y')) ?? 0
    const vb = (el.getAttribute('viewBox') ?? '').split(/[\s,]+/).filter(Boolean).map(Number)
    const width = w ?? length(el.getAttribute('width')) ?? (vb.length === 4 ? vb[2] : 0)
    const height = h ?? length(el.getAttribute('height')) ?? (vb.length === 4 ? vb[3] : 0)
    if (vb.length !== 4 || !(vb[2] > 0) || !(vb[3] > 0) || !width || !height) return [1, 0, 0, 1, x, y]
    const par = (el.getAttribute('preserveAspectRatio') ?? 'xMidYMid meet').trim().split(/\s+/)
    let sx = width / vb[2]
    let sy = height / vb[3]
    let tx = x - vb[0] * sx
    let ty = y - vb[1] * sy
    if (par[0] !== 'none') {
      const s = par[1] === 'slice' ? Math.max(sx, sy) : Math.min(sx, sy)
      const align = par[0]
      const fx = align.includes('xMid') ? 0.5 : align.includes('xMax') ? 1 : 0
      const fy = align.includes('YMid') ? 0.5 : align.includes('YMax') ? 1 : 0
      tx = x - vb[0] * s + (width - vb[2] * s) * fx
      ty = y - vb[1] * s + (height - vb[3] * s) * fy
      sx = sy = s
    }
    return [sx, 0, 0, sy, tx, ty]
  }

  /* -------------------------------------------------------------- */
  /* Shapes                                                         */
  /* -------------------------------------------------------------- */

  /** A shape element's outline in its own user space. */
  geometryOf(el: Element): PathGeometry | null {
    const b = new PathBuilder()
    const n = (k: string) => length(el.getAttribute(k)) ?? 0
    switch (el.localName) {
      case 'path':
        parsePathData(el.getAttribute('d') ?? '', b)
        break
      case 'rect': {
        const x = n('x')
        const y = n('y')
        const w = n('width')
        const h = n('height')
        if (w <= 0 || h <= 0) return null
        let rx = length(el.getAttribute('rx'))
        let ry = length(el.getAttribute('ry'))
        rx = rx ?? ry ?? 0
        ry = ry ?? rx
        rx = Math.min(rx, w / 2)
        ry = Math.min(ry, h / 2)
        if (rx > 0 && ry > 0) {
          b.moveTo(x + rx, y).lineTo(x + w - rx, y).arcTo(rx, ry, 0, false, true, x + w, y + ry).lineTo(x + w, y + h - ry).arcTo(rx, ry, 0, false, true, x + w - rx, y + h)
          b.lineTo(x + rx, y + h).arcTo(rx, ry, 0, false, true, x, y + h - ry).lineTo(x, y + ry).arcTo(rx, ry, 0, false, true, x + rx, y).close()
        } else b.rect(x, y, w, h)
        break
      }
      case 'circle':
      case 'ellipse': {
        const cx = n('cx')
        const cy = n('cy')
        const rx = el.localName === 'circle' ? n('r') : n('rx')
        const ry = el.localName === 'circle' ? n('r') : n('ry')
        if (rx <= 0 || ry <= 0) return null
        b.moveTo(cx + rx, cy).arcTo(rx, ry, 0, false, true, cx - rx, cy).arcTo(rx, ry, 0, false, true, cx + rx, cy).close()
        break
      }
      case 'line':
        b.moveTo(n('x1'), n('y1')).lineTo(n('x2'), n('y2'))
        break
      case 'polyline':
      case 'polygon': {
        const pts = (el.getAttribute('points') ?? '').split(/[\s,]+/).filter(Boolean).map(Number)
        for (let i = 0; i + 1 < pts.length; i += 2) {
          if (i === 0) b.moveTo(pts[0], pts[1])
          else b.lineTo(pts[i], pts[i + 1])
        }
        if (el.localName === 'polygon') b.close()
        break
      }
      default:
        return null
    }
    const g = b.geometry()
    return g.subpaths.length ? g : null
  }

  shape(el: Element, parentId: string, m: Matrix, style: Style, look: { opacity: number; blend: BlendMode; effects: Effect[] }): void {
    const user = this.geometryOf(el)
    if (!user) return
    const geometry = transformGeometry(user, m)
    const items = this.items(style, user, m, geometry, el.localName === 'line' || el.localName === 'polyline')
    if (!items.length) return
    const appearance: Appearance = { items, opacity: look.opacity, blend: look.blend, ...(look.effects.length ? { effects: look.effects } : {}) }
    const o = pathObject({ name: el.getAttribute('id') ?? el.localName, parentId, order: this.order(parentId), geometry, fillRule: style['fill-rule'] === 'evenodd' ? 'evenodd' : 'nonzero', appearance })
    this.objects.push(o)
    this.bounds = union(this.bounds, geometryBounds(geometry))
  }

  /** The fill and stroke of a shape, SVG's paint order: fill under stroke. */
  items(style: Style, user: PathGeometry, m: Matrix, geometry: PathGeometry, open: boolean): AppearanceItem[] {
    const items: AppearanceItem[] = []
    if (!open || style.fill !== 'none') {
      const fill = this.paint(style.fill, user, m, geometry)
      if (fill) items.push(fillItem(fill, { opacity: Math.min(1, Math.max(0, Number(style['fill-opacity']))) }))
    }
    const stroke = this.paint(style.stroke, user, m, geometry)
    const nonScaling = style['vector-effect'] === 'non-scaling-stroke'
    const scale = nonScaling ? 1 : scaleOf(m)
    const width = (length(style['stroke-width']) ?? 1) * scale
    if (stroke && width > 0) {
      if (!nonScaling && Math.abs(Math.hypot(m[0], m[1]) - Math.hypot(m[2], m[3])) > 0.01 * Math.max(Math.hypot(m[0], m[1]), 1e-9)) this.notes.add('strokeScaled', 'degrades')
      const dash = style['stroke-dasharray'] === 'none' ? [] : style['stroke-dasharray'].split(/[\s,]+/).filter(Boolean).map((v) => (length(v) ?? 0) * scale)
      const props: Partial<StrokeProps> = {
        width,
        cap: (['round', 'square'].includes(style['stroke-linecap']) ? style['stroke-linecap'] : 'butt') as StrokeProps['cap'],
        join: (['round', 'bevel'].includes(style['stroke-linejoin']) ? style['stroke-linejoin'] : 'miter') as StrokeProps['join'],
        miterLimit: Number(style['stroke-miterlimit']) || 4,
        dash: dash.length % 2 ? [...dash, ...dash] : dash,
        dashOffset: (length(style['stroke-dashoffset']) ?? 0) * scale,
      }
      items.push(strokeItem(stroke, props, { opacity: Math.min(1, Math.max(0, Number(style['stroke-opacity']))) }))
    }
    return items
  }

  /** An SVG paint as a Trace paint: a colour, a gradient, a pattern — or a fallback, or nothing. */
  paint(value: string, user: PathGeometry, m: Matrix, geometry: PathGeometry): Paint | null {
    if (!value || value === 'none') return null
    const server = this.ref(value)
    if (server) {
      const p = server.localName === 'pattern' ? this.pattern(server, user, m) : this.gradient(server, user, m, geometry)
      if (p) return p
      const fallback = value.replace(/url\([^)]*\)/, '').trim()
      const c = fallback ? parseCssColor(fallback) : null
      return c ? solid(c) : null
    }
    if (value.startsWith('url(')) {
      this.notes.add('missingReferences')
      return null
    }
    const c = parseCssColor(value)
    return c ? solid(c) : null
  }

  /** An attribute of a gradient or pattern, followed through the elements it inherits from. */
  private inherit(el: Element, name: string): string | null {
    let cur: Element | null = el
    const seen = new Set<Element>()
    while (cur && !seen.has(cur)) {
      seen.add(cur)
      const v = cur.getAttribute(name)
      if (v !== null) return v
      cur = this.ref(`url(${cur.getAttribute('href') ?? cur.getAttribute('xlink:href') ?? ''})`)
    }
    return null
  }

  private stopsOf(el: Element): GradientStop[] {
    let cur: Element | null = el
    const seen = new Set<Element>()
    while (cur && !seen.has(cur)) {
      seen.add(cur)
      const stops = [...cur.children].filter((c) => c.localName === 'stop')
      if (stops.length) {
        let last = 0
        return stops.map((s) => {
          const st = this.style(s, DEFAULT_STYLE)
          const off = s.getAttribute('offset') ?? '0'
          const offset = Math.max(last, Math.min(1, off.trim().endsWith('%') ? parseFloat(off) / 100 : Number(off) || 0))
          last = offset
          const c = parseCssColor(st['stop-color'] ?? 'black') ?? srgb(0, 0, 0)
          const a = Math.min(1, Math.max(0, Number(st['stop-opacity'] ?? 1)))
          return { offset, color: { ...c, alpha: c.alpha * a } }
        })
      }
      cur = this.ref(`url(${cur.getAttribute('href') ?? cur.getAttribute('xlink:href') ?? ''})`)
    }
    return []
  }

  gradient(el: Element, user: PathGeometry, m: Matrix, geometry: PathGeometry): Paint | null {
    const linear = el.localName === 'linearGradient'
    if (!linear && el.localName !== 'radialGradient') return null
    const stops = this.stopsOf(el)
    if (!stops.length) return null
    if (stops.length === 1) return solid(stops[0].color)
    const bboxUnits = (this.inherit(el, 'gradientUnits') ?? 'objectBoundingBox') !== 'userSpaceOnUse'
    const spread = this.inherit(el, 'spreadMethod')
    if (spread && spread !== 'pad') this.notes.add('gradientSpread', 'degrades')
    const ub = geometryBounds(user)
    const toUser: Matrix = bboxUnits ? [ub.width || 1, 0, 0, ub.height || 1, ub.x, ub.y] : IDENTITY
    const gt = parseTransform(this.inherit(el, 'gradientTransform'))
    // gradient space → user space → document → the unit square of the object's paint box
    const toUnit = invert(paintBox(geometry))
    if (!toUnit) return null
    const full = compose(toUnit, compose(m, compose(toUser, gt)))
    const num = (name: string, fallback: string) => {
      const v = this.inherit(el, name) ?? fallback
      return v.trim().endsWith('%') ? parseFloat(v) / 100 : Number(v)
    }
    const P = (x: number, y: number) => applyToPoint(full, { x, y })
    if (linear) {
      const x1 = num('x1', '0%')
      const y1 = num('y1', '0%')
      const x2 = num('x2', '100%')
      const y2 = num('y2', '0%')
      return {
        type: 'gradient',
        gradient: { kind: 'linear', stops, interpolation: 'srgb', angle: 0 },
        origin: P(x1, y1),
        end: P(x2, y2),
        cross: P(x1 - (y2 - y1), y1 + (x2 - x1)),
      }
    }
    const cx = num('cx', '50%')
    const cy = num('cy', '50%')
    const r = num('r', '50%')
    const fx = this.inherit(el, 'fx')
    const fy = this.inherit(el, 'fy')
    if ((fx !== null && num('fx', '50%') !== cx) || (fy !== null && num('fy', '50%') !== cy)) this.notes.add('gradientFocus', 'degrades')
    return {
      type: 'gradient',
      gradient: { kind: 'radial', stops, interpolation: 'srgb', angle: 0 },
      origin: P(cx, cy),
      end: P(cx + r, cy),
      cross: P(cx, cy + r),
    }
  }

  /** A pattern this importer can read: its tile in user space, its content shapes. */
  pattern(el: Element, _user: PathGeometry, m: Matrix): Paint | null {
    const units = this.inherit(el, 'patternUnits') ?? 'objectBoundingBox'
    const contentUnits = this.inherit(el, 'patternContentUnits') ?? 'userSpaceOnUse'
    const w = length(this.inherit(el, 'width')) ?? 0
    const h = length(this.inherit(el, 'height')) ?? 0
    if (units !== 'userSpaceOnUse' || contentUnits !== 'userSpaceOnUse' || this.inherit(el, 'viewBox') || !(w > 0) || !(h > 0)) {
      this.notes.add('patterns')
      return null
    }
    let id = this.patternIds.get(el)
    if (!id) {
      const art: PatternArt[] = []
      const collect = (node: Element, mm: Matrix, style: Style) => {
        for (const c of node.children) {
          const st = this.style(c, style)
          const cm = compose(mm, parseTransform(st.transform ?? null))
          if (c.localName === 'g') collect(c, cm, st)
          else {
            const g = this.geometryOf(c)
            if (!g) continue
            const items = this.items(st, g, cm, transformGeometry(g, cm), c.localName === 'line' || c.localName === 'polyline').filter((i) => i.paint.type === 'solid')
            if (items.length) art.push({ geometry: transformGeometry(g, cm), fillRule: st['fill-rule'] === 'evenodd' ? 'evenodd' : 'nonzero', appearance: { items, opacity: 1, blend: 'normal' }, transform: IDENTITY })
          }
        }
      }
      collect(el, IDENTITY, DEFAULT_STYLE)
      if (!art.length) {
        this.notes.add('patterns')
        return null
      }
      id = `svg-pattern-${this.patterns.length + 1}-${Math.random().toString(36).slice(2, 7)}`
      this.patterns.push({ id, name: el.getAttribute('id') ?? 'Pattern', width: w, height: h, tiling: 'grid', art })
      this.patternIds.set(el, id)
    }
    const x = length(this.inherit(el, 'x')) ?? 0
    const y = length(this.inherit(el, 'y')) ?? 0
    // pattern space → user space → document; the object's own space is the document's
    return { type: 'pattern', patternId: id, transform: compose(m, compose(parseTransform(this.inherit(el, 'patternTransform')), [1, 0, 0, 1, x, y])) }
  }

  /** Effects SVG filters describe that Trace has: a blur, a drop shadow. Anything else is said, and left off. */
  effects(value: string | undefined, m: Matrix): Effect[] {
    const f = this.ref(value)
    if (!value || value === 'none') return []
    if (!f) {
      this.notes.add('filters')
      return []
    }
    const prims = [...f.children]
    const s = scaleOf(m)
    const num = (el: Element | undefined, name: string, d = 0) => Number(el?.getAttribute(name) ?? d) || d
    const id = () => `fx-${Math.random().toString(36).slice(2, 9)}`
    if (prims.length === 1 && prims[0].localName === 'feGaussianBlur') {
      return [{ id: id(), visible: true, type: 'blur', radius: 2 * num(prims[0], 'stdDeviation') * s }]
    }
    if (prims.length === 1 && prims[0].localName === 'feDropShadow') {
      const p = prims[0]
      const c = parseCssColor(p.getAttribute('flood-color') ?? 'black') ?? srgb(0, 0, 0)
      return [{ id: id(), visible: true, type: 'dropShadow', dx: num(p, 'dx', 2) * s, dy: num(p, 'dy', 2) * s, blur: 2 * num(p, 'stdDeviation', 2) * s, color: c, opacity: Math.min(1, Number(p.getAttribute('flood-opacity') ?? 1)), blend: 'normal' }]
    }
    // the drop shadow most editors write: offset, blur, colour, merged under the graphic
    const offset = prims.find((p) => p.localName === 'feOffset')
    const blur = prims.find((p) => p.localName === 'feGaussianBlur')
    const merge = prims.find((p) => p.localName === 'feMerge')
    if (offset && blur && merge && [...merge.children].some((n) => n.getAttribute('in') === 'SourceGraphic')) {
      const flood = prims.find((p) => p.localName === 'feFlood')
      const c = parseCssColor(flood?.getAttribute('flood-color') ?? 'black') ?? srgb(0, 0, 0)
      const opacity = Math.min(1, Number(flood?.getAttribute('flood-opacity') ?? 1))
      return [{ id: id(), visible: true, type: 'dropShadow', dx: num(offset, 'dx') * s, dy: num(offset, 'dy') * s, blur: 2 * num(blur, 'stdDeviation') * s, color: c, opacity, blend: 'normal' }]
    }
    this.notes.add('filters')
    return []
  }

  /* -------------------------------------------------------------- */
  /* Clipping and masks                                             */
  /* -------------------------------------------------------------- */

  /** A clip path's shapes as one outline — their union — the clipping group's topmost child. */
  clipPath(clipEl: Element, parentId: string, m: Matrix, style: Style): void {
    const bboxUnits = clipEl.getAttribute('clipPathUnits') === 'objectBoundingBox'
    if (bboxUnits) {
      this.notes.add('clipUnits', 'degrades')
    }
    const base = compose(m, parseTransform(clipEl.getAttribute('transform')))
    const operands: { geometry: PathGeometry; rule: FillRule }[] = []
    const collect = (node: Element, mm: Matrix, st: Style) => {
      for (const c of node.children) {
        const cs = this.style(c, st)
        const cm = compose(mm, parseTransform(cs.transform ?? null))
        if (c.localName === 'use') {
          const target = this.ref(`url(${c.getAttribute('href') ?? c.getAttribute('xlink:href') ?? ''})`)
          if (target) {
            const g = this.geometryOf(target)
            if (g) operands.push({ geometry: transformGeometry(g, compose(cm, [1, 0, 0, 1, length(c.getAttribute('x')) ?? 0, length(c.getAttribute('y')) ?? 0])), rule: cs['clip-rule'] === 'evenodd' ? 'evenodd' : 'nonzero' })
          }
          continue
        }
        const g = this.geometryOf(c)
        if (g) operands.push({ geometry: transformGeometry(g, cm), rule: cs['clip-rule'] === 'evenodd' ? 'evenodd' : 'nonzero' })
      }
    }
    collect(clipEl, base, style)
    const geometry = operands.length === 1 && operands[0].rule === 'nonzero' ? operands[0].geometry : operands.length ? booleanOp(operands, 'union') : { subpaths: [] }
    const o = pathObject({ name: clipEl.getAttribute('id') ?? 'Clipping path', parentId, order: this.order(parentId), geometry, appearance: { items: [fillItem(NONE)], opacity: 1, blend: 'normal' } })
    this.objects.push(o)
  }

  /** A mask's artwork: the masking group's topmost child. */
  async mask(maskEl: Element, parentId: string, m: Matrix, style: Style): Promise<void> {
    if (maskEl.getAttribute('maskContentUnits') === 'objectBoundingBox') this.notes.add('maskUnits', 'degrades')
    const g = this.group(parentId, maskEl.getAttribute('id') ?? 'Mask', { appearance: null })
    await this.children(maskEl, g, m, style)
  }

  /* -------------------------------------------------------------- */
  /* Use, text, images                                              */
  /* -------------------------------------------------------------- */

  async use(el: Element, parentId: string, m: Matrix, style: Style, look: { opacity: number; blend: BlendMode; effects: Effect[] }): Promise<void> {
    const target = this.ref(`url(${el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? ''})`)
    if (!target || this.depth > 16) {
      this.notes.add('missingReferences')
      return
    }
    const mm = compose(m, [1, 0, 0, 1, length(el.getAttribute('x')) ?? 0, length(el.getAttribute('y')) ?? 0])
    const g = this.group(parentId, el.getAttribute('id') ?? target.getAttribute('id') ?? 'Use', { appearance: this.groupLook(look.opacity, look.blend, look.effects, style) })
    this.depth++
    if (target.localName === 'symbol') {
      const vp = this.viewport(target, length(el.getAttribute('width')), length(el.getAttribute('height')))
      await this.children(target, g, compose(mm, [vp[0], vp[1], vp[2], vp[3], vp[4] - (length(target.getAttribute('x')) ?? 0), vp[5] - (length(target.getAttribute('y')) ?? 0)]), style)
    } else await this.element(target, g, mm, style)
    this.depth--
  }

  async text(el: Element, parentId: string, m: Matrix, style: Style, look: { opacity: number; blend: BlendMode; effects: Effect[] }): Promise<void> {
    // the words, a line per change of baseline; runs as they were styled
    const spans: TextSpan[] = []
    let first: { x: number; y: number } | null = null
    let lastY: number | null = null
    const fontSize = length(style['font-size']) ?? 16
    const run = (node: Element, st: Style) => {
      const x = length(node.getAttribute('x')?.split(/[\s,]+/)[0])
      const y = length(node.getAttribute('y')?.split(/[\s,]+/)[0])
      if (y !== null && lastY !== null && Math.abs(y - lastY) > 1e-6) spans.push({ insert: '\n' })
      if (y !== null) lastY = y
      if (!first && (x !== null || y !== null)) first = { x: x ?? 0, y: y ?? 0 }
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          const preserve = node.getAttribute('xml:space') === 'preserve' || el.getAttribute('xml:space') === 'preserve'
          const t = preserve ? (child.textContent ?? '') : (child.textContent ?? '').replace(/\s+/g, ' ')
          if (!t) continue
          const family = (st['font-family'] ?? 'Inter').split(',')[0].trim().replace(/^['"]|['"]$/g, '')
          const weight = st['font-weight'] === 'bold' ? 700 : st['font-weight'] === 'normal' ? 400 : Number(st['font-weight']) || 400
          const fill = parseCssColor(st.fill ?? 'black')
          spans.push({ insert: t, attributes: { family, size: (length(st['font-size']) ?? fontSize) * scaleOf(m), weight, italic: st['font-style'] === 'italic', ...(fill && st.fill !== style.fill ? { color: fill } : {}) } })
        } else if (child.nodeType === 1 && (child as Element).localName === 'tspan') run(child as Element, this.style(child as Element, st))
      }
    }
    run(el, style)
    if (!spans.some((s) => s.insert.trim())) return
    this.notes.add('textReset', 'degrades')
    const anchor = style['text-anchor'] === 'middle' ? 'center' : style['text-anchor'] === 'end' ? 'end' : 'start'
    const content = normalizeRich([...spans.map((s, i) => (i === 0 ? { ...s, insert: s.insert.replace(/^\s+/, '') } : s)), { insert: '\n', ...(anchor !== 'start' ? { attributes: { p: { align: anchor } } } : {}) }])
    const at = first ?? { x: 0, y: 0 }
    // the type is sized in document units already; the transform keeps the rotation and the place
    const s = scaleOf(m) || 1
    const fill = parseCssColor(style.fill ?? 'black')
    const o = textObject({
      name: el.getAttribute('id') ?? 'Text',
      parentId,
      order: this.order(parentId),
      kind: 'point',
      content,
      transform: compose(compose(m, [1 / s, 0, 0, 1 / s, 0, 0]), [1, 0, 0, 1, at.x * s, at.y * s]),
      appearance: { items: fill && style.fill !== 'none' ? [fillItem(solid(fill), { opacity: Number(style['fill-opacity']) })] : [], opacity: look.opacity, blend: look.blend, ...(look.effects.length ? { effects: look.effects } : {}) },
    })
    this.objects.push(o)
    const p = applyToPoint(m, at)
    this.bounds = union(this.bounds, { x: p.x, y: p.y - fontSize * s, width: fontSize * s, height: fontSize * s })
  }

  async image(el: Element, parentId: string, m: Matrix, look: { opacity: number; blend: BlendMode; effects: Effect[] }): Promise<void> {
    const href = el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? ''
    const data = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(href.trim())
    if (!data) {
      this.notes.add('externalImages')
      return
    }
    let bytes: Uint8Array
    try {
      bytes = data[2] ? Uint8Array.from(atob(data[3].replace(/\s+/g, '')), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(data[3]))
    } catch {
      this.notes.add('externalImages')
      return
    }
    let stored
    try {
      stored = await this.images.put(bytes, data[1] || undefined)
    } catch {
      this.notes.add('unreadableImages')
      return
    }
    const x = length(el.getAttribute('x')) ?? 0
    const y = length(el.getAttribute('y')) ?? 0
    const w = length(el.getAttribute('width')) ?? stored.width
    const h = length(el.getAttribute('height')) ?? stored.height
    // preserveAspectRatio: the image fitted into its box, as a browser fits it
    const par = (el.getAttribute('preserveAspectRatio') ?? 'xMidYMid meet').trim().split(/\s+/)
    let place: Matrix = [w / stored.width, 0, 0, h / stored.height, x, y]
    if (par[0] !== 'none') {
      if (par[1] === 'slice') this.notes.add('imageSlice', 'degrades')
      const s = par[1] === 'slice' ? Math.max(w / stored.width, h / stored.height) : Math.min(w / stored.width, h / stored.height)
      const fx = par[0].includes('xMid') ? 0.5 : par[0].includes('xMax') ? 1 : 0
      const fy = par[0].includes('YMid') ? 0.5 : par[0].includes('YMax') ? 1 : 0
      place = [s, 0, 0, s, x + (w - stored.width * s) * fx, y + (h - stored.height * s) * fy]
    }
    const o = imageObject({
      name: el.getAttribute('id') ?? 'Image',
      parentId,
      order: this.order(parentId),
      source: { kind: 'embedded', blobId: stored.blobId },
      fileName: el.getAttribute('id') ?? 'image',
      mimeType: stored.mimeType,
      pixelWidth: stored.width,
      pixelHeight: stored.height,
      width: stored.width,
      height: stored.height,
      transform: compose(m, place),
    })
    if (o.domain.type === 'trace.image') o.domain.appearance = { items: [], opacity: look.opacity, blend: look.blend, ...(look.effects.length ? { effects: look.effects } : {}) }
    this.objects.push(o)
    const t = compose(m, place)
    const corners = [applyToPoint(t, { x: 0, y: 0 }), applyToPoint(t, { x: stored.width, y: stored.height }), applyToPoint(t, { x: stored.width, y: 0 }), applyToPoint(t, { x: 0, y: stored.height })]
    const xs = corners.map((c) => c.x)
    const ys = corners.map((c) => c.y)
    this.bounds = union(this.bounds, { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) })
  }
}

/** Read an SVG file into a Trace drawing's objects, placed under `parentId`. */
export async function importSvg(source: string, options: SvgImportOptions): Promise<TraceImport> {
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
  const root = doc.documentElement
  if (!root || root.localName !== 'svg' || doc.getElementsByTagName('parsererror').length) throw new SvgImportError('not-svg')
  const reader = new SvgReader(root, options.images ?? creativeImages)
  const rootGroup = createObject({ name: options.name, parentId: options.parentId, order: options.order, domain: { type: 'trace.group' as const, appearance: null } }) as TraceObject
  reader.objects.push(rootGroup)
  const vb = reader.viewport(root)
  const base = compose(options.place ?? IDENTITY, vb[0] === 1 && vb[3] === 1 ? [1, 0, 0, 1, 0, 0] : vb)
  const style = reader.style(root, DEFAULT_STYLE)
  await reader.children(root, rootGroup.id, compose(base, parseTransform(style.transform ?? null)), style)
  const notes = reader.notes.list('trace.import.note')
  return { objects: reader.objects, rootId: rootGroup.id, patterns: reader.patterns, notes, fidelity: fidelityOf(notes), bounds: reader.bounds }
}
