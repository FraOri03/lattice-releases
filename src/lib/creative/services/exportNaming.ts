/**
 * Export file names (26.12): a template, its tokens filled in, made safe for
 * every file system and unique within one export.
 *
 * Tokens: `{document}` the document's name, `{target}` the artboard's or
 * page's, `{index}` its place (1-based, padded to the count's width),
 * `{scale}` a raster's scale (`2x`), `{date}` the day (`2026-10-03`). The
 * extension is the format's, added once.
 */

export const DEFAULT_NAMING = '{document}-{target}'

export const NAMING_TOKENS = ['document', 'target', 'index', 'scale', 'date'] as const
export type NamingToken = (typeof NAMING_TOKENS)[number]

export interface NamingContext {
  document: string
  target?: string
  index?: number
  /** How many files the export makes — for `{index}`'s padding. */
  count?: number
  scale?: number
  date?: Date
  extension: string
}

/** Characters no common file system takes, and control characters. */
const ILLEGAL = new RegExp('[\\\\/:*?"<>|\\u0000-\\u001f]', 'g')
const MAX_STEM = 120

function sanitize(stem: string): string {
  const clean = stem
    .replace(ILLEGAL, '-')
    .replace(/\s+/g, ' ')
    .replace(/-{2,}/g, '-')
    .trim()
    // a leading or trailing dot hides a file or confuses an extension
    .replace(/^\.+|\.+$/g, '')
    .replace(/^[-\s]+|[-\s]+$/g, '')
  return clean.slice(0, MAX_STEM).trim() || 'export'
}

/** A file name from a template. Unknown tokens are kept as written: a typo shows, it does not vanish. */
export function exportFileName(template: string, ctx: NamingContext): string {
  const pad = String(ctx.count ?? ctx.index ?? 1).length
  const values: Record<NamingToken, string> = {
    document: ctx.document,
    target: ctx.target ?? '',
    index: ctx.index === undefined ? '' : String(ctx.index).padStart(pad, '0'),
    scale: ctx.scale === undefined || ctx.scale === 1 ? '' : `${Math.round(ctx.scale * 100) / 100}x`,
    date: (ctx.date ?? new Date()).toISOString().slice(0, 10),
  }
  const stem = (template || DEFAULT_NAMING).replace(/\{([a-z]+)\}/g, (all, token: string) => ((NAMING_TOKENS as readonly string[]).includes(token) ? values[token as NamingToken] : all))
  const ext = ctx.extension.replace(/^\./, '')
  return `${sanitize(stem)}.${ext}`
}

/** Names made unique within one export: a second `poster.png` becomes `poster-2.png`. */
export function uniqueNames(names: readonly string[]): string[] {
  const seen = new Map<string, number>()
  return names.map((name) => {
    const key = name.toLowerCase()
    const n = (seen.get(key) ?? 0) + 1
    seen.set(key, n)
    if (n === 1) return name
    const dot = name.lastIndexOf('.')
    const stem = dot > 0 ? name.slice(0, dot) : name
    const ext = dot > 0 ? name.slice(dot) : ''
    let candidate = `${stem}-${n}${ext}`
    while (seen.has(candidate.toLowerCase())) candidate = `${stem}-${n + 1}${ext}`
    seen.set(candidate.toLowerCase(), 1)
    return candidate
  })
}
