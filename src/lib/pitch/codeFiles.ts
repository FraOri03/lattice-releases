import { normalizePitchBody } from './sanitize'
import type { CustomComponent, PitchBody, PitchScene } from './model'

/**
 * Code mode (43.11): the deck as files.
 *
 * `deck.json` is the deck without its assets (they can be megabytes of
 * embedded bytes, and are listed under `assets/` instead); each scene is
 * `scenes/NN-slug.json`; each custom source block is three files under
 * `components/`. A file is a view of the deck: editing one and applying it
 * goes back through the same sanitizer a file from disk goes through, so code
 * mode cannot write a deck the visual editor could not open.
 */

export type CodeLanguage = 'json' | 'html' | 'css' | 'javascript'

export interface CodeFile {
  path: string
  language: CodeLanguage
  /** what applying the file changes */
  target:
    | { kind: 'deck' }
    | { kind: 'scene'; sceneId: string }
    | { kind: 'block'; sceneId: string; componentId: string; part: 'html' | 'css' | 'js' }
    | { kind: 'asset'; assetId: string }
  readOnly?: boolean
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32) || 'scene'

const pad = (n: number) => String(n).padStart(2, '0')

/** Every file of the deck, in tree order. */
export function codeFiles(body: PitchBody): CodeFile[] {
  const files: CodeFile[] = [{ path: 'deck.json', language: 'json', target: { kind: 'deck' } }]
  const names = new Set<string>()
  body.scenes.forEach((scene, i) => {
    files.push({ path: `scenes/${pad(i + 1)}-${slug(scene.title)}.json`, language: 'json', target: { kind: 'scene', sceneId: scene.id } })
  })
  body.scenes.forEach((scene, i) => {
    for (const c of scene.components) {
      if (c.type !== 'custom') continue
      let base = `${pad(i + 1)}-${slug(c.name ?? 'block')}`
      for (let n = 2; names.has(base); n++) base = `${pad(i + 1)}-${slug(c.name ?? 'block')}-${n}`
      names.add(base)
      const parts: [CodeFile['language'], 'html' | 'css' | 'js'][] = [
        ['html', 'html'],
        ['css', 'css'],
        ['javascript', 'js'],
      ]
      for (const [language, part] of parts) {
        files.push({ path: `components/${base}.${part}`, language, target: { kind: 'block', sceneId: scene.id, componentId: c.id, part } })
      }
    }
  })
  for (const a of Object.values(body.assets)) {
    files.push({ path: `assets/${a.name || a.id}.json`, language: 'json', target: { kind: 'asset', assetId: a.id }, readOnly: true })
  }
  return files
}

const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n'

function blockOf(body: PitchBody, sceneId: string, componentId: string): CustomComponent | undefined {
  const c = body.scenes.find((s) => s.id === sceneId)?.components.find((k) => k.id === componentId)
  return c?.type === 'custom' ? c : undefined
}

/** The file's text as the deck stands. */
export function readCodeFile(body: PitchBody, file: CodeFile): string {
  const t = file.target
  switch (t.kind) {
    case 'deck': {
      const { assets: _assets, ...rest } = body
      return json(rest)
    }
    case 'scene':
      return json(body.scenes.find((s) => s.id === t.sceneId) ?? null)
    case 'block': {
      const c = blockOf(body, t.sceneId, t.componentId)
      return (t.part === 'html' ? c?.html : t.part === 'css' ? c?.css : c?.js) ?? ''
    }
    case 'asset': {
      const a = body.assets[t.assetId]
      if (!a) return json(null)
      // the bytes stay out: a description, not a dump
      const { src, ...meta } = a
      return json({ ...meta, src: src && src.length > 200 ? `${src.slice(0, 48)}… (${Math.round(src.length / 1024)} KB embedded)` : src })
    }
  }
}

export interface CodeProblem {
  level: 'error' | 'warning'
  message: string
  line?: number
}

/** Where in the text a JSON.parse error points, as a line number. */
function jsonErrorLine(text: string, error: unknown): number | undefined {
  const m = /position (\d+)/.exec(String((error as Error)?.message ?? ''))
  if (!m) return undefined
  return text.slice(0, Number(m[1])).split('\n').length
}

/** Problems that keep a file from applying (errors) or that it carries along (warnings). */
export function validateCodeFile(body: PitchBody, file: CodeFile, text: string): CodeProblem[] {
  const out: CodeProblem[] = []
  if (file.language === 'json') {
    try {
      const v = JSON.parse(text)
      if (file.target.kind === 'scene' && (!v || typeof v !== 'object' || !Array.isArray(v.components))) {
        out.push({ level: 'error', message: 'scene-shape' })
      }
      if (file.target.kind === 'deck' && (!v || typeof v !== 'object' || !Array.isArray(v.scenes))) {
        out.push({ level: 'error', message: 'deck-shape' })
      }
    } catch (e) {
      out.push({ level: 'error', message: 'json', line: jsonErrorLine(text, e) })
    }
    return out
  }
  // a block reaching the network only works when the deck allows it
  const remote = /\b(?:src|href)\s*=\s*["']?\s*https?:|\burl\(\s*["']?https?:|\bfetch\s*\(|\bXMLHttpRequest\b|\bnew\s+WebSocket\b|@import\s+["']?(?:url\()?\s*["']?https?:/i
  if (remote.test(text)) {
    const line = text.split('\n').findIndex((l) => remote.test(l)) + 1
    const blocked = body.settings.network !== 'allowed'
    out.push({ level: 'warning', message: blocked ? 'network-blocked' : 'network-allowed', line: line || undefined })
  }
  if (file.language === 'css') {
    let depth = 0
    for (const ch of text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '')) {
      if (ch === '{') depth++
      else if (ch === '}' && --depth < 0) break
    }
    if (depth !== 0) out.push({ level: 'error', message: 'css-braces' })
  }
  return out
}

/** Apply an edited file; null when it cannot apply (see validateCodeFile). */
export function applyCodeFile(body: PitchBody, file: CodeFile, text: string): PitchBody | null {
  if (file.readOnly || validateCodeFile(body, file, text).some((p) => p.level === 'error')) return null
  const t = file.target
  switch (t.kind) {
    case 'deck': {
      // the assets are not in the file: keep the deck's own
      const next = normalizePitchBody({ ...JSON.parse(text), assets: body.assets })
      return next
    }
    case 'scene': {
      const raw = JSON.parse(text) as PitchScene
      // through the sanitizer, inside a deck of one, with the id it had
      const clean = normalizePitchBody({ ...body, scenes: [{ ...raw, id: t.sceneId }] }).scenes[0]
      return { ...body, scenes: body.scenes.map((s) => (s.id === t.sceneId ? clean : s)) }
    }
    case 'block': {
      return {
        ...body,
        scenes: body.scenes.map((s) =>
          s.id !== t.sceneId
            ? s
            : {
                ...s,
                components: s.components.map((c) => {
                  if (c.id !== t.componentId || c.type !== 'custom') return c
                  const value = t.part === 'html' ? text : text.trim() ? text : undefined
                  const next = { ...c, [t.part]: value } as CustomComponent
                  // imported source keeps what it was before its first edit
                  if (c.origin === 'import' && !c.original) next.original = { html: c.html, css: c.css, js: c.js }
                  return next
                }),
              },
        ),
      }
    }
    case 'asset':
      return null
  }
}

/** Put a block back as it was imported. */
export function restoreOriginal(body: PitchBody, sceneId: string, componentId: string): PitchBody {
  return {
    ...body,
    scenes: body.scenes.map((s) =>
      s.id !== sceneId
        ? s
        : { ...s, components: s.components.map((c) => (c.id === componentId && c.type === 'custom' && c.original ? { ...c, ...c.original } : c)) },
    ),
  }
}

export interface DiffLine {
  kind: 'same' | 'added' | 'removed'
  text: string
}

/** A line diff (longest common subsequence), enough for "View changes" on a block. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split('\n')
  const b = after.split('\n')
  // long sources: compare the ends and diff only the middle
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  const midA = a.slice(start, endA)
  const midB = b.slice(start, endB)
  const out: DiffLine[] = a.slice(0, start).map((text) => ({ kind: 'same', text }))
  if (midA.length * midB.length > 4_000_000) {
    out.push(...midA.map((text) => ({ kind: 'removed' as const, text })), ...midB.map((text) => ({ kind: 'added' as const, text })))
  } else {
    const n = midA.length
    const m = midB.length
    const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = midA[i] === midB[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        out.push({ kind: 'same', text: midA[i] })
        i++
        j++
      } else if (lcs[i + 1][j] >= lcs[i][j + 1]) out.push({ kind: 'removed', text: midA[i++] })
      else out.push({ kind: 'added', text: midB[j++] })
    }
    while (i < n) out.push({ kind: 'removed', text: midA[i++] })
    while (j < m) out.push({ kind: 'added', text: midB[j++] })
  }
  out.push(...a.slice(endA).map((text) => ({ kind: 'same' as const, text })))
  return out
}

/**
 * The isolated runtime's policy (43.11): the code preview runs in an opaque
 * origin (sandbox without same-origin) and this CSP closes the network unless
 * the deck allows it. Inline code and the file's own data/blob bytes still run.
 */
export function previewPolicy(body: PitchBody): string {
  return body.settings.network === 'allowed'
    ? "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'"
    : "default-src 'none'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; frame-src data: blob: about:; child-src blob: about:"
}

/** Put the policy into an exported page, first thing in its head, for the code preview. */
export function isolatePreview(html: string, body: PitchBody): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${previewPolicy(body)}">`
  return html.replace(/<head>/i, (h) => `${h}${meta}`)
}
