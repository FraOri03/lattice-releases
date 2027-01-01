import { CUSTOM_ASSET_REF, plainDoc, type CustomComponent, type ImageComponent, type PitchBody, type PitchComponent, type PitchScene, type TextComponent, type TextStyle, type VideoComponent } from './model'

/**
 * "Convert to layers" for an imported web deck (43.12).
 *
 * A scene's block is laid out once, at stage size, in a hidden frame that runs
 * no script (sandbox without allow-scripts: same origin only so it can be
 * measured). Headings, paragraphs, list items, pictures and videos that show
 * there become native components where they stood, with the type the page
 * computed; they leave the block, which keeps everything else (backgrounds,
 * decoration, canvases, scripts) underneath. The block's source as imported
 * stays as its `original`, so "Restore original" undoes the conversion.
 *
 * The page's scripts no longer reach a lifted element: animation it drove is
 * gone, which is why converting is a choice, scene by scene.
 */

const TEXT_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'LI', 'BLOCKQUOTE', 'FIGCAPTION', 'DT', 'DD'])
const OPAQUE = 'canvas, svg, iframe, video, img, picture, object, embed, input, textarea, select, button'

export interface Measured {
  kind: 'text' | 'image' | 'video'
  x: number
  y: number
  w: number
  h: number
  text?: string
  tag?: string
  style?: TextStyle
  assetId?: string
  alt?: string
  fit?: 'cover' | 'contain' | 'fill'
  /** the `data-step` value it waits for, if any */
  step?: number
}

const px = (v: string, fallback = 0) => {
  const n = parseFloat(v)
  return Number.isFinite(n) ? n : fallback
}

/** The text style a computed style describes, in stage px (the frame is stage-sized). */
export function styleOf(cs: Pick<CSSStyleDeclaration, 'fontFamily' | 'fontWeight' | 'fontSize' | 'lineHeight' | 'letterSpacing' | 'fontStyle' | 'color' | 'textAlign'>): TextStyle {
  const size = px(cs.fontSize, 16)
  const line = cs.lineHeight === 'normal' ? 1.2 : cs.lineHeight.endsWith('px') ? px(cs.lineHeight) / size : px(cs.lineHeight, 1.2)
  const align = cs.textAlign === 'center' ? 'center' : cs.textAlign === 'right' || cs.textAlign === 'end' ? 'right' : 'left'
  return {
    fontFamily: cs.fontFamily.split(',')[0]?.trim().replace(/^["']|["']$/g, '') || undefined,
    weight: Math.round(px(cs.fontWeight, 400) / 100) * 100 || 400,
    size: Math.round(size * 10) / 10,
    lineHeight: Math.round(line * 100) / 100,
    letterSpacing: cs.letterSpacing === 'normal' ? 0 : Math.round((px(cs.letterSpacing) / size) * 1000) / 1000,
    italic: cs.fontStyle === 'italic' || undefined,
    color: cs.color || null,
    align,
    valign: 'top',
    padding: 0,
  }
}

function shows(el: Element, win: Window): boolean {
  for (let e: Element | null = el; e; e = e.parentElement) {
    const cs = win.getComputedStyle(e)
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false
  }
  return true
}

/** What in a laid-out scene can become a layer, in document order. Marks each with `data-pitch-lift`. */
export function measure(doc: Document, stage: { w: number; h: number }, idOfUrl: (url: string) => string | undefined): Measured[] {
  const win = doc.defaultView!
  const out: Measured[] = []
  const taken: Element[] = []
  const inside = (e: Element) => taken.some((t) => t.contains(e))
  for (const el of doc.body.querySelectorAll('*')) {
    if (inside(el) || el.closest('svg, template, noscript, script, style')) continue
    const r = el.getBoundingClientRect()
    if (r.width < 4 || r.height < 4 || r.right < 0 || r.bottom < 0 || r.left > stage.w || r.top > stage.h) continue
    const stepAt = el.closest('[data-step]')?.getAttribute('data-step')
    const step = stepAt != null && Number.isFinite(parseFloat(stepAt)) ? parseFloat(stepAt) : undefined
    const box = { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), step }
    if (el.tagName === 'IMG' || el.tagName === 'VIDEO') {
      const media = el as HTMLImageElement | HTMLVideoElement
      const src = media.getAttribute('src') || el.querySelector('source')?.getAttribute('src') || ''
      const assetId = idOfUrl(src)
      if (!assetId || !shows(el, win)) continue
      const fit = win.getComputedStyle(el).objectFit
      out.push({ ...box, kind: el.tagName === 'IMG' ? 'image' : 'video', assetId, alt: el.getAttribute('alt') ?? '', fit: fit === 'contain' ? 'contain' : fit === 'fill' ? 'fill' : 'cover' })
    } else if (TEXT_TAGS.has(el.tagName)) {
      const text = (el as HTMLElement).innerText?.trim() || el.textContent?.trim() || ''
      if (!text || el.querySelector(OPAQUE) || !shows(el, win)) continue
      out.push({ ...box, kind: 'text', text, tag: el.tagName, style: styleOf(win.getComputedStyle(el)) })
    } else continue
    el.setAttribute('data-pitch-lift', String(out.length - 1))
    taken.push(el)
  }
  return out
}

/** Components for what was measured, above the block; hidden until their build step. */
export function layersOf(found: Measured[], block: CustomComponent, sceneId: string): { components: PitchComponent[]; patches: Map<number, Record<string, { hidden: false }>> } {
  const values = block.steps ?? []
  const components: PitchComponent[] = []
  const patches = new Map<number, Record<string, { hidden: false }>>()
  found.forEach((m, i) => {
    const id = `${sceneId}-l${i + 1}`
    const at = m.step === undefined ? -1 : values.indexOf(m.step)
    const base = { id, x: m.x, y: m.y, w: m.w, h: m.h, z: block.z + 1 + i, origin: 'import' as const, hidden: at > 0 || undefined }
    if (at > 0) patches.set(at, { ...patches.get(at), [id]: { hidden: false } })
    if (m.kind === 'text') {
      const variant = /^H[1-3]$/.test(m.tag ?? '') ? 'heading' : m.tag === 'BLOCKQUOTE' ? 'quote' : 'body'
      components.push({ ...base, type: 'text', variant, text: m.text!, doc: plainDoc(m.text!), style: m.style! } as TextComponent)
    } else if (m.kind === 'image') {
      components.push({ ...base, type: 'image', assetId: m.assetId!, alt: m.alt ?? '', fit: m.fit ?? 'cover' } as ImageComponent)
    } else {
      components.push({ ...base, type: 'video', assetId: m.assetId!, autoplay: true, loop: true, muted: true, controls: false, fit: m.fit === 'contain' ? 'contain' : 'cover' } as VideoComponent)
    }
  })
  return { components, patches }
}

const fill = (src: string, urls: Record<string, string>) =>
  src
    // shared page styles load as a sheet: the measuring frame runs no script
    .replace(/<style\sdata-pitch-shared="([A-Za-z0-9_-]+)"><\/style>/g, (whole, id: string) => (urls[id] ? `<link rel="stylesheet" data-pitch-shared="${id}" href="${urls[id]}">` : whole))
    .replace(CUSTOM_ASSET_REF, (whole, id: string) => urls[id] ?? whole)

/**
 * Convert one imported scene. `urls` gives every asset a URL this page can
 * read (object URLs of the extracted files). Returns the scene unchanged when
 * nothing could be lifted.
 */
export async function liftScene(scene: PitchScene, stage: { w: number; h: number }, urls: Record<string, string>, host: Document = document): Promise<{ scene: PitchScene; lifted: number }> {
  const block = scene.components.find((c): c is CustomComponent => c.type === 'custom')
  if (!block) return { scene, lifted: 0 }
  const frame = host.createElement('iframe')
  // same origin so it can be measured, and no scripts, so nothing in it runs
  frame.setAttribute('sandbox', 'allow-same-origin')
  frame.setAttribute('aria-hidden', 'true')
  Object.assign(frame.style, { position: 'fixed', left: '-20000px', top: '0', width: `${stage.w}px`, height: `${stage.h}px`, border: '0', visibility: 'hidden' })
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:${stage.w}px;height:${stage.h}px;overflow:hidden}${fill(block.css ?? '', urls)}</style></head><body>${fill(block.html, urls)}</body></html>`
  const loaded = new Promise<void>((resolve) => frame.addEventListener('load', () => resolve(), { once: true }))
  host.body.append(frame)
  try {
    await Promise.race([loaded, new Promise((r) => setTimeout(r, 8000))])
    const doc = frame.contentDocument
    if (!doc?.body) return { scene, lifted: 0 }
    // pictures and fonts settle the layout
    const settle = [...doc.images].map((img) => img.decode().catch(() => undefined))
    await Promise.race([Promise.all([...settle, doc.fonts?.ready]), new Promise((r) => setTimeout(r, 4000))])
    const byUrl = new Map(Object.entries(urls).map(([id, u]) => [u, id]))
    const found = measure(doc, stage, (u) => byUrl.get(u))
    if (!found.length) return { scene, lifted: 0 }
    for (const el of [...doc.querySelectorAll('[data-pitch-lift]')]) el.remove()
    for (const link of [...doc.querySelectorAll('link[data-pitch-shared]')]) {
      const style = doc.createElement('style')
      style.setAttribute('data-pitch-shared', link.getAttribute('data-pitch-shared')!)
      link.replaceWith(style)
    }
    let html = doc.body.innerHTML
    for (const [id, u] of Object.entries(urls)) html = html.split(u).join(`pitch-asset:${id}`)
    const { components, patches } = layersOf(found, block, scene.id)
    const rest: CustomComponent = {
      ...block,
      name: block.name,
      html,
      original: block.original ?? { html: block.html, css: block.css, js: block.js },
      // the lifted text now prints on its own
      fallback: { kind: 'text', text: '' },
    }
    const steps = scene.steps.map((s, k) => (patches.has(k) ? { ...s, patches: { ...s.patches, ...patches.get(k) } } : s))
    return { scene: { ...scene, components: [rest, ...components], steps }, lifted: components.length }
  } finally {
    frame.remove()
  }
}

/** Convert the chosen scenes of an import, one after another. */
export async function liftScenes(body: PitchBody, sceneIds: Set<string>, urls: Record<string, string>, onProgress?: (done: number, total: number) => void): Promise<{ body: PitchBody; lifted: number }> {
  let lifted = 0
  let done = 0
  const scenes: PitchScene[] = []
  for (const scene of body.scenes) {
    if (!sceneIds.has(scene.id)) {
      scenes.push(scene)
      continue
    }
    const r = await liftScene(scene, body.stage, urls)
    lifted += r.lifted
    scenes.push(r.scene)
    onProgress?.(++done, sceneIds.size)
  }
  return { body: { ...body, scenes }, lifted }
}
