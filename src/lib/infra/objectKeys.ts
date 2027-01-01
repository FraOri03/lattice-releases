import type { ObjectKey, Sha256Hex } from './objectStore.js'

/**
 * The bucket's key space, and the only way into it (27.3.2, #564).
 *
 * **An object key is never a trusted path.** Every key is built here, by the
 * server, from parts that are each validated against a grammar — and a part
 * outside its grammar is refused, never "cleaned up": a sanitiser that turned
 * `../x` into `x` would turn an attack into a different object. A user's file
 * name never reaches a key; it lives in metadata.
 *
 * ```text
 * p/<projectId>/in/<sha256>                  a job's input, by reference (27.3.4)
 * p/<projectId>/out/<jobId>/<n>              a job's n-th result (27.3.5)
 * p/<projectId>/assets/<sha256>              a project asset's remote copy (27.3.8)
 * models/<registryId>/<revision>/<sha256>    a registry revision (27.3.6)
 * tmp/<yyyymmdd>/<nonce>                     staging, expired by lifecycle (27.4.3)
 * ```
 *
 * One prefix holds keys that are *not* built here: `library/`, where an
 * operator puts files by hand (41.1). Nothing parses such a key into parts.
 *
 * Every part is ASCII from a closed alphabet, so a key has no `..`, no empty
 * segment, no backslash, no percent sign, no Unicode look-alike and no control
 * character — and `parseObjectKey` reads a key back into exactly the parts it
 * was built from, which is how a server checks that a key a browser presents
 * belongs to the project the request is about.
 *
 * Pure and dependency-free: the server builds keys, and the browser may check
 * one it was handed.
 */

export type ParsedObjectKey =
  | { readonly kind: 'input'; readonly projectId: string; readonly sha256: Sha256Hex }
  | { readonly kind: 'output'; readonly projectId: string; readonly jobId: string; readonly index: number }
  | { readonly kind: 'asset'; readonly projectId: string; readonly sha256: Sha256Hex }
  | { readonly kind: 'model'; readonly registryId: string; readonly revision: string; readonly sha256: Sha256Hex }
  | { readonly kind: 'tmp'; readonly day: string; readonly nonce: string }

/** The operator's own shelf: files put there by hand, listed and never swept (41.1, #855). */
export const LIBRARY_PREFIX = 'library/'

export type ObjectKeyKind = ParsedObjectKey['kind']

/** A part outside its grammar. Refused, never repaired. */
export class ObjectKeyError extends Error {
  constructor(readonly part: string, message: string) {
    super(message)
    this.name = 'ObjectKeyError'
  }
}

/** The longest key built here — far inside S3's 1,024 bytes, so no provider truncates one. */
export const MAX_OBJECT_KEY_LENGTH = 512

/** How many results one job may file. */
export const MAX_OUTPUTS_PER_JOB = 16

/** The project id grammar `isValidProjectId` uses: ASCII word characters and hyphens. */
const PROJECT_ID = /^[A-Za-z0-9_-]{1,64}$/
const SHA256 = /^[0-9a-f]{64}$/
/** A ledger reservation id (`aij_…`) or a provider job id: no separators. */
const JOB_ID = /^[A-Za-z0-9_-]{1,64}$/
/** A registry slug: `sdxl-base`, `realesrgan-x4plus`. */
const REGISTRY_ID = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/
/** A revision: `1`, `2.1`, `2024-06`. Dots allowed, never two together. */
const REVISION = /^[0-9A-Za-z](?:[0-9A-Za-z._-]{0,30}[0-9A-Za-z])?$/
const NONCE = /^[0-9a-f]{16,64}$/

export function isSha256Hex(value: unknown): value is Sha256Hex {
  return typeof value === 'string' && SHA256.test(value)
}

function part(name: string, value: unknown, grammar: RegExp): string {
  if (typeof value !== 'string' || !grammar.test(value) || value.includes('..')) {
    throw new ObjectKeyError(name, `The ${name} is not one a key may be built from.`)
  }
  return value
}

function sha(value: unknown): Sha256Hex {
  if (!isSha256Hex(value)) throw new ObjectKeyError('sha256', 'A key names its object by a full SHA-256.')
  return value
}

function day(value: unknown): string {
  const d = part('day', value, /^\d{8}$/)
  const date = new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)))
  if (date.toISOString().slice(0, 10).replace(/-/g, '') !== d) {
    throw new ObjectKeyError('day', 'The day is not a calendar date.')
  }
  return d
}

function key(text: string): ObjectKey {
  if (text.length > MAX_OBJECT_KEY_LENGTH) throw new ObjectKeyError('key', 'The key is longer than any key built here.')
  return text as ObjectKey
}

export function inputKey(projectId: string, sha256: string): ObjectKey {
  return key(`p/${part('project id', projectId, PROJECT_ID)}/in/${sha(sha256)}`)
}

export function outputKey(projectId: string, jobId: string, index: number): ObjectKey {
  if (!Number.isInteger(index) || index < 0 || index >= MAX_OUTPUTS_PER_JOB) {
    throw new ObjectKeyError('index', `A job files at most ${MAX_OUTPUTS_PER_JOB} results.`)
  }
  return key(`p/${part('project id', projectId, PROJECT_ID)}/out/${part('job id', jobId, JOB_ID)}/${index}`)
}

export function assetKey(projectId: string, sha256: string): ObjectKey {
  return key(`p/${part('project id', projectId, PROJECT_ID)}/assets/${sha(sha256)}`)
}

/**
 * The id of the asset a stored file becomes when it is added to its project
 * (41.9). The same file in the same project is the same asset, whichever device
 * adds it and whoever held it there first, so adding it twice adds it once.
 */
export function storedAssetId(projectId: string, sha256: string): string {
  return `stored_${sha(sha256).slice(0, 20)}_${part('project id', projectId, PROJECT_ID)}`
}

export function modelKey(registryId: string, revision: string, sha256: string): ObjectKey {
  return key(`models/${part('registry id', registryId, REGISTRY_ID)}/${part('revision', revision, REVISION)}/${sha(sha256)}`)
}

export function tmpKey(yyyymmdd: string, nonce: string): ObjectKey {
  return key(`tmp/${day(yyyymmdd)}/${part('nonce', nonce, NONCE)}`)
}

/** Everything under one project — what a project's ACL governs. */
export function projectPrefix(projectId: string): string {
  return `p/${part('project id', projectId, PROJECT_ID)}/`
}

/**
 * A key, read back into the parts it was built from — or null for anything
 * that is not exactly a key built here. Rebuilding from the parts must give
 * the same string, so no second spelling of a key is ever accepted.
 */
export function parseObjectKey(value: unknown): ParsedObjectKey | null {
  if (typeof value !== 'string' || value.length > MAX_OBJECT_KEY_LENGTH) return null
  const s = value.split('/')
  let parsed: ParsedObjectKey | null = null
  try {
    if (s[0] === 'p' && s.length === 4 && s[2] === 'in') parsed = { kind: 'input', projectId: s[1], sha256: sha(s[3]) }
    else if (s[0] === 'p' && s.length === 4 && s[2] === 'assets') parsed = { kind: 'asset', projectId: s[1], sha256: sha(s[3]) }
    else if (s[0] === 'p' && s.length === 5 && s[2] === 'out' && /^(0|[1-9]\d?)$/.test(s[4])) {
      parsed = { kind: 'output', projectId: s[1], jobId: s[3], index: Number(s[4]) }
    } else if (s[0] === 'models' && s.length === 4) {
      parsed = { kind: 'model', registryId: s[1], revision: s[2], sha256: sha(s[3]) }
    } else if (s[0] === 'tmp' && s.length === 3) parsed = { kind: 'tmp', day: s[1], nonce: s[2] }
  } catch {
    return null
  }
  if (!parsed) return null
  try {
    return rebuild(parsed) === value ? parsed : null
  } catch {
    return null
  }
}

/** The key a parsed key was built as. */
export function rebuild(parsed: ParsedObjectKey): ObjectKey {
  switch (parsed.kind) {
    case 'input':
      return inputKey(parsed.projectId, parsed.sha256)
    case 'output':
      return outputKey(parsed.projectId, parsed.jobId, parsed.index)
    case 'asset':
      return assetKey(parsed.projectId, parsed.sha256)
    case 'model':
      return modelKey(parsed.registryId, parsed.revision, parsed.sha256)
    case 'tmp':
      return tmpKey(parsed.day, parsed.nonce)
  }
}

/** The project a key belongs to, or null for a key no project owns (models, staging). */
export function projectOfKey(value: unknown): string | null {
  const parsed = parseObjectKey(value)
  return parsed && 'projectId' in parsed ? parsed.projectId : null
}
