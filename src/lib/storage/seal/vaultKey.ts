import { sha256HexSync } from '@/lib/assets/contentHash'
import { decrypt, encrypt, IV_BYTES, randomBytes, SealError } from './record'
import { CODE_BYTES, readCode, writeCode } from './recoveryCode'

/**
 * The key of an encrypted vault, and what opens it.
 *
 * The vault key is 256 random bits. The key record holds it wrapped once for
 * each thing that opens it, a password and a recovery code, and nothing else: it
 * can lie in clear beside the vault. A new password wraps the same key again, so
 * the work itself is not touched.
 *
 * Once open, the key is a `CryptoKey` whose bytes the page cannot read, and all
 * it does is make one key per store. One of those, localStorage's, is made here
 * and held as bytes; nothing leads from it back to the vault's.
 */

const RECORD_VERSION = 1
const KEY_BYTES = 32
const SALT_BYTES = 16

/** OWASP's floor for PBKDF2 with SHA-256. */
export const MIN_ROUNDS = 600_000
/** More than any device asks for. A record that says otherwise would only hang the page. */
const MAX_ROUNDS = 100_000_000
const ROUNDS_FOR_MS = 500
export const MIN_PASSWORD = 12

interface Wrapped {
  readonly salt: string
  readonly iv: string
  readonly key: string
}
interface PasswordWrap extends Wrapped {
  readonly kind: 'password'
  readonly kdf: 'PBKDF2-SHA-256'
  readonly rounds: number
}
interface CodeWrap extends Wrapped {
  readonly kind: 'code'
}
/** Sealed by Windows for one user of one PC (48.6). What it holds is Windows' own business. */
interface WindowsWrap {
  readonly kind: 'windows'
  readonly key: string
}

/** What is stored, as JSON. Bytes are hexadecimal. */
export interface KeyRecord {
  readonly v: number
  /** Which vault key this is, so two records can be told apart. */
  readonly id: string
  /** A kind this build does not know is kept as it is. */
  readonly wraps: readonly (PasswordWrap | CodeWrap | WindowsWrap | { readonly kind: string })[]
  /** Tells a damaged record from a wrong password. Not a secret, and no defence: the wraps have their own. */
  readonly sum: string
}

/** Windows, by way of the program (`src/desktop/windowsKey.ts`). What it is given and gives is hexadecimal, and `id` is the vault key's name. */
export interface WindowsSeal {
  seal(id: string, key: string): Promise<string>
  open(id: string, sealed: string): Promise<string>
}
export type Secret = { readonly password: string } | { readonly code: string } | { readonly windows: WindowsSeal }
/** What opens a vault from day to day: a password, or Windows. The recovery code is for when that is lost. */
export type Opener = { readonly password: string; readonly rounds: number } | { readonly windows: WindowsSeal }

/** An open vault. It can be handed to another tab. */
export interface VaultKey {
  readonly id: string
  /** Makes the key of each store, and cannot be read. */
  readonly base: CryptoKey
  /** The key of what is in localStorage, as bytes: only a cipher that needs them answers at once (`localText.ts`). */
  readonly local: Uint8Array
}

const utf8 = new TextEncoder()

function hex(bytes: Uint8Array): string {
  let out = ''
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0')
  return out
}

function unhex(text: unknown, length: number): Uint8Array {
  if (typeof text !== 'string' || text.length !== length * 2 || !/^[0-9a-f]*$/.test(text)) throw new SealError('damaged')
  return Uint8Array.from({ length }, (_, i) => parseInt(text.slice(i * 2, i * 2 + 2), 16))
}

/* ---------------- the record ---------------- */

const sumOf = (record: Omit<KeyRecord, 'sum'>): string => sha256HexSync(utf8.encode(JSON.stringify([record.v, record.id, record.wraps]))).slice(0, 16)

function recordOf(id: string, wraps: KeyRecord['wraps']): KeyRecord {
  const record = { v: RECORD_VERSION, id, wraps }
  return { ...record, sum: sumOf(record) }
}

/** Read a stored key record. Damaged, or of a later build, it throws and says which. */
export function readKeyRecord(text: string): KeyRecord {
  let record: Partial<KeyRecord> | null
  try {
    record = JSON.parse(text) as Partial<KeyRecord> | null
  } catch {
    throw new SealError('damaged')
  }
  if (typeof record?.v !== 'number') throw new SealError('damaged')
  // first: a later build may sum it another way
  if (record.v > RECORD_VERSION) throw new SealError('newer')
  if (typeof record.id !== 'string' || !Array.isArray(record.wraps) || record.sum !== sumOf(record as KeyRecord)) throw new SealError('damaged')
  return record as KeyRecord
}

/* ---------------- wrapping ---------------- */

/** The same password however it was typed: an é is one character or two, by keyboard. */
const passwordBytes = (password: string) => utf8.encode(password.normalize('NFKC'))

export function passwordLongEnough(password: string): boolean {
  return [...password.normalize('NFKC')].length >= MIN_PASSWORD
}

async function passwordKey(password: string, salt: Uint8Array, rounds: number): Promise<CryptoKey> {
  const from = await crypto.subtle.importKey('raw', passwordBytes(password) as BufferSource, 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: rounds }, from, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

function hkdfKey(from: CryptoKey, salt: Uint8Array, info: string): Promise<CryptoKey> {
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: utf8.encode(info) as BufferSource }, from, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

const hkdfBase = (bytes: Uint8Array) => crypto.subtle.importKey('raw', bytes as BufferSource, 'HKDF', false, ['deriveKey'])

const storeInfo = (store: string) => `lattice/store/1/${store}`

let onOpened: ((id: string, key: string) => void) | null = null
/** The program keeps an open key in memory for the page that is reloaded; a page cannot read it out of a `CryptoKey` afterwards. */
export function whenOpened(tell: typeof onOpened): void {
  onOpened = tell
}
/** A key that the program kept. */
export const openedFrom = (id: string, key: string): Promise<VaultKey> => opened(id, unhex(key, KEY_BYTES))

async function opened(id: string, raw: Uint8Array): Promise<VaultKey> {
  onOpened?.(id, hex(raw))
  const once = await crypto.subtle.importKey('raw', raw as BufferSource, 'HKDF', false, ['deriveBits'])
  const local = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: utf8.encode(storeInfo('local')) as BufferSource }, once, 256)
  return { id, base: await hkdfBase(raw), local: new Uint8Array(local) }
}

/** 128 random bits need no slowing down. */
const codeKey = async (code: Uint8Array, salt: Uint8Array) => hkdfKey(await hkdfBase(code), salt, 'lattice/code/1')

const wrapBound = (id: string, kind: string) => utf8.encode(JSON.stringify([`lattice/key/${RECORD_VERSION}`, id, kind]))

async function wrap(by: CryptoKey, salt: Uint8Array, raw: Uint8Array, id: string, kind: string): Promise<Wrapped> {
  const iv = randomBytes(IV_BYTES)
  return { salt: hex(salt), iv: hex(iv), key: hex(await encrypt(by, iv, raw, wrapBound(id, kind))) }
}

async function wrapByPassword(raw: Uint8Array, id: string, password: string, rounds: number): Promise<PasswordWrap> {
  if (!passwordLongEnough(password)) throw new RangeError(`a password has at least ${MIN_PASSWORD} characters`)
  if (!(rounds >= MIN_ROUNDS && rounds <= MAX_ROUNDS)) throw new RangeError('too few rounds, or too many')
  const salt = randomBytes(SALT_BYTES)
  return { kind: 'password', kdf: 'PBKDF2-SHA-256', rounds, ...(await wrap(await passwordKey(password, salt, rounds), salt, raw, id, 'password')) }
}

async function wrapByCode(raw: Uint8Array, id: string): Promise<{ wrapped: CodeWrap; code: string }> {
  const salt = randomBytes(SALT_BYTES)
  const code = randomBytes(CODE_BYTES)
  const wrapped: CodeWrap = { kind: 'code', ...(await wrap(await codeKey(code, salt), salt, raw, id, 'code')) }
  return { wrapped, code: writeCode(code) }
}

/** Read back before it is relied on: it may be the only thing that opens the vault, beside a code on paper. */
async function wrapByWindows(raw: Uint8Array, id: string, windows: WindowsSeal): Promise<WindowsWrap> {
  const key = await windows.seal(id, hex(raw))
  if ((await windows.open(id, key)) !== hex(raw)) throw new Error('what Windows sealed does not read back')
  return { kind: 'windows', key }
}

const wrapBy = (raw: Uint8Array, id: string, by: Opener) => ('windows' in by ? wrapByWindows(raw, id, by.windows) : wrapByPassword(raw, id, by.password, by.rounds))

/** The vault key's own bytes. Whoever asks fills them with zeros when done. */
async function unwrap(record: KeyRecord, secret: Secret): Promise<Uint8Array> {
  if ('windows' in secret) {
    const kept = record.wraps.find((w) => w.kind === 'windows') as WindowsWrap | undefined
    if (!kept) throw new SealError('wrong-secret')
    return unhex(await secret.windows.open(record.id, kept.key), KEY_BYTES)
  }
  const kind = 'password' in secret ? 'password' : 'code'
  const wrapped = record.wraps.find((w) => w.kind === kind) as PasswordWrap | CodeWrap | undefined
  if (!wrapped) throw new SealError('wrong-secret')
  const salt = unhex(wrapped.salt, SALT_BYTES)
  let by: CryptoKey
  if (wrapped.kind === 'password') {
    // a derivation of a later build, under the version this one knows
    if (wrapped.kdf !== 'PBKDF2-SHA-256') throw new SealError('newer')
    if (!(wrapped.rounds >= MIN_ROUNDS && wrapped.rounds <= MAX_ROUNDS)) throw new SealError('damaged')
    by = await passwordKey((secret as { password: string }).password, salt, wrapped.rounds)
  } else {
    const code = readCode((secret as { code: string }).code)
    if (!code) throw new SealError('wrong-secret')
    by = await codeKey(code, salt)
  }
  const iv = unhex(wrapped.iv, IV_BYTES)
  const key = unhex(wrapped.key, KEY_BYTES + 16)
  try {
    return await decrypt(by, iv, key, wrapBound(record.id, wrapped.kind))
  } catch {
    // the record's sum is right, so it is the secret that is not
    throw new SealError('wrong-secret')
  }
}

/* ---------------- what the app calls ---------------- */

/** How many rounds take about half a second here, and never fewer than the floor. */
export async function roundsForThisDevice(now: () => number = () => performance.now()): Promise<number> {
  const tried = 200_000
  const from = now()
  await passwordKey('how fast is this device', new Uint8Array(SALT_BYTES), tried)
  const took = Math.max(1, now() - from)
  const rounds = Math.round((tried * ROUNDS_FOR_MS) / took / 10_000) * 10_000
  return Math.min(MAX_ROUNDS, Math.max(MIN_ROUNDS, rounds))
}

/** A key for a vault that had none. `code` is given here, once: it is not kept. */
export async function createVaultKey(by: Opener): Promise<{ record: KeyRecord; code: string; key: VaultKey }> {
  const id = hex(randomBytes(16))
  const raw = randomBytes(KEY_BYTES)
  try {
    const daily = await wrapBy(raw, id, by)
    const { wrapped, code } = await wrapByCode(raw, id)
    return { record: recordOf(id, [daily, wrapped]), code, key: await opened(id, raw) }
  } finally {
    raw.fill(0)
  }
}

export async function unlockVault(record: KeyRecord, secret: Secret): Promise<VaultKey> {
  const raw = await unwrap(record, secret)
  try {
    return await opened(record.id, raw)
  } finally {
    raw.fill(0)
  }
}

/** Does Windows open it, with nothing to type? */
export const opensWithWindows = (record: KeyRecord): boolean => record.wraps.some((w) => w.kind === 'windows')

const without = (record: KeyRecord, ...kinds: string[]) => record.wraps.filter((w) => !kinds.includes(w.kind))

/**
 * The same key under a new password, or given to Windows: one or the other, since both would be as weak as the weaker.
 * The old one no longer opens this record; a copy of the old record still does.
 */
export async function changeOpener(record: KeyRecord, secret: Secret, by: Opener): Promise<KeyRecord> {
  const raw = await unwrap(record, secret)
  try {
    return recordOf(record.id, [await wrapBy(raw, record.id, by), ...without(record, 'password', 'windows')])
  } finally {
    raw.fill(0)
  }
}

/** A new recovery code in the place of the old one. */
export async function changeCode(record: KeyRecord, secret: Secret): Promise<{ record: KeyRecord; code: string }> {
  const raw = await unwrap(record, secret)
  try {
    const { wrapped, code } = await wrapByCode(raw, record.id)
    return { record: recordOf(record.id, [...without(record, 'code'), wrapped]), code }
  } finally {
    raw.fill(0)
  }
}

/** The key of one store of the vault: `store` is a name in the design's table, not a database's. */
export function storeKey(vault: VaultKey, store: string): Promise<CryptoKey> {
  return hkdfKey(vault.base, new Uint8Array(0), storeInfo(store))
}
