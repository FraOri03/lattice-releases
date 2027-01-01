import { customAssetIds, sceneAssetIds, type PitchAsset, type PitchBody, type PitchComponent } from './model.js'
import { replaceAssetRefs } from './library.js'

/**
 * Lighter HTML slides (43.16, #942): an optimised copy of a deck.
 *
 * Two engines do the media work: the user's own ComfyUI running the
 * "HTML Slides / Lightweight" workflow (`optimizeComfy.ts`, the nodes in
 * `comfy/html-slides/`), or this browser when no Comfy is set. Both answer in
 * the same shape, a list of {@link AssetAnswer}s, and everything else is here
 * and shared: what is sent, how the copy is rebuilt, how it is checked scene by
 * scene against the original, and the report.
 *
 * The original is never changed. {@link rebuildDeck} returns a new body whose
 * changed media are object URLs; the bytes go into the vault only when the
 * copy is saved.
 */

export type OptimizeProfile = 'quality' | 'balanced' | 'smallest'
export const OPTIMIZE_PROFILES: OptimizeProfile[] = ['quality', 'balanced', 'smallest']

/** longest picture edge and encoder quality, per profile; the nodes use the same numbers */
export const OPTIMIZE_TARGETS: Record<OptimizeProfile, { maxEdge: number; quality: number }> = {
  quality: { maxEdge: 3840, quality: 0.92 },
  balanced: { maxEdge: 2560, quality: 0.84 },
  smallest: { maxEdge: 1920, quality: 0.7 },
}

export type OptimizeStage = 'analyse' | 'media' | 'minify' | 'verify' | 'rebuild'
export const OPTIMIZE_STAGES: OptimizeStage[] = ['analyse', 'media', 'minify', 'verify', 'rebuild']

export const PACKAGE_FORMAT = 'lattice-html-slides'
export const PACKAGE_VERSION = 1

/** One asset's answer from an engine: new bytes, the same as another asset, or kept as it was. */
export interface AssetAnswer {
  id: string
  blob?: Blob
  mime?: string
  width?: number
  height?: number
  duplicateOf?: string
  /** why the original was kept: not-smaller, animated, unsupported, no-ffmpeg, browser-video, missing… */
  kept?: string
}

export type Load = (asset: PitchAsset) => Promise<Blob | undefined>
export type Progress = (stage: OptimizeStage, done: number, total: number) => void

const MB = 1024 * 1024
const isRemote = (src: string | undefined): boolean => !!src && /^https?:/i.test(src)
const RASTER = /^image\/(png|jpe?g|webp|bmp)$/i
const TEXTUAL = /^(image\/svg\+xml|application\/json)$/i
/** what an engine may answer with; anything else keeps the original */
const ANSWER_MIME = /^(image\/(webp|avif|svg\+xml)|video\/mp4|application\/json)$/i

/* ---------------- what the deck holds ---------------- */

function customBlocks(body: PitchBody): Extract<PitchComponent, { type: 'custom' }>[] {
  return body.scenes.flatMap((s) => s.components.filter((c): c is Extract<PitchComponent, { type: 'custom' }> => c.type === 'custom'))
}

/** The deck's own assets that an engine can work on: used by a scene, with bytes in Lattice. */
export function workAssets(body: PitchBody): PitchAsset[] {
  const used = new Set(body.scenes.flatMap(sceneAssetIds))
  for (const c of customBlocks(body)) for (const id of customAssetIds(c)) used.add(id)
  return [...used].map((id) => body.assets[id]).filter((a): a is PitchAsset => !!a && !isRemote(a.src) && !a.transfer)
}

const codeBytes = (body: PitchBody): number =>
  customBlocks(body).reduce((n, c) => n + new Blob([c.html, c.css ?? '', c.js ?? '']).size, 0)

/** The deck's size as the dialog's header gives it: media bytes as recorded plus the custom code. */
export function deckSize(body: PitchBody): number {
  return workAssets(body).reduce((n, a) => n + (a.bytes ?? 0), 0) + codeBytes(body)
}

export function formatBytes(n: number): string {
  return n < MB ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / MB).toFixed(1)} MB`
}

/* ---------------- the package an engine receives ---------------- */

const safeName = (id: string): string => id.replace(/[^\w.-]+/g, '_').slice(0, 80) || 'asset'
const EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg',
  'image/avif': 'avif', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'application/json': 'json',
}

export interface Loaded {
  asset: PitchAsset
  blob: Blob
}

/** Read every work asset's bytes once: both engines start from these. */
export async function loadWork(body: PitchBody, load: Load, onProgress?: Progress): Promise<{ items: Loaded[]; missing: string[] }> {
  const list = workAssets(body)
  const items: Loaded[] = []
  const missing: string[] = []
  for (const [i, asset] of list.entries()) {
    const blob = await load(asset).catch(() => undefined)
    if (blob) items.push({ asset, blob })
    else missing.push(asset.id)
    onProgress?.('analyse', i + 1, list.length)
  }
  return { items, missing }
}

/** The ZIP the Comfy workflow reads: `manifest.json` and the files under `assets/`. Only media travel. */
export async function buildPackage(items: Loaded[], profile: OptimizeProfile): Promise<Blob> {
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const names = new Set<string>()
  const assets = items.map(({ asset, blob }) => {
    const mime = (blob.type || asset.mime).toLowerCase()
    let file = `assets/${safeName(asset.id)}.${EXT[mime] ?? 'bin'}`
    for (let n = 2; names.has(file); n++) file = `assets/${safeName(asset.id)}-${n}.${EXT[mime] ?? 'bin'}`
    names.add(file)
    zip.file(file, blob, { compression: 'STORE' })
    return { id: asset.id, kind: asset.kind, mime, file, ...(asset.width ? { width: asset.width, height: asset.height } : {}) }
  })
  zip.file('manifest.json', JSON.stringify({ format: PACKAGE_FORMAT, version: PACKAGE_VERSION, profile, assets }))
  return zip.generateAsync({ type: 'blob', mimeType: 'application/zip' })
}

/** The workflow's answer, read defensively: an id it was not sent, or a file type it may not return, keeps the original. */
export async function readAnswer(zipBlob: Blob, sent: readonly string[]): Promise<AssetAnswer[]> {
  const [{ openZipSafely }, { importWords }] = await Promise.all([import('@/lib/import/safeZip'), import('@/lib/import/importWords')])
  const zip = await openZipSafely(zipBlob, importWords().thisPackage)
  const raw = await zip.file('result.json')?.async('string')
  if (!raw) throw new Error('The workflow answered without result.json.')
  const result = JSON.parse(raw) as { format?: string; version?: number; assets?: unknown[] }
  if (result.format !== PACKAGE_FORMAT || result.version !== PACKAGE_VERSION) throw new Error('The workflow answered in another format.')
  const known = new Set(sent)
  const answers: AssetAnswer[] = []
  for (const entry of result.assets ?? []) {
    const e = entry as Record<string, unknown>
    const id = typeof e.id === 'string' ? e.id : ''
    if (!known.has(id)) continue
    if (typeof e.duplicateOf === 'string' && known.has(e.duplicateOf) && e.duplicateOf !== id) {
      answers.push({ id, duplicateOf: e.duplicateOf })
      continue
    }
    const file = typeof e.file === 'string' ? zip.file(e.file) : null
    const mime = typeof e.mime === 'string' ? e.mime.toLowerCase() : ''
    if (file && ANSWER_MIME.test(mime)) {
      const blob = new Blob([await file.async('arraybuffer')], { type: mime })
      const dims = typeof e.width === 'number' && typeof e.height === 'number' ? { width: e.width, height: e.height } : {}
      answers.push({ id, blob, mime, ...dims })
      continue
    }
    answers.push({ id, kept: typeof e.kept === 'string' ? e.kept.slice(0, 60) : 'not-smaller' })
  }
  // a duplicate of a duplicate, or of something that was not answered, keeps its own bytes
  const plain = new Set(answers.filter((a) => !a.duplicateOf).map((a) => a.id))
  return answers.map((a) => (a.duplicateOf && !plain.has(a.duplicateOf) ? { id: a.id, kept: 'not-smaller' } : a))
}

/* ---------------- the browser engine ---------------- */

/** SVG and JSON: comments and the whitespace between tags go. */
export function minifyMarkup(text: string): string {
  return text.replace(/<!--(?!\[if)[\s\S]*?-->/g, '').replace(/>\s+</g, '><').trim()
}

async function encodePicture(blob: Blob, profile: OptimizeProfile): Promise<{ blob: Blob; width: number; height: number } | undefined> {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') return undefined
  const target = OPTIMIZE_TARGETS[profile]
  const bitmap = await createImageBitmap(blob)
  try {
    const scale = Math.min(1, target.maxEdge / Math.max(bitmap.width, bitmap.height))
    const w = Math.max(1, Math.round(bitmap.width * scale))
    const h = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = new OffscreenCanvas(w, h)
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, w, h)
    const candidates = [await canvas.convertToBlob({ type: 'image/webp', quality: target.quality })]
    if (profile === 'smallest') {
      // a browser without an AVIF encoder hands back a PNG instead, which is dropped
      const avif = await canvas.convertToBlob({ type: 'image/avif', quality: target.quality }).catch(() => undefined)
      if (avif?.type === 'image/avif') candidates.push(avif)
    }
    const best = candidates.filter((c) => c.type === 'image/webp' || c.type === 'image/avif').sort((a, b) => a.size - b.size)[0]
    return best ? { blob: best, width: w, height: h } : undefined
  } finally {
    bitmap.close()
  }
}

async function digest(blob: Blob): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * The fallback when no Comfy is set: pictures to WebP (AVIF when the browser
 * encodes it and it is smaller), SVG and JSON minified, identical files made
 * one. Video goes through `video` when given (the app passes the ffmpeg.wasm
 * worker video uploads already use) and is kept, saying why, when not.
 */
export async function optimiseInBrowser(
  items: Loaded[],
  profile: OptimizeProfile,
  onProgress?: Progress,
  signal?: AbortSignal,
  video?: (blob: Blob, name: string) => Promise<Blob | undefined>,
): Promise<AssetAnswer[]> {
  const answers: AssetAnswer[] = []
  for (const [i, { asset, blob }] of items.entries()) {
    if (signal?.aborted) throw new DOMException('Stopped', 'AbortError')
    const mime = (blob.type || asset.mime).toLowerCase()
    let answer: AssetAnswer = { id: asset.id, kept: 'not-smaller' }
    if (asset.kind === 'image' && RASTER.test(mime)) {
      const out = await encodePicture(blob, profile).catch(() => undefined)
      if (out && out.blob.size < blob.size) answer = { id: asset.id, blob: out.blob, mime: out.blob.type, width: out.width, height: out.height }
      else if (!out) answer = { id: asset.id, kept: 'unsupported' }
    } else if (asset.kind === 'video') {
      const out = video ? await video(blob, asset.name).catch(() => undefined) : undefined
      answer = !out ? { id: asset.id, kept: 'browser-video' } : out.size < blob.size ? { id: asset.id, blob: out, mime: 'video/mp4' } : answer
    } else if (!TEXTUAL.test(mime)) {
      answer = { id: asset.id, kept: 'unsupported' }
    }
    answers.push(answer)
    onProgress?.('media', i + 1, items.length)
  }
  // minify text, then dedupe on the bytes each asset ends up with
  const first = new Map<string, string>()
  for (const [i, { asset, blob }] of items.entries()) {
    const a = answers[i]
    const mime = (blob.type || asset.mime).toLowerCase()
    if (!a.blob && TEXTUAL.test(mime)) {
      const smaller = new Blob([minifyMarkup(await blob.text())], { type: mime })
      if (smaller.size < blob.size) answers[i] = { id: asset.id, blob: smaller, mime }
    }
    const key = `${asset.kind}:${await digest(answers[i].blob ?? blob)}`
    const seen = first.get(key)
    if (seen) answers[i] = { id: asset.id, duplicateOf: seen }
    else first.set(key, asset.id)
    onProgress?.('minify', i + 1, items.length)
  }
  return answers
}

/* ---------------- custom code ---------------- */

/** CSS without comments and with the spacing around punctuation gone; strings are left as written. */
export function minifyCss(css: string): string {
  let out = ''
  let i = 0
  while (i < css.length) {
    const ch = css[i]
    if (ch === '"' || ch === "'") {
      const end = css.indexOf(ch, i + 1)
      const stop = end < 0 ? css.length : end + 1
      out += css.slice(i, stop)
      i = stop
    } else if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      i = end < 0 ? css.length : end + 2
    } else if (/\s/.test(ch)) {
      while (i < css.length && /\s/.test(css[i])) i++
      if (out && !/[{};:,>]$/.test(out) && !/^[{};:,>]/.test(css[i] ?? '')) out += ' '
    } else {
      out += ch
      i++
    }
  }
  return out.trim()
}

const VERBATIM = /<(pre|textarea|script|style)\b[\s\S]*?<\/\1>/gi

/** HTML without comments, and runs of whitespace between tags made one space; pre, textarea, script and style are untouched. */
export function minifyHtml(html: string): string {
  const kept: string[] = []
  const held = html.replace(VERBATIM, (m) => `\u0000${kept.push(m) - 1}\u0000`)
  const small = held.replace(/<!--(?!\[if)[\s\S]*?-->/g, '').replace(/>\s{2,}</g, '> <').replace(/\s*\n\s*/g, '\n').trim()
  return small.replace(/\u0000(\d+)\u0000/g, (_, n: string) => kept[Number(n)])
}

/* ---------------- the copy ---------------- */

export interface GroupRow {
  group: 'images' | 'videos' | 'code' | 'other'
  count: number
  before: number
  after: number
}

export interface SceneCheck {
  sceneId: string
  ok: boolean
  problems: ('components' | 'text' | 'asset-missing' | 'code-steps' | 'scripts')[]
}

export interface OptimizeReport {
  before: number
  after: number
  rows: GroupRow[]
  changed: number
  duplicates: number
  kept: { id: string; reason: string }[]
  missing: string[]
  scenes: SceneCheck[]
}

export interface Rebuilt {
  body: PitchBody
  report: OptimizeReport
  /** object URLs the copy's preview uses, to revoke when the dialog closes */
  urls: string[]
  /** the new bytes per asset id, stored when the copy is saved */
  blobs: Map<string, { blob: Blob; name: string; mime: string }>
}

const groupOf = (a: PitchAsset): GroupRow['group'] => (a.kind === 'image' ? 'images' : a.kind === 'video' ? 'videos' : a.mime.startsWith('text/') || a.mime.includes('json') ? 'code' : 'other')
const renamed = (name: string, mime: string) => `${name.replace(/\.[^.]+$/, '')}.${EXT[mime] ?? 'bin'}`

/** The optimised copy, its report and its scene-by-scene check. `source` is not changed. */
export function rebuildDeck(source: PitchBody, items: Loaded[], answers: AssetAnswer[], missing: string[] = []): Rebuilt {
  let body = structuredClone(source) as PitchBody
  const urls: string[] = []
  const blobs = new Map<string, { blob: Blob; name: string; mime: string }>()
  const rows = new Map<GroupRow['group'], GroupRow>()
  const row = (g: GroupRow['group']) => rows.get(g) ?? rows.set(g, { group: g, count: 0, before: 0, after: 0 }).get(g)!
  const answerOf = new Map(answers.map((a) => [a.id, a]))
  const kept: OptimizeReport['kept'] = []
  let changed = 0
  let duplicates = 0

  for (const { asset, blob } of items) {
    const a = answerOf.get(asset.id) ?? { id: asset.id, kept: 'not-smaller' }
    const r = row(groupOf(asset))
    r.count++
    r.before += blob.size
    if (a.duplicateOf) {
      body = replaceAssetRefs(body, asset.id, a.duplicateOf)
      delete body.assets[asset.id]
      duplicates++
      continue
    }
    if (a.blob && a.mime && a.blob.size < blob.size) {
      const url = URL.createObjectURL(a.blob)
      urls.push(url)
      const name = renamed(asset.name, a.mime)
      blobs.set(asset.id, { blob: a.blob, name, mime: a.mime })
      body.assets[asset.id] = {
        ...body.assets[asset.id],
        mime: a.mime,
        name,
        bytes: a.blob.size,
        ...(a.width && a.height ? { width: a.width, height: a.height } : {}),
        src: url,
        assetId: undefined,
      }
      r.after += a.blob.size
      changed++
      continue
    }
    r.after += blob.size
    kept.push({ id: asset.id, reason: a.kept ?? 'not-smaller' })
  }

  // custom code: CSS and HTML minified, scripts kept as written
  const code = row('code')
  body = {
    ...body,
    scenes: body.scenes.map((s) => ({
      ...s,
      components: s.components.map((c) => {
        if (c.type !== 'custom') return c
        const before = new Blob([c.html, c.css ?? '', c.js ?? '']).size
        const next = { ...c, html: minifyHtml(c.html), ...(c.css !== undefined ? { css: minifyCss(c.css) } : {}) }
        code.count++
        code.before += before
        code.after += new Blob([next.html, next.css ?? '', next.js ?? '']).size
        return next
      }),
    })),
  }
  if (!code.count) rows.delete('code')

  const order: GroupRow['group'][] = ['images', 'videos', 'code', 'other']
  const list = order.map((g) => rows.get(g)).filter((r): r is GroupRow => !!r && r.count > 0)
  const before = list.reduce((n, r) => n + r.before, 0)
  const after = list.reduce((n, r) => n + r.after, 0)
  const dupes = new Map(answers.filter((a) => a.duplicateOf).map((a) => [a.id, a.duplicateOf!]))
  return { body, urls, blobs, report: { before, after, rows: list, changed, duplicates, kept, missing, scenes: compareScenes(source, body, dupes) } }
}

/* ---------------- scene by scene ---------------- */

const ASSET_KEYS = new Set(['assetId', 'posterAssetId', 'imageAssetId', 'heightAssetId', 'worldPoster', 'layers', 'items', 'html', 'css', 'js', 'original'])

/** a component without its media references and code, for comparing what a viewer reads */
function readable(c: PitchComponent): string {
  return JSON.stringify(c, (k, v: unknown) => (ASSET_KEYS.has(k) ? undefined : v))
}

const stepMarks = (html: string) => (html.match(/data-step=/g) ?? []).length
const scriptTags = (html: string) => (html.match(/<script\b/gi) ?? []).length

/**
 * The copy against the original, one scene at a time: the same components in
 * the same order, the same text and settings, every media reference resolving,
 * and in custom code the same step markers and scripts.
 */
export function compareScenes(before: PitchBody, after: PitchBody, duplicates: ReadonlyMap<string, string> = new Map()): SceneCheck[] {
  return before.scenes.map((scene) => {
    const next = after.scenes.find((s) => s.id === scene.id)
    const problems = new Set<SceneCheck['problems'][number]>()
    if (!next || next.components.map((c) => `${c.id}:${c.type}`).join() !== scene.components.map((c) => `${c.id}:${c.type}`).join()) {
      problems.add('components')
    } else {
      scene.components.forEach((c, i) => {
        const n = next.components[i]
        if (readable(c) !== readable(n)) problems.add('text')
        if (c.type === 'custom' && n.type === 'custom') {
          if (stepMarks(c.html) !== stepMarks(n.html)) problems.add('code-steps')
          if (scriptTags(c.html) !== scriptTags(n.html) || (c.js ?? '') !== (n.js ?? '')) problems.add('scripts')
        }
      })
      const ids = [...sceneAssetIds(next), ...next.components.flatMap((c) => (c.type === 'custom' ? customAssetIds(c) : []))]
      for (const id of ids) if (!after.assets[id]) problems.add('asset-missing')
      // a reference that moved must have moved to the duplicate it was the same as
      const was = [...sceneAssetIds(scene)].map((id) => duplicates.get(id) ?? id)
      if (was.some((id) => !after.assets[id])) problems.add('asset-missing')
    }
    return { sceneId: scene.id, ok: problems.size === 0, problems: [...problems] }
  })
}
