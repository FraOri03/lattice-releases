import type { PitchBody } from '../model'
import { AUDIENCE_CSS, RUNTIME_CSS } from './styles'
import type { AudienceLabels } from './audience'

/**
 * The page a deck plays in (43.2): the runtime, the deck as JSON, and any
 * embedded media, in one HTML document. The preview frame and every exported
 * file are this document — export (43.3) only decides which bytes go in.
 */

export interface EmbeddedAsset {
  id: string
  mime: string
  /** base64 of the bytes, or of their gzip when `encoding` says so */
  base64: string
  encoding?: 'base64' | 'gzip+base64'
}

export interface PlayerDocumentOptions {
  /** the compiled runtime — `virtual:pitch-runtime` */
  runtime: string
  /** the 3D maps' runtime — `virtual:pitch-runtime-3d` — for a deck with a globe or a terrain (43.10) */
  runtime3d?: string
  /** the continents (`LAND_110M`), for a deck whose globe paints them (after 43) */
  land?: string
  title?: string
  lang?: string
  embedded?: EmbeddedAsset[]
  /** presenter-channel token written on the root, for a frame that has no `?session=` */
  token?: string
  /** extra CSS after the runtime's — print rules, an editor's chrome */
  css?: string
  /** where to open, for a frame with no address: presentable scene index and step */
  start?: { scene: number; step?: number }
  /** an audience window of a presenter session: its bar's labels (43.5) */
  audience?: AudienceLabels
}

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)

/**
 * JSON inside `<script>` must not be able to end the element or open a
 * comment, so `<` is written as its JSON escape (backslash, u, 003c), which
 * JSON.parse reads back unchanged. The two line separators get the same
 * treatment for older parsers. The escapes are built from character codes:
 * written literally in this file they have been known to turn into the
 * characters themselves on the way to disk.
 */
const BACKSLASH = String.fromCharCode(92)
const jsonEscape = (c: string): string => `${BACKSLASH}u${c.charCodeAt(0).toString(16).padStart(4, '0')}`
const UNSAFE_IN_SCRIPT = new RegExp(`[<${String.fromCharCode(0x2028)}${String.fromCharCode(0x2029)}]`, 'g')
export const scriptSafeJson = (value: unknown): string => JSON.stringify(value).replace(UNSAFE_IN_SCRIPT, jsonEscape)

/** The runtime's own text can hold `</script` inside a string; break it. */
const scriptSafeCode = (code: string): string => code.replace(/<\/(script)/gi, '<\\/$1')

export function playerDocument(body: PitchBody, opts: PlayerDocumentOptions): string {
  const title = escapeHtml(opts.title ?? body.scenes[0]?.title ?? 'Presentation')
  const assets = (opts.embedded ?? [])
    .map(
      (a) =>
        `<script type="application/octet-stream" data-pitch-asset="${escapeHtml(a.id)}" data-mime="${escapeHtml(a.mime)}"` +
        `${a.encoding === 'gzip+base64' ? ' data-encoding="gzip+base64"' : ''}>${a.base64}</script>`,
    )
    .join('\n')
  const token = opts.token ? ` data-token="${escapeHtml(opts.token)}"` : ''
  const start = opts.start ? ` data-start="${opts.start.scene}${opts.start.step !== undefined ? `/${opts.start.step}` : ''}"` : ''
  const audience = opts.audience ? ` data-audience="${escapeHtml(JSON.stringify(opts.audience))}"` : ''
  return [
    '<!doctype html>',
    `<html lang="${escapeHtml(opts.lang ?? 'en')}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="generator" content="Lattice Pitch">',
    `<title>${title}</title>`,
    `<style>${RUNTIME_CSS}${opts.audience ? AUDIENCE_CSS : ''}${opts.css ?? ''}</style>`,
    '</head>',
    '<body>',
    `<div id="pitch-root"${token}${start}${audience}></div>`,
    `<script type="application/json" id="pitch-deck">${scriptSafeJson(body)}</script>`,
    assets,
    // registers itself before the player boots, which waits for the document
    ...(opts.land ? [`<script>window.__pitchLand=${scriptSafeCode(JSON.stringify(opts.land))}</script>`] : []),
    ...(opts.runtime3d ? [`<script>${scriptSafeCode(opts.runtime3d)}</script>`] : []),
    `<script>${scriptSafeCode(opts.runtime)}</script>`,
    '</body>',
    '</html>',
  ].join('\n')
}
