import type { FontRef } from './text'

/**
 * The font service (25.5): discovery, loading, fallback chains and — the part
 * that matters most — **missing-font handling that does not lie**.
 *
 * ## Nothing is silently substituted
 *
 * When a document asks for a font this machine does not have, the document is
 * opened, the text is laid out in a fallback, and the substitution is
 * *reported*. It is never quietly performed. A print file whose typeface was
 * swapped without anyone being told is the most expensive kind of silent
 * failure this suite can produce, and `docs/limitations.md` already commits
 * the app to saying when something did not work.
 *
 * The fallback is used so the document can be read and worked on. The
 * `missing` list is what the status bar's health slot counts and what the
 * Typography panel shows with a resolution path.
 */

export interface FontFaceRecord {
  family: string
  weight: number
  italic: boolean
  /**
   * Where the bytes come from: the system, the project's assets, a CDN, or
   * the app itself (26.8's bundled faces, served from `/fonts/`).
   */
  source: 'system' | 'asset' | 'remote' | 'bundled'
  /**
   * A variable face's weight axis (26.8): every weight in it is this face,
   * not a substitution — `weight` is then the axis default.
   */
  weightRange?: readonly [number, number]
  /** Where a bundled or remote face's bytes are fetched from. */
  url?: string
  /** Asset id, for a font stored in the project. */
  assetId?: string
  /** Scripts the face actually covers, for fallback selection. */
  scripts: readonly string[]
}

export interface FontResolution {
  requested: FontRef
  resolved: FontFaceRecord
  /** True when `resolved` is not what the document asked for. */
  substituted: boolean
}

/**
 * The last-resort chain. Ordered so that a document opened on a machine with
 * nothing installed still lays out in something with the right general
 * metrics, rather than in whatever the platform picks.
 */
export const FALLBACK_CHAIN: readonly string[] = [
  'system-ui',
  'Segoe UI',
  'Helvetica',
  'Arial',
  'Noto Sans',
  'sans-serif',
]

class FontService {
  private readonly faces: FontFaceRecord[] = []
  private readonly missing = new Map<string, FontRef>()

  register(face: FontFaceRecord): void {
    this.faces.push(face)
  }

  reset(): void {
    this.faces.length = 0
    this.missing.clear()
  }

  available(): readonly FontFaceRecord[] {
    return this.faces
  }

  /**
   * Resolve a request to a real face.
   *
   * Weight is matched by distance rather than exactly, which is what every
   * font stack does — asking for 500 on a family that ships 400 and 700 must
   * give one of them, not a failure.
   */
  resolve(request: FontRef): FontResolution {
    const family = this.faces.filter((f) => f.family === request.family)
    if (family.length) {
      const italics = family.filter((f) => f.italic === request.italic)
      const pool = italics.length ? italics : family
      const distance = (f: FontFaceRecord) =>
        f.weightRange && request.weight >= f.weightRange[0] && request.weight <= f.weightRange[1] ? 0 : Math.abs(f.weight - request.weight)
      const resolved = pool.reduce((best, f) => (distance(f) < distance(best) ? f : best))
      return {
        requested: request,
        resolved,
        // a variable face covers its whole weight axis: that is the weight asked for
        substituted: distance(resolved) !== 0 || resolved.italic !== request.italic,
      }
    }
    this.missing.set(missingKey(request), request)
    const fallbackFamily =
      FALLBACK_CHAIN.find((name) => this.faces.some((f) => f.family === name)) ??
      FALLBACK_CHAIN[FALLBACK_CHAIN.length - 1]
    return {
      requested: request,
      resolved: {
        family: fallbackFamily,
        weight: request.weight,
        italic: request.italic,
        source: 'system',
        scripts: ['Latn'],
      },
      substituted: true,
    }
  }

  /** Every font a document asked for and did not get, for the resolution UI. */
  missingFonts(): FontRef[] {
    return [...this.missing.values()]
  }

  clearMissing(): void {
    this.missing.clear()
  }
}

function missingKey(font: FontRef): string {
  return `${font.family}|${font.weight}|${font.italic ? 'i' : 'n'}`
}

export const creativeFonts = new FontService()

/* ------------------------------------------------------------------ */
/* The faces the app ships, and their bytes (26.8)                     */
/* ------------------------------------------------------------------ */

/**
 * The faces every creative environment can set type in without the person
 * installing anything: SIL Open Font Licence faces served from `/fonts/`
 * (licences beside them). A browser does not hand a page the bytes of the
 * fonts installed on the machine, and shaping and outlining need bytes, so a
 * font a person wants beyond these is added to the project as an asset.
 *
 * Variable faces: each covers its whole weight axis.
 */
export const BUNDLED_FACES: readonly FontFaceRecord[] = [
  { family: 'Inter', weight: 400, weightRange: [100, 900], italic: false, source: 'bundled', url: '/fonts/Inter-Variable.ttf', scripts: ['Latn', 'Grek', 'Cyrl'] },
  { family: 'EB Garamond', weight: 400, weightRange: [400, 800], italic: false, source: 'bundled', url: '/fonts/EBGaramond-Variable.ttf', scripts: ['Latn', 'Grek', 'Cyrl'] },
  { family: 'Noto Sans Arabic', weight: 400, weightRange: [100, 900], italic: false, source: 'bundled', url: '/fonts/NotoSansArabic-Variable.ttf', scripts: ['Arab'] },
]

/**
 * What text is set in when its font is missing — laid out, drawn, and
 * reported as a substitution, never silently. A face with bytes, because a
 * system font cannot be shaped here.
 */
export const SHAPING_FALLBACK = 'Inter'

/** A face's identity, for caches keyed by face. */
export function faceKey(face: Pick<FontFaceRecord, 'family' | 'weight' | 'italic' | 'source'> & { assetId?: string }): string {
  return `${face.source}:${face.assetId ?? ''}:${face.family}|${face.weight}|${face.italic ? 'i' : 'n'}`
}

/**
 * Face bytes, loaded once. Bundled faces are fetched from their URL; project
 * fonts are handed in by the asset service; a test provides bytes directly.
 */
class FontBytes {
  private readonly bytes = new Map<string, ArrayBuffer>()
  private readonly pending = new Map<string, Promise<ArrayBuffer | null>>()
  private readonly listeners = new Set<() => void>()

  get(face: FontFaceRecord): ArrayBuffer | null {
    return this.bytes.get(faceKey(face)) ?? null
  }

  provide(face: FontFaceRecord, data: ArrayBuffer): void {
    this.bytes.set(faceKey(face), data)
    for (const fn of this.listeners) fn()
  }

  /** Fetch a face's bytes if they are not here yet; null when they cannot be had. */
  load(face: FontFaceRecord): Promise<ArrayBuffer | null> {
    const key = faceKey(face)
    const have = this.bytes.get(key)
    if (have) return Promise.resolve(have)
    const running = this.pending.get(key)
    if (running) return running
    if (!face.url || typeof fetch === 'undefined') return Promise.resolve(null)
    const job = fetch(face.url)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .catch(() => null)
      .then((data) => {
        this.pending.delete(key)
        if (data) this.provide(face, data)
        return data
      })
    this.pending.set(key, job)
    return job
  }

  /** Called whenever a face's bytes arrive, so what was laid out in a fallback is laid out again. */
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  clear(): void {
    this.bytes.clear()
    this.pending.clear()
  }
}

export const fontBytes = new FontBytes()

/** Register the bundled faces with the font service (idempotent). */
export function registerBundledFaces(): void {
  const have = new Set(creativeFonts.available().map((f) => faceKey(f)))
  for (const face of BUNDLED_FACES) if (!have.has(faceKey(face))) creativeFonts.register(face)
}
