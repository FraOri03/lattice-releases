import type { ModelRevisionStatus } from './modelRegistry.js'
import { LIBRARY_PREFIX } from './objectKeys.js'

/**
 * The resource library (41.2, #856): every object in the bucket, with its
 * state and a name a person can read.
 *
 * Inside Remote storage rather than in a CMS beside it: the registry, the
 * references and the quotas already know what each object is, and a second
 * catalogue would be a second truth to keep aligned. What is new is only the
 * readable record (`storage_records`), because a key is a digest and a name
 * used to live in one browser.
 */

/** Whether the bucket and the records agree about an object. */
export type LibraryState =
  /** In the bucket, and something here knows what it is. */
  | 'registered'
  /** In the bucket, and nothing here knows what it is. */
  | 'unregistered'
  /** Recorded as stored, and not in the bucket. */
  | 'missing'

export type LibraryArea = 'library' | 'models' | 'project' | 'staging' | 'other'

/** What a person wrote about an object. Somebody's text: shown, never interpreted. */
export interface LibraryRecord {
  readonly key: string
  readonly name: string
  readonly labels: readonly string[]
  readonly kind: string
  readonly licence: string
  readonly notes: string
}

/** What the registry says about an object that is a model. */
export interface LibraryModel {
  readonly ref: string
  readonly status: ModelRevisionStatus
  /** The workflow revisions that load it. */
  readonly usedBy: readonly string[]
  /** The worker image has it already. */
  readonly baked: boolean
}

export interface LibraryEntry {
  readonly key: string
  readonly area: LibraryArea
  readonly size: number
  readonly modifiedAt: number | null
  readonly state: LibraryState
  readonly projectId?: string
  readonly record?: LibraryRecord
  readonly model?: LibraryModel
}

export interface LibraryListing {
  readonly entries: readonly LibraryEntry[]
  /** A limit stopped the reading, so this is part of the bucket. */
  readonly truncated: boolean
}

export const RECORD_LIMITS = { name: 200, kind: 40, licence: 120, notes: 2000, labels: 12, label: 40 } as const

export function areaOf(key: string): LibraryArea {
  if (key.startsWith(LIBRARY_PREFIX)) return 'library'
  if (key.startsWith('models/')) return 'models'
  if (key.startsWith('p/')) return 'project'
  if (key.startsWith('tmp/')) return 'staging'
  return 'other'
}

/** What to call an entry: its record's name, or the last part of its key. */
export function entryName(entry: Pick<LibraryEntry, 'key' | 'record' | 'model'>): string {
  return entry.record?.name || entry.model?.ref || entry.key.split('/').filter(Boolean).pop() || entry.key
}

/** A bounded line of text: control characters out, trimmed, or null when it is not text or is too long. */
function text(value: unknown, max: number, lines = false): string | null {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') return null
  const clean = [...value].filter((ch) => (lines && ch === '\n') || !isControl(ch)).join('').trim()
  return clean.length <= max ? clean : null
}

function isControl(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0
  return code < 32 || (code >= 127 && code < 160)
}

/** A record as a request carries it, or null when any part of it is not one. */
export function readLibraryRecord(value: unknown): LibraryRecord | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  if (typeof v.key !== 'string' || !v.key || v.key.length > 1024) return null
  const name = text(v.name, RECORD_LIMITS.name)
  const kind = text(v.kind, RECORD_LIMITS.kind)
  const licence = text(v.licence, RECORD_LIMITS.licence)
  const notes = text(v.notes, RECORD_LIMITS.notes, true)
  if (name === null || kind === null || licence === null || notes === null) return null
  const given = v.labels ?? []
  if (!Array.isArray(given) || given.length > RECORD_LIMITS.labels) return null
  const labels: string[] = []
  for (const raw of given) {
    const label = text(raw, RECORD_LIMITS.label)
    if (label === null) return null
    if (label && !labels.includes(label)) labels.push(label)
  }
  return { key: v.key, name, labels, kind, licence, notes }
}
