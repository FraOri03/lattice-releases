/**
 * What an encrypted record is (docs/architecture/encryption-at-rest.md).
 *
 * AES-256-GCM from the browser's own WebCrypto. A record is `{ v, iv, c }`: the
 * format's version, 12 random bytes, and the ciphertext with its tag. Where the
 * record is kept (database, store, name) is authenticated with it, so one moved
 * under another name does not open.
 *
 * Nothing uses this yet: it is the first of the design's six steps.
 */

export const SEAL_VERSION = 1
export const IV_BYTES = 12
export const TAG_BYTES = 16

/**
 * Why something sealed did not open.
 *
 *  - `damaged`: changed, cut, moved from its place, or sealed with another key.
 *    The cipher cannot tell these apart, on purpose.
 *  - `newer`: written by a later build, to be left alone.
 *  - `not-sealed`: in clear, or not ours.
 *  - `wrong-secret`: the key record is whole, and this password or code is not its own.
 */
export type SealProblem = 'damaged' | 'newer' | 'not-sealed' | 'wrong-secret'

export class SealError extends Error {
  constructor(readonly problem: SealProblem) {
    super(`sealed data did not open: ${problem}`)
    this.name = 'SealError'
  }
}

/**
 * Where a record is kept. `name` is null where the database numbers its records
 * itself, and nobody knows the number before the record is written.
 */
export interface Place {
  readonly db: string
  readonly store: string
  readonly name: string | null
}

export interface SealedRecord {
  readonly v: number
  readonly iv: Uint8Array
  readonly c: Uint8Array
}

const utf8 = new TextEncoder()

/** As JSON, so no two places read the same: `a` + `bc` is not `ab` + `c`. */
export function placeBytes(kind: 'record' | 'file', at: Place): Uint8Array {
  return utf8.encode(JSON.stringify([`lattice/${kind}/${SEAL_VERSION}`, at.db, at.store, at.name]))
}

export function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length))
}

export async function encrypt(key: CryptoKey, iv: Uint8Array, bytes: Uint8Array, bound: Uint8Array): Promise<Uint8Array> {
  const algorithm = { name: 'AES-GCM', iv: iv as BufferSource, additionalData: bound as BufferSource, tagLength: TAG_BYTES * 8 }
  return new Uint8Array(await crypto.subtle.encrypt(algorithm, key, bytes as BufferSource))
}

/** Throws `damaged` when it does not open, whatever the reason. */
export async function decrypt(key: CryptoKey, iv: Uint8Array, c: Uint8Array, bound: Uint8Array): Promise<Uint8Array> {
  const algorithm = { name: 'AES-GCM', iv: iv as BufferSource, additionalData: bound as BufferSource, tagLength: TAG_BYTES * 8 }
  try {
    return new Uint8Array(await crypto.subtle.decrypt(algorithm, key, c as BufferSource))
  } catch {
    throw new SealError('damaged')
  }
}

export async function sealBytes(key: CryptoKey, at: Place, bytes: Uint8Array): Promise<SealedRecord> {
  const iv = randomBytes(IV_BYTES)
  return { v: SEAL_VERSION, iv, c: await encrypt(key, iv, bytes, placeBytes('record', at)) }
}

const isBytes = (value: unknown): value is Uint8Array => Object.prototype.toString.call(value) === '[object Uint8Array]'

/** Is this one of ours, of this build or a later one? What the app keeps in clear is JSON, which has no bytes in it. */
export function isSealed(value: unknown): value is SealedRecord {
  if (!value || typeof value !== 'object') return false
  const { v, iv, c } = value as Partial<SealedRecord>
  return typeof v === 'number' && isBytes(iv) && isBytes(c)
}

export async function openBytes(key: CryptoKey, at: Place, value: unknown): Promise<Uint8Array> {
  if (!isSealed(value)) throw new SealError('not-sealed')
  if (value.v > SEAL_VERSION) throw new SealError('newer')
  if (value.v !== SEAL_VERSION || value.iv.length !== IV_BYTES) throw new SealError('damaged')
  return decrypt(key, value.iv, value.c, placeBytes('record', at))
}

export function sealText(key: CryptoKey, at: Place, text: string): Promise<SealedRecord> {
  return sealBytes(key, at, utf8.encode(text))
}

export async function openText(key: CryptoKey, at: Place, value: unknown): Promise<string> {
  // `ignoreBOM` keeps one: a text that begins with it comes back as it was
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await openBytes(key, at, value))
}

/** A Map or an array of bytes is `{}` or a list of numbers in JSON, and IndexedDB would have kept it. */
function assertPlain(value: unknown): void {
  if (typeof value !== 'object' || value === null) return
  if (value instanceof Map || value instanceof Set || value instanceof ArrayBuffer || ArrayBuffer.isView(value) || value instanceof Blob) {
    throw new TypeError(`a ${value.constructor.name} is not something JSON can hold`)
  }
  for (const part of Array.isArray(value) ? value : Object.values(value)) if (typeof part === 'object') assertPlain(part)
}

/** Seal what JSON can say. A value it cannot say is refused here, not lost there. */
export async function sealJson(key: CryptoKey, at: Place, value: unknown): Promise<SealedRecord> {
  assertPlain(value)
  const text = JSON.stringify(value) as string | undefined
  if (text === undefined) throw new TypeError('there is no JSON for this value')
  return sealText(key, at, text)
}

export async function openJson(key: CryptoKey, at: Place, value: unknown): Promise<unknown> {
  return JSON.parse(await openText(key, at, value)) as unknown
}
