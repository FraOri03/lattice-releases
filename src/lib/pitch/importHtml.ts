import { createPitchBody, createScene, createStep, type CustomComponent, type PitchAsset, type PitchBody, type PitchScene } from './model'

/**
 * HTML / ZIP → Pitch (43.12).
 *
 * A web deck is kept, not rebuilt: each scene the file declares becomes a
 * scene of one full-stage custom source block holding that scene's markup,
 * the page's styles and the page's scripts, editable in code mode and run in
 * the block's isolated frame. What Pitch understands natively is read out
 * around it: scene titles, speaker notes, the `data-step` builds inside a
 * scene (they become Pitch steps the block follows), and every embedded
 * picture, video, font and binary, which leave the source for the deck's
 * assets, once each, as `pitch-asset:<id>` references.
 *
 * Nothing is dropped silently: what stays outside the scenes (navigation,
 * overlays), what points at the network and what could not be found are in
 * the audit, and the file itself is kept as a project asset by the caller.
 */

export type HtmlFormat = 'html' | 'zip'

export interface ExtractedFile {
  id: string
  name: string
  mime: string
  blob: Blob
}

export interface HtmlAudit {
  fileName: string
  format: HtmlFormat
  title: string
  scenes: number
  /** how the scenes were recognised: a selector, or 'page' for one scene */
  sceneRule: string
  steps: number
  features: { webgl: boolean; video: boolean; audio: boolean; galleries: boolean; modals: boolean; presenter: boolean }
  /** headings and paragraphs, kept in the source */
  textBlocks: number
  titled: number
  notes: number
  scripts: number
  media: { images: number; videos: number; audio: number; fonts: number; other: number; bytes: number; duplicates: number }
  /** hosts the file reaches; off until the deck allows the network */
  external: string[]
  /** relative references a ZIP did not contain */
  unresolved: string[]
  /** page elements outside every scene, kept in the original file only */
  outside: number
}

export interface HtmlImport {
  body: PitchBody
  audit: HtmlAudit
  files: ExtractedFile[]
}

export function htmlFormatOf(name: string): HtmlFormat | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase()
  return ext === 'html' || ext === 'htm' ? 'html' : ext === 'zip' ? 'zip' : null
}

/* ---------------- bytes ---------------- */

/** Base64 to bytes in slices, so a 100 MB payload never needs one huge string copy. */
function base64ToBlob(b64: string, mime: string): Blob {
  const clean = b64.replace(/[^A-Za-z0-9+/=_-]/g, '').replace(/-/g, '+').replace(/_/g, '/')
  const parts: Uint8Array[] = []
  const SLICE = 1 << 20 // multiple of 4
  for (let i = 0; i < clean.length; i += SLICE) {
    const bin = atob(clean.slice(i, i + SLICE))
    const bytes = new Uint8Array(bin.length)
    for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k)
    parts.push(bytes)
  }
  return new Blob(parts as BlobPart[], { type: mime })
}

/** What the first bytes say a binary is (`head`: its first base64 characters). */
function sniff(head: string): string | null {
  let bin: string
  try {
    bin = atob(head.replace(/[^A-Za-z0-9+/]/g, '').slice(0, 32))
  } catch {
    return null
  }
  const at = (i: number, sig: string) => bin.slice(i, i + sig.length) === sig
  const b = (i: number) => bin.charCodeAt(i)
  if (at(4, 'ftyp')) return 'video/mp4'
  if (b(0) === 0x1f && b(1) === 0x8b) return 'application/gzip'
  if (at(1, 'PNG')) return 'image/png'
  if (b(0) === 0xff && b(1) === 0xd8) return 'image/jpeg'
  if (at(0, 'RIFF')) return at(8, 'WEBP') ? 'image/webp' : 'audio/wav'
  if (at(0, 'GIF8')) return 'image/gif'
  if (b(0) === 0x1a && b(1) === 0x45 && b(2) === 0xdf && b(3) === 0xa3) return 'video/webm'
  if (at(0, 'wOF2')) return 'font/woff2'
  if (at(0, 'wOFF')) return 'font/woff'
  if (at(0, 'ID3') || (b(0) === 0xff && (b(1) & 0xe0) === 0xe0)) return 'audio/mpeg'
  if (at(0, 'OggS')) return 'audio/ogg'
  return null
}

const EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/ogg': 'ogg',
  'font/woff2': 'woff2', 'font/woff': 'woff', 'font/ttf': 'ttf', 'application/gzip': 'gz',
}

const MIME_OF_EXT: Record<string, string> = Object.fromEntries([...Object.entries(EXT).map(([m, e]) => [e, m]), ['jpeg', 'image/jpeg'], ['otf', 'font/otf'], ['css', 'text/css'], ['js', 'text/javascript'], ['json', 'application/json'], ['mov', 'video/quicktime']])

/** Small data: URIs (icons, cursors) stay inline: they cost more as files. */
const INLINE_LIMIT = 4096

interface Extractor {
  files: ExtractedFile[]
  byPayload: Map<string, string>
  duplicates: number
  bytes: number
  seq: number
}

function keep(x: Extractor, mime: string, payload: string, hint: string): string {
  const known = x.byPayload.get(payload)
  if (known) {
    x.duplicates++
    return known
  }
  const id = `imp${++x.seq}`
  const blob = base64ToBlob(payload, mime)
  x.bytes += blob.size
  x.files.push({ id, mime, blob, name: `${hint}-${x.seq}.${EXT[mime] ?? 'bin'}` })
  x.byPayload.set(payload, id)
  return id
}

/** Move large embedded payloads out of the text and into files. */
function extractEmbedded(text: string, x: Extractor): string {
  // binaries a deck decodes itself, in script elements
  text = text.replace(/<script\b([^>]*\btype\s*=\s*["']application\/octet-stream["'][^>]*)>([\s\S]*?)<\/script>/gi, (whole, attrs: string, payload: string) => {
    const body = payload.trim()
    if (body.length < INLINE_LIMIT || !/^[A-Za-z0-9+/=\s_-]+$/.test(body.slice(0, 4096))) return whole
    const declared = /\bdata-(?:mime|type)\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]
    const mime = declared ?? sniff(body.slice(0, 48)) ?? 'application/octet-stream'
    const id = keep(x, mime, body.replace(/\s+/g, ''), 'embedded')
    return `<script${attrs} data-pitch-asset="${id}"></script>`
  })
  // data: URIs anywhere: attributes, CSS url(), script strings
  return text.replace(/data:([a-z0-9.+-]+\/[a-z0-9.+-]+)((?:;[a-z0-9=._-]+)*);base64,([A-Za-z0-9+/=]+)/gi, (whole, mime: string, _params: string, payload: string) => {
    if (payload.length < INLINE_LIMIT) return whole
    return `pitch-asset:${keep(x, mime.toLowerCase(), payload, mime.split('/')[0])}`
  })
}

/* ---------------- ZIP ---------------- */

async function blobToDataUrl(blob: Blob, mime: string): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:${mime};base64,${btoa(bin)}`
}

const isRelative = (ref: string) => !!ref && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\{|\$)/i.test(ref)

/** The page of a ZIP, with its relative files inlined as data: URIs and its CSS and scripts as text. */
async function readZip(blob: Blob, unresolved: Set<string>): Promise<{ html: string; name: string }> {
  const { default: JSZip } = await import('jszip')
  const zip = await JSZip.loadAsync(blob)
  const pages = Object.values(zip.files).filter((f) => !f.dir && /\.html?$/i.test(f.name) && !f.name.startsWith('__MACOSX'))
  if (!pages.length) throw new Error('The ZIP has no HTML page')
  const depth = (n: string) => n.split('/').length
  const page = pages.find((f) => /(^|\/)index\.html?$/i.test(f.name) && depth(f.name) === Math.min(...pages.map((p) => depth(p.name)))) ?? pages.sort((a, b) => depth(a.name) - depth(b.name))[0]
  const join = (base: string, ref: string) => {
    const parts = base.split('/').slice(0, -1)
    for (const seg of decodeURI(ref.split(/[?#]/)[0]).split('/')) {
      if (seg === '..') parts.pop()
      else if (seg && seg !== '.') parts.push(seg)
    }
    return parts.join('/')
  }
  const fileAt = (base: string, ref: string) => zip.file(join(base, ref))
  const inlineUrls = async (text: string, base: string): Promise<string> => {
    const refs = new Set<string>()
    for (const m of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) if (isRelative(m[1])) refs.add(m[1])
    for (const m of text.matchAll(/\b(?:src|poster|data-src|href)\s*=\s*["']([^"']+)["']/gi)) if (isRelative(m[1]) && !/\.(?:html?|css)$/i.test(m[1].split(/[?#]/)[0])) refs.add(m[1])
    for (const ref of refs) {
      const f = fileAt(base, ref)
      if (!f) {
        unresolved.add(join(base, ref))
        continue
      }
      const ext = /\.([a-z0-9]+)$/i.exec(f.name)?.[1]?.toLowerCase() ?? ''
      if (ext === 'js') continue // scripts are inlined as text below
      const url = await blobToDataUrl(await f.async('blob'), MIME_OF_EXT[ext] ?? 'application/octet-stream')
      text = text.split(ref).join(url)
    }
    return text
  }
  let html = await page.async('string')
  // stylesheets become style elements, each with its own relative URLs resolved
  for (const m of [...html.matchAll(/<link\b[^>]*rel\s*=\s*["']?stylesheet["']?[^>]*>/gi)]) {
    const href = /href\s*=\s*["']([^"']+)["']/i.exec(m[0])?.[1]
    if (!href || !isRelative(href)) continue
    const f = fileAt(page.name, href)
    if (!f) {
      unresolved.add(join(page.name, href))
      continue
    }
    html = html.replace(m[0], `<style>${await inlineUrls(await f.async('string'), f.name)}</style>`)
  }
  for (const m of [...html.matchAll(/<script\b([^>]*)\bsrc\s*=\s*["']([^"']+)["']([^>]*)><\/script>/gi)]) {
    if (!isRelative(m[2])) continue
    const f = fileAt(page.name, m[2])
    if (!f) {
      unresolved.add(join(page.name, m[2]))
      continue
    }
    html = html.replace(m[0], `<script${m[1]}${m[3]}>${(await f.async('string')).replaceAll('</script', '<\\/script')}</script>`)
  }
  return { html: await inlineUrls(html, page.name), name: page.name }
}

/* ---------------- scenes ---------------- */

const SCENE_RULES = ['[data-scene]', '[data-slide]', '.scene', '.slide', 'body > section, main > section, body > div > section']

/** Elements matching a rule, minus those inside another match, minus templates. */
function outermost(doc: Document, rule: string): Element[] {
  const all = [...doc.querySelectorAll(rule)].filter((e) => !e.closest('template'))
  return all.filter((e) => !all.some((o) => o !== e && o.contains(e)))
}

function findScenes(doc: Document): { scenes: Element[]; rule: string } {
  for (const rule of SCENE_RULES) {
    const found = outermost(doc, rule)
    if (found.length >= 2) return { scenes: found, rule }
  }
  return { scenes: [doc.body], rule: 'page' }
}

const textOf = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim()

const NOTES = 'aside.notes, .notes, .speaker-notes, [data-notes]'

/* ---------------- import ---------------- */

export async function importHtmlDeck(file: Blob, fileName: string, format: HtmlFormat = htmlFormatOf(fileName) ?? 'html'): Promise<HtmlImport> {
  const unresolved = new Set<string>()
  let text = format === 'zip' ? (await readZip(file, unresolved)).html : await file.text()
  const x: Extractor = { files: [], byPayload: new Map(), duplicates: 0, bytes: 0, seq: 0 }
  text = extractEmbedded(text, x)
  // the payload strings can go: the files hold the bytes now
  x.byPayload.clear()

  const doc = new DOMParser().parseFromString(text, 'text/html')
  const { scenes: found, rule } = findScenes(doc)
  const inScene = (e: Element) => found.some((s) => s === e || s.contains(e))

  // the page's own styles and scripts, shared by every scene
  const styles = [...doc.querySelectorAll('style')].filter((e) => rule === 'page' || !inScene(e)).map((e) => e.textContent ?? '')
  const scripts = [...doc.querySelectorAll('script')].filter((e) => rule === 'page' || !inScene(e))
  const classic = (s: HTMLScriptElement) => !s.src && (!s.type || /^(?:text|application)\/(?:javascript|ecmascript)$/i.test(s.type))
  const js = scripts.filter(classic).map((s) => s.textContent ?? '').join(';\n')
  // shared code goes into the deck once, not into every scene
  const SHARED_LIMIT = 32 * 1024
  const share = (text: string, mime: string, name: string) => {
    const id = `imp${++x.seq}`
    x.files.push({ id, mime, name, blob: new Blob([text], { type: mime }) })
    return id
  }
  const allCss = styles.join('\n')
  const cssId = allCss.length > SHARED_LIMIT ? share(allCss, 'text/css', 'page.css') : null
  const jsId = js.length > SHARED_LIMIT ? share(js, 'text/javascript', 'page.js') : null
  // modules, data and remote scripts stay markup; large data blocks are shared too
  const markupScripts = scripts
    .filter((s) => !classic(s))
    .map((s) => {
      const data = s.textContent ?? ''
      if (s.src || /module/i.test(s.type) || s.hasAttribute('data-pitch-asset') || data.length <= SHARED_LIMIT) return s.outerHTML
      const empty = s.cloneNode(false) as HTMLScriptElement
      empty.setAttribute('data-pitch-shared', share(data, s.type || 'text/plain', `${s.id || 'data'}.txt`))
      return empty.outerHTML
    })
    .join('\n')
  const pageClasses = `document.documentElement.className=${JSON.stringify(doc.documentElement.className)};document.body&&(document.body.className=${JSON.stringify(doc.body.className)});`

  const external = new Set<string>()
  for (const m of text.matchAll(/\b(?:src|href|action)\s*=\s*["'](https?:)?\/\/([^/"']+)/gi)) external.add(m[2].toLowerCase())
  for (const m of text.matchAll(/(?:fetch|import|url)\(\s*["'`]https?:\/\/([^/"'`]+)/gi)) external.add(m[1].toLowerCase())

  const all = scripts.map((s) => s.textContent ?? '').join('\n')
  const features = {
    webgl: /WebGLRenderer|getContext\(\s*["']webgl|three(?:\.module)?\.js|\bTHREE\./.test(all + markupScripts),
    video: !!doc.querySelector('video') || x.files.some((f) => f.mime.startsWith('video/')),
    audio: !!doc.querySelector('audio') || x.files.some((f) => f.mime.startsWith('audio/')),
    galleries: !!doc.querySelector('[class*="carousel" i], [class*="gallery" i], [class*="swiper" i], [class*="slider" i]'),
    modals: !!doc.querySelector('dialog, [class*="modal" i], [class*="lightbox" i]'),
    presenter: /BroadcastChannel|window\.open\(|\.postMessage\(/.test(all),
  }

  const title = textOf(doc.querySelector('title')) || textOf(doc.querySelector('h1')) || fileName.replace(/\.[^.]+$/, '')
  const body = createPitchBody(title)
  body.provenance = { kind: 'html', fileName, format }
  for (const f of x.files) {
    body.assets[f.id] = { id: f.id, kind: kindOf(f.mime), mime: f.mime, name: f.name, bytes: f.blob.size }
  }

  let steps = 0
  let titled = 0
  let notes = 0
  const scenes: PitchScene[] = found.map((el, i) => {
    const heading = textOf(el.querySelector('h1, h2, h3'))
    if (heading) titled++
    const said = [...el.querySelectorAll(NOTES)].map((n) => (n.getAttribute('data-notes') || textOf(n)).trim()).filter(Boolean)
    if (said.length) notes++
    const values = [...new Set([...el.querySelectorAll('[data-step]')].map((e) => parseFloat(e.getAttribute('data-step') ?? '')).filter(Number.isFinite))].sort((a, b) => a - b)
    const clone = el.cloneNode(true) as Element
    clone.setAttribute('data-pitch-scene', '')
    clone.classList.add('active', 'is-active', 'current')
    const sceneHtml = rule === 'page' ? clone.innerHTML : clone.outerHTML
    const block: CustomComponent = {
      id: `blk${i + 1}`,
      type: 'custom',
      name: heading.slice(0, 60) || `Scene ${i + 1}`,
      origin: 'import',
      // off until the owner allows it, deck and block both
      network: false,
      x: 0,
      y: 0,
      w: body.stage.w,
      h: body.stage.h,
      z: 1,
      html:
        (cssId ? `<style data-pitch-shared="${cssId}"></style>\n` : '') +
        (jsId ? `<script>${pageClasses}</script>\n` : '') +
        sceneHtml +
        (markupScripts ? `\n${markupScripts}` : '') +
        (jsId ? `\n<script data-pitch-shared="${jsId}"></script>` : ''),
      // the scene shows whatever the page's own navigation would have done
      css: `${cssId ? '' : allCss}\n[data-pitch-scene]{display:block!important;visibility:visible!important;opacity:1!important}${said.length ? `\n[data-pitch-scene] :is(${NOTES}){display:none!important}` : ''}`,
      js: jsId ? undefined : pageClasses + (js ? `\n${js}` : ''),
      steps: values.length > 1 ? values : undefined,
      fallback: { kind: 'text', text: textOf(el).slice(0, 400) || heading },
    }
    const sceneSteps = [createStep()]
    for (const v of values.slice(1)) sceneSteps.push(createStep({ label: `Build ${v}` }))
    steps += sceneSteps.length - 1
    return createScene(heading.slice(0, 80) || `Scene ${i + 1}`, { components: [block], steps: sceneSteps, script: said.join('\n\n') })
  })
  body.scenes = scenes

  const count = (kind: string) => x.files.filter((f) => f.mime.startsWith(kind)).length
  const fonts = x.files.filter((f) => f.mime.startsWith('font/') || /woff|ttf|otf/.test(f.mime)).length
  const audit: HtmlAudit = {
    fileName,
    format,
    title,
    scenes: scenes.length,
    sceneRule: rule,
    steps,
    features,
    textBlocks: found.reduce((n, s) => n + s.querySelectorAll('h1, h2, h3, h4, p, li, blockquote').length, 0),
    titled,
    notes,
    scripts: scripts.length,
    media: {
      images: count('image/'),
      videos: count('video/'),
      audio: count('audio/'),
      fonts,
      other: x.files.length - count('image/') - count('video/') - count('audio/') - fonts,
      bytes: x.bytes,
      duplicates: x.duplicates,
    },
    external: [...external].sort(),
    unresolved: [...unresolved].sort(),
    outside: rule === 'page' ? 0 : [...doc.body.children].filter((e) => !inScene(e) && !found.some((s) => e.contains(s)) && !['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT'].includes(e.tagName)).length,
  }
  return { body, audit, files: x.files }
}

function kindOf(mime: string): PitchAsset['kind'] {
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime.startsWith('font/') || /woff|ttf|otf/.test(mime)) return 'font'
  return 'data'
}
