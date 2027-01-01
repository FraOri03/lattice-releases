import type { CaptureMode } from './capture'
import { deckFontIds, presentableScenes, sceneAssetIds, type PitchAsset, type PitchBody } from './model'
import { playerDocument, type EmbeddedAsset } from './runtime/document'

/**
 * Exporting a deck (43.3).
 *
 * Every format is the player document (`runtime/document.ts`); they differ in
 * where the bytes go:
 * - **HTML** — one file: the runtime, the deck, and every asset as base64
 *   inside it, the way the owner's thesis decks travel (opens offline, from a
 *   USB stick, with nothing else);
 * - **ZIP** — `index.html` plus `assets/`, for decks too heavy for one file
 *   and for anyone who wants the media as files;
 * - **PDF / print** — the same document in still mode, one page per scene at
 *   its captured step, through the browser's print engine (text stays text).
 *
 * Profiles trade size for fidelity: `fidelity` keeps every byte, `balanced`
 * and `compact` re-encode pictures larger than the stage needs. Video is never
 * re-encoded here — the Comfy optimiser (43.16) does that — but heavy video is
 * reported before export.
 */

export type ExportProfile = 'fidelity' | 'balanced' | 'compact'
export const EXPORT_PROFILES: ExportProfile[] = ['fidelity', 'balanced', 'compact']

/** longest picture edge and WebP quality per profile; null = untouched */
export const PROFILE_IMAGES: Record<ExportProfile, { maxEdge: number; quality: number } | null> = {
  fidelity: null,
  balanced: { maxEdge: 2560, quality: 0.86 },
  compact: { maxEdge: 1920, quality: 0.72 },
}

export interface ExportOptions {
  /** the compiled runtime — `virtual:pitch-runtime` */
  runtime: string
  /** the 3D maps' runtime, for a deck with a globe or a terrain (43.10) */
  runtime3d?: string
  /** the continents, for a deck whose globe paints them (after 43) */
  land?: string
  profile?: ExportProfile
  title?: string
  lang?: string
  /** keep scenes hidden from the presentation; default false */
  includeHidden?: boolean
  /** the bytes of an asset; defaults to fetching its `src` */
  loadAsset?: (asset: PitchAsset) => Promise<Blob | undefined>
  /** re-encode a picture for a profile; defaults to a canvas WebP when the browser has one */
  recompress?: (blob: Blob, asset: PitchAsset, target: { maxEdge: number; quality: number }) => Promise<Blob | undefined>
  onProgress?: (done: number, total: number) => void
}

/* ---------------- before you export ---------------- */

export type CheckCode =
  | 'asset-missing'
  | 'asset-remote'
  | 'video-heavy'
  | 'file-heavy'
  | 'custom-network'
  | 'custom-no-fallback'
  | 'image-no-alt'
  | 'map-no-picture'
  | 'map-stop-missing'
  | 'map-world'
  | 'map-3d'
  | 'font-licence'
  | 'font-not-embedded'
  | 'asset-transfer'
  | 'no-scenes'

export interface ExportCheck {
  level: 'error' | 'warning' | 'info'
  code: CheckCode
  sceneId?: string
  componentId?: string
  assetId?: string
  /** bytes, when the check is about size */
  bytes?: number
}

const MB = 1024 * 1024
export const VIDEO_HEAVY = 40 * MB
export const FILE_HEAVY = 150 * MB

const isRemote = (src: string | undefined): boolean => !!src && /^https?:/i.test(src)

/** The "Before you export" list: what will be missing, heavy or static. */
export function preflight(body: PitchBody, opts: { includeHidden?: boolean } = {}): ExportCheck[] {
  const out: ExportCheck[] = []
  const scenes = opts.includeHidden ? body.scenes : presentableScenes(body)
  if (!scenes.length) out.push({ level: 'error', code: 'no-scenes' })
  let total = 0
  const seen = new Set<string>()
  for (const scene of scenes) {
    for (const id of sceneAssetIds(scene)) {
      const asset = body.assets[id]
      // bytes still on their way, or stopped on the way, are not in the project yet (43.13)
      if (asset?.transfer) {
        if (!seen.has(id)) out.push({ level: 'error', code: 'asset-transfer', sceneId: scene.id, assetId: id })
        seen.add(id)
        continue
      }
      if (!asset || (!asset.src && !asset.assetId)) {
        out.push({ level: 'error', code: 'asset-missing', sceneId: scene.id, assetId: id })
        continue
      }
      if (seen.has(id)) continue
      seen.add(id)
      total += asset.bytes ?? 0
      if (isRemote(asset.src)) out.push({ level: 'warning', code: 'asset-remote', sceneId: scene.id, assetId: id })
      if (asset.kind === 'video' && (asset.bytes ?? 0) > VIDEO_HEAVY)
        out.push({ level: 'warning', code: 'video-heavy', sceneId: scene.id, assetId: id, bytes: asset.bytes })
    }
    for (const c of scene.components) {
      if (c.type === 'custom') {
        if (c.network && body.settings.network === 'allowed')
          out.push({ level: 'warning', code: 'custom-network', sceneId: scene.id, componentId: c.id })
        if (!c.fallback) out.push({ level: 'info', code: 'custom-no-fallback', sceneId: scene.id, componentId: c.id })
      }
      const noAlt = (c.type === 'image' && !c.alt.trim()) || (c.type === 'gallery' && c.items.some((i) => !i.alt.trim())) || (c.type === 'hotspot' && !!c.assetId && !c.alt.trim())
      if (noAlt) out.push({ level: 'info', code: 'image-no-alt', sceneId: scene.id, componentId: c.id })
      // maps carry their own data, so their coverage is checkable here (43.10)
      if (c.type === 'map') {
        if (c.kind !== 'globe' && !c.imageAssetId) out.push({ level: 'warning', code: 'map-no-picture', sceneId: scene.id, componentId: c.id })
        const wanted = scene.steps.map((s) => s.patches[c.id]?.props?.stop).filter((n): n is number => typeof n === 'number')
        if (wanted.some((n) => n < 0 || n >= c.stops.length)) out.push({ level: 'warning', code: 'map-stop-missing', sceneId: scene.id, componentId: c.id })
        if (c.world && c.worldLive) out.push({ level: 'info', code: 'map-world', sceneId: scene.id, componentId: c.id })
        else if (!c.world && c.kind !== 'markers') out.push({ level: 'info', code: 'map-3d', sceneId: scene.id, componentId: c.id })
      }
    }
  }
  // the deck's typefaces travel too, if their licence lets them (43.13)
  for (const id of deckFontIds(body)) {
    const font = body.assets[id]
    if (font.transfer) out.push({ level: 'error', code: 'asset-transfer', assetId: id })
    else if (!font.licence) out.push({ level: 'warning', code: 'font-licence', assetId: id })
    else if (font.licence.status === 'no-embed') out.push({ level: 'info', code: 'font-not-embedded', assetId: id })
    else total += font.bytes ?? 0
  }
  if (total > FILE_HEAVY) out.push({ level: 'warning', code: 'file-heavy', bytes: total })
  return out
}

/* ---------------- shared ---------------- */

export interface ExportReport {
  /** assets written into the export */
  assets: number
  /** assets that could not be read and were left out */
  missing: string[]
  /** pictures re-encoded for the profile */
  recompressed: number
  /** bytes of media before and after the profile */
  bytesIn: number
  bytesOut: number
}

/** The deck as it leaves Lattice: hidden scenes dropped, only used assets, no app-side URLs. */
export function exportBody(body: PitchBody, includeHidden = false): PitchBody {
  const scenes = includeHidden ? body.scenes : presentableScenes(body)
  const used = new Set(scenes.flatMap(sceneAssetIds))
  // a font goes only where its licence allows; without one the next face in the stack shows
  for (const id of deckFontIds(body)) if (body.assets[id].licence?.status !== 'no-embed') used.add(id)
  const assets: PitchBody['assets'] = {}
  for (const id of used) {
    const a = body.assets[id]
    if (!a || a.transfer) continue
    // the vault id and blob: URLs mean nothing outside this browser
    const { assetId: _vault, src, ...rest } = a
    void _vault
    assets[id] = isRemote(src) ? { ...rest, src } : rest
  }
  const sectionIds = new Set(scenes.map((s) => s.sectionId).filter(Boolean))
  return {
    ...body,
    scenes,
    sections: body.sections?.filter((s) => sectionIds.has(s.id)),
    assets,
  }
}

async function defaultLoad(asset: PitchAsset): Promise<Blob | undefined> {
  if (!asset.src) return undefined
  try {
    const res = await fetch(asset.src)
    return res.ok ? await res.blob() : undefined
  } catch {
    return undefined
  }
}

const RASTER = /^image\/(png|jpe?g|webp|bmp)$/i

export async function recompressPicture(blob: Blob, _asset: PitchAsset, target: { maxEdge: number; quality: number }): Promise<Blob | undefined> {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') return undefined
  const bitmap = await createImageBitmap(blob)
  try {
    const scale = Math.min(1, target.maxEdge / Math.max(bitmap.width, bitmap.height))
    const w = Math.max(1, Math.round(bitmap.width * scale))
    const h = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = new OffscreenCanvas(w, h)
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, w, h)
    return await canvas.convertToBlob({ type: 'image/webp', quality: target.quality })
  } finally {
    bitmap.close()
  }
}

interface Prepared {
  asset: PitchAsset
  blob: Blob
  mime: string
}

/**
 * Read every asset the export carries, applying the profile to pictures.
 * `out` is the exported deck; the bytes come from `source`, which still has
 * the app-side `src` and vault ids that `exportBody` strips.
 */
async function prepareAssets(out: PitchBody, source: PitchBody, opts: ExportOptions): Promise<{ items: Prepared[]; report: ExportReport }> {
  const load = opts.loadAsset ?? defaultLoad
  const recompress = opts.recompress ?? recompressPicture
  const target = PROFILE_IMAGES[opts.profile ?? 'balanced']
  const report: ExportReport = { assets: 0, missing: [], recompressed: 0, bytesIn: 0, bytesOut: 0 }
  const items: Prepared[] = []
  const list = Object.keys(out.assets)
    .map((id) => source.assets[id])
    .filter((a): a is PitchAsset => !!a && !isRemote(a.src))
  let done = 0
  for (const asset of list) {
    let blob = await load(asset)
    opts.onProgress?.(++done, list.length)
    if (!blob) {
      report.missing.push(asset.id)
      continue
    }
    report.bytesIn += blob.size
    let mime = blob.type || asset.mime
    if (target && asset.kind === 'image' && RASTER.test(mime)) {
      const smaller = await recompress(blob, asset, target).catch(() => undefined)
      // keep the original when re-encoding does not actually save bytes
      if (smaller && smaller.size < blob.size) {
        blob = smaller
        mime = smaller.type || 'image/webp'
        report.recompressed++
      }
    }
    report.bytesOut += blob.size
    report.assets++
    items.push({ asset, blob, mime })
  }
  return { items, report }
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let out = ''
  // 3-byte aligned chunks keep each piece's base64 free of padding
  const CHUNK = 3 * 32_768
  for (let i = 0; i < bytes.length; i += CHUNK) {
    let binary = ''
    const part = bytes.subarray(i, i + CHUNK)
    for (let j = 0; j < part.length; j++) binary += String.fromCharCode(part[j])
    out += btoa(binary)
  }
  return out
}

async function gzip(blob: Blob): Promise<Blob | undefined> {
  if (typeof CompressionStream !== 'function') return undefined
  return new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob()
}

/** Text-like media compress; pictures, video and audio already are. */
const COMPRESSIBLE = /^(image\/svg\+xml|application\/json|text\/|application\/xml|font\/(ttf|otf))/i

/* ---------------- HTML ---------------- */

export async function exportHtml(body: PitchBody, opts: ExportOptions): Promise<{ html: string; blob: Blob; report: ExportReport }> {
  const out = exportBody(body, opts.includeHidden)
  const { items, report } = await prepareAssets(out, body, opts)
  const embedded: EmbeddedAsset[] = []
  for (const { asset, blob, mime } of items) {
    out.assets[asset.id] = { ...out.assets[asset.id], mime, bytes: blob.size }
    if (COMPRESSIBLE.test(mime)) {
      const packed = await gzip(blob)
      if (packed && packed.size < blob.size) {
        embedded.push({ id: asset.id, mime, base64: await blobToBase64(packed), encoding: 'gzip+base64' })
        continue
      }
    }
    embedded.push({ id: asset.id, mime, base64: await blobToBase64(blob) })
  }
  for (const id of report.missing) delete out.assets[id]
  const html = playerDocument(out, { runtime: opts.runtime, runtime3d: opts.runtime3d, land: opts.land, title: opts.title, lang: opts.lang, embedded })
  return { html, blob: new Blob([html], { type: 'text/html' }), report }
}

/* ---------------- ZIP ---------------- */

const EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/mp4': 'm4a',
  'font/woff2': 'woff2',
  'font/woff': 'woff',
  'application/json': 'json',
}

export const extensionFor = (mime: string): string => EXT[mime.toLowerCase()] ?? 'bin'

/** a file name that stays inside `assets/` whatever the asset id holds */
const safeName = (id: string): string => id.replace(/[^\w.-]+/g, '_').slice(0, 80) || 'asset'

export async function exportZip(body: PitchBody, opts: ExportOptions): Promise<{ blob: Blob; report: ExportReport }> {
  const out = exportBody(body, opts.includeHidden)
  const { items, report } = await prepareAssets(out, body, opts)
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const names = new Set<string>()
  for (const { asset, blob, mime } of items) {
    let name = `${safeName(asset.id)}.${extensionFor(mime)}`
    for (let n = 2; names.has(name); n++) name = `${safeName(asset.id)}-${n}.${extensionFor(mime)}`
    names.add(name)
    zip.file(`assets/${name}`, blob, { compression: COMPRESSIBLE.test(mime) ? 'DEFLATE' : 'STORE' })
    out.assets[asset.id] = { ...out.assets[asset.id], mime, bytes: blob.size, src: `assets/${name}` }
  }
  for (const id of report.missing) delete out.assets[id]
  zip.file('manifest.json', JSON.stringify(exportManifest(out, opts.title), null, 2), { compression: 'DEFLATE' })
  zip.file('index.html', playerDocument(out, { runtime: opts.runtime, runtime3d: opts.runtime3d, land: opts.land, title: opts.title, lang: opts.lang }), { compression: 'DEFLATE' })
  return { blob: await zip.generateAsync({ type: 'blob', mimeType: 'application/zip' }), report }
}

/**
 * What an exported deck carries, file by file (43.13): written beside
 * `index.html` in a ZIP, and the shape of the library's own manifest.
 */
export function exportManifest(out: PitchBody, title?: string) {
  return {
    format: 'lattice-pitch-manifest',
    version: 1,
    title: title ?? '',
    scenes: out.scenes.length,
    assets: Object.values(out.assets).map((a) => ({
      id: a.id,
      name: a.name,
      kind: a.kind,
      mime: a.mime,
      ...(a.bytes !== undefined ? { bytes: a.bytes } : {}),
      ...(a.width ? { width: a.width, height: a.height } : {}),
      ...(a.src ? { src: a.src } : {}),
      ...(a.kind === 'font' ? { family: a.family ?? a.name, licence: a.licence ?? null } : {}),
      ...(a.variantOf ? { variantOf: a.variantOf } : {}),
    })),
  }
}

/* ---------------- PDF and print ---------------- */

/**
 * Print the deck — or save it as PDF from the print dialog — without leaving
 * the page: the exported document runs in a hidden frame, lays its pages out
 * in still mode, waits for its pictures, then prints.
 */
export async function printDeck(
  body: PitchBody,
  opts: ExportOptions & { mode?: CaptureMode; doc?: Document },
): Promise<ExportReport> {
  const doc = opts.doc ?? document
  const { html, report } = await exportHtml(body, { ...opts, profile: opts.profile ?? 'fidelity' })
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
  const frame = doc.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  try {
    await new Promise<void>((resolve, reject) => {
      frame.onload = () => resolve()
      frame.onerror = () => reject(new Error('print frame failed to load'))
      frame.src = url
      doc.body.append(frame)
    })
    const pitch = await waitFor(() => (frame.contentWindow as (Window & { pitch?: { print(mode?: CaptureMode): Promise<void> } }) | null)?.pitch)
    await pitch.print(opts.mode ?? 'declared')
  } finally {
    // the dialog is modal in most browsers; give the rest a moment before tearing down
    setTimeout(() => {
      frame.remove()
      URL.revokeObjectURL(url)
    }, 1000)
  }
  return report
}

async function waitFor<T>(read: () => T | undefined, timeoutMs = 10_000): Promise<T> {
  const until = Date.now() + timeoutMs
  for (;;) {
    const value = read()
    if (value) return value
    if (Date.now() > until) throw new Error('the deck did not start in the print frame')
    await new Promise((r) => setTimeout(r, 50))
  }
}

/** A file name for the download: the deck's title, safe on every system. */
export function exportFileName(title: string, ext: 'html' | 'zip' | 'pdf' | 'pptx'): string {
  const base = title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Presentation'
  return `${base}.${ext}`
}
