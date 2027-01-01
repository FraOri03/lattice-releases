import { LIBRARY_PREFIX } from './objectKeys.js'

/**
 * Files an administrator puts on the library's shelf from the browser (41.12,
 * #866), what a file looks like, and what uses one. Shared by the two sides.
 *
 * A key under `library/` is the one kind a person writes rather than the server
 * builds (41.1), so here is the grammar it is held to.
 */

const MiB = 1024 * 1024
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/

/** What a key under `library/` may be: folders and a file name, in a closed alphabet. */
export function isLibraryKey(key: unknown): key is string {
  if (typeof key !== 'string' || !key.startsWith(LIBRARY_PREFIX)) return false
  const parts = key.slice(LIBRARY_PREFIX.length).split('/')
  return parts.length <= 4 && parts.every((part) => SEGMENT.test(part) && !part.includes('..'))
}

/** A file's own name, in that alphabet. Empty when nothing of it is left. */
export function libraryFileName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(-120)
    .replace(/^[^A-Za-z0-9]+/, '')
}

/** The largest model the registry takes; nothing else on the shelf is near it. */
export const MAX_LIBRARY_BYTES = 32 * 1024 * MiB
/** 32 GiB in 1,024 parts: well under S3's 10,000, and the most a dropped connection loses. */
export const LIBRARY_PART_BYTES = 32 * MiB

export function libraryParts(size: number): number {
  return Math.ceil(size / LIBRARY_PART_BYTES)
}

/** The bytes of part `n`, from 1. */
export function libraryPartRange(size: number, n: number): { start: number; end: number } {
  const start = (n - 1) * LIBRARY_PART_BYTES
  return { start, end: Math.min(start + LIBRARY_PART_BYTES, size) }
}

export function isLibrarySize(size: unknown): size is number {
  return typeof size === 'number' && Number.isSafeInteger(size) && size > 0 && size <= MAX_LIBRARY_BYTES
}

/** What of a file can be shown, by its name. */
export type PreviewKind = 'image' | 'video' | 'safetensors'

const TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  mp4: 'video/mp4',
  webm: 'video/webm',
}

const extension = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''

/**
 * The type a file on the shelf is stored as: a picture's or a video's, and
 * otherwise bytes. Never HTML, SVG or script (the F4 rule): a bucket that served
 * one from a URL a browser opens would be a script host.
 */
export function libraryContentType(key: string): string {
  return TYPES[extension(key)] ?? 'application/octet-stream'
}

export function previewKind(name: string): PreviewKind | null {
  const ext = extension(name)
  if (ext === 'safetensors') return 'safetensors'
  const type = TYPES[ext]
  return type?.startsWith('image/') ? 'image' : type?.startsWith('video/') ? 'video' : null
}

/** What a `.safetensors` header says, for a person to read. */
export interface SafetensorsPreview {
  readonly tensors: number
  readonly parameters: number
  readonly dtypes: readonly string[]
  /** What whoever made it wrote there. Somebody's text: shown, never interpreted. */
  readonly metadata: readonly (readonly [string, string])[]
}

export type LibraryPreview =
  | { readonly kind: 'image'; readonly url: string }
  | { readonly kind: 'video'; readonly url: string }
  | ({ readonly kind: 'safetensors' } & SafetensorsPreview)

const METADATA_SHOWN = 30
const VALUE_SHOWN = 300

/** The preview of a header's JSON, or null when it is not one. */
export function safetensorsPreview(header: Uint8Array): SafetensorsPreview | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(header))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  let tensors = 0
  let parameters = 0
  const dtypes = new Set<string>()
  let metadata: [string, string][] = []
  for (const [name, value] of Object.entries(parsed)) {
    if (!value || typeof value !== 'object') return null
    if (name === '__metadata__') {
      metadata = Object.entries(value)
        .slice(0, METADATA_SHOWN)
        .map(([k, v]) => [k.slice(0, 80), String(v).slice(0, VALUE_SHOWN)])
      continue
    }
    const { dtype, shape } = value as { dtype?: unknown; shape?: unknown }
    if (typeof dtype !== 'string' || !Array.isArray(shape)) return null
    tensors += 1
    dtypes.add(dtype.slice(0, 12))
    parameters += shape.reduce((n: number, d) => n * (Number.isInteger(d) ? (d as number) : 0), 1)
  }
  return { tensors, parameters, dtypes: [...dtypes].sort(), metadata }
}

/** One thing that uses a file. */
export interface FileUse {
  readonly kind:
    /** An asset of the project holds it. */
    | 'asset'
    /** A model was taken from it, and has its own copy. */
    | 'model'
    /** A model is being taken from it this moment. */
    | 'intake'
  /** The asset's id, or the model's reference. */
  readonly id: string
}

/** A list of uses as somebody saw it: removing is for exactly this list, and another one is shown first. */
export function usesSeen(uses: readonly FileUse[]): string[] {
  return uses.map((use) => `${use.kind}:${use.id}`).sort()
}

export function sameUses(uses: readonly FileUse[], seen: unknown): boolean {
  return Array.isArray(seen) && JSON.stringify(usesSeen(uses)) === JSON.stringify([...seen].sort())
}
