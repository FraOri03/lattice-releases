/** Where a picture came from, kept by the document or the file made of it. */
export interface PictureOrigin {
  documentId: string
  kind: string
  /** What the document was called then. */
  title: string
  /** The part of it: a sequence. */
  part?: string
  /** The moment, as it is written there: a timecode. */
  moment?: string
  /** What it is a picture of, from the top down: the clips. */
  shows: readonly string[]
  /** What was done to it, and is in its pixels: the effects and the grade. */
  look: readonly string[]
  width: number
  height: number
}

const words = (v: unknown, most = 300): string => (typeof v === 'string' ? v.slice(0, most) : '')
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x).slice(0, 100).map((x) => x.slice(0, 300)) : [])
const side = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0)

/** An origin as it was stored, or null when it does not say which document. */
export function readOrigin(v: unknown): PictureOrigin | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const [documentId, kind] = [words(r.documentId), words(r.kind)]
  if (!documentId || !kind) return null
  const [part, moment] = [words(r.part), words(r.moment, 40)]
  return { documentId, kind, title: words(r.title), ...(part ? { part } : {}), ...(moment ? { moment } : {}), shows: list(r.shows), look: list(r.look), width: side(r.width), height: side(r.height) }
}

/** "Film · Sequence 1 · 00:00:04:12", wherever it is said in one line. */
export const originLine = (o: PictureOrigin): string => [o.title, o.part, o.moment].filter(Boolean).join(' · ')
