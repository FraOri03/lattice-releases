import { linesOf, type TextLine } from '@/lib/present/richtext'
import type {
  CustomComponent,
  ImageComponent,
  PitchBody,
  PitchComponent,
  PitchScene,
  ShapeComponent,
  TableComponent,
  TextComponent,
} from '../model'
import { CUSTOM_ASSET_REF, customAssetIds } from '../model'
import { el, liveOf, withAsset, type LiveNode } from './dom'
import { renderControl, renderGallery, renderHotspot, renderPanels } from './interactive'
import { renderMap } from './maps'
import { renderChart, renderMetric } from './data'
import type { ResolvedComponent } from '../steps'

/**
 * Turning components into DOM (43.2).
 *
 * No framework: this module runs inside an exported file opened from disk, so
 * it builds plain elements. Every component becomes one absolutely positioned
 * box on the stage (`.pc`, `data-cid`), and `applyState` is the only function
 * that writes a box's geometry, opacity and visibility — the player animates
 * between two states and then calls it, so the end of an animation and a jump
 * to a step land on exactly the same styles.
 *
 * `still` is the static mode PDF and print use: nothing plays, a video shows
 * its poster, a custom block shows its fallback.
 */

export interface RenderContext {
  doc: Document
  body: PitchBody
  /** a URL for an asset, once it is readable; render fills `src` when it resolves */
  resolveAsset: (id: string) => Promise<string | undefined>
  still: boolean
  /**
   * Mount a streamed world map or a WebGL globe when its runtime is in the
   * page; absent = yes. The editor's stage redraws its scene on every edit,
   * and a GL map per redraw would never be released (after 43), so it passes
   * false; its timeline preview passes 'world', which streams a world map it
   * can fly along the playhead and keeps a globe on its SVG, which it can too.
   */
  live?: boolean | 'world'
}

const SVG = 'http://www.w3.org/2000/svg'

/** Only links a viewer can follow leave the file; internal `lattice://` ones read as text. */
const safeHref = (href: string): string | null => (/^(https?:|mailto:)/i.test(href) ? href : null)

/** A text's lines as paragraphs and lists; the stage's text editor starts from the same DOM (after 43). */
export function renderLines(doc: Document, lines: TextLine[]): DocumentFragment {
  const frag = doc.createDocumentFragment()
  let list: HTMLElement | null = null
  let listKind: TextLine['list'] | undefined
  for (const line of lines) {
    const block = line.list ? el(doc, 'li') : el(doc, 'p')
    if (line.level) block.style.marginLeft = `${line.level * 1.2}em`
    for (const run of line.runs) {
      let node: Node = doc.createTextNode(run.text)
      if (run.underline) { const u = el(doc, 'u'); u.append(node); node = u }
      if (run.italic) { const i = el(doc, 'em'); i.append(node); node = i }
      if (run.bold) { const b = el(doc, 'strong'); b.append(node); node = b }
      const href = run.href ? safeHref(run.href) : null
      if (href) {
        const a = el(doc, 'a')
        a.href = href
        a.target = '_blank'
        a.rel = 'noopener noreferrer'
        a.append(node)
        node = a
      }
      block.append(node)
    }
    if (!line.runs.length || line.runs.every((r) => !r.text)) block.append(el(doc, 'br'))
    if (line.list) {
      if (!list || listKind !== line.list) {
        list = el(doc, line.list === 'number' ? 'ol' : 'ul')
        listKind = line.list
        frag.append(list)
      }
      list.append(block)
    } else {
      list = null
      listKind = undefined
      frag.append(block)
    }
  }
  return frag
}

function renderText(c: TextComponent, ctx: RenderContext): HTMLElement {
  const { theme } = ctx.body
  const s = c.style
  const box = el(ctx.doc, 'div', `pt pt-${c.variant}`)
  const family = s.fontFamily ?? (c.variant === 'heading' && theme.headingFamily ? theme.headingFamily : theme.fontFamily)
  Object.assign(box.style, {
    fontFamily: family,
    fontWeight: String(s.weight),
    fontSize: `${s.size}px`,
    lineHeight: String(s.lineHeight),
    letterSpacing: `${s.letterSpacing}em`,
    fontStyle: s.italic ? 'italic' : 'normal',
    color: s.color ?? theme.text,
    textAlign: s.align,
    justifyContent: s.valign === 'middle' ? 'center' : s.valign === 'bottom' ? 'flex-end' : 'flex-start',
    padding: `${s.padding}px`,
  })
  const lines = linesOf(c.doc)
  box.append(lines.length ? renderLines(ctx.doc, lines) : el(ctx.doc, 'p', undefined, c.text))
  if (c.variant === 'quote' && c.citation) box.append(el(ctx.doc, 'cite', 'pt-cite', c.citation))
  // a callout (43.8): the text sits in a filled box with a pointer
  if (c.box) {
    box.style.background = c.box.fill ?? theme.surface
    box.style.borderRadius = `${c.box.radius}px`
    if (c.box.tail !== 'none') box.append(el(ctx.doc, 'span', `pt-tail pt-tail-${c.box.tail}`))
  }
  return box
}

function renderShape(c: ShapeComponent, ctx: RenderContext): Element {
  const svg = ctx.doc.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', `0 0 ${c.w} ${c.h}`)
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.setAttribute('class', 'ps')
  const sw = c.strokeWidth
  let node: Element
  if (c.shape === 'ellipse') {
    node = ctx.doc.createElementNS(SVG, 'ellipse')
    node.setAttribute('cx', String(c.w / 2))
    node.setAttribute('cy', String(c.h / 2))
    node.setAttribute('rx', String(Math.max(0, c.w / 2 - sw / 2)))
    node.setAttribute('ry', String(Math.max(0, c.h / 2 - sw / 2)))
  } else if (c.shape === 'line') {
    node = ctx.doc.createElementNS(SVG, 'line')
    node.setAttribute('x1', '0')
    node.setAttribute('y1', String(c.h / 2))
    node.setAttribute('x2', String(c.w))
    node.setAttribute('y2', String(c.h / 2))
  } else if (c.shape === 'connector') {
    // corner to corner, with its arrowheads drawn in the same coordinates
    const [x1, y1, x2, y2] = c.direction === 'down' ? [0, 0, c.w, c.h] : c.direction === 'up' ? [0, c.h, c.w, 0] : [0, c.h / 2, c.w, c.h / 2]
    const g = ctx.doc.createElementNS(SVG, 'g')
    const colour = c.stroke ?? ctx.body.theme.text
    const width = Math.max(sw, 1)
    const head = Math.max(10, width * 4)
    const line = ctx.doc.createElementNS(SVG, 'line')
    const angle = Math.atan2(y2 - y1, x2 - x1)
    // the line stops where an arrowhead begins, so a thick stroke does not poke through
    const inset = (on?: boolean) => (on ? head * 0.8 : 0)
    line.setAttribute('x1', String(x1 + Math.cos(angle) * inset(c.arrowStart)))
    line.setAttribute('y1', String(y1 + Math.sin(angle) * inset(c.arrowStart)))
    line.setAttribute('x2', String(x2 - Math.cos(angle) * inset(c.arrowEnd)))
    line.setAttribute('y2', String(y2 - Math.sin(angle) * inset(c.arrowEnd)))
    line.setAttribute('stroke', colour)
    line.setAttribute('stroke-width', String(width))
    line.setAttribute('stroke-linecap', 'round')
    g.append(line)
    const arrow = (tx: number, ty: number, a: number) => {
      const p = ctx.doc.createElementNS(SVG, 'polygon')
      const pt = (d: number, spread: number) => `${tx - Math.cos(a + spread) * d},${ty - Math.sin(a + spread) * d}`
      p.setAttribute('points', `${tx},${ty} ${pt(head, 0.45)} ${pt(head, -0.45)}`)
      p.setAttribute('fill', colour)
      g.append(p)
    }
    if (c.arrowEnd) arrow(x2, y2, angle)
    if (c.arrowStart) arrow(x1, y1, angle + Math.PI)
    svg.setAttribute('overflow', 'visible')
    svg.append(g)
    return svg
  } else if (c.shape === 'triangle') {
    node = ctx.doc.createElementNS(SVG, 'polygon')
    node.setAttribute('points', `${c.w / 2},${sw} ${c.w - sw},${c.h - sw} ${sw},${c.h - sw}`)
  } else {
    node = ctx.doc.createElementNS(SVG, 'rect')
    node.setAttribute('x', String(sw / 2))
    node.setAttribute('y', String(sw / 2))
    node.setAttribute('width', String(Math.max(0, c.w - sw)))
    node.setAttribute('height', String(Math.max(0, c.h - sw)))
    if (c.radius) node.setAttribute('rx', String(c.radius))
  }
  node.setAttribute('fill', c.shape === 'line' ? 'none' : (c.fill ?? 'none'))
  node.setAttribute('stroke', c.stroke ?? (c.shape === 'line' ? ctx.body.theme.text : 'none'))
  node.setAttribute('stroke-width', String(c.shape === 'line' && !c.stroke ? Math.max(sw, 1) : sw))
  node.setAttribute('vector-effect', 'non-scaling-stroke')
  svg.append(node)
  return svg
}

function renderImage(c: ImageComponent, ctx: RenderContext): HTMLElement {
  const frame = el(ctx.doc, 'div', 'pi') as LiveNode
  if (c.radius) frame.style.borderRadius = `${c.radius}px`
  const img = el(ctx.doc, 'img')
  img.alt = c.alt
  img.decoding = 'async'
  img.draggable = false
  if (c.filter) img.style.filter = c.filter
  if (c.crop) {
    // the visible part of the source fills the frame: scale the picture up by
    // the inverse of the crop and shift it so the crop's corner sits at 0,0
    Object.assign(img.style, {
      position: 'absolute',
      width: `${100 / c.crop.w}%`,
      height: `${100 / c.crop.h}%`,
      left: `${(-c.crop.x / c.crop.w) * 100}%`,
      top: `${(-c.crop.y / c.crop.h) * 100}%`,
      objectFit: 'fill',
    })
  } else img.style.objectFit = c.fit
  // the camera inside the frame (after 43): where the picture is held, and how far it is pushed in
  const place = (focal: ImageComponent['focal'], zoom = 1) => {
    if (c.crop) return
    const at = focal ? `${focal.x * 100}% ${focal.y * 100}%` : ''
    img.style.objectPosition = at
    img.style.transformOrigin = at
    img.style.transform = zoom !== 1 ? `scale(${zoom})` : ''
  }
  place(c.focal, c.zoom)
  withAsset(ctx, c.assetId, (url) => { img.src = url })
  frame.append(img)
  if (ctx.still || c.crop) return frame
  let drawn = JSON.stringify([c.focal, c.zoom])
  frame.pitchUpdate = (s) => {
    const next = s as ResolvedComponent & ImageComponent
    const key = JSON.stringify([next.focal, next.zoom])
    if (key === drawn) return
    drawn = key
    place(next.focal, next.zoom)
  }
  frame.pitchPose = (from, to, t) => {
    const a = from as ResolvedComponent & ImageComponent
    const b = to as ResolvedComponent & ImageComponent
    const fa = a.focal ?? { x: 0.5, y: 0.5 }
    const fb = b.focal ?? { x: 0.5, y: 0.5 }
    drawn = ''
    place({ x: fa.x + (fb.x - fa.x) * t, y: fa.y + (fb.y - fa.y) * t }, (a.zoom ?? 1) + ((b.zoom ?? 1) - (a.zoom ?? 1)) * t)
  }
  return frame
}

function renderVideo(c: Extract<PitchComponent, { type: 'video' }>, ctx: RenderContext): HTMLElement {
  if (ctx.still) {
    const still = el(ctx.doc, 'img', 'pv-still')
    still.alt = ''
    withAsset(ctx, c.posterAssetId ?? (c.fallback?.kind === 'asset' ? c.fallback.assetId : undefined), (u) => { still.src = u })
    still.style.objectFit = c.fit
    return still
  }
  const v = el(ctx.doc, 'video', 'pv')
  v.playsInline = true
  v.preload = 'metadata'
  v.loop = c.loop
  v.muted = c.muted
  v.controls = c.controls
  v.dataset.autoplay = c.autoplay ? '1' : ''
  v.style.objectFit = c.fit
  withAsset(ctx, c.posterAssetId, (u) => { v.poster = u })
  // the bytes are decoded only when the scene is shown: see the player
  v.dataset.asset = c.assetId
  return v
}

function renderAudio(c: Extract<PitchComponent, { type: 'audio' }>, ctx: RenderContext): HTMLElement {
  const box = el(ctx.doc, 'div', 'pa')
  if (c.title) box.append(el(ctx.doc, 'div', 'pa-title', c.title))
  if (!ctx.still) {
    const a = el(ctx.doc, 'audio')
    a.controls = true
    a.preload = 'none'
    a.dataset.asset = c.assetId
    box.append(a)
  }
  if (c.transcript) box.append(el(ctx.doc, 'p', 'pa-transcript', c.transcript))
  return box
}

function renderTable(c: TableComponent, ctx: RenderContext): HTMLElement {
  const table = el(ctx.doc, 'table', 'ptb')
  table.style.fontSize = `${c.fontSize}px`
  const width = Math.max(1, ...c.cells.map((r) => r.length))
  c.cells.forEach((row, r) => {
    const tr = el(ctx.doc, 'tr')
    for (let i = 0; i < width; i++) tr.append(el(ctx.doc, c.headerRow && r === 0 ? 'th' : 'td', undefined, row[i] ?? ''))
    table.append(tr)
  })
  return table
}

/**
 * A custom block runs in a sandboxed frame with no access to the deck, and
 * with the network closed unless both the block and the deck allow it.
 *
 * `urls` fills the block's `pitch-asset:<id>` references (43.12) with data:
 * URLs: the frame has an opaque origin, so the page's blob: URLs are not
 * readable inside it. An embedded binary that the source decodes itself
 * (`<script type="application/octet-stream" data-pitch-asset="id">`) gets its
 * base64 back, the way the file had it.
 */
export function customSrcdoc(c: CustomComponent, body: PitchBody, urls: Record<string, string> = {}): string {
  const network = c.network === true && body.settings.network === 'allowed'
  const csp = network
    ? "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'"
    : "default-src 'none'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src data: blob:; worker-src blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline' 'unsafe-eval' blob:"
  const close = '</' + 'script>'
  const text = (id: string) => {
    const url = urls[id] ?? body.assets[id]?.src ?? ''
    const comma = url.indexOf(',')
    if (!url.startsWith('data:') || comma < 0) return ''
    const raw = url.slice(comma + 1)
    if (!/;base64$/i.test(url.slice(0, comma))) return decodeURIComponent(raw)
    const bin = atob(raw)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return new TextDecoder().decode(bytes)
  }
  const fill = (src: string) =>
    src
      // the page's shared styles and scripts, stored once for every scene (43.12)
      .replace(/<(script|style)\b([^>]*?)\sdata-pitch-shared="([A-Za-z0-9_-]+)"([^>]*)><\/\1>/gi, (_m, tag: string, a: string, id: string, b: string) => {
        const body = text(id)
        return `<${tag}${a}${b}>${tag.toLowerCase() === 'script' ? body.replaceAll('</script', '<\\/script') : body}</${tag}>`
      })
      .replace(/(<script\b[^>]*?)\sdata-pitch-asset="([A-Za-z0-9_-]+)"([^>]*)><\/script>/gi, (_m, a: string, id: string, b: string) => {
        const url = urls[id] ?? body.assets[id]?.src ?? ''
        const comma = url.indexOf(',')
        return `${a}${b}>${url.startsWith('data:') && comma > 0 ? url.slice(comma + 1) : ''}${close}`
      })
      .replace(CUSTOM_ASSET_REF, (_m, id: string) => urls[id] ?? body.assets[id]?.src ?? '')
  // steps inside the block follow the player's step (43.12)
  const shim = c.steps?.length
    ? `<style>.pitch-future{opacity:0!important;visibility:hidden!important}</style><script>(function(){var v=${JSON.stringify(c.steps)},k=0;function put(){var t=v[Math.min(k,v.length-1)];document.querySelectorAll('[data-step]').forEach(function(e){var n=parseFloat(e.getAttribute('data-step'));if(!isNaN(n))e.classList.toggle('pitch-future',n>t)})}addEventListener('message',function(e){var d=e.data;if(d&&d.pitch==='step'&&typeof d.step==='number'){k=d.step;put();document.dispatchEvent(new CustomEvent('pitch-step',{detail:k}))}});document.addEventListener('DOMContentLoaded',put)})()${close}`
    : ''
  return (
    `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">` +
    `<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}${fill(c.css ?? '')}</style>${shim}</head>` +
    `<body>${fill(c.html)}${c.js ? `<script>${fill(c.js).replaceAll('</script', '<\\/script')}${close}` : ''}</body></html>`
  )
}

const asDataUrl = async (url: string): Promise<string> => {
  if (url.startsWith('data:')) return url
  const blob = await (await fetch(url)).blob()
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

function renderFallback(c: PitchComponent, ctx: RenderContext): HTMLElement {
  const fb = c.fallback
  if (fb?.kind === 'asset') {
    const img = el(ctx.doc, 'img', 'pf-img')
    img.alt = c.name ?? ''
    withAsset(ctx, fb.assetId, (u) => { img.src = u })
    return img
  }
  return el(ctx.doc, 'div', 'pf', fb?.kind === 'text' ? fb.text : (c.name ?? (c as { type: string }).type))
}

function renderCustom(c: CustomComponent, ctx: RenderContext): HTMLElement {
  if (ctx.still) return renderFallback(c, ctx)
  const frame = el(ctx.doc, 'iframe', 'pcu')
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.setAttribute('title', c.name ?? 'Custom block')
  frame.setAttribute('loading', 'lazy')
  const ids = customAssetIds(c)
  if (!ids.length) frame.srcdoc = customSrcdoc(c, ctx.body)
  else
    // the block's media, read as data: URLs before it runs
    void Promise.all(ids.map(async (id) => [id, await ctx.resolveAsset(id).then((u) => (u ? asDataUrl(u) : '')).catch(() => '')] as const)).then((pairs) => {
      frame.srcdoc = customSrcdoc(c, ctx.body, Object.fromEntries(pairs))
    })
  return frame
}

function renderContent(c: PitchComponent, ctx: RenderContext): Element {
  switch (c.type) {
    case 'text': return renderText(c, ctx)
    case 'shape': return renderShape(c, ctx)
    case 'image': return renderImage(c, ctx)
    case 'video': return renderVideo(c, ctx)
    case 'audio': return renderAudio(c, ctx)
    case 'table': return renderTable(c, ctx)
    case 'chart': return renderChart(c, ctx)
    case 'metric': return renderMetric(c, ctx)
    case 'custom': return renderCustom(c, ctx)
    case 'gallery': return renderGallery(c, ctx)
    case 'control': return renderControl(c, ctx)
    case 'panels': return renderPanels(c, ctx)
    case 'hotspot': return renderHotspot(c, ctx)
    case 'map': return renderMap(c, ctx)
    // a type a newer build wrote: its still picture, never a gap
    default: return renderFallback(c, ctx)
  }
}

/** Write a box's geometry, opacity and visibility from a resolved state. */
export function applyState(box: HTMLElement, c: ResolvedComponent): void {
  const transforms: string[] = []
  if (c.rotation) transforms.push(`rotate(${c.rotation}deg)`)
  if (c.scale !== 1) transforms.push(`scale(${c.scale})`)
  Object.assign(box.style, {
    left: `${c.x}px`,
    top: `${c.y}px`,
    width: `${c.w}px`,
    height: `${c.h}px`,
    zIndex: String(c.z),
    transform: transforms.join(' '),
    opacity: c.hidden ? '0' : String(c.opacity ?? 1),
    visibility: c.hidden ? 'hidden' : 'visible',
  })
  box.toggleAttribute('data-hidden', c.hidden === true)
  // a map follows its step's camera stop, a chart its numbers, a gallery its picture, without being redrawn (43.10, after 43)
  liveOf(box)?.pitchUpdate?.(c, false)
}

/** The components a device can be drawn around (after 43). */
const FRAMED = new Set<PitchComponent['type']>(['image', 'video', 'gallery', 'custom'])

/** A phone, a tablet, a laptop, a browser window or a monitor around the content: CSS alone, no pictures. */
function deviceFrame(doc: Document, c: PitchComponent, content: Element): HTMLElement {
  const frame = el(doc, 'div', `pdev pdev-${c.device} pdev-${c.deviceTone === 'light' ? 'light' : 'dark'}`)
  if (c.device === 'browser') {
    const bar = el(doc, 'div', 'pdev-bar')
    bar.append(el(doc, 'i'), el(doc, 'i'), el(doc, 'i'), el(doc, 'span', 'pdev-url'))
    frame.append(bar)
  }
  const screen = el(doc, 'div', 'pdev-screen')
  screen.append(content)
  frame.append(screen)
  if (c.device === 'laptop') frame.append(el(doc, 'div', 'pdev-base'))
  if (c.device === 'desktop') frame.append(el(doc, 'div', 'pdev-neck'), el(doc, 'div', 'pdev-foot'))
  return frame
}

export function renderComponent(c: ResolvedComponent, ctx: RenderContext): HTMLElement {
  const box = el(ctx.doc, 'div', `pc pc-${c.type}`)
  box.dataset.cid = c.id
  const content = renderContent(c, ctx)
  const framed = !!c.device && FRAMED.has(c.type)
  // the box is the size the frame's bezels are measured against
  if (framed) box.classList.add('pc-device')
  box.append(framed ? deviceFrame(ctx.doc, c, content) : content)
  applyState(box, c)
  return box
}

/** A scene's element, with its components at the given state. */
export function renderScene(scene: PitchScene, state: ResolvedComponent[], ctx: RenderContext): HTMLElement {
  const root = el(ctx.doc, 'section', 'pscene')
  root.dataset.scene = scene.id
  root.setAttribute('aria-label', scene.title)
  root.style.background = scene.background ?? ctx.body.theme.bg
  // the theme as variables, for components drawn by CSS alone (43.9)
  const t = ctx.body.theme
  root.style.setProperty('--p-accent', t.accent)
  root.style.setProperty('--p-text', t.text)
  root.style.setProperty('--p-muted', t.textMuted)
  root.style.setProperty('--p-surface', t.surface)
  root.style.color = t.text
  root.style.fontFamily = t.fontFamily
  if (scene.backgroundAssetId) {
    withAsset(ctx, scene.backgroundAssetId, (u) => {
      root.style.backgroundImage = `url("${u}")`
      root.style.backgroundSize = 'cover'
      root.style.backgroundPosition = 'center'
    })
  }
  for (const c of state) root.append(renderComponent(c, ctx))
  return root
}
