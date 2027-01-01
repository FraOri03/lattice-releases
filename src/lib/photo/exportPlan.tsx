import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { PhotoScenePreview } from '@/components/photo/PhotoSceneRender'
import { elementLabel, formatLength } from '@/lib/photo/room'
import type { PhotoElement, PhotoRoom, PhotoShot } from '@/types/photo'

/**
 * Export of a setup: the scene as JSON (the standalone tool's file, plus the
 * room), or the plan as a standalone SVG / PNG — the room, the objects, the
 * light, optionally the dimension lines, an equipment legend and the shot list.
 * The plan is drawn by the same component the board card uses, rendered
 * off-screen, so what is exported is what is shown.
 */

export type ExportFormat = 'json' | 'svg' | 'png'

export interface ExportOptions {
  shots: PhotoShot[]
  shotId: string
  room: PhotoRoom
  locale: 'en' | 'it'
  format: ExportFormat
  /** pixels per meter of the plan */
  pxPerMeter: number
  quotes: boolean
  legend: boolean
  shotList: boolean
  words: { legend: string; shots: string; noCamera: string; statuses: Record<string, string> }
}

const TOKENS = ['--bg', '--panel', '--panel2', '--bord', '--ink', '--muted', '--accent']

/** The app's colours as the plan was drawn in them, written on the SVG root so they travel with the file. */
function paletteStyle() {
  const css = getComputedStyle(document.documentElement)
  return TOKENS.map((t) => `${t}:${css.getPropertyValue(t).trim() || '#888'}`).join(';')
}

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

async function inlineImages(svg: SVGSVGElement) {
  const cache = new Map<string, string>()
  for (const image of Array.from(svg.querySelectorAll('image'))) {
    const href = image.getAttribute('href')
    if (!href || href.startsWith('data:')) continue
    let data = cache.get(href)
    if (!data) {
      const text = await (await fetch(href)).text()
      data = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`
      cache.set(href, data)
    }
    image.setAttribute('href', data)
  }
}

/** The plan as an SVG document string, and its size in pixels. */
export async function buildPlanSvg(o: ExportOptions): Promise<{ svg: string; width: number; height: number }> {
  const host = document.createElement('div')
  const root = createRoot(host)
  flushSync(() => root.render(<PhotoScenePreview shots={o.shots} shotId={o.shotId} room={o.room} quotes={o.quotes} />))
  const plan = host.querySelector('svg')
  if (!plan) {
    root.unmount()
    throw new Error('the plan did not render')
  }
  await inlineImages(plan)
  const [vx, vy, vw, vh] = (plan.getAttribute('viewBox') ?? '0 0 800 600').split(' ').map(Number)
  const scale = o.pxPerMeter / 100
  const planW = Math.round(vw * scale)
  const planH = Math.round(vh * scale)
  const inner = plan.innerHTML
  root.unmount()

  const shot = o.shots.find((s) => s.id === o.shotId) ?? o.shots[0]
  const elements: PhotoElement[] = shot?.elements ?? []
  const lines: string[] = []
  if (o.legend) {
    lines.push(`<text class="h" y="__Y__">${esc(o.words.legend)}</text>`)
    for (const el of elements) lines.push(`<text y="__Y__">${esc(elementLabel(el, elements))} · ${esc(formatLength(el.width ?? 0, o.room.unit, o.locale))} × ${esc(formatLength(el.height ?? 0, o.room.unit, o.locale))}</text>`)
  }
  if (o.shotList) {
    lines.push(`<text class="h" y="__Y__">${esc(o.words.shots)}</text>`)
    for (const s of o.shots) {
      const cam = s.elements.find((e) => e.type === 'camera')
      const tech = cam && cam.type === 'camera' ? `${cam.focalLength} mm · ${cam.aperture} · ISO ${cam.iso}` : o.words.noCamera
      lines.push(`<text y="__Y__">${String(s.number).padStart(2, '0')} · ${esc(s.name)} · ${esc(o.words.statuses[s.status] ?? s.status)} · ${esc(tech)}</text>`)
      for (const c of s.checklist) lines.push(`<text y="__Y__" class="m">${c.done ? '☑' : '☐'} ${esc(c.text)}</text>`)
    }
  }
  const rowH = 18
  const textBlock = lines.length ? lines.length * rowH + 24 : 0
  const width = Math.max(planW, 520)
  const height = planH + textBlock
  let y = planH + 12
  const text = lines
    .map((l) => {
      y += rowH
      return l.replace('__Y__', String(y))
    })
    .join('')

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" style="${paletteStyle()}">` +
    `<style>text{font:12px sans-serif;fill:var(--ink)}text.h{font-weight:700;font-size:13px}text.m{fill:var(--muted)}</style>` +
    `<rect width="${width}" height="${height}" fill="var(--bg)"/>` +
    `<svg x="${Math.round((width - planW) / 2)}" y="0" width="${planW}" height="${planH}" viewBox="${vx} ${vy} ${vw} ${vh}">${inner}</svg>` +
    `<g transform="translate(16 0)">${text}</g></svg>`
  return { svg, width, height }
}

/** The SVG as PNG bytes. */
export async function rasterize(svg: string, width: number, height: number, scale = 2): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('the plan could not be drawn'))
      img.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no canvas')
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('no image'))), 'image/png'))
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** A file name safe on every system: no separators, no control characters, never empty. */
export function safeFileName(name: string, fallback = 'photo-set') {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\w\-. ]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/^\.+/, '')
  return cleaned || fallback
}

/** Hand a blob to the browser as a download. */
export function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Export in the chosen format; resolves to the file name written. */
export async function exportSetup(o: ExportOptions, baseName: string): Promise<string> {
  const base = safeFileName(baseName)
  if (o.format === 'json') {
    const name = `${base}.json`
    download(new Blob([JSON.stringify({ version: '1.2', shots: o.shots, room: o.room }, null, 2)], { type: 'application/json' }), name)
    return name
  }
  const { svg, width, height } = await buildPlanSvg(o)
  if (o.format === 'svg') {
    const name = `${base}.svg`
    download(new Blob([svg], { type: 'image/svg+xml' }), name)
    return name
  }
  const name = `${base}.png`
  download(await rasterize(svg, width, height), name)
  return name
}
